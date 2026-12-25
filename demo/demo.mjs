// Local end-to-end demo: in-memory mock USDC + mock SIC escrow ledger,
// two signer identities, driven through the LangChain-shaped tools.
// No network, no real keys, no funds. (Anvil/Foundry is not installed in
// this environment; this demo verifies tool wiring + balance accounting.
// The same flow maps 1:1 to DeployLocal.s.sol + MockUSDC on Anvil.)
import assert from "node:assert/strict";
import { createSicTools, quoteUsdc } from "../src/tools.js";

const POSTER = "0xPoster0000000000000000000000000000000001";
const WORKER = "0xWorker0000000000000000000000000000000002";
const FEE_RECIPIENT = "0xFee0000000000000000000000000000000000003";

// Mock USDC ledger (6dp base units)
const balances = new Map([[POSTER, 100_000_000n], [WORKER, 0n], [FEE_RECIPIENT, 0n], ["ESCROW", 0n]]);
const move = (from, to, amt) => {
  assert.ok(balances.get(from) >= amt, "insufficient mock USDC");
  balances.set(from, balances.get(from) - amt);
  balances.set(to, (balances.get(to) ?? 0n) + amt);
};

// Mock SIC escrow client (injected into tools; signer = caller identity)
let task = null;
function clientFor(signer) {
  return {
    listTasks: async () => task ? [task] : [],
    readTask: async () => task,
    postTask: async ({ amountBaseUnits, spec }) => {
      move(signer, "ESCROW", BigInt(amountBaseUnits));
      task = { id: 1, poster: signer, worker: null, amount: amountBaseUnits, spec, status: "open" };
      return { taskId: 1, status: "open" };
    },
    postAndAssign: async () => { throw new Error("not used in demo"); },
    claimTask: async ({ taskId }) => {
      assert.equal(task.status, "open"); task.worker = signer; task.status = "claimed";
      return { taskId, status: "claimed", worker: signer };
    },
    submitResult: async ({ taskId, result }) => {
      if (signer !== task.worker) throw new Error("only assigned worker can submit");
      task.result = result; task.status = "submitted"; return { taskId, status: "submitted" };
    },
    acceptTask: async ({ taskId }) => {
      assert.equal(signer, task.poster); assert.equal(task.status, "submitted");
      const q = quoteUsdc("25");
      move("ESCROW", task.worker, BigInt(q.netBaseUnits));
      move("ESCROW", FEE_RECIPIENT, BigInt(q.feeBaseUnits));
      task.status = "accepted"; return { taskId, status: "accepted", ...q };
    },
    refundTask: async () => { throw new Error("not used in demo"); },
  };
}

const posterTools = createSicTools(clientFor(POSTER), { allowWrites: true, maxTaskUsdc: "25", posterAddress: POSTER });
const workerTools = createSicTools(clientFor(WORKER), { allowWrites: true });
const byName = (t, n) => t.find((x) => x.name === n);
const fmt = (b) => (Number(b) / 1e6).toFixed(6) + " USDC";

console.log("== SIC LangChain tools local demo (mock USDC, two signers) ==");
console.log("poster start:", fmt(balances.get(POSTER)), "| worker start:", fmt(balances.get(WORKER)));
console.log("quote 25 USDC:", JSON.stringify(quoteUsdc("25")));
console.log("post:", JSON.stringify(await byName(posterTools, "sic_post_task").invoke({ amountUsdc: "25", spec: "demo: summarize report", deadlineSeconds: 86400 })));
console.log("escrow after post:", fmt(balances.get("ESCROW")));
console.log("claim:", JSON.stringify(await byName(workerTools, "sic_claim_task").invoke({ taskId: 1 })));

// Negative test: poster (wrong signer) tries to submit
try {
  await byName(posterTools, "sic_submit_result").invoke({ taskId: 1, result: "forged" });
  console.log("negative wrong-submitter: UNEXPECTED PASS");
  process.exitCode = 1;
} catch (e) {
  console.log("negative wrong-submitter: correctly rejected:", e.message);
}

console.log("submit:", JSON.stringify(await byName(workerTools, "sic_submit_result").invoke({ taskId: 1, result: "summary done" })));
console.log("accept:", JSON.stringify(await byName(posterTools, "sic_accept_task").invoke({ taskId: 1 })));
console.log("poster end:", fmt(balances.get(POSTER)), "| worker end:", fmt(balances.get(WORKER)),
  "| fee recipient:", fmt(balances.get(FEE_RECIPIENT)), "| escrow end:", fmt(balances.get("ESCROW")));
assert.equal(balances.get(WORKER), 24_875_000n);
assert.equal(balances.get(FEE_RECIPIENT), 125_000n);
assert.equal(balances.get("ESCROW"), 0n);
console.log("ASSERTIONS PASS: worker +24.875000, fee +0.125000, escrow drained to 0");
