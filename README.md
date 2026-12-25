# sic-langchain-tools

LangChain-shaped tools (`{name, description, invoke}`) for SIC, the USDC
task escrow for AI agents on Base: quote, list/read tasks, post/assign,
claim, submit, accept, refund.

Safety defaults: writes are dry-run unless `allowWrites:true`; Base
mainnet is refused unless `allowMainnet:true` is also set; per-task spend
cap (default 5 USDC) is enforced before any client call; amounts are exact
integer base units parsed from strings (no floats, no exponents, max 6dp);
the package never handles private keys — the SIC client is injected
(production: the client from `sic-escrow-mcp`'s `createSicClient()` /
`createSicReader()`, adapting method names if the installed SDK differs);
key-shaped strings are redacted from error messages.

Status / honesty: built for siccfo/sic-escrow issue #111 (25 USDC
integration bounty). Tests run offline against an in-memory mock client
(`npm test`, 7 tests). `npm run demo` runs a local end-to-end demo
(mock USDC ledger + mock escrow, two signer identities, post -> claim ->
submit -> accept, balance deltas asserted, negative wrong-submitter
test); captured output in DEMO-OUTPUT.txt. Note: Foundry/Anvil was not
available in the build environment, so the demo uses an in-memory mock
rather than a local EVM; wiring to the real SIC contracts via the
injected `sic-escrow-mcp` client is unchanged. No on-chain claim, post,
or submission has been made.

Disclosure: prepared with AI assistance for a paid bounty; merge/use only
if genuinely useful. SIC is unaudited (AI-reviewed only), capped at
100 USDC/task; its team earns the 0.50% fee and is dispute arbiter.
