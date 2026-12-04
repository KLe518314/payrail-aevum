const { expect } = require("chai");
const { ethers } = require("hardhat");

const T = (n) => BigInt(n) * 10n ** 6n; // tUSD8 has 6 decimals
const DAY = 24 * 60 * 60;

describe("PayRail", function () {
  let token, rail, merchant, payer, other;

  beforeEach(async function () {
    [merchant, payer, other] = await ethers.getSigners();
    const Mock = await ethers.getContractFactory("MockTUSD8");
    token = await Mock.deploy();
    const Rail = await ethers.getContractFactory("PayRail");
    rail = await Rail.deploy(await token.getAddress());
    await token.mint(payer.address, T(1000));
    await token.connect(payer).approve(await rail.getAddress(), T(1000));
  });

  it("creates an invoice with the right fields and event", async function () {
    await expect(
      rail.connect(merchant).createInvoice(merchant.address, T(25), "Invoice #1 — API credits", 7 * DAY)
    )
      .to.emit(rail, "InvoiceCreated")
      .withArgs(1, merchant.address, T(25), "Invoice #1 — API credits", (await ethers.provider.getBlock("latest")).timestamp + 7 * DAY + 1);
    const inv = await rail.getInvoice(1);
    expect(inv.payee).to.equal(merchant.address);
    expect(inv.amount).to.equal(T(25));
    expect(inv.status).to.equal(0); // OPEN
  });

  it("pays an invoice end to end: payer -> payee, receipt recorded", async function () {
    await rail.connect(merchant).createInvoice(merchant.address, T(25), "Order #42", DAY);
    await expect(rail.connect(payer).pay(1))
      .to.emit(rail, "InvoicePaid")
      .withArgs(1, payer.address, merchant.address, T(25), (await ethers.provider.getBlock("latest")).timestamp + 1);
    expect(await token.balanceOf(merchant.address)).to.equal(T(25));
    expect(await token.balanceOf(payer.address)).to.equal(T(975));
    const inv = await rail.getInvoice(1);
    expect(inv.status).to.equal(1); // PAID
    expect(inv.payer).to.equal(payer.address);
  });

  it("rejects double payment and payment of a cancelled invoice", async function () {
    await rail.connect(merchant).createInvoice(merchant.address, T(10), "x", DAY);
    await rail.connect(payer).pay(1);
    await expect(rail.connect(payer).pay(1)).to.be.revertedWithCustomError(rail, "InvoiceNotOpen");
    await rail.connect(merchant).createInvoice(merchant.address, T(10), "y", DAY);
    await rail.connect(merchant).cancelInvoice(2);
    await expect(rail.connect(payer).pay(2)).to.be.revertedWithCustomError(rail, "InvoiceNotOpen");
  });

  it("only the payee can cancel, and only while open", async function () {
    await rail.connect(merchant).createInvoice(merchant.address, T(10), "x", DAY);
    await expect(rail.connect(payer).cancelInvoice(1)).to.be.revertedWithCustomError(rail, "NotPayee");
    await expect(rail.connect(merchant).cancelInvoice(1)).to.emit(rail, "InvoiceCancelled");
  });

  it("enforces a spending cap across invoices, then revokes", async function () {
    await rail.connect(payer).setSpendCap(merchant.address, T(30), 0);
    await rail.connect(merchant).createInvoice(merchant.address, T(25), "a", DAY);
    await rail.connect(payer).pay(1);
    expect(await rail.remainingCap(payer.address, merchant.address)).to.equal(T(5));
    await rail.connect(merchant).createInvoice(merchant.address, T(10), "b", DAY);
    await expect(rail.connect(payer).pay(2))
      .to.be.revertedWithCustomError(rail, "CapExceeded")
      .withArgs(T(10), T(5));
    // raise the cap and the payment goes through
    await rail.connect(payer).setSpendCap(merchant.address, T(50), 0);
    await rail.connect(payer).pay(2);
    expect(await rail.remainingCap(payer.address, merchant.address)).to.equal(T(15));
    // revoke: no further capped payments
    await rail.connect(payer).revokeSpendCap(merchant.address);
    expect(await rail.remainingCap(payer.address, merchant.address)).to.equal(0);
    await rail.connect(merchant).createInvoice(merchant.address, T(5), "c", DAY);
    await rail.connect(payer).pay(3); // no active cap -> plain approval path
  });

  it("expires invoices and caps", async function () {
    await rail.connect(merchant).createInvoice(merchant.address, T(10), "x", 60);
    await ethers.provider.send("evm_increaseTime", [61]);
    await ethers.provider.send("evm_mine");
    expect(await rail.isExpired(1)).to.equal(true);
    await expect(rail.connect(payer).pay(1)).to.be.revertedWithCustomError(rail, "InvoiceExpired");
  });

  it("defaults to a 30-day lifetime when expiresIn is 0", async function () {
    await rail.connect(merchant).createInvoice(merchant.address, T(10), "x", 0);
    const inv = await rail.getInvoice(1);
    expect(inv.expiresAt - inv.createdAt).to.equal(30 * DAY);
  });
});

describe("PayRail payee labels", function () {
  let rail, merchant, payer, other;

  beforeEach(async function () {
    [merchant, payer, other] = await ethers.getSigners();
    const Mock = await ethers.getContractFactory("MockTUSD8");
    const token = await Mock.deploy();
    const Rail = await ethers.getContractFactory("PayRail");
    rail = await Rail.deploy(await token.getAddress());
  });

  it("registers a label and resolves it in both directions, with an event", async function () {
    await expect(rail.connect(merchant).setPayeeLabel("acme-shop"))
      .to.emit(rail, "PayeeLabelSet")
      .withArgs(merchant.address, "acme-shop");
    expect(await rail.resolvePayee("acme-shop")).to.equal(merchant.address);
    expect(await rail.labelOf(merchant.address)).to.equal("acme-shop");
    expect(await rail.resolvePayee("nobody")).to.equal(ethers.ZeroAddress);
    expect(await rail.labelOf(other.address)).to.equal("");
  });

  it("only the address itself can set its own label", async function () {
    await rail.connect(merchant).setPayeeLabel("acme-shop");
    // `other` setting a label only affects `other`, never the merchant.
    await rail.connect(other).setPayeeLabel("other-shop");
    expect(await rail.labelOf(merchant.address)).to.equal("acme-shop");
    expect(await rail.labelOf(other.address)).to.equal("other-shop");
    expect(await rail.resolvePayee("acme-shop")).to.equal(merchant.address);
  });

  it("rejects a label someone else already holds", async function () {
    await rail.connect(merchant).setPayeeLabel("acme-shop");
    await expect(rail.connect(other).setPayeeLabel("acme-shop"))
      .to.be.revertedWithCustomError(rail, "LabelTaken")
      .withArgs("acme-shop");
  });

  it("replacing your own label frees the old one", async function () {
    await rail.connect(merchant).setPayeeLabel("acme-shop");
    await rail.connect(merchant).setPayeeLabel("acme-v2");
    expect(await rail.resolvePayee("acme-shop")).to.equal(ethers.ZeroAddress);
    expect(await rail.resolvePayee("acme-v2")).to.equal(merchant.address);
    expect(await rail.labelOf(merchant.address)).to.equal("acme-v2");
    // the freed label can now be claimed by someone else
    await rail.connect(other).setPayeeLabel("acme-shop");
    expect(await rail.resolvePayee("acme-shop")).to.equal(other.address);
  });

  it("an empty label clears your registration", async function () {
    await rail.connect(merchant).setPayeeLabel("acme-shop");
    await expect(rail.connect(merchant).setPayeeLabel(""))
      .to.emit(rail, "PayeeLabelSet")
      .withArgs(merchant.address, "");
    expect(await rail.resolvePayee("acme-shop")).to.equal(ethers.ZeroAddress);
    expect(await rail.labelOf(merchant.address)).to.equal("");
  });

  it("rejects labels longer than 32 bytes", async function () {
    const long = "a".repeat(33);
    await expect(rail.connect(merchant).setPayeeLabel(long))
      .to.be.revertedWithCustomError(rail, "LabelTooLong")
      .withArgs(33);
    // exactly 32 bytes is fine
    await rail.connect(merchant).setPayeeLabel("a".repeat(32));
    expect(await rail.labelOf(merchant.address)).to.equal("a".repeat(32));
  });
});
