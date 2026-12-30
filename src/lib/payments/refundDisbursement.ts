import { lockOrCreateWallet, prisma, withTx } from "@/lib/db/prisma";
import { isValidEntityId, newEntityId } from "@/lib/db/ids";
import { fromMinor, toMinor } from "@/lib/db/money";
import {
  isPrismaUniqueViolation,
  mergeJsonRecord,
} from "@/lib/repositories/ledger.repo";
import {
  refundKashierPayment,
  resolveKashierRefundOrderId,
} from "@/lib/payments/kashier";
import { planRefundSplit } from "@/lib/payments/refundMath";

export type RefundablePayment = {
  _id?: string | { toString(): string };
  id?: string;
  userId: string | { toString(): string };
  bookingId: string | { toString(): string };
  walletStatus: string;
  walletAmountEgp?: number;
  walletAmountMinor?: bigint;
  gatewayAmountEgp?: number;
  gatewayAmountMinor?: bigint;
  kashierSessionId?: string | null;
  kashierOrderId?: string | null;
  kashierRefundIds?: string[];
};

export type RefundDisbursementResult = {
  walletCapturedEgp: number;
  walletAlreadyRefundedEgp: number;
  gatewayAlreadyRefundedEgp: number;
  walletRefundEgp: number;
  gatewayRefundEgp: number;
  confirmedGatewayRefundEgp: number;
  walletRefundTxId: string | null;
  kashierRefundId: string | null;
  attemptedKashierRefundId: string | null;
  gatewayRefundFailed: boolean;
  gatewayRefundPending: boolean;
  gatewayRefundDuplicate: boolean;
  gatewayRefundRetrySafe: boolean;
  timelineEvents: { event: string; detail?: string }[];
};

function resolvePaymentId(p: RefundablePayment): string {
  const raw = p.id ?? (p._id ? String(p._id) : "");
  if (!raw) throw new Error("Missing payment ID on RefundablePayment");
  return raw;
}

function resolveWalletAmountEgp(p: RefundablePayment): number {
  if (typeof p.walletAmountEgp === "number") return p.walletAmountEgp;
  if (typeof p.walletAmountMinor === "bigint")
    return fromMinor(p.walletAmountMinor);
  return 0;
}

async function creditRefundWalletOnce(input: {
  operationId: string;
  userId: string;
  bookingId: string;
  paymentId?: string;
  tripId: string;
  amountEgp: number;
  reason?: string;
}): Promise<{ transactionId: string; amountEgp: number }> {
  const amountMinor = toMinor(input.amountEgp);

  const existing = await prisma.walletTransaction.findFirst({
    where: {
      refundOperationId: input.operationId,
      type: "refund",
      status: "completed",
    },
    select: { id: true, amountMinor: true },
  });
  if (existing) {
    if (existing.amountMinor !== amountMinor) {
      throw new Error(
        "Refund operation already exists with a different amount.",
      );
    }
    return {
      transactionId: existing.id,
      amountEgp: fromMinor(existing.amountMinor),
    };
  }

  try {
    return await withTx(async (tx) => {
      const duplicate = await tx.walletTransaction.findFirst({
        where: {
          refundOperationId: input.operationId,
          type: "refund",
          status: "completed",
        },
        select: { id: true, amountMinor: true },
      });
      if (duplicate) {
        if (duplicate.amountMinor !== amountMinor) {
          throw new Error(
            "Refund operation already exists with a different amount.",
          );
        }
        return {
          transactionId: duplicate.id,
          amountEgp: fromMinor(duplicate.amountMinor),
        };
      }

      const locked = await lockOrCreateWallet(tx, input.userId);
      const nextBalanceMinor = locked.balance_minor + amountMinor;
      await tx.wallet.update({
        where: { userId: input.userId },
        data: {
          balanceMinor: nextBalanceMinor,
          totalCreditedMinor: locked.total_credited_minor + amountMinor,
          lastTransactionAt: new Date(),
        },
      });

      const transaction = await tx.walletTransaction.create({
        data: {
          id: newEntityId(),
          userId: input.userId,
          type: "refund",
          amountMinor,
          status: "completed",
          description: `Refund for booking ${input.bookingId}${input.reason ? ` — ${input.reason}` : ""}`,
          balanceAfterMinor: nextBalanceMinor,
          bookingId: input.bookingId,
          paymentId: input.paymentId ?? null,
          tripId: input.tripId,
          refundOperationId: input.operationId,
        },
      });

      return { transactionId: transaction.id, amountEgp: input.amountEgp };
    });
  } catch (error) {
    if (isPrismaUniqueViolation(error)) {
      const retried = await prisma.walletTransaction.findFirst({
        where: {
          refundOperationId: input.operationId,
          type: "refund",
          status: "completed",
        },
        select: { id: true, amountMinor: true },
      });
      if (retried && retried.amountMinor === amountMinor) {
        return {
          transactionId: retried.id,
          amountEgp: fromMinor(retried.amountMinor),
        };
      }
    }
    throw error;
  }
}

export async function disburseTripRefund(input: {
  operationId: string;
  payment: RefundablePayment;
  tripId: string;
  amountEgp: number;
  reason?: string;
}): Promise<RefundDisbursementResult> {
  if (!Number.isSafeInteger(input.amountEgp) || input.amountEgp < 0) {
    throw new RangeError(
      "Refund amount must be a non-negative whole EGP value.",
    );
  }

  const paymentId = resolvePaymentId(input.payment);
  const userId = String(input.payment.userId);
  const bookingId = String(input.payment.bookingId);
  const walletAmountEgp = resolveWalletAmountEgp(input.payment);

  const [existingWalletRefund, walletRefundAgg, completedGatewayRefunds] =
    await Promise.all([
      prisma.walletTransaction.findFirst({
        where: {
          refundOperationId: input.operationId,
          type: "refund",
          status: "completed",
        },
        select: { id: true, amountMinor: true },
      }),
      prisma.walletTransaction.aggregate({
        where: {
          paymentId,
          type: "refund",
          status: "completed",
        },
        _sum: { amountMinor: true },
      }),
      prisma.walletTransaction.findMany({
        where: {
          paymentId,
          type: "payment_refund_partial",
          status: "completed",
        },
        select: { amountMinor: true },
      }),
    ]);

  const walletCapturedEgp =
    input.payment.walletStatus === "captured" ? walletAmountEgp : 0;
  const walletAlreadyRefundedEgp = Math.min(
    walletCapturedEgp,
    fromMinor(walletRefundAgg._sum.amountMinor ?? BigInt(0)),
  );
  const split = planRefundSplit(
    input.amountEgp,
    walletCapturedEgp,
    walletAlreadyRefundedEgp,
  );
  const walletRefundEgp = existingWalletRefund
    ? fromMinor(existingWalletRefund.amountMinor)
    : split.walletRefundEgp;
  const gatewayRefundEgp = input.amountEgp - walletRefundEgp;
  const gatewayAlreadyRefundedEgp = completedGatewayRefunds.reduce(
    (total, entry) => total + fromMinor(entry.amountMinor),
    0,
  );

  let walletRefundTxId: string | null = existingWalletRefund?.id ?? null;
  if (walletRefundEgp > 0 && !walletRefundTxId) {
    const walletRefund = await creditRefundWalletOnce({
      operationId: input.operationId,
      userId,
      bookingId,
      paymentId,
      tripId: input.tripId,
      amountEgp: walletRefundEgp,
      reason: input.reason,
    });
    walletRefundTxId = walletRefund.transactionId;
  }

  const timelineEvents: RefundDisbursementResult["timelineEvents"] = [
    { event: "refund_requested", detail: `${input.amountEgp} EGP` },
  ];

  const existingGatewayRefund = await prisma.walletTransaction.findFirst({
    where: {
      refundOperationId: input.operationId,
      type: "payment_refund_partial",
      status: "completed",
    },
    select: { id: true, amountMinor: true, kashierRefundId: true },
  });
  if (existingGatewayRefund) {
    if (fromMinor(existingGatewayRefund.amountMinor) !== gatewayRefundEgp) {
      throw new Error(
        "Gateway refund operation already exists with a different amount.",
      );
    }
    return {
      walletCapturedEgp,
      walletAlreadyRefundedEgp,
      gatewayAlreadyRefundedEgp,
      walletRefundEgp,
      gatewayRefundEgp,
      confirmedGatewayRefundEgp: gatewayRefundEgp,
      walletRefundTxId,
      kashierRefundId: existingGatewayRefund.kashierRefundId ?? null,
      attemptedKashierRefundId: existingGatewayRefund.kashierRefundId ?? null,
      gatewayRefundFailed: false,
      gatewayRefundPending: false,
      gatewayRefundDuplicate: false,
      gatewayRefundRetrySafe: false,
      timelineEvents: [
        ...timelineEvents,
        { event: "kashier_refund_previously_recorded" },
      ],
    };
  }

  let kashierRefundId: string | null = null;
  let attemptedKashierRefundId: string | null = null;
  let gatewayRefundFailed = false;
  let gatewayRefundPending = false;
  let gatewayRefundDuplicate = false;
  let gatewayRefundRetrySafe = false;
  const previouslyRecordedRefundIds = new Set(
    input.payment.kashierRefundIds ?? [],
  );

  if (gatewayRefundEgp > 0) {
    const tripRow = await prisma.trip.findUnique({
      where: { id: input.tripId },
      select: { adminRefund: true },
    });
    const adminRef =
      tripRow?.adminRefund &&
      typeof tripRow.adminRefund === "object" &&
      !Array.isArray(tripRow.adminRefund)
        ? (tripRow.adminRefund as Record<string, unknown>)
        : null;
    if (adminRef?.refundOperationId === input.operationId) {
      await prisma.trip.update({
        where: { id: input.tripId },
        data: {
          adminRefund: mergeJsonRecord(tripRow?.adminRefund, {
            gatewayRefundAmountEgp: gatewayRefundEgp,
          }),
        },
      });
    }

    const orderId = await resolveKashierRefundOrderId(
      input.payment.kashierSessionId ?? null,
      input.payment.kashierOrderId ?? null,
    );
    if (!orderId) {
      gatewayRefundFailed = true;
      timelineEvents.push({ event: "kashier_refund_skipped_no_order" });
    } else {
      const result = await refundKashierPayment(
        orderId,
        gatewayRefundEgp,
        input.reason,
      );
      if (result.status === "succeeded")
        attemptedKashierRefundId = result.refundId;
      if (
        result.status === "succeeded" &&
        (!result.refundId || previouslyRecordedRefundIds.has(result.refundId))
      ) {
        gatewayRefundPending = true;
        gatewayRefundDuplicate = Boolean(result.refundId);
        timelineEvents.push({
          event: result.refundId
            ? "kashier_refund_duplicate_reference"
            : "kashier_refund_unconfirmed",
          detail: `${gatewayRefundEgp} EGP — verify with Kashier before retrying`,
        });
      } else if (result.status === "succeeded") {
        kashierRefundId = result.refundId;
        await prisma.walletTransaction.create({
          data: {
            id: newEntityId(),
            userId,
            type: "payment_refund_partial",
            amountMinor: toMinor(gatewayRefundEgp),
            status: "completed",
            description: `Kashier refund for booking ${bookingId}${input.reason ? ` — ${input.reason}` : ""}`,
            paymentId,
            bookingId,
            tripId: input.tripId,
            refundOperationId: input.operationId,
            kashierOrderId: orderId,
            kashierRefundId: result.refundId ?? null,
            kashierTransactionIds: result.refundId ? [result.refundId] : [],
          },
        });
        timelineEvents.push({
          event: "kashier_refunded",
          detail: `${gatewayRefundEgp} EGP${result.refundId ? ` ref ${result.refundId}` : ""}`,
        });
      } else if (result.status === "failed") {
        gatewayRefundFailed = true;
        gatewayRefundRetrySafe = true;
        timelineEvents.push({
          event: "kashier_refund_failed",
          detail: `${gatewayRefundEgp} EGP — verify the final status before retrying`,
        });
      } else {
        gatewayRefundPending = true;
        timelineEvents.push({
          event: "kashier_refund_unconfirmed",
          detail: `${gatewayRefundEgp} EGP — verify with Kashier before retrying`,
        });
      }
    }
  }

  return {
    walletCapturedEgp,
    walletAlreadyRefundedEgp,
    gatewayAlreadyRefundedEgp,
    walletRefundEgp,
    gatewayRefundEgp,
    confirmedGatewayRefundEgp:
      gatewayRefundFailed || gatewayRefundPending ? 0 : gatewayRefundEgp,
    walletRefundTxId,
    kashierRefundId,
    attemptedKashierRefundId,
    gatewayRefundFailed,
    gatewayRefundPending,
    gatewayRefundDuplicate,
    gatewayRefundRetrySafe,
    timelineEvents,
  };
}

export async function disburseLegacyWalletRefund(input: {
  operationId: string;
  userId: string;
  bookingId: string;
  tripId: string;
  amountEgp: number;
  reason?: string;
}): Promise<{ transactionId: string; amountEgp: number }> {
  if (
    !isValidEntityId(input.userId) ||
    !isValidEntityId(input.bookingId) ||
    !isValidEntityId(input.tripId) ||
    !Number.isSafeInteger(input.amountEgp) ||
    input.amountEgp <= 0
  ) {
    throw new RangeError(
      "Legacy refund requires valid records and a positive whole EGP amount.",
    );
  }
  return creditRefundWalletOnce({
    operationId: input.operationId,
    userId: input.userId,
    bookingId: input.bookingId,
    tripId: input.tripId,
    amountEgp: input.amountEgp,
    reason: input.reason,
  });
}
