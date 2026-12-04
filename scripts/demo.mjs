// End-to-end demo of PayRail on QDay Aevum testnet.
// Usage: node scripts/demo.mjs
// Needs deployments/aevum.json (from deploy) and a faucet-funded deployer:
//   - tQDAY for gas, and tUSD8 to fund the demo payer.
// Flow: merchant registers a payee label -> payer confirms the label resolves
// to the merchant -> payer sets a 0.15 tUSD8 spend cap for the merchant ->
// merchant invoices 0.05 tUSD8 -> payer approves + pays -> receipt on-chain.
// Then a second 0.12 tUSD8 invoice is shown to exceed the remaining cap
// (reverts as designed).
// (Scaled to the 0.2 tUSD8 left in the deployer; amounts are arbitrary.)
import { ethers } from "ethers";
import fs from "fs";

const RPC = "https://rpc-test.qday.info";
const EXPLORER = "https://explorer-test.qday.info";
const T = (n) => BigInt(Math.round(n * 1e6));

const dep = JSON.parse(fs.readFileSync("deployments/aevum.json", "utf8"));
const artifact = JSON.parse(fs.readFileSync("artifacts/contracts/PayRail.sol/PayRail.json", "utf8"));
const { privateKey: deployerKey, address: deployerAddr } = JSON.parse(
  fs.readFileSync(".deployer.json", "utf8")
);

const provider = new ethers.JsonRpcProvider(RPC);
const deployer = new ethers.Wallet(deployerKey, provider);
const rail = new ethers.Contract(dep.payRail, artifact.abi, provider);
const tusd8 = new ethers.Contract(
  dep.token.address,
  [
    "function balanceOf(address) view returns (uint256)",
    "function transfer(address,uint256) returns (bool)",
    "function approve(address,uint256) returns (bool)",
  ],
  provider
);

const log = [];
const say = (s) => {
  console.log(s);
  log.push(s);
};
const txLink = (h) => `${EXPLORER}/tx/${h}`;

// Ephemeral demo wallets (fresh, testnet only)
const merchant = ethers.Wallet.createRandom().connect(provider);
const payer = ethers.Wallet.createRandom().connect(provider);
say(`merchant: ${merchant.address}`);
say(`payer:    ${payer.address}`);

// 1. Fund both with a little gas, payer with 0.2 tUSD8 (from the deployer)
const deployerTusd8 = await tusd8.balanceOf(deployerAddr);
say(`deployer tUSD8: ${ethers.formatUnits(deployerTusd8, 6)}`);
if (deployerTusd8 < T(0.2)) {
  say("STOP: deployer needs >= 0.2 tUSD8. Claim tUSD8 at https://faucet.qday.info first.");
  process.exit(1);
}
for (const w of [merchant, payer]) {
  const tx = await deployer.sendTransaction({ to: w.address, value: ethers.parseEther("0.01") });
  await tx.wait();
}
let tx = await tusd8.connect(deployer).transfer(payer.address, T(0.2));
await tx.wait();
say(`payer funded with 0.2 tUSD8 (tx ${tx.hash})`);

// 1b. Merchant registers a payee label; payer confirms it resolves to the merchant
const LABEL = "demo-merchant";
tx = await rail.connect(merchant).setPayeeLabel(LABEL);
await tx.wait();
say(`payee label registered: "${LABEL}" -> ${merchant.address} (tx ${tx.hash})`);
const resolved = await rail.resolvePayee(LABEL);
say(`  resolvePayee("${LABEL}") = ${resolved}`);
if (resolved.toLowerCase() !== merchant.address.toLowerCase()) {
  say("ERROR: label did not resolve to the merchant");
  process.exit(1);
}
say(`  labelOf(merchant) = "${await rail.labelOf(merchant.address)}"`);

// 2. Payer sets a 0.15 tUSD8 spend cap for this merchant (agent control)
tx = await rail.connect(payer).setSpendCap(merchant.address, T(0.15), 0);
await tx.wait();
say(`spend cap set: payer allows merchant up to 0.15 tUSD8 (tx ${tx.hash})`);

// 3. Merchant creates a 0.05 tUSD8 invoice
tx = await rail.connect(merchant).createInvoice(merchant.address, T(0.05), "Demo invoice — API credits", 7 * 24 * 3600);
const rc = await tx.wait();
const created = rc.logs.map((l) => { try { return rail.interface.parseLog(l); } catch { return null; } }).find((e) => e && e.name === "InvoiceCreated");
const invoiceId = created.args.id;
say(`invoice #${invoiceId} created: 0.05 tUSD8, memo "Demo invoice — API credits" (tx ${tx.hash})`);

// 4. Payer approves PayRail and pays
tx = await tusd8.connect(payer).approve(dep.payRail, T(0.2));
await tx.wait();
tx = await rail.connect(payer).pay(invoiceId);
const paidRc = await tx.wait();
const paidTxHash = tx.hash;
say(`invoice #${invoiceId} PAID (tx ${paidTxHash})`);
say(`  explorer: ${txLink(paidTxHash)}`);

const inv = await rail.getInvoice(invoiceId);
say(`  receipt: id=${inv.id} payer=${inv.payer} payee=${inv.payee} amount=${ethers.formatUnits(inv.amount, 6)} tUSD8 paidAt=${new Date(Number(inv.paidAt) * 1000).toISOString()}`);
say(`  merchant tUSD8 now: ${ethers.formatUnits(await tusd8.balanceOf(merchant.address), 6)}`);
say(`  payer remaining cap: ${ethers.formatUnits(await rail.remainingCap(payer.address, merchant.address), 6)} tUSD8`);

// 5. Edge case: a 0.12 tUSD8 invoice exceeds the remaining 0.10 tUSD8 cap -> reverts
tx = await rail.connect(merchant).createInvoice(merchant.address, T(0.12), "Second invoice — over cap", 7 * 24 * 3600);
await tx.wait();
const id2 = await rail.invoiceCount();
try {
  await rail.connect(payer).pay.staticCall(id2);
  say("ERROR: over-cap payment unexpectedly succeeded");
} catch (e) {
  say(`over-cap payment correctly reverted (${(e.reason || e.message || "").slice(0, 80)})`);
}

// 6. Merchant cancels the unpaid invoice
tx = await rail.connect(merchant).cancelInvoice(id2);
await tx.wait();
say(`invoice #${id2} cancelled by merchant (tx ${tx.hash})`);

fs.writeFileSync("demo-log.txt", log.join("\n") + "\n");
fs.writeFileSync(
  "demo-output.json",
  JSON.stringify(
    {
      payRail: dep.payRail,
      merchant: merchant.address,
      payer: payer.address,
      label: LABEL,
      labelResolved: resolved,
      invoiceId: Number(invoiceId),
      paidTx: paidTxHash,
      explorerTx: txLink(paidTxHash),
    },
    null,
    2
  )
);
say("demo complete. See demo-log.txt and demo-output.json");
