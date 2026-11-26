import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { ErrorCode, McpError } from "@modelcontextprotocol/sdk/types.js";
import {
  TengeworksClient,
  callTool,
  createClient,
  DEFAULT_ENDPOINT_URL,
  isKnownTool,
  parseRpcBody,
  PROTOCOL_VERSION,
  TOOL_DEFS,
  TOOL_NAMES,
  VERSION,
} from "../src/forward.js";
import { createServer, handleCallTool } from "../src/mcp.js";
import type {
  FetchFn,
  FetchResponseLike,
  ToolDef,
  ToolResult,
} from "../src/types.js";

/**
 * Every test runs against a stubbed JSON-RPC upstream that
 * implements the streamable-HTTP session flow
 * (initialize -> notifications/initialized -> tools/call):
 * no live network, and the real KzCalc endpoint is never
 * contacted.
 */

const FIXTURE_URL = new URL(
  "../../../harness/fixtures/kzcalc-tools-original.json",
  import.meta.url,
);
const FIXTURE_AVAILABLE = existsSync(FIXTURE_URL);
const fixture = (
  FIXTURE_AVAILABLE
    ? JSON.parse(readFileSync(FIXTURE_URL, "utf-8"))
    : { tools: [] }
) as {
  tools: ToolDef[];
};
/**
 * Publish-survival guard (Wave 29 P1 preflight, proven Wave 24 pattern):
 * the parity fixture lives in the build harness, outside the published
 * repo tree, so fixture-dependent tests skip cleanly when it is absent;
 * with the fixture present they run in full, with no skips.
 */
function skipWithoutFixture(t: {
  skip: (message: string) => void;
}): boolean {
  if (FIXTURE_AVAILABLE) return false;
  t.skip("parity fixture lives in the build harness, not the repo tree");
  return true;
}


const IND = "kz_indicators_2026";
const G2N = "kz_salary_gross_to_net";
const N2G = "kz_salary_net_to_gross";
const MRP = "kz_mrp_convert";
const IP910 = "kz_ip910_taxes";
const FINE = "kz_traffic_fine_discount";
const TEACHER = "kz_teacher_salary";
const MATERNITY = "kz_maternity_benefits";
const ASP = "kz_asp_estimate";
const ENPF = "kz_enpf_threshold";
const OTBASY = "kz_otbasy_mortgage";
const ALL_TOOLS = [
  IND,
  G2N,
  N2G,
  MRP,
  IP910,
  FINE,
  TEACHER,
  MATERNITY,
  ASP,
  ENPF,
  OTBASY,
];

const SAMPLE_RESULT = {
  content: [{ type: "text", text: "{\"net_kzt\":412500}" }],
  structuredContent: { net_kzt: 412500 },
};

const SAMPLE_ARGS = { gross_salary_kzt: 500000 };

interface Captured {
  url: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
}

interface FakeOptions {
  callResult?: Record<string, unknown>;
  callBodyText?: string;
  callError?: Record<string, unknown>;
  callStatus?: number;
  initError?: Record<string, unknown>;
  throwOn?: "initialize" | "tools/call";
  sessionId?: string | null;
  hangOnCall?: boolean;
  sse?: boolean;
}

function makeResponse(
  status: number,
  bodyText: string,
  headers: Record<string, string> = {},
): FetchResponseLike {
  const lowered = new Map(
    Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]),
  );
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (name: string) => lowered.get(name.toLowerCase()) ?? null },
    text: async () => bodyText,
  };
}

function jsonResponse(
  status: number,
  payload: unknown,
  headers: Record<string, string> = {},
) {
  return makeResponse(status, JSON.stringify(payload), headers);
}

function makeUpstream(options: FakeOptions = {}): {
  fetchFn: FetchFn;
  calls: Captured[];
} {
  const calls: Captured[] = [];
  const fetchFn: FetchFn = async (url, init) => {
    const body = JSON.parse(init?.body ?? "{}") as Record<string, unknown>;
    calls.push({ url, headers: init?.headers ?? {}, body });
    const method = body.method as string;
    if (options.throwOn === method) throw new Error("socket hang up");
    if (method === "initialize") {
      if (options.initError !== undefined) {
        return jsonResponse(200, {
          jsonrpc: "2.0",
          id: body.id,
          error: options.initError,
        });
      }
      const headers: Record<string, string> = {};
      const sessionId =
        options.sessionId === undefined ? "sess-abc" : options.sessionId;
      if (sessionId !== null) headers["mcp-session-id"] = sessionId;
      return jsonResponse(
        200,
        {
          jsonrpc: "2.0",
          id: body.id,
          result: {
            protocolVersion: PROTOCOL_VERSION,
            capabilities: {},
            serverInfo: { name: "kzcalc", version: "0.2.0" },
          },
        },
        headers,
      );
    }
    if (method === "notifications/initialized") {
      return makeResponse(202, "");
    }
    if (method === "tools/call") {
      if (options.hangOnCall) {
        return new Promise<FetchResponseLike>((_resolve, reject) => {
          const signal = init?.signal;
          if (signal) {
            if (signal.aborted) {
              reject(new Error("aborted"));
              return;
            }
            signal.addEventListener("abort", () => reject(new Error("aborted")));
          }
        });
      }
      if (options.callBodyText !== undefined) {
        return makeResponse(options.callStatus ?? 200, options.callBodyText);
      }
      if (options.callError !== undefined) {
        return jsonResponse(200, {
          jsonrpc: "2.0",
          id: body.id,
          error: options.callError,
        });
      }
      const result = options.callResult ?? SAMPLE_RESULT;
      const payload = { jsonrpc: "2.0", id: body.id, result };
      if (options.sse) {
        return makeResponse(
          200,
          `event: message\ndata: ${JSON.stringify(payload)}\n\n`,
        );
      }
      return jsonResponse(options.callStatus ?? 200, payload);
    }
    return jsonResponse(200, {});
  };
  return { fetchFn, calls };
}

function stubClient(options: FakeOptions = {}, extra: Record<string, unknown> = {}) {
  const upstream = makeUpstream(options);
  const c = new TengeworksClient({
    fetchFn: upstream.fetchFn,
    env: {},
    ...extra,
  });
  return { client: c, calls: upstream.calls };
}

function textOf(result: ToolResult): string {
  const content = result.content as Array<{ type: string; text: string }>;
  return content[0].text;
}

function methods(calls: Captured[]): string[] {
  return calls.map((c) => c.body.method as string);
}

function schemaOf(tool: ToolDef): Record<string, any> {
  return tool.inputSchema as Record<string, any>;
}

function defOf(name: string): ToolDef {
  const def = TOOL_DEFS.find((t) => t.name === name);
  assert.ok(def !== undefined, `missing tool def ${name}`);
  return def;
}

const CLI_ROOT = fileURLToPath(new URL("..", import.meta.url));
const CLI_PATH = fileURLToPath(new URL("../src/cli.ts", import.meta.url));

function runCli(args: string[]) {
  return spawnSync(process.execPath, ["--import", "tsx", CLI_PATH, ...args], {
    cwd: CLI_ROOT,
    encoding: "utf8",
    timeout: 30000,
  });
}

async function withMcpClient<T>(
  upstream: { fetchFn: FetchFn },
  fn: (client: Client) => Promise<T>,
): Promise<T> {
  const server = createServer({ fetchFn: upstream.fetchFn, env: {} });
  const [clientTransport, serverTransport] =
    InMemoryTransport.createLinkedPair();
  const client = new Client(
    { name: "tengeworks-test", version: "0.0.0" },
    { capabilities: {} },
  );
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  try {
    return await fn(client);
  } finally {
    await client.close();
    await server.close();
  }
}

/* ------------------------------------------------------------------ */

describe("registration integrity (captured surface)", () => {
  it("serves exactly the fixture's 11 tools, deep-equal, in order", (t) => {
    if (skipWithoutFixture(t)) return;
    assert.equal(fixture.tools.length, 11);
    assert.deepEqual(TOOL_DEFS, fixture.tools);
  });

  it("serves the 11 tool names in fixture order", () => {
    assert.deepEqual(TOOL_NAMES, ALL_TOOLS);
  });

  it("carries exactly the fixture's keys on every tool", () => {
    for (const tool of TOOL_DEFS) {
      assert.deepEqual(Object.keys(tool).sort(), [
        "description",
        "inputSchema",
        "name",
        "title",
      ]);
    }
  });

  it("carries the fixture's titles verbatim", () => {
    assert.deepEqual(
      TOOL_DEFS.map((t) => t.title),
      [
        "Kazakhstan 2026 statutory indicators",
        "Kazakhstan salary: gross to net (2026)",
        "Kazakhstan salary: net to gross (2026)",
        "Convert MRP to tenge and back (2026)",
        "Kazakhstan sole proprietor on the simplified declaration (form 910), 2026",
        "Kazakhstan traffic fine: 50% discount deadline (2026)",
        "Kazakhstan teacher salary (2026)",
        "Kazakhstan maternity and childcare benefits (2026)",
        "Kazakhstan targeted social assistance (АСП) income test and estimate, 2026",
        "ENPF pension savings: amount available above the sufficiency threshold (2026)",
        "Otbasy Bank \"Nauryz\" / \"Otau\" two-stage housing loan (2026)",
      ],
    );
  });

  it("carries the fixture's descriptions verbatim", (t) => {
    if (skipWithoutFixture(t)) return;
    for (let i = 0; i < TOOL_DEFS.length; i++) {
      assert.equal(TOOL_DEFS[i].description, fixture.tools[i].description);
    }
    assert.match(defOf(IND).description, /statutory indicators/);
    assert.match(defOf(G2N).description, /Net salary/);
    assert.match(defOf(MRP).description, /MRP to tenge/);
    assert.match(defOf(IP910).description, /Sole proprietor taxes/);
    assert.match(defOf(FINE).description, /Traffic fine discount/);
    assert.match(defOf(TEACHER).description, /Teacher pay/);
    assert.match(defOf(MATERNITY).description, /Maternity benefits/);
    assert.match(defOf(ASP).description, /Targeted assistance estimate/);
    assert.match(defOf(ENPF).description, /Pension savings threshold/);
    assert.match(defOf(OTBASY).description, /two-stage housing loan/);
  });

  it("carries the required key exactly as captured on each tool", (t) => {
    if (skipWithoutFixture(t)) return;
    assert.equal("required" in schemaOf(defOf(IND)), false);
    assert.deepEqual(schemaOf(defOf(G2N)).required, ["gross_salary_kzt"]);
    assert.deepEqual(schemaOf(defOf(N2G)).required, ["net_salary_kzt"]);
    assert.deepEqual(schemaOf(defOf(MRP)).required, ["amount", "unit"]);
    assert.deepEqual(schemaOf(defOf(IP910)).required, [
      "semiannual_income_kzt",
      "monthly_declared_income_kzt",
    ]);
    assert.deepEqual(schemaOf(defOf(FINE)).required, ["delivery_date"]);
    assert.deepEqual(schemaOf(defOf(TEACHER)).required, [
      "education_level",
      "experience_id",
      "category_id",
      "weekly_hours",
    ]);
    assert.deepEqual(schemaOf(defOf(MATERNITY)).required, [
      "is_employed",
      "child_rank",
    ]);
    assert.deepEqual(schemaOf(defOf(ASP)).required, [
      "family_members",
      "monthly_total_income_kzt",
      "poverty_line_kzt",
      "application_month",
    ]);
    assert.deepEqual(schemaOf(defOf(ENPF)).required, [
      "age",
      "opv_savings_kzt",
    ]);
    // The fixture governs: down_payment_kzt IS required here, even
    // though the spec's surface summary omits it from its list.
    assert.deepEqual(schemaOf(defOf(OTBASY)).required, [
      "program",
      "property_value_kzt",
      "down_payment_kzt",
      "region",
      "property_type",
    ]);
  });

  it("carries the $schema marker and object type on every inputSchema", () => {
    for (const tool of TOOL_DEFS) {
      assert.equal(schemaOf(tool).type, "object");
      assert.equal(
        schemaOf(tool)["$schema"],
        "http://json-schema.org/draft-07/schema#",
      );
    }
  });

  it("carries every fixture property, in order, for every tool", (t) => {
    if (skipWithoutFixture(t)) return;
    for (let i = 0; i < TOOL_DEFS.length; i++) {
      const served = Object.keys(schemaOf(TOOL_DEFS[i]).properties);
      const expected = Object.keys(schemaOf(fixture.tools[i]).properties);
      assert.deepEqual(served, expected);
    }
  });

  it("kz_indicators_2026 takes only the optional lang property", () => {
    assert.deepEqual(Object.keys(schemaOf(defOf(IND)).properties), ["lang"]);
    const lang = schemaOf(defOf(IND)).properties.lang;
    assert.equal(lang.type, "string");
    assert.deepEqual(lang.enum, ["ru", "kk"]);
    assert.equal(lang.default, "ru");
  });

  it("the salary tools share the captured employee options", () => {
    for (const tool of [G2N, N2G]) {
      const props = schemaOf(defOf(tool)).properties;
      assert.deepEqual(props.employee_type.enum, ["standard", "pensioner"]);
      assert.equal(props.employee_type.default, "standard");
      assert.equal(props.apply_base_deduction.default, true);
      assert.equal(props.born_before_1975.default, false);
    }
    const gross = schemaOf(defOf(G2N)).properties.gross_salary_kzt;
    assert.equal(gross.type, "number");
    assert.equal(gross.exclusiveMinimum, 0);
    assert.equal(gross.maximum, 100000000);
  });

  it("kz_mrp_convert carries the captured unit enum and amount bounds", () => {
    const props = schemaOf(defOf(MRP)).properties;
    assert.deepEqual(props.unit.enum, ["mrp", "kzt"]);
    assert.equal(props.amount.type, "number");
    assert.equal(props.amount.minimum, 0);
    assert.equal(props.amount.maximum, 1000000000000);
  });

  it("kz_ip910_taxes carries the captured tax-rate enum", () => {
    const props = schemaOf(defOf(IP910)).properties;
    assert.deepEqual(props.tax_rate.enum, [0.02, 0.03, 0.04, 0.05, 0.06]);
    assert.equal(props.tax_rate.default, 0.04);
    assert.equal(props.is_pensioner.default, false);
    assert.equal(props.has_disability.default, false);
  });

  it("kz_traffic_fine_discount carries the 14-entry violation catalog enum", () => {
    const props = schemaOf(defOf(FINE)).properties;
    assert.equal(props.violation_id.enum.length, 14);
    assert.equal(props.violation_id.enum[0], "speed_10_20");
    assert.equal(props.violation_id.enum[13], "parking_sidewalk");
    assert.equal(props.delivery_date.pattern, "^\\d{4}-\\d{2}-\\d{2}$");
    assert.equal(props.custom_mrp_multiple.maximum, 100000);
  });

  it("kz_teacher_salary carries the captured experience and category enums", () => {
    const props = schemaOf(defOf(TEACHER)).properties;
    assert.equal(props.experience_id.enum.length, 10);
    assert.equal(props.experience_id.enum[0], "exp_0");
    assert.equal(props.experience_id.enum[9], "exp_20_plus");
    assert.deepEqual(props.category_id.enum, [
      "none",
      "moderator",
      "expert",
      "researcher",
      "master",
    ]);
    assert.deepEqual(props.education_level.enum, ["higher", "secondary"]);
    assert.equal(props.weekly_hours.minimum, 1);
    assert.equal(props.weekly_hours.maximum, 36);
    assert.deepEqual(props.standard_hours.enum, [16, 18]);
    assert.equal(props.standard_hours.default, 16);
  });

  it("kz_maternity_benefits carries the captured child-rank bounds", () => {
    const props = schemaOf(defOf(MATERNITY)).properties;
    assert.equal(props.is_employed.type, "boolean");
    assert.equal(props.child_rank.type, "integer");
    assert.equal(props.child_rank.minimum, 1);
    assert.equal(props.child_rank.maximum, 100);
    assert.deepEqual(props.leave_type.enum, ["standard", "complicated"]);
    assert.equal(props.leave_type.default, "standard");
  });

  it("kz_asp_estimate carries the captured application-month bounds", () => {
    const props = schemaOf(defOf(ASP)).properties;
    assert.equal(props.family_members.type, "integer");
    assert.equal(props.children_age_1_to_6.default, 0);
    assert.equal(props.application_month.minimum, 1);
    assert.equal(props.application_month.maximum, 12);
    assert.equal(props.poverty_line_kzt.exclusiveMinimum, 0);
  });

  it("kz_enpf_threshold carries the captured age bounds", () => {
    const props = schemaOf(defOf(ENPF)).properties;
    assert.equal(props.age.type, "integer");
    assert.equal(props.age.minimum, 18);
    assert.equal(props.age.maximum, 80);
    assert.equal(props.opv_savings_kzt.maximum, 500000000);
  });

  it("kz_otbasy_mortgage carries the captured program, region and property enums", () => {
    const props = schemaOf(defOf(OTBASY)).properties;
    assert.deepEqual(props.program.enum, ["nauryz", "otau"]);
    assert.deepEqual(props.region.enum, ["major", "other"]);
    assert.deepEqual(props.property_type.enum, [
      "primary_raw",
      "primary_finished",
      "secondary",
    ]);
    assert.equal(props.property_value_kzt.type, "integer");
    assert.equal(props.property_value_kzt.minimum, 1000000);
    assert.equal(props.is_susn.default, false);
  });

  it("every tool's lang property is the captured ru/kk enum where present", () => {
    for (const tool of TOOL_DEFS) {
      const lang = schemaOf(tool).properties.lang;
      assert.ok(lang !== undefined, `${tool.name} is missing lang`);
      assert.deepEqual(lang.enum, ["ru", "kk"]);
      assert.equal(lang.default, "ru");
    }
  });

  it("no tool carries additionalProperties (none was captured)", () => {
    for (const tool of TOOL_DEFS) {
      assert.equal("additionalProperties" in schemaOf(tool), false);
    }
  });

  it("isKnownTool recognises the built tools and rejects others", () => {
    for (const name of ALL_TOOLS) assert.equal(isKnownTool(name), true);
    assert.equal(isKnownTool("kz_salary"), false);
    assert.equal(isKnownTool("indicators"), false);
    assert.equal(isKnownTool(""), false);
  });
});

/* ------------------------------------------------------------------ */

describe("session establishment and reuse", () => {
  it("runs initialize, notifications/initialized, then tools/call in order", async () => {
    const { client: c, calls } = stubClient();
    const out = await c.callTool(G2N, SAMPLE_ARGS);
    assert.equal(out.isError, undefined);
    assert.deepEqual(methods(calls), [
      "initialize",
      "notifications/initialized",
      "tools/call",
    ]);
    assert.ok(calls.every((call) => call.url === DEFAULT_ENDPOINT_URL));
    assert.equal(DEFAULT_ENDPOINT_URL, "https://mcp.kzcalc.com/mcp");
    for (const call of calls) {
      assert.equal(call.headers["Content-Type"], "application/json");
      assert.equal(call.headers["Accept"], "application/json, text/event-stream");
    }
    assert.equal(calls[0].headers["Mcp-Session-Id"], undefined);
    assert.equal(calls[1].headers["Mcp-Session-Id"], "sess-abc");
    assert.equal(calls[2].headers["Mcp-Session-Id"], "sess-abc");
  });

  it("sends clientInfo name tengeworks and the pinned protocol version on initialize", async () => {
    const { client: c, calls } = stubClient();
    await c.callTool(G2N, SAMPLE_ARGS);
    const initParams = calls[0].body.params as Record<string, unknown>;
    assert.equal(initParams.protocolVersion, PROTOCOL_VERSION);
    assert.equal(PROTOCOL_VERSION, "2025-03-26");
    assert.deepEqual(initParams.capabilities, {});
    assert.deepEqual(initParams.clientInfo, { name: "tengeworks", version: VERSION });
  });

  it("establishes the session lazily once and reuses it on later calls", async () => {
    const { client: c, calls } = stubClient();
    await c.callTool(G2N, SAMPLE_ARGS);
    await c.callTool(IND, {});
    assert.deepEqual(methods(calls), [
      "initialize",
      "notifications/initialized",
      "tools/call",
      "tools/call",
    ]);
    assert.equal(calls[3].headers["Mcp-Session-Id"], "sess-abc");
    assert.notEqual(calls[2].body.id, calls[3].body.id);
  });

  it("sends no session header when the upstream issues none", async () => {
    const { client: c, calls } = stubClient({ sessionId: null });
    const out = await c.callTool(G2N, SAMPLE_ARGS);
    assert.equal(out.isError, undefined);
    assert.ok(calls.every((call) => call.headers["Mcp-Session-Id"] === undefined));
  });

  it("honours the KZCALC_MCP_URL env override", async () => {
    const upstream = makeUpstream();
    const c = new TengeworksClient({
      fetchFn: upstream.fetchFn,
      env: { KZCALC_MCP_URL: "https://staging.example.com/mcp" },
    });
    await c.callTool(G2N, SAMPLE_ARGS);
    assert.ok(
      upstream.calls.every((call) => call.url === "https://staging.example.com/mcp"),
    );
  });

  it("honours an explicit url override over the default endpoint", async () => {
    const upstream = makeUpstream();
    const c = createClient({
      fetchFn: upstream.fetchFn,
      env: {},
      url: "https://alt.example.com/mcp",
    });
    await c.callTool(G2N, SAMPLE_ARGS);
    assert.ok(upstream.calls.every((call) => call.url === "https://alt.example.com/mcp"));
  });

  it("prefers an explicit url override over the env override", async () => {
    const upstream = makeUpstream();
    const c = createClient({
      fetchFn: upstream.fetchFn,
      env: { KZCALC_MCP_URL: "https://env.example.com/mcp" },
      url: "https://explicit.example.com/mcp",
    });
    await c.callTool(G2N, SAMPLE_ARGS);
    assert.ok(
      upstream.calls.every((call) => call.url === "https://explicit.example.com/mcp"),
    );
  });

  it("falls back to the pinned endpoint when the env override is blank", async () => {
    const upstream = makeUpstream();
    const c = new TengeworksClient({
      fetchFn: upstream.fetchFn,
      env: { KZCALC_MCP_URL: "   " },
    });
    await c.callTool(G2N, SAMPLE_ARGS);
    assert.ok(upstream.calls.every((call) => call.url === DEFAULT_ENDPOINT_URL));
  });
});

/* ------------------------------------------------------------------ */

describe("no auth header is ever sent (record declares NO headers)", () => {
  it("sends no Authorization header when the environment is empty", async () => {
    const { client: c, calls } = stubClient();
    await c.callTool(G2N, SAMPLE_ARGS);
    assert.equal(calls.length, 3);
    assert.ok(calls.every((call) => call.headers["Authorization"] === undefined));
  });

  it("sends no Authorization header even when a KZCALC_API_KEY-style env var is present", async () => {
    const upstream = makeUpstream();
    const c = new TengeworksClient({
      fetchFn: upstream.fetchFn,
      env: { KZCALC_API_KEY: "some-key-42" },
    });
    await c.callTool(G2N, SAMPLE_ARGS);
    assert.ok(
      upstream.calls.every((call) => call.headers["Authorization"] === undefined),
    );
  });

  it("sends no Authorization header even when AUTHORIZATION / API_KEY env vars are present", async () => {
    const upstream = makeUpstream();
    const c = new TengeworksClient({
      fetchFn: upstream.fetchFn,
      env: {
        AUTHORIZATION: "Bearer x",
        API_KEY: "y",
        KZCALC_TOKEN: "z",
      },
    });
    await c.callTool(MRP, { amount: 10, unit: "mrp" });
    assert.ok(
      upstream.calls.every((call) => call.headers["Authorization"] === undefined),
    );
  });

  it("never sends an X-API-Key header either", async () => {
    const upstream = makeUpstream();
    const c = new TengeworksClient({
      fetchFn: upstream.fetchFn,
      env: { KZCALC_API_KEY: "some-key-42" },
    });
    await c.callTool(G2N, SAMPLE_ARGS);
    assert.ok(upstream.calls.every((call) => call.headers["X-API-Key"] === undefined));
  });

  it("sends only Content-Type, Accept and (when issued) Mcp-Session-Id headers", async () => {
    const { client: c, calls } = stubClient();
    await c.callTool(G2N, SAMPLE_ARGS);
    assert.deepEqual(Object.keys(calls[0].headers).sort(), [
      "Accept",
      "Content-Type",
    ]);
    assert.deepEqual(Object.keys(calls[2].headers).sort(), [
      "Accept",
      "Content-Type",
      "Mcp-Session-Id",
    ]);
  });
});

/* ------------------------------------------------------------------ */

describe("tools/call forwarding", () => {
  it("forwards a kz_salary_gross_to_net call verbatim with its gross salary", async () => {
    const { client: c, calls } = stubClient();
    await c.callTool(G2N, SAMPLE_ARGS);
    const params = calls[2].body.params as Record<string, unknown>;
    assert.equal(params.name, G2N);
    assert.deepEqual(params.arguments, SAMPLE_ARGS);
  });

  it("forwards a kz_indicators_2026 call under its own name with empty arguments", async () => {
    const upstream = makeUpstream();
    const c = createClient({ fetchFn: upstream.fetchFn, env: {} });
    await c.callTool(IND, {});
    const params = upstream.calls[2].body.params as Record<string, unknown>;
    assert.equal(params.name, IND);
    assert.deepEqual(params.arguments, {});
  });

  it("forwards a kz_salary_net_to_gross call under its own name", async () => {
    const upstream = makeUpstream();
    const c = createClient({ fetchFn: upstream.fetchFn, env: {} });
    await c.callTool(N2G, { net_salary_kzt: 400000 });
    const params = upstream.calls[2].body.params as Record<string, unknown>;
    assert.equal(params.name, N2G);
    assert.deepEqual(params.arguments, { net_salary_kzt: 400000 });
  });

  it("forwards a kz_mrp_convert call under its own name", async () => {
    const upstream = makeUpstream();
    const c = createClient({ fetchFn: upstream.fetchFn, env: {} });
    await c.callTool(MRP, { amount: 10, unit: "mrp" });
    const params = upstream.calls[2].body.params as Record<string, unknown>;
    assert.equal(params.name, MRP);
    assert.deepEqual(params.arguments, { amount: 10, unit: "mrp" });
  });

  it("forwards a kz_ip910_taxes call under its own name", async () => {
    const upstream = makeUpstream();
    const c = createClient({ fetchFn: upstream.fetchFn, env: {} });
    const args = {
      semiannual_income_kzt: 6000000,
      monthly_declared_income_kzt: 300000,
    };
    await c.callTool(IP910, args);
    const params = upstream.calls[2].body.params as Record<string, unknown>;
    assert.equal(params.name, IP910);
    assert.deepEqual(params.arguments, args);
  });

  it("forwards a kz_traffic_fine_discount call under its own name", async () => {
    const upstream = makeUpstream();
    const c = createClient({ fetchFn: upstream.fetchFn, env: {} });
    const args = { delivery_date: "2026-03-01", violation_id: "speed_20_40" };
    await c.callTool(FINE, args);
    const params = upstream.calls[2].body.params as Record<string, unknown>;
    assert.equal(params.name, FINE);
    assert.deepEqual(params.arguments, args);
  });

  it("forwards a kz_teacher_salary call under its own name", async () => {
    const upstream = makeUpstream();
    const c = createClient({ fetchFn: upstream.fetchFn, env: {} });
    const args = {
      education_level: "higher",
      experience_id: "exp_5_7",
      category_id: "expert",
      weekly_hours: 16,
    };
    await c.callTool(TEACHER, args);
    const params = upstream.calls[2].body.params as Record<string, unknown>;
    assert.equal(params.name, TEACHER);
    assert.deepEqual(params.arguments, args);
  });

  it("forwards a kz_maternity_benefits call under its own name", async () => {
    const upstream = makeUpstream();
    const c = createClient({ fetchFn: upstream.fetchFn, env: {} });
    const args = { is_employed: false, child_rank: 2 };
    await c.callTool(MATERNITY, args);
    const params = upstream.calls[2].body.params as Record<string, unknown>;
    assert.equal(params.name, MATERNITY);
    assert.deepEqual(params.arguments, args);
  });

  it("forwards a kz_asp_estimate call under its own name", async () => {
    const upstream = makeUpstream();
    const c = createClient({ fetchFn: upstream.fetchFn, env: {} });
    const args = {
      family_members: 4,
      monthly_total_income_kzt: 120000,
      poverty_line_kzt: 45000,
      application_month: 2,
    };
    await c.callTool(ASP, args);
    const params = upstream.calls[2].body.params as Record<string, unknown>;
    assert.equal(params.name, ASP);
    assert.deepEqual(params.arguments, args);
  });

  it("forwards a kz_enpf_threshold call under its own name", async () => {
    const upstream = makeUpstream();
    const c = createClient({ fetchFn: upstream.fetchFn, env: {} });
    const args = { age: 40, opv_savings_kzt: 8000000 };
    await c.callTool(ENPF, args);
    const params = upstream.calls[2].body.params as Record<string, unknown>;
    assert.equal(params.name, ENPF);
    assert.deepEqual(params.arguments, args);
  });

  it("forwards a kz_otbasy_mortgage call under its own name, down payment included", async () => {
    const upstream = makeUpstream();
    const c = createClient({ fetchFn: upstream.fetchFn, env: {} });
    const args = {
      program: "nauryz",
      property_value_kzt: 25000000,
      down_payment_kzt: 5000000,
      region: "other",
      property_type: "primary_finished",
    };
    await c.callTool(OTBASY, args);
    const params = upstream.calls[2].body.params as Record<string, unknown>;
    assert.equal(params.name, OTBASY);
    assert.deepEqual(params.arguments, args);
  });

  it("passes the upstream result through verbatim, including extra fields", async () => {
    const { client: c } = stubClient();
    const out = await c.callTool(G2N, SAMPLE_ARGS);
    assert.deepEqual(out, SAMPLE_RESULT);
  });

  it("passes an upstream isError result through untouched", async () => {
    const upstreamResult = {
      content: [{ type: "text", text: "amount out of range upstream" }],
      isError: true,
    };
    const { client: c } = stubClient({ callResult: upstreamResult });
    const out = await c.callTool(MRP, { amount: -1, unit: "mrp" });
    assert.deepEqual(out, upstreamResult);
  });

  it("reads an SSE-framed tools/call response", async () => {
    const { client: c } = stubClient({ sse: true });
    const out = await c.callTool(G2N, SAMPLE_ARGS);
    assert.equal(out.isError, undefined);
    assert.deepEqual(out, SAMPLE_RESULT);
  });

  it("the one-shot callTool helper forwards under the right tool name", async () => {
    const upstream = makeUpstream();
    const out = await callTool(
      ENPF,
      { age: 40, opv_savings_kzt: 8000000 },
      { fetchFn: upstream.fetchFn, env: {} },
    );
    assert.equal(out.isError, undefined);
    const params = upstream.calls[2].body.params as Record<string, unknown>;
    assert.equal(params.name, ENPF);
    assert.deepEqual(params.arguments, { age: 40, opv_savings_kzt: 8000000 });
  });
});

/* ------------------------------------------------------------------ */

describe("upstream failures surface as tengeworks error text", () => {
  it("maps a JSON-RPC error to `tengeworks error: <message>`", async () => {
    const { client: c } = stubClient({
      callError: { code: -32000, message: "calculation failed upstream" },
    });
    const out = await c.callTool(G2N, SAMPLE_ARGS);
    assert.equal(out.isError, true);
    assert.equal(textOf(out), "tengeworks error: calculation failed upstream");
  });

  it("maps an initialize JSON-RPC error to tengeworks error text", async () => {
    const { client: c } = stubClient({
      initError: { code: -32600, message: "bad initialize" },
    });
    const out = await c.callTool(G2N, SAMPLE_ARGS);
    assert.equal(out.isError, true);
    assert.equal(textOf(out), "tengeworks error: bad initialize");
  });

  it("maps an unparseable upstream response to a malformed-response error", async () => {
    const { client: c } = stubClient({ callBodyText: "<html>oops</html>" });
    const out = await c.callTool(G2N, SAMPLE_ARGS);
    assert.equal(out.isError, true);
    assert.equal(textOf(out), "tengeworks error: malformed response");
  });

  it("maps a response with no result object to a malformed-response error", async () => {
    const { client: c } = stubClient({
      callBodyText: '{"jsonrpc":"2.0","id":3,"result":null}',
    });
    const out = await c.callTool(G2N, SAMPLE_ARGS);
    assert.equal(out.isError, true);
    assert.equal(textOf(out), "tengeworks error: malformed response");
  });

  it("maps a non-2xx upstream status to tengeworks error text", async () => {
    const { client: c } = stubClient({ callBodyText: "internal error", callStatus: 500 });
    const out = await c.callTool(G2N, SAMPLE_ARGS);
    assert.equal(out.isError, true);
    assert.equal(textOf(out), "tengeworks error: HTTP 500");
  });

  it("maps a throwing fetch to tengeworks error text", async () => {
    const { client: c } = stubClient({ throwOn: "tools/call" });
    const out = await c.callTool(G2N, SAMPLE_ARGS);
    assert.equal(out.isError, true);
    assert.match(textOf(out), /^tengeworks error: /);
  });

  it("maps a throwing initialize fetch to tengeworks error text", async () => {
    const { client: c } = stubClient({ throwOn: "initialize" });
    const out = await c.callTool(G2N, SAMPLE_ARGS);
    assert.equal(out.isError, true);
    assert.equal(textOf(out), "tengeworks error: socket hang up");
  });

  it("maps a timed-out call to tengeworks error text", async () => {
    const { client: c } = stubClient({ hangOnCall: true }, { timeoutMs: 20 });
    const out = await c.callTool(G2N, SAMPLE_ARGS);
    assert.equal(out.isError, true);
    assert.match(textOf(out), /^tengeworks error: /);
  });
});

/* ------------------------------------------------------------------ */

describe("parseRpcBody", () => {
  it("parses plain JSON and picks the message with the matching id", () => {
    const body = '{"jsonrpc":"2.0","id":7,"result":{"ok":true}}';
    assert.deepEqual(parseRpcBody(body, 7), {
      jsonrpc: "2.0",
      id: 7,
      result: { ok: true },
    });
  });

  it("parses SSE data lines", () => {
    const body =
      'event: message\ndata: {"jsonrpc":"2.0","id":2,"result":{"ok":true}}\n\n';
    assert.deepEqual(parseRpcBody(body, 2), {
      jsonrpc: "2.0",
      id: 2,
      result: { ok: true },
    });
  });

  it("picks the matching id among several SSE messages", () => {
    const body =
      'data: {"jsonrpc":"2.0","id":1,"result":{"n":1}}\n\n' +
      'data: {"jsonrpc":"2.0","id":2,"result":{"n":2}}\n\n';
    assert.deepEqual(parseRpcBody(body, 2), {
      jsonrpc: "2.0",
      id: 2,
      result: { n: 2 },
    });
  });

  it("ignores the SSE [DONE] sentinel", () => {
    const body =
      'data: {"jsonrpc":"2.0","id":4,"result":{"ok":true}}\ndata: [DONE]\n';
    assert.deepEqual(parseRpcBody(body, 4), {
      jsonrpc: "2.0",
      id: 4,
      result: { ok: true },
    });
  });

  it("returns null for empty and unparseable bodies", () => {
    assert.equal(parseRpcBody(""), null);
    assert.equal(parseRpcBody("not json at all"), null);
    assert.equal(parseRpcBody("[1,2,3]"), null);
  });
});

/* ------------------------------------------------------------------ */

describe("MCP layer validation", () => {
  it("the MCP tools/list response carries exactly the 11 built tools, deep-equal to the fixture", async (t) => {
    if (skipWithoutFixture(t)) return;
    const upstream = makeUpstream();
    const listed = await withMcpClient(upstream, async (client) => {
      const res = await client.listTools();
      return res.tools;
    });
    assert.deepEqual(
      listed.map((t) => t.name),
      ALL_TOOLS,
    );
    assert.deepEqual(listed, fixture.tools);
    assert.equal(upstream.calls.length, 0);
  });

  it("an MCP tools/call forwards through to the upstream unchanged", async () => {
    const upstream = makeUpstream();
    await withMcpClient(upstream, async (client) => {
      const res = await client.callTool({
        name: MRP,
        arguments: { amount: 10, unit: "mrp" },
      });
      assert.deepEqual(res, SAMPLE_RESULT);
    });
    const params = upstream.calls[2].body.params as Record<string, unknown>;
    assert.equal(params.name, MRP);
  });

  it("rejects an unknown tool with MethodNotFound before any network hop", async () => {
    const upstream = makeUpstream();
    const c = createClient({ fetchFn: upstream.fetchFn, env: {} });
    await assert.rejects(
      () => handleCallTool(c, "not_a_tool", {}),
      (err: unknown) =>
        err instanceof McpError && err.code === ErrorCode.MethodNotFound,
    );
    assert.equal(upstream.calls.length, 0);
  });

  it("rejects array arguments with InvalidParams before any network hop", async () => {
    const upstream = makeUpstream();
    const c = createClient({ fetchFn: upstream.fetchFn, env: {} });
    await assert.rejects(
      () => handleCallTool(c, G2N, ["nope"]),
      (err: unknown) =>
        err instanceof McpError && err.code === ErrorCode.InvalidParams,
    );
    assert.equal(upstream.calls.length, 0);
  });

  it("rejects string arguments with InvalidParams before any network hop", async () => {
    const upstream = makeUpstream();
    const c = createClient({ fetchFn: upstream.fetchFn, env: {} });
    await assert.rejects(
      () => handleCallTool(c, G2N, "gross=500000"),
      (err: unknown) =>
        err instanceof McpError && err.code === ErrorCode.InvalidParams,
    );
    assert.equal(upstream.calls.length, 0);
  });

  it("forwards a valid kz_salary_gross_to_net call through the MCP layer unchanged", async () => {
    const upstream = makeUpstream();
    const c = createClient({ fetchFn: upstream.fetchFn, env: {} });
    const out = await handleCallTool(c, G2N, SAMPLE_ARGS);
    assert.deepEqual(out, SAMPLE_RESULT);
    const params = upstream.calls[2].body.params as Record<string, unknown>;
    assert.deepEqual(params.arguments, SAMPLE_ARGS);
  });

  it("forwards a valid kz_indicators_2026 call through the MCP layer unchanged", async () => {
    const upstream = makeUpstream();
    const c = createClient({ fetchFn: upstream.fetchFn, env: {} });
    const out = await handleCallTool(c, IND, { lang: "kk" });
    assert.deepEqual(out, SAMPLE_RESULT);
    const params = upstream.calls[2].body.params as Record<string, unknown>;
    assert.equal(params.name, IND);
    assert.deepEqual(params.arguments, { lang: "kk" });
  });

  it("treats omitted arguments as an empty object", async () => {
    const upstream = makeUpstream();
    const c = createClient({ fetchFn: upstream.fetchFn, env: {} });
    const out = await handleCallTool(c, IND, undefined);
    assert.deepEqual(out, SAMPLE_RESULT);
    const params = upstream.calls[2].body.params as Record<string, unknown>;
    assert.deepEqual(params.arguments, {});
  });
});

/* ------------------------------------------------------------------ */

describe("CLI", () => {
  it("--version prints 0.1.0 and exits 0", () => {
    const res = runCli(["--version"]);
    assert.equal(res.status, 0);
    assert.equal(res.stdout.trim(), "0.1.0");
    assert.equal(res.stdout.trim(), VERSION);
  });

  it("-v prints 0.1.0 and exits 0", () => {
    const res = runCli(["-v"]);
    assert.equal(res.status, 0);
    assert.equal(res.stdout.trim(), "0.1.0");
  });

  it("an unknown command prints usage on stderr and exits 2", () => {
    const res = runCli(["not-a-tool"]);
    assert.equal(res.status, 2);
    assert.match(res.stderr, /Usage:/);
    assert.match(res.stderr, /kz_indicators_2026, kz_salary_gross_to_net/);
    assert.match(res.stderr, /kz_otbasy_mortgage/);
  });

  it("no command at all prints usage on stderr and exits 2", () => {
    const res = runCli([]);
    assert.equal(res.status, 2);
    assert.match(res.stderr, /Usage:/);
  });

  it("a non-JSON argument exits 2", () => {
    const res = runCli([G2N, "not json"]);
    assert.equal(res.status, 2);
  });

  it("a JSON array argument exits 2", () => {
    const res = runCli([G2N, "[]"]);
    assert.equal(res.status, 2);
  });

  it("extra arguments after a tool exit 2", () => {
    const res = runCli([G2N, "{}", "extra"]);
    assert.equal(res.status, 2);
  });

  it("extra arguments after mcp exit 2", () => {
    const res = runCli(["mcp", "extra"]);
    assert.equal(res.status, 2);
  });
});
