# PayRail — agent-ready stablecoin invoicing on QDay Aevum

**Aevum Builder Challenge #1 (DoraHacks)** — a practical stablecoin payment flow on the
QDay Aevum testnet, settled in **tUSD8**. Testnet only; no real value anywhere.

## The problem

Stablecoin payments are still built for humans clicking "approve" every time. AI agents
that buy API credits, data, or compute on behalf of a user need something else: a payment
flow they can complete autonomously, inside a budget the user set, with a receipt the user
can audit — and a kill switch.

## What PayRail does

One contract, one flow:

1. **Merchant (or an agent for them) creates an invoice** — payee, amount in tUSD8,
   memo, expiry. On-chain, with an `InvoiceCreated` event.
2. **Payer pre-authorises a spending cap** for that merchant (optional, e.g. 50 tUSD8).
   The agent can then pay invoices up to the cap without a fresh approval each time —
   and the user can revoke the cap instantly.
3. **Payer settles with one call** — `pay(invoiceId)`. tUSD8 moves straight from payer
   to payee (no custody, no fees). The contract enforces the cap, expiry, and
   single-payment rules, and emits an `InvoicePaid` receipt.
4. **Merchant can cancel** an unpaid invoice; expired invoices can't be paid.

```
merchant ──createInvoice(payee, 25 tUSD8, "API credits", 7d)──▶ PayRail
payer    ──setSpendCap(merchant, 50 tUSD8)───────────────────▶ PayRail
payer    ──approve(PayRail, 25 tUSD8) ──pay(invoiceId)───────▶ PayRail ──▶ tUSD8 ──▶ merchant
                                                              └─▶ InvoicePaid event (receipt)
```

## Testnet deployment (QDay Aevum, chain 44005)

| Item | Value |
| --- | --- |
| RPC | https://rpc-test.qday.info |
| Explorer | https://explorer-test.qday.info |
| tUSD8 | `0x456569838f1d43009A91ebA4263147Afd7233483` (6 decimals) |
| Faucet | https://faucet.qday.info (tQDAY gas + tUSD8) |
| PayRail | [`0x9545490B2aa66fcb5449a96365D42e0b6774c417`](https://explorer-test.qday.info/address/0x9545490B2aa66fcb5449a96365D42e0b6774c417#code) (source verified, Solidity 0.8.20) |
| Deployment tx | [`0x413fb425677e0485ec02785af3c8be708d8d8b409e0261ab52505dd4356e91a4`](https://explorer-test.qday.info/tx/0x413fb425677e0485ec02785af3c8be708d8d8b409e0261ab52505dd4356e91a4) (2026-12-04; full record in [`deployments/aevum.json`](deployments/aevum.json)) |

## Payee labels (Confirmation of Payee)

A payee can register a short human-readable label for their own address with `setPayeeLabel("acme-shop")` (max 32 bytes); anyone can resolve it with `resolvePayee("acme-shop")` or look up an address's label with `labelOf(address)`. Only the address itself can set its own label, and labels are unique — so a payer can confirm who they are paying before signing, and nobody can claim or spoof someone else's name. Setting an empty label clears it. The demo registers the label `demo-merchant` on-chain before invoicing.

This is a plain on-chain name-to-address mapping in the PayRail contract — a stand-in for confirmation of payee while no identity registry is open to builders in this challenge. It is not an ERC-8004 registration, and it involves no post-quantum signatures.

## Post-quantum posture

PayRail settles on QDay Aevum. The chain's post-quantum account layer (ML-DSA-65, NIST FIPS 204) ships in Phase 2 — testnet 2027 Q2, mainnet 2027 Q4, per the QDay Wiki — so today (Phase 1) accounts on Aevum are ECDSA, and QDay's ERC-8004 identity registry is still in internal testing and not open to challenge builders (starter kit docs). PayRail therefore claims no PQC signatures and no ERC-8004 registration.

What it does instead: every invoice, spending cap, and payment receipt is enforced and recorded on-chain on Aevum, and the whole flow is keyed by address — payee, payer, cap, receipt. Nothing in the flow depends on the signature scheme, only on the address, so when PQ accounts ship, merchant and payer identities can move to ML-DSA-65 accounts without changing the invoice, cap, or receipt model.

## Run it

```bash
npm install
npx hardhat test            # 7 tests, local Hardhat network

# Deploy (needs a faucet-funded key in .deployer.json — testnet only, 0600)
node scripts/deploy.mjs     # writes deployments/aevum.json + ui/config.js
node scripts/demo.mjs       # full end-to-end flow on testnet, writes demo-log.txt
```

Serve the UI: `npx serve ui` (or any static server) → open `index.html`, connect
MetaMask, add the Aevum network when prompted. The UI reads its contract address from
`ui/config.js`.

### Getting test tokens

1. Create a fresh wallet (never reuse a mainnet key).
2. At https://faucet.qday.info claim tQDAY (gas) and tUSD8.
3. Put the key in `.deployer.json`: `{"address": "0x…", "privateKey": "0x…"}` — this
   file is git-ignored and must never be shared. It holds testnet tokens only.

## Repo layout

```
contracts/PayRail.sol        # the invoicing contract (OpenZeppelin ERC20 + ReentrancyGuard)
contracts/mocks/MockTUSD8.sol# 6-decimal tUSD8 mock for local tests
test/PayRail.test.js         # 7 tests: pay flow, caps, revoke, cancel, expiry
scripts/deploy.mjs           # deploy to Aevum testnet
scripts/demo.mjs             # end-to-end demo incl. the over-cap revert case
ui/index.html                # single-file dApp (MetaMask + ethers v6)
ui/config.js                 # generated: public contract addresses
deployments/aevum.json       # deployment record (generated)
```

## How it maps to the judging criteria

- **UX**: one-click pay, plain-language status, MetaMask network auto-add.
- **Demo**: `scripts/demo.mjs` reproduces the whole flow (incl. the cap-revert edge
  case) and prints explorer links for every transaction.
- **Docs**: this README, architecture above, and `demo-log.txt` from the demo run.
- **Innovation**: invoices + per-merchant spending caps = an agentic payment primitive,
  not another transfer wrapper.
- **Technical quality**: no admin/owner, no fees, checks-effects-interactions,
  `SafeERC20`, `ReentrancyGuard`, custom errors, full test coverage of the state machine.
- **Utility**: any merchant or agent that bills in stablecoins — API credits, data,
  compute, subscriptions.
- **Safety**: least-privilege caps, expiry on invoices and caps, instant revocation,
  every payment leaves an on-chain receipt.
- **Ecosystem**: MIT-licensed, one dependency-light contract others can fork or call.

## Roadmap (toward mainnet)

- Recurring invoices (pull payments under a cap) and partial payments.
- x402-style paywalled API demo using PayRail invoices.
- Stablecoin paymaster support once live on Aevum (pay gas in tUSD8).
- Multi-token support (WABEL and other Aevum ERC-20s).

## License

MIT.
