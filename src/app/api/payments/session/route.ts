import { NextRequest, NextResponse } from "next/server";
import type {
  CurrencyCode,
  Payment,
  PaymentGatewayLegStatus,
  PaymentOverallStatus,
  PaymentWalletLegStatus,
} from "@prisma/client";
import { getSession } from "@/lib/auth/session";
import { prisma, withTx } from "@/lib/db/prisma";
import { isValidEntityId, newEntityId } from "@/lib/db/ids";
import { fromMinor, toMinor } from "@/lib/db/money";
import {
  appendPaymentTimeline,
  isPrismaUniqueViolation,
} from "@/lib/repositories/ledger.repo";
import { DEFAULT_REGION, getCurrencyConfig } from "@/lib/config/regions";
import {
  getOrCreateWallet,
  reserveWallet,
  releaseReservation,
} from "@/lib/wallet/wallet";
import { createNotification } from "@/lib/notifications/createNotification";
import { notifyAdminsOfPaidTrip } from "@/lib/notifications/adminActivity";
import { validateMutationRequest } from "@/lib/security/request";
import { getCairoNowParts } from "@/lib/cancellationPolicy";
import { hasPastTrip } from "@/lib/admin/waitingList";
import {
  isApprovedTripPickupPast,
  isStandaloneTripPayable,
  resolvePayableBooking,
} from "@/lib/payments/resolveBooking";
import { getRequestPaymentSessionBlock } from "@/lib/payments/requestSessionEligibility";
import { settleStandaloneTripPayment } from "@/lib/payments/standaloneTripSettlement";
import { settleRequestPayment } from "@/lib/payments/requestSettlement";
import { shouldResetFailedTripForRetry } from "@/lib/payments/settlementAttempt";
import { safeKashierErrorFields } from "@/lib/phase8bGuards";
import {
  canContinueStandaloneTripPayment,
  formatKashierAmount,
  splitTripPaymentAmount,
  validatePaymentAppUrl,
} from "@/lib/payments/sessionGuards";
import { KASHIER_SESSION_DURATION_MS } from "@/lib/payments/sessionTiming";

const KASHIER_URL =
  process.env.KASHIER_MODE === "live"
    ? "https://api.kashier.io/v3/payment/sessions"
    : "https://test-api.kashier.io/v3/payment/sessions";
const ACTIVE_PAYMENT_STATUSES: PaymentOverallStatus[] = [
  "created",
  "wallet_reserved",
  "kashier_pending",
];
const ACTIVE_PAYMENT_STATUS_SET = new Set<string>(ACTIVE_PAYMENT_STATUSES);

async function tripPaymentCanContinue(
  tripId: string,
  paymentId: string,
  localReservationTxId?: string | null,
): Promise<boolean> {
  const [trip, payment] = await Promise.all([
    prisma.trip.findFirst({
      where: { id: tripId, requestId: null },
      select: { status: true, paymentStatus: true },
    }),
    prisma.payment.findFirst({
      where: { id: paymentId, bookingId: tripId },
      select: {
        overallStatus: true,
        walletStatus: true,
        walletReservationTxId: true,
        gatewayStatus: true,
      },
    }),
  ]);

  if (
    payment &&
    trip &&
    canContinueStandaloneTripPayment({
      tripStatus: trip.status,
      tripPaymentStatus: trip.paymentStatus,
      paymentStatus: payment.overallStatus,
    })
  ) {
    return true;
  }
  if (!payment) {
    if (localReservationTxId) {
      await releaseReservation(localReservationTxId, {
        description: `Released — trip ${tripId} is no longer payable.`,
        paymentId,
        bookingId: tripId,
      });
    }
    return false;
  }

  let walletStatus: PaymentWalletLegStatus = payment.walletStatus;
  let released = false;
  const reservationTxId =
    localReservationTxId ??
    (walletStatus === "reserved" && payment.walletReservationTxId
      ? payment.walletReservationTxId
      : null);
  if (reservationTxId) {
    released = await releaseReservation(reservationTxId, {
      description: `Released — trip ${tripId} is no longer payable.`,
      paymentId,
      bookingId: tripId,
    });
    if (released) walletStatus = "released";
  }

  if (ACTIVE_PAYMENT_STATUS_SET.has(payment.overallStatus)) {
    const cancelled = await prisma.payment.updateMany({
      where: {
        id: paymentId,
        overallStatus: { in: ACTIVE_PAYMENT_STATUSES },
      },
      data: {
        overallStatus: "cancelled",
        walletStatus,
        ...(payment.gatewayStatus === "pending"
          ? { gatewayStatus: "cancelled" as PaymentGatewayLegStatus }
          : {}),
      },
    });
    if (cancelled.count > 0) {
      await appendPaymentTimeline(prisma, paymentId, {
        event: "trip_not_payable",
      });
    }
  } else if (
    payment.overallStatus === "cancelled" &&
    released &&
    payment.walletStatus !== "released"
  ) {
    await prisma.payment.updateMany({
      where: {
        id: paymentId,
        overallStatus: "cancelled",
        walletStatus: payment.walletStatus,
      },
      data: { walletStatus: "released" },
    });
  }
  return false;
}

function tripNotPayableResponse() {
  return NextResponse.json(
    { errorCode: "TRIP_NOT_PAYABLE", error: "This trip is no longer payable." },
    { status: 409 },
  );
}

function resolveBookingCurrencyCode(
  booking: { currencyCode?: string | null; regionCode?: string | null } | null,
): CurrencyCode {
  const value = booking?.currencyCode;
  if (value === "EGP" || value === "SAR" || value === "AED") return value;
  return getCurrencyConfig(booking?.regionCode ?? DEFAULT_REGION).code as CurrencyCode;
}

/**
 * Create a mixed-payment session for a booking. Server computes the
 * wallet/gateway split — `useWallet` from the client is intent only, never an
 * amount. Wallet portion is RESERVED (not debited) until Kashier confirms.
 */
export async function POST(req: NextRequest) {
  const invalidRequest = validateMutationRequest(req);
  if (invalidRequest) return invalidRequest;

  const session = await getSession();
  if (!session)
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  let bookingId: string;
  let useWallet = false;
  try {
    const body = await req.json();
    bookingId = body.bookingId;
    useWallet = Boolean(body.useWallet);
  } catch {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }

  if (typeof bookingId !== "string" || !isValidEntityId(bookingId))
    return NextResponse.json({ error: "Invalid bookingId" }, { status: 400 });

  const resolved = await resolvePayableBooking(bookingId, session.userId);

  if (
    !resolved ||
    (resolved.kind === "request" &&
      !["pending", "failed"].includes(resolved.paymentStatus))
  ) {
    return NextResponse.json(
      { error: "Request not found or already paid." },
      { status: 404 },
    );
  }

  const booking = resolved.doc;

  if (resolved.kind === "trip" && !isStandaloneTripPayable(resolved)) {
    const error =
      resolved.status === "waiting_list"
        ? "This trip is waiting for admin approval and cannot be paid yet."
        : resolved.status === "rejected"
          ? "This trip was rejected and cannot be paid."
          : resolved.status === "cancelled" || resolved.status === "time_out"
            ? "This trip is no longer payable."
            : resolved.paymentStatus === "paid"
              ? "This trip has already been paid."
              : "This trip is not ready for payment.";
    return NextResponse.json(
      { errorCode: "TRIP_NOT_PAYABLE", error },
      { status: 409 },
    );
  }

  if (resolved.kind === "request" && resolved.status === "waiting_list") {
    return NextResponse.json(
      { error: "This shared-ride request is waiting for admin approval." },
      { status: 409 },
    );
  }

  if (resolved.kind === "request" && resolved.status === "rejected") {
    return NextResponse.json(
      { error: "This shared-ride request was rejected and cannot be paid." },
      { status: 409 },
    );
  }

  if (resolved.kind === "request") {
    const requestTripsRaw = await prisma.trip.findMany({
      where: { requestId: booking.id },
      select: { status: true, priceMinor: true },
    });
    const requestTrips = requestTripsRaw.map((t) => ({
      status: t.status,
      priceEgp: fromMinor(t.priceMinor),
    }));
    const block = getRequestPaymentSessionBlock(
      {
        status: resolved.status,
        paymentStatus: resolved.paymentStatus,
        amountEgp: Number(resolved.amountEgp),
      },
      requestTrips,
    );
    if (block) {
      const message =
        block === "REQUEST_CANCELLED"
          ? "This Request has been cancelled and cannot be paid."
          : block === "REQUEST_NO_REMAINING_TRIPS"
            ? "This Request has no remaining trips to pay for."
            : block === "REQUEST_AMOUNT_MISMATCH"
              ? "The Request total changed. Refresh and try again."
              : "This Request is not ready for payment.";
      return NextResponse.json(
        { errorCode: block, error: message },
        { status: 409 },
      );
    }
  }

  if (resolved.kind === "request" && resolved.status === "approved") {
    const trips = await prisma.trip.findMany({
      where: {
        requestId: booking.id,
        status: { not: "cancelled" },
      },
      select: { date: true, pickupTime: true },
    });
    if (hasPastTrip(trips, getCairoNowParts())) {
      return NextResponse.json(
        {
          errorCode: "APPROVED_TRIP_IN_PAST",
          error:
            "This request has a trip whose pickup time has passed. Please book again.",
        },
        { status: 409 },
      );
    }
  }
  if (
    resolved.kind === "trip" &&
    isApprovedTripPickupPast(
      {
        status: resolved.status,
        date: resolved.doc.date,
        pickupTime: resolved.doc.pickupTime,
      },
      getCairoNowParts(),
    )
  ) {
    return NextResponse.json(
      {
        errorCode: "APPROVED_TRIP_IN_PAST",
        error:
          "This request has a trip whose pickup time has passed. Please book again.",
      },
      { status: 409 },
    );
  }

  let totalEgp = Number(resolved.amountEgp);
  if (!Number.isFinite(totalEgp) || totalEgp < 0)
    return NextResponse.json(
      { error: "Invalid booking amount." },
      { status: 400 },
    );

  // ── Server-side split (NEVER trust client) ──
  let walletAmount = 0;
  let availableWalletEgp = 0;
  if (useWallet) {
    const wallet = await getOrCreateWallet(session.userId);
    availableWalletEgp = Math.max(
      0,
      (wallet.balanceEgp ?? 0) - (wallet.reservedBalanceEgp ?? 0),
    );
    walletAmount = Math.min(totalEgp, availableWalletEgp);
  }
  if (resolved.kind === "trip") {
    const split = splitTripPaymentAmount(
      totalEgp,
      availableWalletEgp,
      useWallet,
    );
    totalEgp = split.totalEgp;
    walletAmount = split.walletAmountEgp;
  }
  const gatewayAmount = totalEgp - walletAmount;
  let appUrl: string | null = null;
  if (gatewayAmount > 0) {
    const validation = validatePaymentAppUrl(process.env.APP_URL, {
      nodeEnv: process.env.NODE_ENV,
      appEnv: process.env.APP_ENV,
      kashierMode: process.env.KASHIER_MODE,
      preferredOrigin: new URL(req.url).origin,
    });
    if (!validation.valid) {
      console.error("Invalid APP_URL for Kashier session", {
        host: validation.host,
      });
      return NextResponse.json(
        {
          errorCode: "INVALID_APP_URL",
          error: "APP_URL must be an absolute public URL for payment checkout.",
        },
        { status: 500 },
      );
    }
    appUrl = validation.baseUrl;
  }

  // ── Create Payment aggregate ──
  let payment: Payment | undefined;
  let tripChangedDuringSessionCreation = false;
  const requestSessionState: {
    changed: boolean;
    block:
      | ReturnType<typeof getRequestPaymentSessionBlock>
      | "REQUEST_CHANGED"
      | null;
  } = { changed: false, block: null };

  try {
    const bookingCurrencyCode = resolveBookingCurrencyCode(
      booking as { currencyCode?: string | null; regionCode?: string | null },
    );
    const createPaymentInTx = async (tx: Parameters<Parameters<typeof withTx>[0]>[0]) => {
      const created = await tx.payment.create({
        data: {
          id: newEntityId(),
          userId: session.userId,
          bookingId: booking.id,
          currencyCode: bookingCurrencyCode,
          totalMinor: toMinor(totalEgp),
          walletAmountMinor: toMinor(walletAmount),
          gatewayAmountMinor: toMinor(gatewayAmount),
          walletStatus: (resolved.kind === "trip"
            ? "none"
            : walletAmount > 0
              ? "reserved"
              : "none") as PaymentWalletLegStatus,
          gatewayStatus: (gatewayAmount > 0
            ? "pending"
            : "none") as PaymentGatewayLegStatus,
          overallStatus: "created",
        },
      });
      await appendPaymentTimeline(tx, created.id, {
        event: "payment_created",
        detail: `Total ${totalEgp} EGP (wallet ${walletAmount}, gateway ${gatewayAmount})`,
      });
      return created;
    };

    if (resolved.kind === "trip") {
      await withTx(async (tx) => {
        tripChangedDuringSessionCreation = false;
        const reset = await tx.trip.updateMany({
          where: {
            id: bookingId,
            requestId: null,
            status: { in: ["pending_payment", "approved"] },
            paymentStatus: { in: ["pending", "failed"] },
          },
          data: {
            updatedAt: new Date(),
            ...(shouldResetFailedTripForRetry(
              resolved.status,
              resolved.paymentStatus,
            )
              ? { paymentStatus: "pending" }
              : {}),
          },
        });
        if (reset.count !== 1) {
          tripChangedDuringSessionCreation = true;
          return;
        }
        payment = await createPaymentInTx(tx);
      });
      if (tripChangedDuringSessionCreation) {
        return NextResponse.json(
          { error: "This trip changed while creating the payment session." },
          { status: 409 },
        );
      }
    } else {
      await withTx(async (tx) => {
        requestSessionState.changed = false;
        requestSessionState.block = null;
        const currentRequestRow = await tx.request.findFirst({
          where: { id: bookingId, userId: session.userId },
          select: { status: true, paymentStatus: true, amountMinor: true },
        });
        if (!currentRequestRow) {
          requestSessionState.changed = true;
          return;
        }
        const currentRequest = {
          status: currentRequestRow.status,
          paymentStatus: currentRequestRow.paymentStatus,
          amountEgp: fromMinor(currentRequestRow.amountMinor),
        };
        const currentTripsRaw = await tx.trip.findMany({
          where: { requestId: bookingId },
          select: { status: true, priceMinor: true },
        });
        const currentTrips = currentTripsRaw.map((t) => ({
          status: t.status,
          priceEgp: fromMinor(t.priceMinor),
        }));
        requestSessionState.block = getRequestPaymentSessionBlock(
          currentRequest,
          currentTrips,
        );
        if (
          !requestSessionState.block &&
          currentRequest.amountEgp !== Number(resolved.amountEgp)
        ) {
          requestSessionState.block = "REQUEST_AMOUNT_MISMATCH";
        }
        if (requestSessionState.block) return;

        const requestLock = await tx.request.updateMany({
          where: {
            id: bookingId,
            userId: session.userId,
            status: currentRequestRow.status,
            paymentStatus: currentRequestRow.paymentStatus,
            amountMinor: currentRequestRow.amountMinor,
          },
          data: { updatedAt: new Date() },
        });
        if (requestLock.count !== 1) {
          requestSessionState.changed = true;
          return;
        }
        payment = await createPaymentInTx(tx);
      });
      if (requestSessionState.changed || requestSessionState.block) {
        const code = requestSessionState.changed
          ? "REQUEST_CHANGED"
          : requestSessionState.block;
        return NextResponse.json(
          {
            errorCode: code,
            error:
              code === "REQUEST_AMOUNT_MISMATCH"
                ? "The Request total changed. Refresh and try again."
                : "This Request changed while creating the payment session.",
          },
          { status: 409 },
        );
      }
    }
  } catch (err) {
    if (isPrismaUniqueViolation(err)) {
      const existing = await prisma.payment.findFirst({
        where: {
          bookingId: booking.id,
          overallStatus: {
            in: ["created", "wallet_reserved", "kashier_pending"],
          },
        },
        orderBy: { createdAt: "desc" },
        select: { id: true },
      });
      return NextResponse.json(
        {
          error: "A payment is already in progress for this booking.",
          paymentId: existing ? existing.id : null,
        },
        { status: 409 },
      );
    }
    throw err;
  }

  if (!payment) {
    throw new Error("Payment record was not created.");
  }

  if (
    resolved.kind === "trip" &&
    !(await tripPaymentCanContinue(bookingId, payment.id))
  ) {
    return tripNotPayableResponse();
  }

  // ── Wallet reservation (if any) ──
  let reservationTxId: string | null = null;
  if (walletAmount > 0) {
    if (
      resolved.kind === "trip" &&
      !(await tripPaymentCanContinue(bookingId, payment.id))
    ) {
      return tripNotPayableResponse();
    }
    const reserved = await reserveWallet(session.userId, walletAmount, {
      description: `Reserved for booking ${booking.id}`,
      paymentId: payment.id,
      bookingId: booking.id,
    });
    if (!reserved) {
      if (
        resolved.kind === "trip" &&
        !(await tripPaymentCanContinue(bookingId, payment.id))
      ) {
        return tripNotPayableResponse();
      }
      await prisma.payment.updateMany({
        where:
          resolved.kind === "trip"
            ? {
                id: payment.id,
                overallStatus: { in: ACTIVE_PAYMENT_STATUSES },
              }
            : { id: payment.id },
        data: { overallStatus: "failed", walletStatus: "none" },
      });
      await appendPaymentTimeline(prisma, payment.id, {
        event: "wallet_reservation_failed",
      });
      return NextResponse.json(
        {
          error: "Wallet reservation failed — insufficient available balance.",
        },
        { status: 402 },
      );
    }
    reservationTxId = reserved.transactionId;
    const reservationTransition = await prisma.payment.updateMany({
      where:
        resolved.kind === "trip"
          ? { id: payment.id, overallStatus: "created" }
          : { id: payment.id },
      data: {
        walletReservationTxId: reservationTxId,
        overallStatus: "wallet_reserved",
        walletStatus: "reserved",
      },
    });
    if (reservationTransition.count === 1) {
      await appendPaymentTimeline(prisma, payment.id, {
        event: "wallet_reserved",
        detail: `${walletAmount} EGP`,
      });
    }
    if (resolved.kind === "trip" && reservationTransition.count !== 1) {
      await releaseReservation(reservationTxId, {
        description: `Released — trip ${booking.id} is no longer payable.`,
        paymentId: payment.id,
        bookingId: booking.id,
      });
      await tripPaymentCanContinue(bookingId, payment.id);
      return tripNotPayableResponse();
    }
  }

  // ── Wallet-only fast path (no Kashier call) ──
  if (gatewayAmount === 0) {
    if (resolved.kind === "trip") {
      const settlement = await settleStandaloneTripPayment(
        booking.id,
        payment.id,
      );

      if (
        settlement === "already_paid" ||
        settlement === "blocked" ||
        settlement === "missing"
      ) {
        if (reservationTxId) {
          await releaseReservation(reservationTxId, {
            description: `Released — trip is no longer payable`,
            paymentId: payment.id,
            bookingId: booking.id,
          });
        }
        await prisma.payment.updateMany({
          where: {
            id: payment.id,
            overallStatus: { in: ACTIVE_PAYMENT_STATUSES },
          },
          data: {
            overallStatus: "cancelled",
            walletStatus: walletAmount > 0 ? "released" : "none",
          },
        });
        await appendPaymentTimeline(prisma, payment.id, {
          event: "trip_not_payable",
        });
        return NextResponse.json(
          {
            errorCode: "TRIP_NOT_PAYABLE",
            error: "This trip is no longer payable.",
          },
          { status: 409 },
        );
      }
      if (settlement === "capture_failed") {
        if (reservationTxId) {
          await releaseReservation(reservationTxId, {
            description: `Released — wallet capture failed`,
            paymentId: payment.id,
            bookingId: booking.id,
          });
        }
        await prisma.payment.updateMany({
          where: {
            id: payment.id,
            overallStatus: { in: ["created", "wallet_reserved"] },
          },
          data: { overallStatus: "failed" },
        });
        await appendPaymentTimeline(prisma, payment.id, {
          event: "wallet_capture_failed",
        });
        return NextResponse.json(
          { error: "Wallet capture failed." },
          { status: 500 },
        );
      }
      if (settlement === "settled") {
        await notifyAdminsOfPaidTrip(booking.id);
        await createNotification({
          userId: session.userId,
          type: "payment_paid",
          title: "Payment completed",
          body: "Your trip payment was successful.",
          data: {
            tripId: booking.id,
            linkUrl: `/my-trips/${booking.id}`,
            paymentId: payment.id,
          },
        });
      }

      return NextResponse.json({
        walletOnly: true,
        paymentId: payment.id,
        redirect: `/checkout/callback?bookingId=${bookingId}&paymentId=${payment.id}`,
      });
    }

    const settlement = await settleRequestPayment(booking.id, {
      paymentId: payment.id,
    });
    if (settlement === "capture_failed") {
      return NextResponse.json(
        { error: "Wallet capture failed; retry payment verification." },
        { status: 500 },
      );
    }
    if (settlement === "not_settled") {
      if (reservationTxId) {
        await releaseReservation(reservationTxId, {
          description: `Released — booking ${booking.id} was no longer payable.`,
          paymentId: payment.id,
          bookingId: booking.id,
        });
      }
      await prisma.payment.update({
        where: { id: payment.id },
        data: {
          overallStatus: "cancelled",
          walletStatus: walletAmount > 0 ? "released" : "none",
        },
      });
      await appendPaymentTimeline(prisma, payment.id, {
        event: "booking_not_payable",
      });
      return NextResponse.json(
        { error: "Booking is no longer payable." },
        { status: 409 },
      );
    }

    return NextResponse.json({
      walletOnly: true,
      paymentId: payment.id,
      redirect: `/checkout/callback?bookingId=${bookingId}&paymentId=${payment.id}`,
    });
  }

  // ── Mixed / card-only: create Kashier session ──
  if (
    !process.env.KASHIER_API_KEY ||
    !process.env.KASHIER_SECRET_KEY ||
    !process.env.KASHIER_MERCHANT_ID
  ) {
    if (reservationTxId) {
      await releaseReservation(reservationTxId, {
        description: `Released — gateway unavailable`,
        paymentId: payment.id,
        bookingId: booking.id,
      });
    }
    await prisma.payment.updateMany({
      where:
        resolved.kind === "trip"
          ? {
              id: payment.id,
              overallStatus: { in: ACTIVE_PAYMENT_STATUSES },
            }
          : { id: payment.id },
      data: {
        overallStatus: "failed",
        walletStatus: walletAmount > 0 ? "released" : "none",
        gatewayStatus: "failed",
      },
    });
    await appendPaymentTimeline(prisma, payment.id, {
      event: "kashier_credentials_missing",
    });
    return NextResponse.json(
      { error: "Kashier credentials are not configured on the server." },
      { status: 500 },
    );
  }

  const expireAt = new Date(
    Date.now() + KASHIER_SESSION_DURATION_MS,
  ).toISOString();

  const bookingCurrencyCode = resolveBookingCurrencyCode(
    booking as { currencyCode?: string | null; regionCode?: string | null },
  );
  const kashierBody = {
    merchantOrderId: payment.id,
    merchantId: process.env.KASHIER_MERCHANT_ID!,
    amount:
      resolved.kind === "trip"
        ? formatKashierAmount(gatewayAmount)
        : String(gatewayAmount),
    currency: bookingCurrencyCode,
    paymentType: "credit",
    type: "one-time",
    maxFailureAttempts: 3,
    expireAt,
    display: "en",
    allowedMethods: "card,wallet",
    customer: { email: session.email, reference: String(session.userId) },
    merchantRedirect: `${appUrl}/checkout/callback?bookingId=${bookingId}&paymentId=${payment.id}`,
    serverWebhook: `${appUrl}/api/payments/webhook`,
  };

  if (
    resolved.kind === "trip" &&
    !(await tripPaymentCanContinue(bookingId, payment.id, reservationTxId))
  ) {
    return tripNotPayableResponse();
  }

  let kashierRes: Response;
  try {
    kashierRes = await fetch(KASHIER_URL, {
      method: "POST",
      headers: {
        Authorization: process.env.KASHIER_SECRET_KEY!,
        "api-key": process.env.KASHIER_API_KEY!,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(kashierBody),
    });
  } catch (err) {
    const cause = err instanceof Error ? err.cause : undefined;
    const causeCode =
      cause && typeof cause === "object" && "code" in cause
        ? cause.code
        : undefined;
    console.error("Kashier session request failed:", {
      name: err instanceof Error ? err.name : "UnknownError",
      causeCode: typeof causeCode === "string" ? causeCode : undefined,
    });
    if (reservationTxId) {
      await releaseReservation(reservationTxId, {
        description: `Released — gateway unreachable`,
        paymentId: payment.id,
        bookingId: booking.id,
      });
    }
    await prisma.payment.updateMany({
      where:
        resolved.kind === "trip"
          ? {
              id: payment.id,
              overallStatus: { in: ACTIVE_PAYMENT_STATUSES },
            }
          : { id: payment.id },
      data: {
        overallStatus: "failed",
        walletStatus: walletAmount > 0 ? "released" : "none",
        gatewayStatus: "failed",
      },
    });
    await appendPaymentTimeline(prisma, payment.id, {
      event: "kashier_unreachable",
    });
    return NextResponse.json(
      { error: "Failed to reach payment gateway." },
      { status: 502 },
    );
  }

  const kashierText = await kashierRes.text();
  let kashierData: Record<string, unknown> | null = null;
  try {
    kashierData = JSON.parse(kashierText) as Record<string, unknown>;
  } catch {
    console.error("Kashier non-JSON response", kashierRes.status);
    if (reservationTxId) {
      await releaseReservation(reservationTxId, {
        description: `Released — gateway error`,
        paymentId: payment.id,
        bookingId: booking.id,
      });
    }
    if (resolved.kind === "trip") {
      await prisma.payment.updateMany({
        where: {
          id: payment.id,
          overallStatus: { in: ACTIVE_PAYMENT_STATUSES },
        },
        data: {
          overallStatus: "failed",
          walletStatus: walletAmount > 0 ? "released" : "none",
          gatewayStatus: "failed",
        },
      });
      await appendPaymentTimeline(prisma, payment.id, {
        event: "kashier_invalid_response",
      });
    }
    return NextResponse.json(
      { error: "Payment gateway returned non-JSON response" },
      { status: 502 },
    );
  }

  if (!kashierRes.ok || !kashierData?.sessionUrl) {
    console.error(
      "Kashier session error:",
      kashierRes.status,
      safeKashierErrorFields(kashierData ?? {}),
    );
    if (reservationTxId) {
      await releaseReservation(reservationTxId, {
        description: `Released — gateway rejected session`,
        paymentId: payment.id,
        bookingId: booking.id,
      });
    }
    await prisma.payment.updateMany({
      where:
        resolved.kind === "trip"
          ? {
              id: payment.id,
              overallStatus: { in: ACTIVE_PAYMENT_STATUSES },
            }
          : { id: payment.id },
      data: {
        overallStatus: "failed",
        walletStatus: walletAmount > 0 ? "released" : "none",
        gatewayStatus: "failed",
      },
    });
    await appendPaymentTimeline(prisma, payment.id, {
      event: "kashier_session_rejected",
    });
    return NextResponse.json(
      { error: "Payment gateway rejected the request." },
      { status: 502 },
    );
  }

  const kashierSessionId = String(kashierData._id ?? "");
  const sessionTransition = await prisma.payment.updateMany({
    where:
      resolved.kind === "trip"
        ? {
            id: payment.id,
            overallStatus: { in: ["created", "wallet_reserved"] },
          }
        : { id: payment.id },
    data: {
      kashierSessionId,
      kashierOrderId: payment.id,
      overallStatus: "kashier_pending",
    },
  });
  if (sessionTransition.count === 1) {
    await appendPaymentTimeline(prisma, payment.id, {
      event: "kashier_session_created",
      detail: `${gatewayAmount} EGP`,
    });
  }
  if (resolved.kind === "trip" && sessionTransition.count !== 1) {
    if (reservationTxId) {
      await releaseReservation(reservationTxId, {
        description: `Released — trip ${booking.id} is no longer payable.`,
        paymentId: payment.id,
        bookingId: booking.id,
      });
    }
    await tripPaymentCanContinue(bookingId, payment.id);
    return tripNotPayableResponse();
  }

  // Keep booking-level Kashier hints for legacy readers.
  if (resolved.kind === "request") {
    await prisma.request.update({
      where: { id: bookingId },
      data: {
        kashierSessionId,
        kashierOrderId: payment.id,
      },
    });
  } else {
    await prisma.trip.updateMany({
      where: {
        id: bookingId,
        requestId: null,
        status: { in: ["pending_payment", "approved"] },
        paymentStatus: { in: ["pending", "failed"] },
      },
      data: {
        kashierSessionId,
        kashierOrderId: payment.id,
      },
    });
  }

  const representativeTripId =
    resolved.kind === "trip"
      ? resolved.doc.id
      : resolved.doc.tripIds?.[0]
        ? String(resolved.doc.tripIds[0])
        : (
            await prisma.trip.findFirst({
              where: { requestId: booking.id },
              orderBy: [{ date: "asc" }, { cycleIndex: "asc" }],
              select: { id: true },
            })
          )?.id ?? "";

  await createNotification({
    userId: session.userId,
    type: "payment_required",
    title: "Complete your payment",
    body: "Your booking is waiting for payment. Continue checkout to secure your trip.",
    data: {
      bookingId,
      paymentId: payment.id,
      ...(representativeTripId
        ? {
            tripId: representativeTripId,
            linkUrl: `/my-trips/${representativeTripId}`,
          }
        : { linkUrl: "/my-trips" }),
    },
  });

  return NextResponse.json({
    sessionUrl: kashierData.sessionUrl,
    paymentId: payment.id,
    walletAmountEgp: walletAmount,
    gatewayAmountEgp: gatewayAmount,
  });
}
