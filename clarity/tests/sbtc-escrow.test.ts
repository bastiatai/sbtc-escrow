import { describe, expect, it, beforeEach } from "vitest";
import { Cl } from "@stacks/transactions";

const accounts = simnet.getAccounts();
const deployer = accounts.get("deployer")!;
const alice = accounts.get("wallet_1")!;
const bob = accounts.get("wallet_2")!;

const SBTC_AMOUNT = 1_000_000; // 1 sBTC (8 decimals)
const DEADLINE_BLOCKS = 100;

describe("sBTC Escrow Contract", () => {
  beforeEach(() => {
    // Mint sBTC to Alice for testing
    simnet.callPublicFn(
      "mock-sbtc",
      "mint",
      [Cl.uint(SBTC_AMOUNT * 10), Cl.principal(alice)],
      deployer
    );
  });

  describe("create-escrow", () => {
    it("allows user to create escrow with sBTC", () => {
      const { result } = simnet.callPublicFn(
        "sbtc-escrow",
        "create-escrow",
        [
          Cl.principal(bob),
          Cl.uint(SBTC_AMOUNT),
          Cl.uint(DEADLINE_BLOCKS),
          
        ],
        alice
      );

      expect(result).toBeOk(Cl.uint(0)); // First escrow ID is 0

      // Verify escrow was created
      const escrow = simnet.callReadOnlyFn(
        "sbtc-escrow",
        "get-escrow",
        [Cl.uint(0)],
        alice
      );

      expect(escrow.result).toBeSome(
        Cl.tuple({
          initiator: Cl.principal(alice),
          counterparty: Cl.principal(bob),
          "sbtc-amount": Cl.uint(SBTC_AMOUNT),
          deadline: Cl.uint(simnet.blockHeight + DEADLINE_BLOCKS),
          status: Cl.uint(0), // STATUS_PENDING
          "created-at": Cl.uint(simnet.blockHeight),
        })
      );
    });

    it("transfers sBTC from initiator to contract", () => {
      const balanceBefore = simnet.callReadOnlyFn(
        "mock-sbtc",
        "get-balance",
        [Cl.principal(alice)],
        alice
      );

      simnet.callPublicFn(
        "sbtc-escrow",
        "create-escrow",
        [
          Cl.principal(bob),
          Cl.uint(SBTC_AMOUNT),
          Cl.uint(DEADLINE_BLOCKS),
          
        ],
        alice
      );

      const balanceAfter = simnet.callReadOnlyFn(
        "mock-sbtc",
        "get-balance",
        [Cl.principal(alice)],
        alice
      );

      // Alice's balance should decrease by SBTC_AMOUNT
      const beforeAmount = balanceBefore.result as any;
      const afterAmount = balanceAfter.result as any;

      expect(Number(afterAmount.value)).toBe(
        Number(beforeAmount.value) - SBTC_AMOUNT
      );
    });

    it("rejects escrow with deadline-blocks less than 10", () => {
      const { result } = simnet.callPublicFn(
        "sbtc-escrow",
        "create-escrow",
        [
          Cl.principal(bob),
          Cl.uint(SBTC_AMOUNT),
          Cl.uint(0), // deadline-blocks = 0, below minimum of 10
        ],
        alice
      );

      expect(result).toBeErr(Cl.uint(106)); // ERR_INVALID_DEADLINE
    });

    it("rejects escrow with sbtc-amount of zero", () => {
      const { result } = simnet.callPublicFn(
        "sbtc-escrow",
        "create-escrow",
        [
          Cl.principal(bob),
          Cl.uint(0), // sbtc-amount = 0, zero-value escrow not allowed
          Cl.uint(DEADLINE_BLOCKS),
        ],
        alice
      );

      expect(result).toBeErr(Cl.uint(107)); // ERR_INVALID_AMOUNT
    });

    it("succeeds with valid deadline and amount", () => {
      const { result } = simnet.callPublicFn(
        "sbtc-escrow",
        "create-escrow",
        [
          Cl.principal(bob),
          Cl.uint(SBTC_AMOUNT),
          Cl.uint(DEADLINE_BLOCKS), // valid: >= 10 blocks
        ],
        alice
      );

      expect(result).toBeOk(Cl.uint(0)); // First escrow ID is 0
    });

    it("increments escrow ID for each new escrow", () => {
      const { result: id1 } = simnet.callPublicFn(
        "sbtc-escrow",
        "create-escrow",
        [
          Cl.principal(bob),
          Cl.uint(SBTC_AMOUNT),
          Cl.uint(DEADLINE_BLOCKS),
          
        ],
        alice
      );

      const { result: id2 } = simnet.callPublicFn(
        "sbtc-escrow",
        "create-escrow",
        [
          Cl.principal(bob),
          Cl.uint(SBTC_AMOUNT),
          Cl.uint(DEADLINE_BLOCKS),
          
        ],
        alice
      );

      expect(id1).toBeOk(Cl.uint(0));
      expect(id2).toBeOk(Cl.uint(1));
    });
  });

  describe("complete-escrow", () => {
    beforeEach(() => {
      // Create an escrow
      simnet.callPublicFn(
        "sbtc-escrow",
        "create-escrow",
        [
          Cl.principal(bob),
          Cl.uint(SBTC_AMOUNT),
          Cl.uint(DEADLINE_BLOCKS),
          
        ],
        alice
      );
    });

    it("allows counterparty to claim escrow funds", () => {
      const bobBalanceBefore = simnet.callReadOnlyFn(
        "mock-sbtc",
        "get-balance",
        [Cl.principal(bob)],
        bob
      );

      const { result } = simnet.callPublicFn(
        "sbtc-escrow",
        "complete-escrow",
        [Cl.uint(0)],
        bob
      );

      expect(result).toBeOk(Cl.bool(true));

      const bobBalanceAfter = simnet.callReadOnlyFn(
        "mock-sbtc",
        "get-balance",
        [Cl.principal(bob)],
        bob
      );

      // Bob's balance should increase by SBTC_AMOUNT
      const beforeAmount = bobBalanceBefore.result as any;
      const afterAmount = bobBalanceAfter.result as any;

      expect(Number(afterAmount.value)).toBe(
        Number(beforeAmount.value) + SBTC_AMOUNT
      );
    });

    it("updates escrow status to COMPLETED", () => {
      simnet.callPublicFn(
        "sbtc-escrow",
        "complete-escrow",
        [Cl.uint(0)],
        bob
      );

      const escrow = simnet.callReadOnlyFn(
        "sbtc-escrow",
        "get-escrow",
        [Cl.uint(0)],
        bob
      );

      // Extract the tuple from the some wrapper
      expect(escrow.result).toBeSome(
        Cl.tuple({
          initiator: Cl.principal(alice),
          counterparty: Cl.principal(bob),
          "sbtc-amount": Cl.uint(SBTC_AMOUNT),
          deadline: Cl.uint(simnet.blockHeight + DEADLINE_BLOCKS - 1),
          status: Cl.uint(1), // STATUS_COMPLETED
          "created-at": Cl.uint(simnet.blockHeight - 1),
        })
      );
    });

    it("rejects completion by non-counterparty", () => {
      const { result } = simnet.callPublicFn(
        "sbtc-escrow",
        "complete-escrow",
        [Cl.uint(0)],
        alice // Alice is initiator, not counterparty
      );

      expect(result).toBeErr(Cl.uint(100)); // ERR_UNAUTHORIZED
    });

    it("rejects double completion", () => {
      // First completion
      simnet.callPublicFn(
        "sbtc-escrow",
        "complete-escrow",
        [Cl.uint(0)],
        bob
      );

      // Second completion attempt
      const { result } = simnet.callPublicFn(
        "sbtc-escrow",
        "complete-escrow",
        [Cl.uint(0)],
        bob
      );

      expect(result).toBeErr(Cl.uint(104)); // ERR_ALREADY_COMPLETED
    });
  });

  describe("cancel-expired-escrow", () => {
    beforeEach(() => {
      // Create an escrow
      simnet.callPublicFn(
        "sbtc-escrow",
        "create-escrow",
        [
          Cl.principal(bob),
          Cl.uint(SBTC_AMOUNT),
          Cl.uint(DEADLINE_BLOCKS),
          
        ],
        alice
      );
    });

    it("allows initiator to reclaim funds after deadline", () => {
      const aliceBalanceBefore = simnet.callReadOnlyFn(
        "mock-sbtc",
        "get-balance",
        [Cl.principal(alice)],
        alice
      );

      // Mine blocks past deadline
      simnet.mineEmptyBlocks(DEADLINE_BLOCKS + 1);

      const { result } = simnet.callPublicFn(
        "sbtc-escrow",
        "cancel-expired-escrow",
        [Cl.uint(0)],
        alice
      );

      expect(result).toBeOk(Cl.bool(true));

      const aliceBalanceAfter = simnet.callReadOnlyFn(
        "mock-sbtc",
        "get-balance",
        [Cl.principal(alice)],
        alice
      );

      // Alice's balance should be restored
      const beforeAmount = aliceBalanceBefore.result as any;
      const afterAmount = aliceBalanceAfter.result as any;

      expect(Number(afterAmount.value)).toBe(
        Number(beforeAmount.value) + SBTC_AMOUNT
      );
    });

    it("rejects cancellation before deadline", () => {
      const { result } = simnet.callPublicFn(
        "sbtc-escrow",
        "cancel-expired-escrow",
        [Cl.uint(0)],
        alice
      );

      expect(result).toBeErr(Cl.uint(103)); // ERR_NOT_EXPIRED
    });

    it("rejects cancellation by non-initiator", () => {
      simnet.mineEmptyBlocks(DEADLINE_BLOCKS + 1);

      const { result } = simnet.callPublicFn(
        "sbtc-escrow",
        "cancel-expired-escrow",
        [Cl.uint(0)],
        bob // Bob is counterparty, not initiator
      );

      expect(result).toBeErr(Cl.uint(100)); // ERR_UNAUTHORIZED
    });

    it("updates escrow status to CANCELLED", () => {
      simnet.mineEmptyBlocks(DEADLINE_BLOCKS + 1);

      simnet.callPublicFn(
        "sbtc-escrow",
        "cancel-expired-escrow",
        [Cl.uint(0)],
        alice
      );

      const escrow = simnet.callReadOnlyFn(
        "sbtc-escrow",
        "get-escrow",
        [Cl.uint(0)],
        alice
      );

      // Extract the tuple from the some wrapper
      // Escrow created at block 4, deadline = 4 + 100 = 104
      // After mining 101 blocks, current block = 105
      expect(escrow.result).toBeSome(
        Cl.tuple({
          initiator: Cl.principal(alice),
          counterparty: Cl.principal(bob),
          "sbtc-amount": Cl.uint(SBTC_AMOUNT),
          deadline: Cl.uint(104), // Created at 4, deadline-blocks 100
          status: Cl.uint(2), // STATUS_CANCELLED
          "created-at": Cl.uint(4),
        })
      );
    });
  });

  describe("mutual-cancel", () => {
    beforeEach(() => {
      // Create an escrow
      simnet.callPublicFn(
        "sbtc-escrow",
        "create-escrow",
        [
          Cl.principal(bob),
          Cl.uint(SBTC_AMOUNT),
          Cl.uint(DEADLINE_BLOCKS),
          
        ],
        alice
      );
    });

    it("allows initiator to cancel with mutual agreement", () => {
      const { result } = simnet.callPublicFn(
        "sbtc-escrow",
        "mutual-cancel",
        [Cl.uint(0)],
        alice
      );

      expect(result).toBeOk(Cl.bool(true));
    });

    it("allows counterparty to cancel with mutual agreement", () => {
      const { result } = simnet.callPublicFn(
        "sbtc-escrow",
        "mutual-cancel",
        [Cl.uint(0)],
        bob
      );

      expect(result).toBeOk(Cl.bool(true));
    });

    it("refunds sBTC to initiator on mutual cancel", () => {
      const aliceBalanceBefore = simnet.callReadOnlyFn(
        "mock-sbtc",
        "get-balance",
        [Cl.principal(alice)],
        alice
      );

      simnet.callPublicFn(
        "sbtc-escrow",
        "mutual-cancel",
        [Cl.uint(0)],
        bob
      );

      const aliceBalanceAfter = simnet.callReadOnlyFn(
        "mock-sbtc",
        "get-balance",
        [Cl.principal(alice)],
        alice
      );

      const beforeAmount = aliceBalanceBefore.result as any;
      const afterAmount = aliceBalanceAfter.result as any;

      expect(Number(afterAmount.value)).toBe(
        Number(beforeAmount.value) + SBTC_AMOUNT
      );
    });

    it("rejects cancellation by unauthorized user", () => {
      const charlie = accounts.get("wallet_3")!;

      const { result } = simnet.callPublicFn(
        "sbtc-escrow",
        "mutual-cancel",
        [Cl.uint(0)],
        charlie
      );

      expect(result).toBeErr(Cl.uint(100)); // ERR_UNAUTHORIZED
    });
  });

  describe("read-only functions", () => {
    beforeEach(() => {
      simnet.callPublicFn(
        "sbtc-escrow",
        "create-escrow",
        [
          Cl.principal(bob),
          Cl.uint(SBTC_AMOUNT),
          Cl.uint(DEADLINE_BLOCKS),
          
        ],
        alice
      );
    });

    it("is-expired returns false before deadline", () => {
      const { result } = simnet.callReadOnlyFn(
        "sbtc-escrow",
        "is-expired",
        [Cl.uint(0)],
        alice
      );

      expect(result).toBeOk(Cl.bool(false));
    });

    it("is-expired returns true after deadline", () => {
      simnet.mineEmptyBlocks(DEADLINE_BLOCKS + 1);

      const { result } = simnet.callReadOnlyFn(
        "sbtc-escrow",
        "is-expired",
        [Cl.uint(0)],
        alice
      );

      expect(result).toBeOk(Cl.bool(true));
    });

    it("blocks-until-deadline returns correct value", () => {
      const { result } = simnet.callReadOnlyFn(
        "sbtc-escrow",
        "blocks-until-deadline",
        [Cl.uint(0)],
        alice
      );

      expect(result).toBeOk(Cl.uint(DEADLINE_BLOCKS));
    });

    it("blocks-until-deadline returns 0 after expiry", () => {
      simnet.mineEmptyBlocks(DEADLINE_BLOCKS + 10);

      const { result } = simnet.callReadOnlyFn(
        "sbtc-escrow",
        "blocks-until-deadline",
        [Cl.uint(0)],
        alice
      );

      expect(result).toBeOk(Cl.uint(0));
    });

    it("get-status-string returns correct status", () => {
      const { result: pending } = simnet.callReadOnlyFn(
        "sbtc-escrow",
        "get-status-string",
        [Cl.uint(0)],
        alice
      );

      expect(pending).toStrictEqual(Cl.stringAscii("PENDING"));

      // Complete escrow
      simnet.callPublicFn(
        "sbtc-escrow",
        "complete-escrow",
        [Cl.uint(0)],
        bob
      );

      const { result: completed } = simnet.callReadOnlyFn(
        "sbtc-escrow",
        "get-status-string",
        [Cl.uint(1)],
        alice
      );

      expect(completed).toStrictEqual(Cl.stringAscii("COMPLETED"));
    });
  });
});
