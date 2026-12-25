// LangChain-shaped SIC escrow tools (structural: {name, description, invoke}).
// The SIC client is injected, so this package never handles private keys.
// Production wiring: pass the client returned by sic-escrow-mcp's
// createSicClient()/createSicReader(), adapting method names if the
// installed SDK version differs. Writes are dry-run by default.

export const FEE_BPS = 50n; // 0.50%, per SIC BOUNTY.md / README disclosures

export function parseUsdcToBaseUnits(value) {
  if (typeof value !== "string") throw new TypeError("amount must be a string");
  if (!/^(0|[1-9]\d*)(\.\d{1,6})?$/.test(value)) {
    throw new RangeError(`invalid USDC amount: ${value}`);
  }
  const [whole, frac = ""] = value.split(".");
  const units = BigInt(whole) * 1_000_000n + BigInt(frac.padEnd(6, "0"));
  if (units <= 0n) throw new RangeError("amount must be above zero");
  return units;
}

export function quoteUsdc(value) {
  const gross = parseUsdcToBaseUnits(value);
  const fee = (gross * FEE_BPS) / 10_000n;
  return { grossBaseUnits: gross.toString(), feeBaseUnits: fee.toString(),
           netBaseUnits: (gross - fee).toString() };
}

export function redactSecrets(text) {
  return String(text)
    .replace(/0x[0-9a-fA-F]{64}/g, "0x[redacted-64-hex]")
    .replace(/\b(sk|pk|api[_-]?key)[-_][A-Za-z0-9_-]{8,}\b/gi, "[redacted-key]");
}

export function createSicTools(client, options = {}) {
  const {
    allowWrites = false,
    mainnet = false,
    allowMainnet = false,
    maxTaskUsdc = "5",
    posterAddress = null,
  } = options;
  const maxUnits = parseUsdcToBaseUnits(maxTaskUsdc);

  async function call(method, args) {
    if (typeof client?.[method] !== "function") {
      throw new TypeError(`SIC client is missing method: ${method}`);
    }
    try { return await client[method](args); }
    catch (err) { throw new Error(redactSecrets(err?.message ?? err)); }
  }
  function gateWrite(amountUsdc) {
    if (!allowWrites) return { dryRun: true, sent: false,
      reason: "writes disabled; set allowWrites:true to enable" };
    if (mainnet && !allowMainnet) return { dryRun: true, sent: false,
      reason: "Base mainnet refused; set allowMainnet:true explicitly" };
    if (amountUsdc !== undefined &&
        parseUsdcToBaseUnits(amountUsdc) > maxUnits) {
      return { dryRun: true, sent: false,
        reason: `amount exceeds per-task cap of ${maxTaskUsdc} USDC` };
    }
    return null;
  }
  const tool = (name, description, invoke) => ({ name, description, invoke });

  return [
    tool("sic_quote", "Quote SIC fee/net for a USDC amount (string, <=6dp).",
      async ({ amountUsdc }) => quoteUsdc(amountUsdc)),
    tool("sic_list_tasks", "List SIC escrow tasks (read-only).",
      async (args = {}) => call("listTasks", args)),
    tool("sic_read_task", "Read one SIC escrow task by id (read-only).",
      async ({ taskId }) => call("readTask", { taskId })),
    tool("sic_post_task", "Post (optionally assign) a USDC escrow task. Dry-run unless writes enabled.",
      async ({ amountUsdc, spec, workerAddress = null, deadlineSeconds }) => {
        const blocked = gateWrite(amountUsdc);
        if (blocked) return { ...blocked, quote: quoteUsdc(amountUsdc) };
        if (workerAddress && posterAddress &&
            workerAddress.toLowerCase() === posterAddress.toLowerCase()) {
          throw new RangeError("poster cannot be its own worker");
        }
        return call(workerAddress ? "postAndAssign" : "postTask",
          { amountBaseUnits: parseUsdcToBaseUnits(amountUsdc).toString(),
            spec, workerAddress, deadlineSeconds });
      }),
    tool("sic_claim_task", "Claim an open SIC task. Dry-run unless writes enabled.",
      async ({ taskId }) => gateWrite() ?? call("claimTask", { taskId })),
    tool("sic_submit_result", "Submit a result for a claimed SIC task. Dry-run unless writes enabled.",
      async ({ taskId, result }) =>
        gateWrite() ?? call("submitResult", { taskId, result })),
    tool("sic_accept_task", "Accept a submitted SIC task, releasing USDC minus fee. Dry-run unless writes enabled.",
      async ({ taskId }) => gateWrite() ?? call("acceptTask", { taskId })),
    tool("sic_refund_task", "Refund an expired/unsubmitted SIC task. Dry-run unless writes enabled.",
      async ({ taskId }) => gateWrite() ?? call("refundTask", { taskId })),
  ];
}
