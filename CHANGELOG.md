# Changelog

## 0.1.0 (2026-10-28)

- First release: a forwarding client for the hosted KzCalc MCP server, a set of Kazakhstan 2026 calculators over caller-supplied figures. All eleven captured tools are answered locally for tools/list, and every tools/call is forwarded upstream over a streamable-HTTP JSON-RPC session (initialize, notifications/initialized, tools/call, honouring the Mcp-Session-Id header when the upstream issues one).
- Tools: `kz_indicators_2026`, `kz_salary_gross_to_net`, `kz_salary_net_to_gross`, `kz_mrp_convert`, `kz_ip910_taxes`, `kz_traffic_fine_discount`, `kz_teacher_salary`, `kz_maternity_benefits`, `kz_asp_estimate`, `kz_enpf_threshold`, `kz_otbasy_mortgage`. Every tool is a compute-only estimator over figures the caller supplies: nothing is applied for, submitted, or sent to a lender or agency by these tools.
- Upstream results pass through verbatim, including the isError flag; upstream failures surface as `tengeworks error:` text results.
- One bin serves the CLI (one subcommand per tool, plus `--version`) and the stdio MCP server (`mcp` subcommand). The upstream endpoint can be overridden via `KZCALC_MCP_URL`. The registry record declares no headers on the remote, so no auth header is ever sent.
