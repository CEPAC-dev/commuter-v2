import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db/prisma";
import { isValidEntityId } from "@/lib/db/ids";
import { fromMinor, fromOptionalMinor } from "@/lib/db/money";
import {
  findPaymentWithTimeline,
  mapPaymentToDto,
  mapWalletTxToDto,
} from "@/lib/repositories/ledger.repo";
import { adminAuth } from "@/lib/middleware/adminAuth";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { resolvePayableBooking } from "@/lib/payments/resolveBooking";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const LATE_CHARGE_EVENTS = new Set([
  "blocked_trip_payment_webhook",
  "blocked_trip_payment_callback",
  "request_payment_manual_review",
  "request_payment_amount_mismatch",
]);

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await adminAuth(PERMISSIONS.TRANSACTIONS_DETAILS);
  if (!auth.authorized) return auth.response;

  const { id } = await params;
  if (!id || !isValidEntityId(id))
    return NextResponse.json({ error: "Invalid id" }, { status: 400 });

  const walletTxRow = await prisma.walletTransaction.findUnique({
    where: { id },
  });
  const paymentCandidateRow = walletTxRow
    ? null
    : await findPaymentWithTimeline(id);
  const paymentCandidate = paymentCandidateRow
    ? mapPaymentToDto(paymentCandidateRow)
    : null;
  const paymentHasLateCharge =
    paymentCandidate?.timeline?.some((ev) =>
      LATE_CHARGE_EVENTS.has(ev.event ?? ""),
    ) ?? false;
  const paymentForId = paymentHasLateCharge ? paymentCandidate : null;

  const tx = walletTxRow
    ? mapWalletTxToDto(walletTxRow)
    : paymentForId
      ? {
          _id: paymentForId.id,
          id: paymentForId.id,
          type: "kashier_payment",
          status: "completed",
          amountEgp: paymentForId.gatewayAmountEgp,
          description: "Kashier payment flagged for manual review.",
          balanceAfterEgp: null as number | null,
          createdAt: paymentForId.createdAt,
          kashierOrderId: paymentForId.kashierOrderId,
          kashierTransactionIds: paymentForId.kashierTransactionIds,
          userId: paymentForId.userId,
          bookingId: paymentForId.bookingId,
          paymentId: paymentForId.id,
        }
      : null;

  if (!tx) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const booking = tx.bookingId
    ? await resolvePayableBooking(String(tx.bookingId))
    : null;

  const [user, paymentRow, tripRows] = await Promise.all([
    tx.userId
      ? prisma.user.findUnique({
          where: { id: tx.userId },
          select: {
            id: true,
            name: true,
            email: true,
            phone: true,
            role: true,
          },
        })
      : Promise.resolve(null),
    tx.paymentId
      ? paymentForId && paymentForId.id === tx.paymentId
        ? Promise.resolve(paymentCandidateRow)
        : findPaymentWithTimeline(tx.paymentId)
      : Promise.resolve(null),
    tx.bookingId && booking
      ? booking.kind === "trip"
        ? prisma.trip.findMany({
            where: { id: booking.doc.id, requestId: null },
          })
        : prisma.trip.findMany({
            where: { requestId: tx.bookingId },
            orderBy: [{ date: "asc" }, { cycleIndex: "asc" }],
          })
      : Promise.resolve([]),
  ]);

  const payment = paymentRow ? mapPaymentToDto(paymentRow) : null;

  const siblingRows = payment
    ? await prisma.walletTransaction.findMany({
        where: { paymentId: payment.id },
        orderBy: { createdAt: "asc" },
      })
    : [];

  const timeline: {
    at: Date | string;
    event: string;
    detail?: string;
    ref?: string;
  }[] = [];

  for (const ev of payment?.timeline ?? []) {
    timeline.push({
      at: ev.at,
      event: ev.event,
      detail: ev.detail ?? undefined,
    });
  }
  for (const s of siblingRows) {
    timeline.push({
      at: s.createdAt,
      event: `ledger_${s.type}_${s.status}`,
      detail: `${fromMinor(s.amountMinor)} EGP`,
      ref: s.id,
    });
  }
  timeline.sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime());

  return NextResponse.json({
    transaction: {
      id: tx.id,
      type: tx.type,
      status: tx.status,
      amountEgp: tx.amountEgp,
      currency: "EGP",
      description: tx.description,
      balanceAfterEgp: tx.balanceAfterEgp ?? null,
      createdAt: tx.createdAt,
      kashierOrderId: tx.kashierOrderId ?? null,
      kashierTransactionIds: tx.kashierTransactionIds ?? [],
    },
    user: user
      ? {
          id: user.id,
          name: user.name,
          email: user.email ?? null,
          phone: user.phone ?? null,
          role: user.role,
        }
      : null,
    booking: booking
      ? {
          id: tx.bookingId ? String(tx.bookingId) : null,
          amountEgp: booking.amountEgp,
          paymentStatus: booking.paymentStatus,
          status: booking.status,
          dates:
            booking.kind === "trip" ? [booking.doc.date] : booking.doc.dates,
          note: booking.doc.note,
        }
      : null,
    trips: tripRows.map((trip) => ({
      id: trip.id,
      tripNumber: trip.tripNumber ?? null,
      date: trip.date,
      cycleIndex: trip.cycleIndex,
      pickup: trip.pickupAddress || "—",
      dropoff: trip.dropoffAddress || "—",
      vehicleType: trip.vehicleType,
      rideType: trip.rideType,
      pickupTime: trip.pickupTime,
      arrivalTime: trip.arrivalTime,
      priceEgp: fromMinor(trip.priceMinor),
      preferedGender: trip.preferedGender ?? null,
      paymentStatus: trip.paymentStatus,
      status: trip.status,
      cancellation: trip.cancellation ?? null,
      adminRefund: trip.adminRefund ?? null,
    })),
    payment: payment
      ? {
          id: payment.id,
          totalEgp: payment.totalEgp,
          walletAmountEgp: payment.walletAmountEgp,
          gatewayAmountEgp: payment.gatewayAmountEgp,
          walletStatus: payment.walletStatus,
          gatewayStatus: payment.gatewayStatus,
          overallStatus: payment.overallStatus,
          paidAt: payment.paidAt,
          refundedAt: payment.refundedAt,
          refundedAmountEgp: payment.refundedAmountEgp ?? 0,
          kashierSessionId: payment.kashierSessionId ?? null,
          kashierOrderId: payment.kashierOrderId ?? null,
          kashierTransactionIds: payment.kashierTransactionIds ?? [],
          kashierRefundIds: payment.kashierRefundIds ?? [],
          lateGatewayCharge:
            payment.timeline?.some((ev) =>
              LATE_CHARGE_EVENTS.has(ev.event ?? ""),
            ) ?? false,
        }
      : null,
    ledger: siblingRows.map((s) => ({
      id: s.id,
      type: s.type,
      status: s.status,
      amountEgp: fromMinor(s.amountMinor),
      description: s.description,
      balanceAfterEgp: fromOptionalMinor(s.balanceAfterMinor) ?? null,
      createdAt: s.createdAt,
    })),
    timeline,
  });
}
