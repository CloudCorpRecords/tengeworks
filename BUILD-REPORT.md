# BUILD REPORT — tengeworks

Clean-room rebuild of `com.kzcalc/calculators` v0.2.0
(remote-only MCP server at `https://mcp.kzcalc.com/mcp`),
built 2026-10-28 as a forwarding client. Package: `@reneturcios/tengeworks`
0.1.0, registry name `io.github.CloudCorpRecords/tengeworks`.

## Surface built

Full captured surface: **all 11 captured tools built**, none omitted.

| Tool | Required fields as served |
|------|---------------------------|
| `kz_indicators_2026` | *(none — no `required` key in the capture, served verbatim)* |
| `kz_salary_gross_to_net` | `gross_salary_kzt` |
| `kz_salary_net_to_gross` | `net_salary_kzt` |
| `kz_mrp_convert` | `amount`, `unit` |
| `kz_ip910_taxes` | `semiannual_income_kzt`, `monthly_declared_income_kzt` |
| `kz_traffic_fine_discount` | `delivery_date` |
| `kz_teacher_salary` | `education_level`, `experience_id`, `category_id`, `weekly_hours` |
| `kz_maternity_benefits` | `is_employed`, `child_rank` |
| `kz_asp_estimate` | `family_members`, `monthly_total_income_kzt`, `poverty_line_kzt`, `application_month` |
| `kz_enpf_threshold` | `age`, `opv_savings_kzt` |
| `kz_otbasy_mortgage` | `program`, `property_value_kzt`, `down_payment_kzt`, `region`, `property_type` |

Each served tool carries exactly the keys `name`, `title`,
`description`, `inputSchema`, with the `inputSchema.$schema` marker
(`http://json-schema.org/draft-07/schema#`) exactly as captured.
No tool carries `additionalProperties` — none was captured, none
was invented. The tool literals were generated programmatically
from `harness/fixtures/kzcalc-tools-original.json` by the script
at `/tmp/laneb7-tengeworks-scratch/gen.py` (parse + re-serialise,
spliced into `src/forward.ts` between the TOOL_DEFS_GENERATED
markers) — never retyped — and the generator's own round-trip
check confirmed the spliced block deep-equals the fixture's 11
tool objects, in order. Tools are registered via the MCP SDK
low-level Server API (`ListToolsRequestSchema` /
`CallToolRequestSchema` handlers), not McpServer+zod.

**Distinction recorded (from the spec):** `kz_otbasy_mortgage`
ESTIMATES a two-stage housing loan (deposit / down-payment /
limit checks on supplied figures) and `kz_asp_estimate` TESTS an
income criterion on the caller's own supplied family figures —
both are compute-only estimators: neither takes an application,
neither submits anything, neither identifies a third party, and
no lender/agency receives anything. They are calculators, not a
loan-application funnel, so both are kept as part of the full
surface.

## Fixture conflicts

**One conflict, flagged and resolved in the fixture's favour
(THE FIXTURE WINS):**

- The spec's surface summary lists `kz_otbasy_mortgage`'s
  required fields as `program`, `property_value_kzt`, `region`,
  `property_type` — omitting `down_payment_kzt`. The fixture's
  `kz_otbasy_mortgage` inputSchema carries **five** required
  fields, including `down_payment_kzt` (it is also a declared
  property of that tool, between `property_value_kzt` and
  `region`). The rebuild serves the fixture's five-field
  `required` array verbatim; a registration-integrity test
  asserts exactly that array and notes the discrepancy inline.

No other conflict was found: the spec and the fixture agree on
the other ten tools' names, titles, descriptions, `required`
arrays (`kz_indicators_2026` has none) and property shapes.

## Labelled reconstructions (from the spec's Wire section)

- Upstream endpoint pinned: `https://mcp.kzcalc.com/mcp`.
- Env override `KZCALC_MCP_URL` — labelled reconstruction.
- The registry record declares NO headers on the remote: no auth
  header is ever sent, under any environment. Tests assert that
  no `Authorization` header (and no `X-API-Key` header) is sent
  with an empty environment, with a `KZCALC_API_KEY`-style
  variable present, and with `AUTHORIZATION` / `API_KEY` /
  `KZCALC_TOKEN` variables present.
- Error rendering `tengeworks error:` text for upstream failures
  — labelled reconstruction.
- Upstream results pass through verbatim, including `isError` and
  extra fields. tools/call is forwarded as streamable-HTTP JSON-RPC:
  initialize (protocolVersion `2025-03-26`) →
  notifications/initialized → tools/call, honouring `Mcp-Session-Id`
  when issued; plain-JSON and SSE replies are both parsed. The
  forwarding core takes an injectable fetch; tests stub the
  upstream — no live network calls in tests, and no live call is
  claimed beyond the coordinator's tools/list capture.

## Deviations

**None.** The prescribed Route 3 lockfile generation, `npm ci`,
`tsc --noEmit`, the build, the full test suite and the dist-based
parity run all completed in this builder session with no
write-guard workaround, no setsid detach, and no direct-binary
substitution. The `dist/` output is the plain `npm run build`
(`tsc`) output from the tsc-validated sources.

## Lockfile

- Generated first, exactly as prescribed (Route 3, clean dir, no
  `node_modules`, no pre-existing lockfile):
  `npm install --package-lock-only --ignore-scripts --offline`
  → success.
- Verified: parses as JSON; `name` == `@reneturcios/tengeworks`;
  exactly **128** package entries; sha256
  `4e70b83438730844eb16192c9ecb9c41070d3e0bda9660c02c8663e26618d0c4`.
- `npm ci --ignore-scripts --offline` → success; lockfile sha256
  re-verified **unchanged** afterwards.

## server.json

- Description exactly: "Kazakhstan 2026 calculators: salary, tax, benefits, fines, pension and mortgage estimates." — **90 characters**.
- npm package entry carries `"version": "0.1.0"`; the OCI entry
  (`ghcr.io/cloudcorprecords/tengeworks:0.1.0`) carries **no**
  `version` field. Both entries carry packageArguments
  `[{type: positional, value: mcp}]` and transport stdio. Dockerfile
  (node:20-alpine, both stages) carries the label
  `io.modelcontextprotocol.server.name="io.github.CloudCorpRecords/tengeworks"`.
  Container workflow `IMAGE` is `ghcr.io/cloudcorprecords/tengeworks`
  and its smoke test asserts the server name `tengeworks`.

## Verification (run 2026-10-28, builder session)

1. Lockfile Route 3 → success; parses, name
   `@reneturcios/tengeworks`, **128** package entries (see
   Lockfile above).
2. `npm ci --ignore-scripts --offline` → success; lockfile
   sha256 unchanged.
3. `tsc --noEmit` (direct `node_modules/.bin/tsc`) → exit 0.
4. `npm run build` → exit 0; `node dist/cli.js --version` →
   `0.1.0`.
5. `npm test` → **78 tests, 78 pass, 0 fail** (registration-integrity
   suite deep-equals the served tools/list against the fixture's
   11 tools, in order, and checks the captured enums, bounds,
   defaults and property order tool by tool; plus session
   handling/reuse, env override, the no-Authorization-header
   assertions under every environment, verbatim argument
   forwarding for all 11 tools and result pass-through including
   upstream isError, SSE parsing, error rendering, MCP-layer
   validation — including an in-memory-transport tools/list
   deep-equal to the fixture — and CLI behaviour).
6. Parity (harness, tools-file mode):
   `python3 /home/hatch/workspace/mcp-rebuild-100/harness/parity.py --original /home/hatch/workspace/mcp-rebuild-100/harness/fixtures/kzcalc-tools-original.json --rebuild "stdio:node /home/hatch/workspace/mcp-rebuild-100/builds/tengeworks/dist/cli.js mcp" --out /home/hatch/workspace/mcp-rebuild-100/builds/tengeworks/parity-out`
   → **verdict PASS, parity 100.0** (11/11 identical, 0 missing,
   0 extra, no schema diffs). Output in `parity-out/`.
