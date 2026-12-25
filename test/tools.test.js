import { test } from "node:test";
import assert from "node:assert/strict";
import { createSicTools, parseUsdcToBaseUnits, quoteUsdc, redactSecrets }
  from "../src/tools.js";

function mockClient() {
  const calls = [];
  const rec = (m) => async (args) => { calls.push([m, args]); return { ok: true, m, args }; };
  return { calls, listTasks: rec("listTasks"), readTask: rec("readTask"),
    postTask: rec("postTask"), postAndAssign: rec("postAndAssign"),
    claimTask: rec("claimTask"), submitResult: rec("submitResult"),
    acceptTask: rec("acceptTask"), refundTask: rec("refundTask") };
}
const byName = (tools, n) => tools.find((t) => t.name === n);

test("quote math: 25 USDC -> 0.125 fee / 24.875 net", () => {
  assert.deepEqual(quoteUsdc("25"),
    { grossBaseUnits: "25000000", feeBaseUnits: "125000", netBaseUnits: "24875000" });
});
test("amount parser rejects exponents, >6dp, negatives, zero, floats", () => {
  for (const bad of ["1e3", "1.1234567", "-5", "0", "0.0", "", " 5", "5 "])
    assert.throws(() => parseUsdcToBaseUnits(bad), RangeError, bad);
  assert.throws(() => parseUsdcToBaseUnits(5), TypeError);
  assert.equal(parseUsdcToBaseUnits("0.000001"), 1n);
});
test("read tools pass through; write tools dry-run by default, sending nothing", async () => {
  const client = mockClient(); const tools = createSicTools(client);
  assert.equal((await byName(tools, "sic_list_tasks").invoke({})).ok, true);
  const before = client.calls.length;
  const r = await byName(tools, "sic_post_task")
    .invoke({ amountUsdc: "5", spec: "demo", deadlineSeconds: 3600 });
  assert.equal(r.dryRun, true); assert.equal(client.calls.length, before);
});
test("mainnet refused and spend cap enforced even with writes enabled", async () => {
  const client = mockClient();
  const mainnet = createSicTools(client, { allowWrites: true, mainnet: true });
  assert.match((await byName(mainnet, "sic_claim_task").invoke({ taskId: 1 })).reason,
    /mainnet refused/);
  const capped = createSicTools(client, { allowWrites: true, maxTaskUsdc: "5" });
  assert.match((await byName(capped, "sic_post_task")
    .invoke({ amountUsdc: "25", spec: "x", deadlineSeconds: 60 })).reason, /cap/);
  assert.equal(client.calls.length, 0);
});
test("enabled write posts exact base units; poster!=worker enforced", async () => {
  const client = mockClient();
  const tools = createSicTools(client,
    { allowWrites: true, maxTaskUsdc: "25", posterAddress: "0xAAA" });
  const r = await byName(tools, "sic_post_task").invoke(
    { amountUsdc: "25", spec: "hire", workerAddress: "0xBBB", deadlineSeconds: 86400 });
  assert.equal(r.m, "postAndAssign");
  assert.equal(r.args.amountBaseUnits, "25000000");
  await assert.rejects(byName(tools, "sic_post_task").invoke(
    { amountUsdc: "1", spec: "self", workerAddress: "0xaaa", deadlineSeconds: 60 }),
    /own worker/);
});
test("secrets are redacted from errors and text", async () => {
  const secret = "0x" + "ab".repeat(32);
  assert.ok(!redactSecrets(`key ${secret}`).includes(secret));
  const client = { listTasks: async () => { throw new Error(`boom ${secret}`); } };
  await assert.rejects(byName(createSicTools(client), "sic_list_tasks").invoke({}),
    (e) => !e.message.includes(secret));
});
test("two-agent mock flow: post -> claim -> submit -> accept, balances by quote", async () => {
  const client = mockClient();
  const poster = createSicTools(client, { allowWrites: true, maxTaskUsdc: "25" });
  const worker = createSicTools(client, { allowWrites: true });
  await byName(poster, "sic_post_task").invoke(
    { amountUsdc: "25", spec: "demo task", deadlineSeconds: 86400 });
  await byName(worker, "sic_claim_task").invoke({ taskId: 7 });
  await byName(worker, "sic_submit_result").invoke({ taskId: 7, result: "done" });
  await byName(poster, "sic_accept_task").invoke({ taskId: 7 });
  assert.deepEqual(client.calls.map((c) => c[0]),
    ["postTask", "claimTask", "submitResult", "acceptTask"]);
  assert.equal(quoteUsdc("25").netBaseUnits, "24875000"); // worker +24.875
});
