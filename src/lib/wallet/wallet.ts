import { Prisma, type PayoutMethod, type WalletTxType } from "@prisma/client";
import {
  lockOrCreateWallet,
  prisma,
  withTx,
  type TxClient,
} from "@/lib/db/prisma";
import { isValidEntityId, newEntityId } from "@/lib/db/ids";
import { fromMinor, fromOptionalMinor, toMinor } from "@/lib/db/money";
import {
  isPrismaUniqueViolation,
  mapWalletToDto,
  mapWithdrawalRequestToDto,
} from "@/lib/repositories/ledger.repo";
import { createNotification } from "@/lib/notifications/createNotification";
import { getAdminSettings } from "@/lib/cancellationPolicy";
import {
  applyEarningWithDebt,
  computeWithdrawable,
} from "@/lib/walletPenalty";

const MAX_WALLET_AMOUNT_EGP = 1_000_000_000;

function entityId(value: string, field: string): string {
  if (typeof value !== "string" || !isValidEntityId(value)) {
    throw new TypeError(`Invalid ${field}`);
  }
  return value;
}

function amount(value: number): number {
  if (
    !Number.isSafeInteger(value) ||
    value <= 0 ||
    value > MAX_WALLET_AMOUNT_EGP
  ) {
    throw new RangeError("Wallet amount must be a positive whole EGP value.");
  }
  return value;
}

function reservationAmount(value: number): number {
  const piasters = Math.round(value * 100);
  if (
    !Number.isFinite(value) ||
    !Number.isSafeInteger(piasters) ||
    piasters <= 0 ||
    piasters > MAX_WALLET_AMOUNT_EGP * 100 ||
    Math.abs(value * 100 - piasters) > 1e-7
  ) {
    throw new RangeError(
      "Wallet reservation must be a positive amount with at most two decimals.",
    );
  }
  return piasters / 100;
}

function description(value: string): string {
  if (typeof value !== "string") throw new TypeError("Invalid description");
  const normalized = value.normalize("NFKC").trim();
  if (
    !normalized ||
    normalized.length > 300 ||
    /[\u0000-\u001F\u007F<>]/.test(normalized)
  ) {
    throw new TypeError("Invalid description");
  }
  return normalized;
}

function resolveTxClient(candidate: unknown): TxClient | null {
  if (
    candidate &&
    typeof candidate === "object" &&
    "$queryRaw" in candidate &&
    "walletTransaction" in candidate
  ) {
    return candidate as TxClient;
  }
  return null;
}

/** Ensure a wallet row exists for the user and return its DTO. */
export async function getOrCreateWallet(userId: string) {
  const uid = entityId(userId, "userId");
  const existing = await prisma.wallet.findUnique({ where: { userId: uid } });
  if (existing) return mapWalletToDto(existing);

  const created = await prisma.wallet.upsert({
    where: { userId: uid },
    create: { id: newEntityId(), userId: uid },
    update: {},
  });
  return mapWalletToDto(created);
}

/**
 * Credit funds to a wallet atomically and write a completed ledger entry.
 * Used when a top-up, refund, or compensation is confirmed.
 */
export async function creditWallet(
  userId: string,
  amountEgp: number,
  opts: {
    description: string;
    transactionId?: string;
    type?: "topup" | "refund" | "compensation";
    paymentId?: string;
    bookingId?: string;
    tripId?: string;
  } = {
    description: "Wallet top-up",
  },
): Promise<number> {
  const uid = entityId(userId, "userId");
  const safeAmount = amount(amountEgp);
  const amountMinor = toMinor(safeAmount);
  const safeDescription = description(opts.description);
  const paymentId = opts.paymentId
    ? entityId(opts.paymentId, "paymentId")
    : null;
  const bookingId = opts.bookingId
    ? entityId(opts.bookingId, "bookingId")
    : null;
  const tripId = opts.tripId ? entityId(opts.tripId, "tripId") : null;
  const transactionId = opts.transactionId
    ? entityId(opts.transactionId, "transactionId")
    : null;

  return withTx(async (tx) => {
    if (transactionId) {
      const claimed = await tx.walletTransaction.updateMany({
        where: {
          id: transactionId,
          userId: uid,
          type: "topup",
          status: "pending",
          amountMinor,
        },
        data: { status: "completed" },
      });

      if (claimed.count !== 1) {
        const existing = await tx.walletTransaction.findFirst({
          where: {
            id: transactionId,
            userId: uid,
            type: "topup",
            status: "completed",
            amountMinor,
          },
          select: { balanceAfterMinor: true },
        });
        if (existing?.balanceAfterMinor == null) {
          throw new Error("Top-up ledger entry not available for settlement");
        }
        return fromMinor(existing.balanceAfterMinor);
      }
    }

    const locked = await lockOrCreateWallet(tx, uid);
    const nextBalanceMinor = locked.balance_minor + amountMinor;
    await tx.wallet.update({
      where: { userId: uid },
      data: {
        balanceMinor: nextBalanceMinor,
        totalCreditedMinor: locked.total_credited_minor + amountMinor,
        lastTransactionAt: new Date(),
      },
    });

    if (transactionId) {
      const updatedLedger = await tx.walletTransaction.updateMany({
        where: {
          id: transactionId,
          userId: uid,
          type: "topup",
          status: "completed",
          balanceAfterMinor: null,
        },
        data: { balanceAfterMinor: nextBalanceMinor },
      });
      if (updatedLedger.count !== 1) {
        throw new Error("Top-up ledger entry not found");
      }
    } else {
      await tx.walletTransaction.create({
        data: {
          id: newEntityId(),
          userId: uid,
          type: (opts.type ?? "topup") as WalletTxType,
          amountMinor,
          status: "completed",
          description: safeDescription,
          balanceAfterMinor: nextBalanceMinor,
          paymentId,
          bookingId,
          tripId,
        },
      });
    }

    return fromMinor(nextBalanceMinor);
  });
}

/**
 * Debit funds from a wallet atomically with row-level FOR UPDATE lock.
 * Returns the new balance, or null when insufficient or frozen.
 */
export async function debitWallet(
  userId: string,
  amountEgp: number,
  opts: { description: string; bookingId?: string },
): Promise<number | null> {
  const uid = entityId(userId, "userId");
  const safeAmount = amount(amountEgp);
  const amountMinor = toMinor(safeAmount);
  const safeDescription = description(opts.description);
  const bookingId = opts.bookingId
    ? entityId(opts.bookingId, "bookingId")
    : null;

  return withTx(async (tx) => {
    const locked = await lockOrCreateWallet(tx, uid);
    if (locked.status !== "active" || locked.balance_minor < amountMinor) {
      return null;
    }

    const nextBalanceMinor = locked.balance_minor - amountMinor;
    await tx.wallet.update({
      where: { userId: uid },
      data: {
        balanceMinor: nextBalanceMinor,
        totalDebitedMinor: locked.total_debited_minor + amountMinor,
        lastTransactionAt: new Date(),
      },
    });

    await tx.walletTransaction.create({
      data: {
        id: newEntityId(),
        userId: uid,
        type: "payment",
        amountMinor,
        status: "completed",
        description: safeDescription,
        balanceAfterMinor: nextBalanceMinor,
        bookingId,
      },
    });

    return fromMinor(nextBalanceMinor);
  });
}

/**
 * Credit a driver after a completed trip. Idempotent via partial unique index
 * `wallet_tx_unique_trip_earning_idx` on `(user_id, type, trip_id)`.
 */
export async function creditDriverEarning(
  userId: string,
  amountEgp: number,
  opts: { description: string; tripId: string },
): Promise<number | null> {
  const uid = entityId(userId, "userId");
  const tid = entityId(opts.tripId, "tripId");
  const earningMinor = toMinor(amountEgp);
  if (earningMinor <= BigInt(0)) return null;

  try {
    return await withTx(async (tx) => {
      const ledger = await tx.walletTransaction.create({
        data: {
          id: newEntityId(),
          userId: uid,
          type: "earning",
          amountMinor: earningMinor,
          status: "pending",
          description: opts.description,
          tripId: tid,
        },
      });

      const locked = await lockOrCreateWallet(tx, uid);
      const application = applyEarningWithDebt({
        balanceEgp: fromMinor(locked.balance_minor),
        owedEgp: fromMinor(locked.owed_minor),
        earningEgp: amountEgp,
      });

      const nextBalanceMinor = toMinor(application.newBalanceEgp);
      const nextOwedMinor = toMinor(application.newOwedEgp);
      const repaidMinor = toMinor(application.repaidEgp);

      await tx.wallet.update({
        where: { userId: uid },
        data: {
          balanceMinor: nextBalanceMinor,
          owedMinor: nextOwedMinor,
          totalCreditedMinor: locked.total_credited_minor + earningMinor,
          totalDebitedMinor: locked.total_debited_minor + repaidMinor,
          lastTransactionAt: new Date(),
        },
      });

      const settled = await tx.walletTransaction.updateMany({
        where: { id: ledger.id, status: "pending" },
        data: {
          status: "completed",
          balanceAfterMinor: nextBalanceMinor,
        },
      });
      if (settled.count !== 1) {
        throw new Error("Earning ledger claim failed");
      }

      if (repaidMinor > BigInt(0)) {
        await tx.walletTransaction.create({
          data: {
            id: newEntityId(),
            userId: uid,
            type: "debt_repayment",
            amountMinor: repaidMinor,
            status: "completed",
            description: "Driver earnings applied to outstanding debt",
            balanceAfterMinor: nextBalanceMinor,
            tripId: tid,
          },
        });
        await tx.auditLog.create({
          data: {
            id: newEntityId(),
            tripId: tid,
            userId: uid,
            driverId: uid,
            status: "completed",
            action: "driver_earning_debt_repaid",
            description: "Driver earnings applied to outstanding debt.",
            actorType: "system",
            metadata: {
              earningEgp: amountEgp,
              repaidEgp: application.repaidEgp,
              creditedEgp: amountEgp - application.repaidEgp,
            },
          },
        });
      }

      return application.newBalanceEgp;
    });
  } catch (error) {
    if (isPrismaUniqueViolation(error)) {
      const existing = await prisma.walletTransaction.findFirst({
        where: {
          userId: uid,
          type: "earning",
          tripId: tid,
          status: "completed",
        },
        select: { balanceAfterMinor: true },
      });
      return fromOptionalMinor(existing?.balanceAfterMinor) ?? null;
    }
    throw error;
  }
}

/** Reserve funds for a driver withdrawal (pending until Kashier confirms). */
export async function reserveWithdrawal(
  userId: string,
  amountEgp: number,
  opts: {
    description: string;
    payoutMethod: "mobile_wallet" | "bank";
    payoutDestination: string;
  },
): Promise<{ transactionId: string; balanceAfterEgp: number } | null> {
  const uid = entityId(userId, "userId");
  const safeAmount = amount(amountEgp);
  const amountMinor = toMinor(safeAmount);
  const safeDescription = description(opts.description);
  const safeDestination = description(opts.payoutDestination);

  return withTx(async (tx) => {
    const locked = await lockOrCreateWallet(tx, uid);
    if (locked.status !== "active" || locked.balance_minor < amountMinor) {
      return null;
    }

    const nextBalanceMinor = locked.balance_minor - amountMinor;
    await tx.wallet.update({
      where: { userId: uid },
      data: {
        balanceMinor: nextBalanceMinor,
        totalDebitedMinor: locked.total_debited_minor + amountMinor,
        lastTransactionAt: new Date(),
      },
    });

    const ledger = await tx.walletTransaction.create({
      data: {
        id: newEntityId(),
        userId: uid,
        type: "withdrawal",
        amountMinor,
        status: "pending",
        description: safeDescription,
        balanceAfterMinor: nextBalanceMinor,
        payoutMethod: opts.payoutMethod as PayoutMethod,
        payoutDestination: safeDestination,
      },
    });

    return {
      transactionId: ledger.id,
      balanceAfterEgp: fromMinor(nextBalanceMinor),
    };
  });
}

export async function completeWithdrawal(
  transactionId: string,
  kashierPayoutId?: string,
): Promise<boolean> {
  const txId = entityId(transactionId, "transactionId");
  if (
    kashierPayoutId !== undefined &&
    (typeof kashierPayoutId !== "string" ||
      !kashierPayoutId.trim() ||
      kashierPayoutId.length > 200)
  ) {
    throw new TypeError("Invalid Kashier payout id");
  }

  const updated = await prisma.walletTransaction.updateMany({
    where: { id: txId, type: "withdrawal", status: "pending" },
    data: {
      status: "completed",
      ...(kashierPayoutId ? { kashierPayoutId } : {}),
    },
  });
  return updated.count === 1;
}

export async function refundWithdrawal(
  transactionId: string,
): Promise<boolean> {
  const txId = entityId(transactionId, "transactionId");

  return withTx(async (tx) => {
    const row = await tx.walletTransaction.findFirst({
      where: { id: txId, type: "withdrawal", status: "pending" },
    });
    if (!row) return false;

    const claimed = await tx.walletTransaction.updateMany({
      where: { id: txId, type: "withdrawal", status: "pending" },
      data: { status: "failed" },
    });
    if (claimed.count !== 1) return false;

    const locked = await lockOrCreateWallet(tx, row.userId);
    const nextBalanceMinor = locked.balance_minor + row.amountMinor;
    const nextDebitedMinor =
      locked.total_debited_minor >= row.amountMinor
        ? locked.total_debited_minor - row.amountMinor
        : BigInt(0);

    await tx.wallet.update({
      where: { userId: row.userId },
      data: {
        balanceMinor: nextBalanceMinor,
        totalDebitedMinor: nextDebitedMinor,
        lastTransactionAt: new Date(),
      },
    });

    await tx.walletTransaction.updateMany({
      where: { id: txId, status: "failed" },
      data: { balanceAfterMinor: nextBalanceMinor },
    });
    return true;
  });
}

/**
 * Reserve wallet funds for an in-flight mixed payment. Atomic under FOR UPDATE.
 */
export async function reserveWallet(
  userId: string,
  amountEgp: number,
  opts: { description: string; paymentId: string; bookingId?: string },
): Promise<{ transactionId: string; availableEgp: number } | null> {
  const uid = entityId(userId, "userId");
  const safeAmount = reservationAmount(amountEgp);
  const amountMinor = toMinor(safeAmount);
  const safeDescription = description(opts.description);
  const paymentId = entityId(opts.paymentId, "paymentId");
  const bookingId = opts.bookingId
    ? entityId(opts.bookingId, "bookingId")
    : null;

  return withTx(async (tx) => {
    const locked = await lockOrCreateWallet(tx, uid);
    const availableMinor = locked.balance_minor - locked.reserved_minor;
    if (locked.status !== "active" || availableMinor < amountMinor) {
      return null;
    }

    const nextReservedMinor = locked.reserved_minor + amountMinor;
    await tx.wallet.update({
      where: { userId: uid },
      data: {
        reservedMinor: nextReservedMinor,
        lastTransactionAt: new Date(),
      },
    });

    const ledger = await tx.walletTransaction.create({
      data: {
        id: newEntityId(),
        userId: uid,
        type: "payment_reserved",
        amountMinor,
        status: "pending",
        description: safeDescription,
        balanceAfterMinor: locked.balance_minor,
        paymentId,
        bookingId,
      },
    });

    return {
      transactionId: ledger.id,
      availableEgp: fromMinor(locked.balance_minor - nextReservedMinor),
    };
  });
}

/**
 * Capture (finalize) a wallet reservation. Debits balanceMinor AND decrements
 * reservedMinor in one atomic transaction, then writes `payment_captured`.
 */
export async function captureReservation(
  reservationTxId: string,
  opts: {
    description: string;
    paymentId: string;
    bookingId?: string;
    tx?: TxClient;
    session?: unknown;
  },
): Promise<number | null> {
  const reservationId = entityId(reservationTxId, "reservationTxId");
  const safeDescription = description(opts.description);
  const paymentId = entityId(opts.paymentId, "paymentId");
  const bookingId = opts.bookingId
    ? entityId(opts.bookingId, "bookingId")
    : null;
  const externalTx = opts.tx ?? resolveTxClient(opts.session);

  const run = async (tx: TxClient): Promise<number | null> => {
    const reservation = await tx.walletTransaction.findFirst({
      where: {
        id: reservationId,
        type: "payment_reserved",
        status: "pending",
      },
    });

    if (reservation) {
      const claimed = await tx.walletTransaction.updateMany({
        where: {
          id: reservationId,
          type: "payment_reserved",
          status: "pending",
        },
        data: { status: "completed" },
      });

      if (claimed.count === 1) {
        const locked = await lockOrCreateWallet(tx, reservation.userId);
        if (
          locked.balance_minor < reservation.amountMinor ||
          locked.reserved_minor < reservation.amountMinor
        ) {
          throw new Error("Wallet reservation invariant failed");
        }

        const nextBalanceMinor = locked.balance_minor - reservation.amountMinor;
        const nextReservedMinor =
          locked.reserved_minor - reservation.amountMinor;
        await tx.wallet.update({
          where: { userId: reservation.userId },
          data: {
            balanceMinor: nextBalanceMinor,
            reservedMinor: nextReservedMinor,
            totalDebitedMinor:
              locked.total_debited_minor + reservation.amountMinor,
            lastTransactionAt: new Date(),
          },
        });

        await tx.walletTransaction.create({
          data: {
            id: newEntityId(),
            userId: reservation.userId,
            type: "payment_captured",
            amountMinor: reservation.amountMinor,
            status: "completed",
            description: safeDescription,
            balanceAfterMinor: nextBalanceMinor,
            paymentId,
            bookingId,
          },
        });

        return fromMinor(nextBalanceMinor);
      }
    }

    const existingCapture = await tx.walletTransaction.findFirst({
      where: {
        type: "payment_captured",
        paymentId,
        ...(bookingId ? { bookingId } : {}),
      },
      select: { balanceAfterMinor: true },
    });
    if (existingCapture) {
      return fromOptionalMinor(existingCapture.balanceAfterMinor) ?? 0;
    }
    return null;
  };

  return externalTx ? run(externalTx) : withTx(run);
}

/**
 * Release a wallet reservation (Kashier failed/cancelled/expired).
 * Decrements reservedMinor; balanceMinor is unaffected. Writes `payment_released`.
 */
export async function releaseReservation(
  reservationTxId: string,
  opts: {
    description: string;
    paymentId: string;
    bookingId?: string;
    tx?: TxClient;
    session?: unknown;
  },
): Promise<boolean> {
  const reservationId = entityId(reservationTxId, "reservationTxId");
  const safeDescription = description(opts.description);
  const paymentId = entityId(opts.paymentId, "paymentId");
  const bookingId = opts.bookingId
    ? entityId(opts.bookingId, "bookingId")
    : null;
  const externalTx = opts.tx ?? resolveTxClient(opts.session);

  const run = async (tx: TxClient): Promise<boolean> => {
    const reservation = await tx.walletTransaction.findFirst({
      where: {
        id: reservationId,
        type: "payment_reserved",
        status: "pending",
      },
    });
    if (!reservation) return false;

    const claimed = await tx.walletTransaction.updateMany({
      where: {
        id: reservationId,
        type: "payment_reserved",
        status: "pending",
      },
      data: { status: "failed" },
    });
    if (claimed.count !== 1) return false;

    const locked = await lockOrCreateWallet(tx, reservation.userId);
    if (locked.reserved_minor < reservation.amountMinor) {
      throw new Error("Wallet reservation invariant failed");
    }

    const nextReservedMinor = locked.reserved_minor - reservation.amountMinor;
    await tx.wallet.update({
      where: { userId: reservation.userId },
      data: {
        reservedMinor: nextReservedMinor,
        lastTransactionAt: new Date(),
      },
    });

    await tx.walletTransaction.create({
      data: {
        id: newEntityId(),
        userId: reservation.userId,
        type: "payment_released",
        amountMinor: reservation.amountMinor,
        status: "completed",
        description: safeDescription,
        balanceAfterMinor: locked.balance_minor,
        paymentId,
        bookingId,
      },
    });

    return true;
  };

  return externalTx ? run(externalTx) : withTx(run);
}

export interface WalletReconciliation {
  repaired: boolean;
  hadDrift: boolean;
  before: {
    balanceEgp: number;
    reservedBalanceEgp: number;
    totalCreditedEgp: number;
    totalDebitedEgp: number;
  };
  expected: {
    balanceEgp: number;
    reservedBalanceEgp: number;
    totalCreditedEgp: number;
    totalDebitedEgp: number;
  };
}

/** Rebuild wallet summary fields from the immutable financial ledger. */
export async function reconcileWalletFromLedger(
  userId: string,
  repair = false,
): Promise<WalletReconciliation> {
  const uid = entityId(userId, "userId");

  return withTx(async (tx) => {
    const rows = await tx.$queryRaw<
      Array<{
        credited_minor: bigint;
        debited_minor: bigint;
        reserved_minor: bigint;
      }>
    >`
      SELECT
        COALESCE(SUM(CASE
          WHEN status = 'completed' AND type IN ('topup', 'refund', 'earning', 'referral_bonus', 'compensation')
          THEN amount_minor ELSE 0 END), 0)::bigint AS credited_minor,
        COALESCE(SUM(CASE
          WHEN (status = 'completed' AND type IN ('payment', 'payment_captured', 'cancellation_penalty', 'debt_repayment'))
            OR (type = 'withdrawal' AND status IN ('pending', 'completed'))
          THEN amount_minor ELSE 0 END), 0)::bigint AS debited_minor,
        COALESCE(SUM(CASE
          WHEN type = 'payment_reserved' AND status = 'pending'
          THEN amount_minor ELSE 0 END), 0)::bigint AS reserved_minor
      FROM public.wallet_transactions
      WHERE user_id = ${uid}
    `;

    const totals = rows[0] ?? {
      credited_minor: BigInt(0),
      debited_minor: BigInt(0),
      reserved_minor: BigInt(0),
    };
    const expectedBalanceMinor =
      BigInt(totals.credited_minor) - BigInt(totals.debited_minor);
    if (expectedBalanceMinor < BigInt(0)) {
      throw new Error(
        "Wallet ledger invariants are invalid; manual review required.",
      );
    }

    const wallet = await tx.wallet.findUnique({ where: { userId: uid } });
    const before = {
      balanceEgp: fromMinor(wallet?.balanceMinor ?? BigInt(0)),
      reservedBalanceEgp: fromMinor(wallet?.reservedMinor ?? BigInt(0)),
      totalCreditedEgp: fromMinor(wallet?.totalCreditedMinor ?? BigInt(0)),
      totalDebitedEgp: fromMinor(wallet?.totalDebitedMinor ?? BigInt(0)),
    };
    const expected = {
      balanceEgp: fromMinor(expectedBalanceMinor),
      reservedBalanceEgp: fromMinor(BigInt(totals.reserved_minor)),
      totalCreditedEgp: fromMinor(BigInt(totals.credited_minor)),
      totalDebitedEgp: fromMinor(BigInt(totals.debited_minor)),
    };

    const hadDrift =
      (wallet?.balanceMinor ?? BigInt(0)) !== expectedBalanceMinor ||
      (wallet?.reservedMinor ?? BigInt(0)) !== BigInt(totals.reserved_minor) ||
      (wallet?.totalCreditedMinor ?? BigInt(0)) !==
        BigInt(totals.credited_minor) ||
      (wallet?.totalDebitedMinor ?? BigInt(0)) !== BigInt(totals.debited_minor);

    if (repair && hadDrift) {
      await tx.wallet.upsert({
        where: { userId: uid },
        create: {
          id: newEntityId(),
          userId: uid,
          balanceMinor: expectedBalanceMinor,
          reservedMinor: BigInt(totals.reserved_minor),
          totalCreditedMinor: BigInt(totals.credited_minor),
          totalDebitedMinor: BigInt(totals.debited_minor),
          lastTransactionAt: new Date(),
        },
        update: {
          balanceMinor: expectedBalanceMinor,
          reservedMinor: BigInt(totals.reserved_minor),
          totalCreditedMinor: BigInt(totals.credited_minor),
          totalDebitedMinor: BigInt(totals.debited_minor),
          lastTransactionAt: new Date(),
        },
      });
      console.warn("Wallet summary drift repaired from ledger", {
        userId,
        before,
        expected,
      });
    }

    return { repaired: repair && hadDrift, hadDrift, before, expected };
  });
}

/**
 * Driver submits a withdrawal request. Holds requested amount against pendingWithdrawalMinor.
 */
export async function createWithdrawalRequest(
  userId: string,
  amountEgp: number,
  payoutMethod: "mobile_wallet" | "bank",
  payoutDestination: string,
) {
  const uid = entityId(userId, "userId");
  if (amountEgp <= 0) {
    throw new Error("Enter a valid amount.");
  }
  const settings = await getAdminSettings();
  const amountMinor = toMinor(amountEgp);

  return withTx(async (tx) => {
    const locked = await lockOrCreateWallet(tx, uid);
    const walletRow = await tx.wallet.findUniqueOrThrow({
      where: { userId: uid },
    });

    const reserveEgp =
      fromOptionalMinor(walletRow.reserveMinor) ??
      settings.walletReserveAmount ??
      200;
    const limitEgp =
      fromOptionalMinor(walletRow.withdrawalLimitMinor) ??
      settings.defaultWithdrawalLimit ??
      null;
    const pendingEgp = fromMinor(locked.pending_withdrawal_minor);
    const owedEgp = fromMinor(locked.owed_minor);
    const balanceEgp = fromMinor(locked.balance_minor);

    const withdrawable = Math.max(
      0,
      computeWithdrawable({
        balanceEgp,
        owedEgp,
        reserveEgp,
      }) - pendingEgp,
    );

    if (amountEgp > withdrawable) {
      throw new Error(
        `Amount exceeds your withdrawable balance. (Withdrawable: ${withdrawable} EGP)`,
      );
    }
    if (limitEgp != null && amountEgp > limitEgp) {
      throw new Error(
        `Amount exceeds your withdrawal limit of ${limitEgp} EGP.`,
      );
    }
    if (locked.status !== "active" || locked.owed_minor > BigInt(0)) {
      throw new Error("Insufficient withdrawable balance.");
    }

    const requiredMinor =
      toMinor(reserveEgp) + locked.pending_withdrawal_minor + amountMinor;
    if (locked.balance_minor < requiredMinor) {
      throw new Error("Insufficient withdrawable balance.");
    }

    const updatedWallet = await tx.wallet.update({
      where: { userId: uid },
      data: {
        pendingWithdrawalMinor: locked.pending_withdrawal_minor + amountMinor,
        lastTransactionAt: new Date(),
      },
    });

    const request = await tx.withdrawalRequest.create({
      data: {
        id: newEntityId(),
        driverId: uid,
        amountMinor,
        status: "pending",
        payoutMethod: payoutMethod as PayoutMethod,
        payoutDestination,
        requestedAt: new Date(),
      },
    });

    return {
      request: mapWithdrawalRequestToDto(request),
      wallet: mapWalletToDto(updatedWallet),
    };
  });
}

/**
 * Admin approves a withdrawal request. Debits balance & releases hold, logs transaction, notifies driver.
 */
export async function approveWithdrawalRequest(
  requestId: string,
  adminUserId: string,
) {
  const reqId = entityId(requestId, "requestId");
  const adminId = entityId(adminUserId, "adminUserId");

  const outcome = await withTx(async (tx) => {
    const request = await tx.withdrawalRequest.findUnique({
      where: { id: reqId },
    });
    if (!request) {
      throw new Error("Withdrawal request not found.");
    }
    if (request.status !== "pending") {
      throw new Error("This request was already resolved.");
    }

    const locked = await lockOrCreateWallet(tx, request.driverId);
    if (locked.balance_minor < request.amountMinor) {
      throw new Error(
        "Driver balance is no longer sufficient to approve this request.",
      );
    }
    if (locked.owed_minor > BigInt(0)) {
      throw new Error("Driver has outstanding wallet debt.");
    }

    const claimed = await tx.withdrawalRequest.updateMany({
      where: { id: reqId, status: "pending" },
      data: {
        status: "approved",
        resolvedAt: new Date(),
        resolvedById: adminId,
      },
    });
    if (claimed.count !== 1) {
      throw new Error("This request was already resolved.");
    }

    const nextBalanceMinor = locked.balance_minor - request.amountMinor;
    const nextPendingMinor =
      locked.pending_withdrawal_minor >= request.amountMinor
        ? locked.pending_withdrawal_minor - request.amountMinor
        : BigInt(0);

    const updatedWallet = await tx.wallet.update({
      where: { userId: request.driverId },
      data: {
        balanceMinor: nextBalanceMinor,
        pendingWithdrawalMinor: nextPendingMinor,
        totalDebitedMinor: locked.total_debited_minor + request.amountMinor,
        lastTransactionAt: new Date(),
      },
    });

    await tx.walletTransaction.create({
      data: {
        id: newEntityId(),
        userId: request.driverId,
        type: "withdrawal",
        amountMinor: request.amountMinor,
        status: "completed",
        description: `Withdrawal to ${request.payoutDestination}`,
        balanceAfterMinor: nextBalanceMinor,
        payoutMethod: request.payoutMethod,
        payoutDestination: request.payoutDestination,
      },
    });

    const updatedRequest = await tx.withdrawalRequest.findUniqueOrThrow({
      where: { id: reqId },
    });

    return {
      request: mapWithdrawalRequestToDto(updatedRequest),
      wallet: mapWalletToDto(updatedWallet),
    };
  });

  await createNotification({
    userId: outcome.request.driverId,
    type: "withdrawal_approved",
    title: "Withdrawal Approved",
    body: `Your withdrawal request of ${outcome.request.amountEgp} EGP to ${outcome.request.payoutDestination} has been approved.`,
    data: {
      requestId: outcome.request.id,
      amountEgp: outcome.request.amountEgp,
    },
  });

  return outcome;
}

/**
 * Admin rejects a withdrawal request with optional reason. Releases held amount.
 */
export async function rejectWithdrawalRequest(
  requestId: string,
  adminUserId: string,
  reason?: string,
) {
  const reqId = entityId(requestId, "requestId");
  const adminId = entityId(adminUserId, "adminUserId");

  const outcome = await withTx(async (tx) => {
    const request = await tx.withdrawalRequest.findUnique({
      where: { id: reqId },
    });
    if (!request) {
      throw new Error("Withdrawal request not found.");
    }
    if (request.status !== "pending") {
      throw new Error("This request was already resolved.");
    }

    const claimed = await tx.withdrawalRequest.updateMany({
      where: { id: reqId, status: "pending" },
      data: {
        status: "rejected",
        resolvedAt: new Date(),
        resolvedById: adminId,
        rejectionReason: reason || null,
      },
    });
    if (claimed.count !== 1) {
      throw new Error("This request was already resolved.");
    }

    const locked = await lockOrCreateWallet(tx, request.driverId);
    const nextPendingMinor =
      locked.pending_withdrawal_minor >= request.amountMinor
        ? locked.pending_withdrawal_minor - request.amountMinor
        : BigInt(0);

    const updatedWallet = await tx.wallet.update({
      where: { userId: request.driverId },
      data: {
        pendingWithdrawalMinor: nextPendingMinor,
        lastTransactionAt: new Date(),
      },
    });

    const updatedRequest = await tx.withdrawalRequest.findUniqueOrThrow({
      where: { id: reqId },
    });

    return {
      request: mapWithdrawalRequestToDto(updatedRequest),
      wallet: mapWalletToDto(updatedWallet),
    };
  });

  await createNotification({
    userId: outcome.request.driverId,
    type: "withdrawal_rejected",
    title: "Withdrawal Rejected",
    body: `Your withdrawal request of ${outcome.request.amountEgp} EGP was rejected.${reason ? ` Reason: ${reason}` : ""}`,
    data: {
      requestId: outcome.request.id,
      amountEgp: outcome.request.amountEgp,
      reason,
    },
  });

  return outcome;
}

/**
 * Driver cancels their own pending withdrawal request. Releases held amount.
 */
export async function cancelWithdrawalRequest(
  requestId: string,
  driverUserId: string,
) {
  const reqId = entityId(requestId, "requestId");
  const driverId = entityId(driverUserId, "driverUserId");

  return withTx(async (tx) => {
    const request = await tx.withdrawalRequest.findFirst({
      where: { id: reqId, driverId },
    });
    if (!request) {
      throw new Error("Withdrawal request not found.");
    }
    if (request.status !== "pending") {
      throw new Error("This request can no longer be cancelled.");
    }

    const claimed = await tx.withdrawalRequest.updateMany({
      where: { id: reqId, driverId, status: "pending" },
      data: {
        status: "cancelled",
        resolvedAt: new Date(),
      },
    });
    if (claimed.count !== 1) {
      throw new Error("This request can no longer be cancelled.");
    }

    const locked = await lockOrCreateWallet(tx, driverId);
    const nextPendingMinor =
      locked.pending_withdrawal_minor >= request.amountMinor
        ? locked.pending_withdrawal_minor - request.amountMinor
        : BigInt(0);

    const updatedWallet = await tx.wallet.update({
      where: { userId: driverId },
      data: {
        pendingWithdrawalMinor: nextPendingMinor,
        lastTransactionAt: new Date(),
      },
    });

    const updatedRequest = await tx.withdrawalRequest.findUniqueOrThrow({
      where: { id: reqId },
    });

    return {
      request: mapWithdrawalRequestToDto(updatedRequest),
      wallet: mapWalletToDto(updatedWallet),
    };
  });
}
