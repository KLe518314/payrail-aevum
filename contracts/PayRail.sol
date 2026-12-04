// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// @title PayRail — agent-ready stablecoin invoicing on QDay Aevum
/// @notice A merchant (or an agent acting for one) creates an invoice denominated
///         in tUSD8. Any payer settles it with one call. Payers can pre-authorise a
///         per-merchant spending cap so an autonomous agent can pay invoices up to
///         a limit — and revoke it instantly. Payees can also register a short
///         human-readable label for their address (an on-chain name-to-address
///         mapping, so a payer can confirm who they are paying before signing).
///         No admin, no fees, no custody: tUSD8 moves straight from payer to
///         payee, and every step emits an on-chain receipt for auditing.
/// @dev Built for the Aevum Builder Challenge #1 (DoraHacks). Testnet only.
/// @dev Payee labels are a plain mapping in this contract — a stand-in for
///      confirmation of payee while no identity registry is open to builders
///      in this challenge. They are not an identity-registry registration
///      and involve no post-quantum signatures.
contract PayRail is ReentrancyGuard {
    using SafeERC20 for IERC20;

    /// @notice The stablecoin used for settlement (tUSD8 on Aevum testnet).
    IERC20 public immutable token;

    enum Status {
        OPEN,
        PAID,
        CANCELLED
    }

    struct Invoice {
        uint256 id;
        address payee;
        address payer;
        uint256 amount; // tUSD8 base units (6 decimals)
        string memo;
        uint256 createdAt;
        uint256 expiresAt;
        uint256 paidAt;
        Status status;
    }

    struct SpendCap {
        uint256 cap; // max cumulative tUSD8 this payer allows this payee
        uint256 spent; // already spent under this cap
        uint256 expiresAt; // 0 = no expiry
        bool active;
    }

    uint256 public invoiceCount;

    mapping(uint256 => Invoice) private _invoices;
    // payer => payee => cap
    mapping(address => mapping(address => SpendCap)) public spendCaps;

    // Payee labels: a plain on-chain name-to-address mapping so a payer can
    // confirm who they are paying before signing. One label per address,
    // one address per label; only the address itself can set its label.
    // This is a stand-in for confirmation of payee — it is not an
    // identity-registry registration and involves no post-quantum signatures.
    mapping(string => address) private _labelToAddress;
    mapping(address => string) private _addressToLabel;
    uint256 public constant MAX_LABEL_LENGTH = 32;

    event InvoiceCreated(
        uint256 indexed id,
        address indexed payee,
        uint256 amount,
        string memo,
        uint256 expiresAt
    );
    event InvoicePaid(
        uint256 indexed id,
        address indexed payer,
        address indexed payee,
        uint256 amount,
        uint256 paidAt
    );
    event InvoiceCancelled(uint256 indexed id, address indexed payee);
    event SpendCapSet(
        address indexed payer,
        address indexed payee,
        uint256 cap,
        uint256 expiresAt
    );
    event SpendCapRevoked(address indexed payer, address indexed payee);
    event SpendCapUsed(
        address indexed payer,
        address indexed payee,
        uint256 amount,
        uint256 remaining
    );
    event PayeeLabelSet(address indexed payee, string label);

    error InvoiceNotOpen(uint256 id);
    error InvoiceExpired(uint256 id);
    error NotPayee(uint256 id);
    error ZeroAmount();
    error ZeroAddress();
    error CapExceeded(uint256 amount, uint256 remaining);
    error CapExpired(address payee);
    error LabelTaken(string label);
    error LabelTooLong(uint256 length);

    constructor(address token_) {
        if (token_ == address(0)) revert ZeroAddress();
        token = IERC20(token_);
    }

    /// @notice Create an invoice payable to `payee`. Anyone can create one —
    ///         typically the merchant, or an agent on the merchant's behalf.
    /// @param payee Who receives the tUSD8 when the invoice is paid.
    /// @param amount Amount in tUSD8 base units (6 decimals, e.g. 10 tUSD8 = 10_000_000).
    /// @param memo Human-readable description (e.g. "Invoice #1042 — API credits").
    /// @param expiresInSeconds How long the invoice stays payable (0 = 30 days).
    /// @return id The new invoice id.
    function createInvoice(
        address payee,
        uint256 amount,
        string calldata memo,
        uint256 expiresInSeconds
    ) external returns (uint256 id) {
        if (payee == address(0)) revert ZeroAddress();
        if (amount == 0) revert ZeroAmount();

        uint256 lifetime = expiresInSeconds == 0 ? 30 days : expiresInSeconds;
        id = ++invoiceCount;
        _invoices[id] = Invoice({
            id: id,
            payee: payee,
            payer: address(0),
            amount: amount,
            memo: memo,
            createdAt: block.timestamp,
            expiresAt: block.timestamp + lifetime,
            paidAt: 0,
            status: Status.OPEN
        });

        emit InvoiceCreated(id, payee, amount, memo, block.timestamp + lifetime);
    }

    /// @notice Set (or raise) a spending cap for one payee. An autonomous agent
    ///         can then pay that payee's invoices without a fresh approval each
    ///         time, but never beyond `cap` in total. Setting cap to 0 revokes.
    /// @param payee The merchant/agent the cap applies to.
    /// @param cap Maximum cumulative tUSD8 (base units) payable to `payee`.
    /// @param expiresInSeconds Cap lifetime (0 = no expiry).
    function setSpendCap(
        address payee,
        uint256 cap,
        uint256 expiresInSeconds
    ) external {
        if (payee == address(0)) revert ZeroAddress();
        SpendCap storage sc = spendCaps[msg.sender][payee];
        sc.cap = cap;
        sc.expiresAt = expiresInSeconds == 0 ? 0 : block.timestamp + expiresInSeconds;
        sc.active = cap > 0;
        if (cap == 0) {
            emit SpendCapRevoked(msg.sender, payee);
        } else {
            emit SpendCapSet(msg.sender, payee, cap, sc.expiresAt);
        }
    }

    /// @notice Instantly revoke a spending cap for one payee.
    function revokeSpendCap(address payee) external {
        SpendCap storage sc = spendCaps[msg.sender][payee];
        sc.active = false;
        sc.cap = 0;
        emit SpendCapRevoked(msg.sender, payee);
    }

    /// @notice Register (or change) a short human-readable label for your own
    ///         address, so payers can confirm who they are paying before
    ///         signing — confirmation of payee. Only your own label can be
    ///         set, so nobody can claim or spoof someone else's name. Labels
    ///         are unique: setting a label someone else holds reverts.
    ///         Setting an empty label clears your label. Max 32 bytes.
    /// @param label The label to register, e.g. "acme-shop".
    function setPayeeLabel(string calldata label) external {
        uint256 len = bytes(label).length;
        if (len > MAX_LABEL_LENGTH) revert LabelTooLong(len);

        // Free the caller's previous label, if any.
        string memory old = _addressToLabel[msg.sender];
        if (bytes(old).length != 0) {
            delete _labelToAddress[old];
        }

        if (len != 0) {
            address existing = _labelToAddress[label];
            if (existing != address(0) && existing != msg.sender) {
                revert LabelTaken(label);
            }
            _labelToAddress[label] = msg.sender;
        }

        _addressToLabel[msg.sender] = label;
        emit PayeeLabelSet(msg.sender, label);
    }

    /// @notice Resolve a payee label to its address (address(0) if unregistered).
    function resolvePayee(string calldata label) external view returns (address) {
        return _labelToAddress[label];
    }

    /// @notice The label registered for an address ("" if none).
    function labelOf(address payee) external view returns (string memory) {
        return _addressToLabel[payee];
    }

    /// @notice Pay an open invoice in full. Pulls `amount` tUSD8 from the
    ///         caller (who must have approved this contract) straight to the
    ///         payee, and records the receipt on-chain. If the payer set a
    ///         spending cap for this payee, the payment must fit inside it.
    function pay(uint256 id) external nonReentrant {
        Invoice storage inv = _invoices[id];
        if (inv.status != Status.OPEN) revert InvoiceNotOpen(id);
        if (block.timestamp > inv.expiresAt) revert InvoiceExpired(id);

        SpendCap storage sc = spendCaps[msg.sender][inv.payee];
        if (sc.active) {
            if (sc.expiresAt != 0 && block.timestamp > sc.expiresAt) {
                revert CapExpired(inv.payee);
            }
            uint256 remaining = sc.cap - sc.spent;
            if (inv.amount > remaining) {
                revert CapExceeded(inv.amount, remaining);
            }
            sc.spent += inv.amount;
            emit SpendCapUsed(msg.sender, inv.payee, inv.amount, remaining - inv.amount);
        }

        inv.status = Status.PAID;
        inv.payer = msg.sender;
        inv.paidAt = block.timestamp;

        token.safeTransferFrom(msg.sender, inv.payee, inv.amount);

        emit InvoicePaid(id, msg.sender, inv.payee, inv.amount, block.timestamp);
    }

    /// @notice The payee (merchant) can cancel an unpaid invoice, e.g. when an
    ///         order is voided. A paid invoice can never be cancelled.
    function cancelInvoice(uint256 id) external {
        Invoice storage inv = _invoices[id];
        if (inv.status != Status.OPEN) revert InvoiceNotOpen(id);
        if (msg.sender != inv.payee) revert NotPayee(id);
        inv.status = Status.CANCELLED;
        emit InvoiceCancelled(id, msg.sender);
    }

    /// @notice Read one invoice. `status` is OPEN even past expiry — call
    ///         `isExpired` to check liveness, or rely on `pay` reverting.
    function getInvoice(uint256 id) external view returns (Invoice memory) {
        return _invoices[id];
    }

    /// @notice True when an OPEN invoice is past its expiry.
    function isExpired(uint256 id) external view returns (bool) {
        Invoice storage inv = _invoices[id];
        return inv.status == Status.OPEN && block.timestamp > inv.expiresAt;
    }

    /// @notice Remaining allowance under a payer's cap for a payee (0 if none).
    function remainingCap(address payer, address payee) external view returns (uint256) {
        SpendCap storage sc = spendCaps[payer][payee];
        if (!sc.active) return 0;
        if (sc.cap <= sc.spent) return 0;
        return sc.cap - sc.spent;
    }
}
