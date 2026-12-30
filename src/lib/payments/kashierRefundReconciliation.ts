import type {
  PaymentGatewayLegStatus,
  PaymentOverallStatus,
  PaymentWalletLegStatus,
  Prisma,
} from "@prisma/client";
import { prisma } from "@/lib/db/prisma";
import { isValidEntityId, newEntityId } from "@/lib/db/ids";
import { fromMinor, toMinor } from "@/lib/db/money";
import {
  addUniqueString,
  isPrismaUniqueViolation,
  mergeJsonRecord,
} from "@/lib/repositories/ledger.repo";
import { resolvePayableBooking } from "@/lib/payments/resolveBooking";
import { fullyRefundedTripUpdate } from "@/lib/payments/tripSettlement";

interface TripAdminRefundJson {
  paymentId?: string;
  status?: string;
  refundAmountEgp?: number;
  gatewayRefundAmountEgp?: number;
  compensationAmountEgp?: number;
  kashierRefundId?: string;
  failureReason?: string;
}

function asAdminRefund(val: Prisma.JsonValue | null): TripAdminRefundJson | null {
  if (!val || typeof val !== "object" || Array.isArray(val)) return null;
  return val as unknown as TripAdminRefundJson;
}

export async function reconcileKashierRefund(
  paymentId: string,
  amountEgp: number,
  refundId: string,
  orderId: string | null,
  options: { associateTrip?: boolean } = {},
): Promise<{ tripId: string | null; alreadyRecorded: boolean }> {
  if (
    !isValidEntityId(paymentId) ||
    !Number.isFinite(amountEgp) ||
    amountEgp <= 0 ||
    !refundId
  ) {
    throw new Error("Invalid Kashier refund details");
  }

  const amountMinor = toMinor(amountEgp);
  const payment = await prisma.payment.findUnique({ where: { id: paymentId } });
  if (!payment) throw new Error("Payment not found for Kashier refund");

  const payableBooking = await resolvePayableBooking(payment.bookingId);
  if (!payableBooking) throw new Error("Payment booking not found");

  let refundLedger = await prisma.walletTransaction.findFirst({
    where: {
      paymentId: payment.id,
      type: "payment_refund_partial",
      OR: [
        { kashierRefundId: refundId },
        { kashierTransactionIds: { has: refundId } },
      ],
    },
  });

  const candidateTripsRaw = await prisma.trip.findMany({
    where:
      payableBooking.kind === "trip"
        ? { id: payment.bookingId, requestId: null }
        : { requestId: payment.bookingId },
    select: {
      id: true,
      status: true,
      priceMinor: true,
      adminRefund: true,
    },
  });

  const relatedTrips = candidateTripsRaw
    .map((t) => ({
      id: t.id,
      status: t.status,
      priceEgp: fromMinor(t.priceMinor),
      rawAdminRefund: t.adminRefund,
      adminRefund: asAdminRefund(t.adminRefund),
    }))
    .filter(
      (t) =>
        t.adminRefund &&
        String(t.adminRefund.paymentId ?? "") === payment.id &&
        ["processing", "failed"].includes(String(t.adminRefund.status ?? "")),
    );

  const matchingTrips =
    options.associateTrip === false
      ? []
      : relatedTrips.filter((trip) => {
          const adminRefund = trip.adminRefund;
          if (!adminRefund) return false;
          const currentRefund = adminRefund.refundAmountEgp ?? 0;
          const fitsTripBalance = currentRefund + amountEgp <= trip.priceEgp;
          return (
            fitsTripBalance &&
            (adminRefund.kashierRefundId === refundId ||
              (adminRefund.gatewayRefundAmountEgp != null
                ? adminRefund.gatewayRefundAmountEgp === amountEgp
                : adminRefund.status === "failed" &&
                  adminRefund.failureReason?.toLowerCase().includes("kashier") ===
                    true &&
                  Math.max(0, trip.priceEgp - currentRefund) === amountEgp))
          );
        });

  let matchingTrip = matchingTrips.length === 1 ? matchingTrips[0] : null;
  if (refundLedger?.tripId) {
    matchingTrip =
      relatedTrips.find((trip) => trip.id === refundLedger?.tripId) ?? null;
  }

  if (refundLedger && refundLedger.amountMinor !== amountMinor) {
    throw new Error("Kashier refund reference amount does not match the ledger");
  }

  let alreadyRecorded = Boolean(refundLedger);
  if (!refundLedger) {
    const confirmedGatewayRefunds = await prisma.walletTransaction.aggregate({
      where: {
        paymentId: payment.id,
        type: "payment_refund_partial",
        status: "completed",
      },
      _sum: { amountMinor: true },
    });
    const alreadyRefundedGatewayMinor =
      confirmedGatewayRefunds._sum.amountMinor ?? BigInt(0);
    if (
      amountMinor >
      payment.gatewayAmountMinor - alreadyRefundedGatewayMinor
    ) {
      throw new Error("Kashier refund exceeds the remaining gateway amount");
    }

    try {
      refundLedger = await prisma.walletTransaction.create({
        data: {
          id: newEntityId(),
          userId: payment.userId,
          type: "payment_refund_partial",
          amountMinor,
          status: "completed",
          description: `Kashier refund for booking ${payment.bookingId}`,
          paymentId: payment.id,
          bookingId: payment.bookingId,
          tripId: matchingTrip ? matchingTrip.id : null,
          kashierOrderId: orderId ?? payment.kashierOrderId,
          kashierRefundId: refundId,
          kashierTransactionIds: [refundId],
        },
      });
    } catch (error) {
      if (!isPrismaUniqueViolation(error)) throw error;
      refundLedger = await prisma.walletTransaction.findFirst({
        where: {
          kashierRefundId: refundId,
          paymentId: payment.id,
          type: "payment_refund_partial",
        },
      });
      if (!refundLedger) throw error;
      if (refundLedger.amountMinor !== amountMinor) {
        throw new Error(
          "Kashier refund reference is already linked to a different amount",
        );
      }
      alreadyRecorded = true;
    }
  }

  if (!refundLedger) throw new Error("Unable to record Kashier refund");

  const [walletRefundAgg, gatewayRefundAgg] = await Promise.all([
    prisma.walletTransaction.aggregate({
      where: {
        paymentId: payment.id,
        status: "completed",
        type: "refund",
      },
      _sum: { amountMinor: true },
    }),
    prisma.walletTransaction.aggregate({
      where: {
        paymentId: payment.id,
        status: "completed",
        type: "payment_refund_partial",
      },
      _sum: { amountMinor: true },
    }),
  ]);

  const walletRefundedMinor = walletRefundAgg._sum.amountMinor ?? BigInt(0);
  const gatewayRefundedMinor = gatewayRefundAgg._sum.amountMinor ?? BigInt(0);
  const totalRefundedSum = walletRefundedMinor + gatewayRefundedMinor;
  const refundedMinor =
    totalRefundedSum < payment.totalMinor
      ? totalRefundedSum
      : payment.totalMinor;

  const paymentUpdateData: Prisma.PaymentUpdateInput = {
    refundedMinor,
    ...(refundedMinor > BigInt(0) ? { refundedAt: new Date() } : {}),
    ...(payment.overallStatus === "cancelled"
      ? {}
      : {
          overallStatus: (refundedMinor >= payment.totalMinor
            ? "refunded"
            : "partially_refunded") as PaymentOverallStatus,
        }),
    ...(payment.walletAmountMinor > BigInt(0) &&
    walletRefundedMinor >= payment.walletAmountMinor
      ? { walletStatus: "refunded" as PaymentWalletLegStatus }
      : {}),
    ...(payment.gatewayAmountMinor > BigInt(0) &&
    gatewayRefundedMinor >= payment.gatewayAmountMinor
      ? { gatewayStatus: "refunded" as PaymentGatewayLegStatus }
      : {}),
    kashierRefundIds: addUniqueString(payment.kashierRefundIds, refundId),
  };

  await prisma.payment.update({
    where: { id: payment.id },
    data: paymentUpdateData,
  });

  const refundedAmountEgp = fromMinor(refundedMinor);
  if (
    payment.overallStatus !== "cancelled" &&
    refundedMinor >= payment.totalMinor
  ) {
    if (payableBooking.kind === "trip") {
      const fullRefundUpdate = fullyRefundedTripUpdate(
        refundedAmountEgp,
        payableBooking.amountEgp,
      );
      if (fullRefundUpdate) {
        await prisma.trip.updateMany({
          where: { id: payment.bookingId, requestId: null },
          data: fullRefundUpdate,
        });
      }
    } else {
      await prisma.request.updateMany({
        where: { id: payment.bookingId },
        data: { paymentStatus: "refunded" },
      });
    }
  }

  if (matchingTrip) {
    const currentRefund = matchingTrip.adminRefund?.refundAmountEgp ?? 0;
    const currentCompensation =
      matchingTrip.adminRefund?.compensationAmountEgp ?? 0;
    const refundedTripAmountEgp = currentRefund + amountEgp;
    const fullRefundUpdate = fullyRefundedTripUpdate(
      refundedTripAmountEgp,
      matchingTrip.priceEgp,
    );
    const fullyRefundedTrip = fullRefundUpdate !== null;
    const totalReturnEgp = refundedTripAmountEgp + currentCompensation;

    const latestTrip = await prisma.trip.findUnique({
      where: { id: matchingTrip.id },
      select: { adminRefund: true },
    });
    const latestAdminRef = asAdminRefund(latestTrip?.adminRefund ?? null);
    if (
      latestAdminRef &&
      ["processing", "failed"].includes(String(latestAdminRef.status ?? ""))
    ) {
      const nextAdminRefund = mergeJsonRecord(
        latestTrip?.adminRefund,
        {
          status: fullyRefundedTrip ? "completed" : "failed",
          refundAmountEgp: refundedTripAmountEgp,
          totalReturnEgp,
          refundedAt: new Date().toISOString(),
          retryAllowed: !fullyRefundedTrip,
          ...(!fullyRefundedTrip
            ? {
                failureReason:
                  "Kashier confirmed a partial refund; remaining trip balance may be refunded",
              }
            : {}),
        },
        fullyRefundedTrip ? ["failureReason"] : [],
      );
      await prisma.trip.update({
        where: { id: matchingTrip.id },
        data: {
          ...(fullRefundUpdate ?? {}),
          adminRefund: nextAdminRefund,
        },
      });
    }
  }

  return {
    tripId: matchingTrip ? matchingTrip.id : null,
    alreadyRecorded,
  };
}
