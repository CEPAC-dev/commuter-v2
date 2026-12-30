import { prisma } from "@/lib/db/prisma";
import { isValidEntityId, newEntityId } from "@/lib/db/ids";
import { fromMinor } from "@/lib/db/money";
import { sendPushPayloadToUser } from "@/lib/notifications/webPush";
import { latePaymentDedupeKey } from "@/lib/phase8bGuards";
import { waitingListTripBatchDedupeKey } from "@/lib/admin/waitingList";
import { sanitizePickupPinFields } from "@/lib/pickupPinSafety";
import { Prisma } from "@prisma/client";

export async function notifyAdmins(input: {
  eventType:
    | "paid_trip_created"
    | "completed_paid_trip"
    | "waiting_list_trip_created"
    | "admin_campaign_claim"
    | "late_gateway_payment"
    | "station_suggestion_requested"
    | "trip_chat_reported"
    | "ride_incident_reported"
    | "ride_incident_withdrawn";
  dedupeKey: string;
  title: string;
  body: string;
  data: Record<string, unknown>;
}) {
  const safeInput = sanitizePickupPinFields(input) as typeof input;
  const admins = await prisma.user.findMany({
    where: { role: "admin" },
    select: { id: true },
  });

  await Promise.all(
    admins.map(async (admin) => {
      try {
        await prisma.adminActivityNotification.create({
          data: {
            id: newEntityId(),
            adminId: admin.id,
            eventType: safeInput.eventType,
            dedupeKey: safeInput.dedupeKey,
            title: safeInput.title,
            body: safeInput.body,
            data: safeInput.data as Prisma.InputJsonValue,
          },
        });
        await sendPushPayloadToUser(admin.id, {
          id: safeInput.dedupeKey,
          title: safeInput.title,
          body: safeInput.body,
          data: safeInput.data,
          url:
            typeof safeInput.data.href === "string"
              ? safeInput.data.href
              : "/admin/alerts",
        });
      } catch (error) {
        if (
          !(error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002")
        ) {
          throw error;
        }
      }
    }),
  );
}

export async function notifyAdminsOfRideIncident(input: {
  incidentId: string;
  rideId: string;
  rideNumber: number;
  incidentType: string;
  rideStatusAtReport: "confirmed" | "active";
}) {
  await notifyAdmins({
    eventType: "ride_incident_reported",
    dedupeKey: `ride-incident:${input.incidentId}`,
    title: `Problem reported for ride #${input.rideNumber}`,
    body: `${input.incidentType} reported while ride was ${input.rideStatusAtReport}.`,
    data: {
      incidentId: input.incidentId,
      rideId: input.rideId,
      rideNumber: input.rideNumber,
      incidentType: input.incidentType,
      rideStatusAtReport: input.rideStatusAtReport,
      href: "/admin/alerts",
    },
  });
}

export async function notifyAdminsOfRideIncidentWithdrawn(input: {
  incidentId: string;
  rideId: string;
  rideNumber: number;
}) {
  try {
    await notifyAdmins({
      eventType: "ride_incident_withdrawn",
      dedupeKey: `ride-incident:${input.incidentId}:withdrawn`,
      title: `Incident report withdrawn for ride #${input.rideNumber}`,
      body: `The driver withdrew the report for ride #${input.rideNumber}.`,
      data: {
        incidentId: input.incidentId,
        rideId: input.rideId,
        rideNumber: input.rideNumber,
        href: "/admin/incidents",
      },
    });
  } catch {
    console.error("[ride-incident] Admin withdrawal notification failed");
  }
}

export async function notifyAdminsOfCompletedPaidTrip(tripId: string) {
  try {
    if (!isValidEntityId(tripId)) return;
    const trip = await prisma.trip.findFirst({
      where: { id: tripId, status: "completed", paymentStatus: "paid" },
      select: {
        id: true,
        tripNumber: true,
        userId: true,
        date: true,
        pickupAddress: true,
        dropoffAddress: true,
        priceMinor: true,
        vehicleType: true,
      },
    });
    if (!trip) return;

    const user = await prisma.user.findUnique({
      where: { id: trip.userId },
      select: { name: true, userNumber: true, phone: true, email: true },
    });
    const userName = user?.name ?? "Unknown user";
    const priceEgp = fromMinor(trip.priceMinor);
    await notifyAdmins({
      eventType: "completed_paid_trip",
      dedupeKey: `trip:${trip.id}:completed_paid`,
      title: `Completed paid trip #${trip.tripNumber}`,
      body: `${userName} completed a paid trip (${priceEgp} EGP).`,
      data: {
        tripId: trip.id,
        tripNumber: trip.tripNumber,
        userId: trip.userId,
        userName,
        userNumber: user?.userNumber ?? null,
        phone: user?.phone ?? "",
        email: user?.email ?? "",
        date: trip.date,
        priceEgp,
        vehicleType: trip.vehicleType,
        pickup: trip.pickupAddress ?? "",
        dropoff: trip.dropoffAddress ?? "",
        href: "/admin/trips",
      },
    });
  } catch (error) {
    console.error("Admin completed-trip alert creation failed:", error);
  }
}

export async function notifyAdminsOfPaidTrip(tripId: string) {
  try {
    if (!isValidEntityId(tripId)) return;
    const trip = await prisma.trip.findFirst({
      where: { id: tripId, paymentStatus: "paid" },
      select: {
        id: true,
        tripNumber: true,
        userId: true,
        date: true,
        pickupAddress: true,
        dropoffAddress: true,
        priceMinor: true,
        vehicleType: true,
        status: true,
      },
    });
    if (!trip) return;

    const user = await prisma.user.findUnique({
      where: { id: trip.userId },
      select: { name: true, userNumber: true, phone: true, email: true },
    });
    const userName = user?.name ?? "Unknown user";
    const priceEgp = fromMinor(trip.priceMinor);
    await notifyAdmins({
      eventType: "paid_trip_created",
      dedupeKey: `trip:${trip.id}:paid`,
      title: `New paid trip #${trip.tripNumber}`,
      body: `${userName} paid ${priceEgp} EGP for a trip.`,
      data: {
        tripId: trip.id,
        tripNumber: trip.tripNumber,
        tripStatus: trip.status,
        userId: trip.userId,
        userName,
        userNumber: user?.userNumber ?? null,
        phone: user?.phone ?? "",
        email: user?.email ?? "",
        date: trip.date,
        priceEgp,
        vehicleType: trip.vehicleType,
        pickup: trip.pickupAddress ?? "",
        dropoff: trip.dropoffAddress ?? "",
        href: "/admin/trips",
      },
    });
  } catch (error) {
    console.error("Admin paid-trip alert creation failed:", error);
  }
}

export async function notifyAdminsOfLateTripPayment(
  paymentId: string,
  tripId: string,
) {
  try {
    if (!isValidEntityId(paymentId) || !isValidEntityId(tripId)) return;
    const [payment, trip] = await Promise.all([
      prisma.payment.findUnique({
        where: { id: paymentId },
        select: { userId: true, gatewayAmountMinor: true, kashierOrderId: true },
      }),
      prisma.trip.findFirst({
        where: {
          id: tripId,
          status: { in: ["cancelled", "time_out", "rejected"] },
        },
        select: { id: true, tripNumber: true, userId: true, status: true },
      }),
    ]);
    if (!payment || !trip) return;

    const user = await prisma.user.findUnique({
      where: { id: trip.userId },
      select: { name: true, userNumber: true, phone: true, email: true },
    });
    const userName = user?.name ?? "Unknown user";
    const gatewayAmountEgp = fromMinor(payment.gatewayAmountMinor);
    await notifyAdmins({
      eventType: "late_gateway_payment",
      dedupeKey: latePaymentDedupeKey(paymentId),
      title: `Late gateway charge for trip #${trip.tripNumber}`,
      body: `${userName} was charged ${gatewayAmountEgp} EGP after the trip became ${trip.status}.`,
      data: {
        paymentId,
        tripId,
        tripNumber: trip.tripNumber,
        tripStatus: trip.status,
        userId: trip.userId,
        userName,
        userNumber: user?.userNumber ?? null,
        email: user?.email ?? "",
        gatewayAmountEgp,
        kashierOrderId: payment.kashierOrderId ?? null,
        href: `/admin/transactions/${paymentId}`,
      },
    });
  } catch (error) {
    console.error("Admin late-payment alert creation failed:", error);
  }
}

export async function notifyAdminsOfRequestPaymentIssue(input: {
  paymentId: string;
  requestId: string;
  paidAmountEgp: number;
  expectedAmountEgp: number;
  reason: string;
}) {
  try {
    if (!isValidEntityId(input.paymentId) || !isValidEntityId(input.requestId)) {
      return;
    }
    await notifyAdmins({
      eventType: "late_gateway_payment",
      dedupeKey: latePaymentDedupeKey(input.paymentId),
      title: `Request payment needs review`,
      body: `Request ${input.requestId}: paid ${input.paidAmountEgp} EGP; expected ${input.expectedAmountEgp} EGP. ${input.reason}.`,
      data: {
        paymentId: input.paymentId,
        requestId: input.requestId,
        paidAmountEgp: input.paidAmountEgp,
        expectedAmountEgp: input.expectedAmountEgp,
        reason: input.reason,
        href: `/admin/transactions/${input.paymentId}`,
      },
    });
  } catch (error) {
    console.error("Admin Request payment alert creation failed:", error);
  }
}

export async function notifyAdminsOfWaitingListTrip(tripId: string) {
  try {
    if (!isValidEntityId(tripId)) return;
    const trip = await prisma.trip.findFirst({
      where: {
        id: tripId,
        status: { in: ["pending_payment", "waiting_list"] },
        paymentStatus: "pending",
      },
      select: {
        id: true,
        tripNumber: true,
        requestId: true,
        userId: true,
        date: true,
        pickupAddress: true,
        dropoffAddress: true,
        priceMinor: true,
        vehicleType: true,
        status: true,
      },
    });
    if (!trip) return;

    let requestId: string | null = null;
    if (trip.requestId) {
      const request = await prisma.request.findFirst({
        where: { id: trip.requestId, status: "waiting_list" },
        select: { id: true },
      });
      if (!request) return;
      requestId = request.id;
    } else if (trip.status !== "waiting_list") {
      return;
    }

    const user = await prisma.user.findUnique({
      where: { id: trip.userId },
      select: { name: true, userNumber: true, phone: true, email: true },
    });
    const userName = user?.name ?? "Unknown user";
    const priceEgp = fromMinor(trip.priceMinor);
    await notifyAdmins({
      eventType: "waiting_list_trip_created",
      dedupeKey: `trip:${trip.id}:waiting_list_created`,
      title: `New waiting-list trip #${trip.tripNumber}`,
      body: `${userName} submitted a trip that needs waiting-list review.`,
      data: {
        tripId: trip.id,
        tripNumber: trip.tripNumber,
        ...(requestId ? { requestId } : { bookingId: trip.id }),
        userId: trip.userId,
        userName,
        userNumber: user?.userNumber ?? null,
        phone: user?.phone ?? "",
        email: user?.email ?? "",
        date: trip.date,
        priceEgp,
        vehicleType: trip.vehicleType,
        pickup: trip.pickupAddress ?? "",
        dropoff: trip.dropoffAddress ?? "",
        href: "/admin/waiting-list",
      },
    });
  } catch (error) {
    console.error("Admin waiting-list trip alert creation failed:", error);
  }
}

export async function notifyAdminsOfWaitingListTripBatch(input: {
  batchId: string;
  userId: string;
  tripCount: number;
  date: string;
  routeSummary: string;
}) {
  try {
    if (!isValidEntityId(input.userId)) return;
    const user = await prisma.user.findUnique({
      where: { id: input.userId },
      select: { name: true, userNumber: true, phone: true, email: true },
    });
    const userName = user?.name ?? "Unknown user";
    await notifyAdmins({
      eventType: "waiting_list_trip_created",
      dedupeKey: waitingListTripBatchDedupeKey(input.batchId),
      title: `${input.tripCount} new waiting-list trips`,
      body: `${userName} submitted ${input.tripCount} trips for waiting-list review.`,
      data: {
        batchId: input.batchId,
        userId: input.userId,
        userName,
        userNumber: user?.userNumber ?? null,
        phone: user?.phone ?? "",
        email: user?.email ?? "",
        date: input.date,
        tripCount: input.tripCount,
        routeSummary: input.routeSummary,
        href: "/admin/waiting-list",
      },
    });
  } catch (error) {
    console.error("Admin waiting-list batch alert creation failed:", error);
  }
}

export async function notifyAdminsOfWaitingListRequest(input: {
  requestId: string;
  userId: string;
  tripCount: number;
  date: string;
  routeSummary: string;
}) {
  try {
    if (!isValidEntityId(input.requestId) || !isValidEntityId(input.userId)) {
      return;
    }
    const user = await prisma.user.findUnique({
      where: { id: input.userId },
      select: { name: true, userNumber: true, phone: true, email: true },
    });
    await notifyAdmins({
      eventType: "waiting_list_trip_created",
      dedupeKey: `request:${input.requestId}:waiting_list_created`,
      title: "New multi-day waiting-list Request",
      body: `${user?.name ?? "Unknown user"} submitted a ${input.tripCount}-day Request for review.`,
      data: {
        requestId: input.requestId,
        userId: input.userId,
        userName: user?.name ?? "Unknown user",
        userNumber: user?.userNumber ?? null,
        phone: user?.phone ?? "",
        email: user?.email ?? "",
        date: input.date,
        tripCount: input.tripCount,
        routeSummary: input.routeSummary,
        href: "/admin/waiting-list",
      },
    });
  } catch (error) {
    console.error("Admin waiting-list Request alert creation failed:", error);
  }
}

export async function syncPaidTripsForRequest(requestId: string) {
  await prisma.trip.updateMany({
    where: { requestId },
    data: { paymentStatus: "paid" },
  });
  await prisma.trip.updateMany({
    where: { requestId, status: "pending_payment" },
    data: { status: "submitted" },
  });

  try {
    const paidTrips = await prisma.trip.findMany({
      where: { requestId, paymentStatus: "paid" },
      select: { id: true },
    });
    await Promise.all(
      paidTrips.map((trip) => notifyAdminsOfPaidTrip(trip.id)),
    );

    const completedTrips = await prisma.trip.findMany({
      where: { requestId, status: "completed", paymentStatus: "paid" },
      select: { id: true },
    });
    await Promise.all(
      completedTrips.map((trip) => notifyAdminsOfCompletedPaidTrip(trip.id)),
    );
  } catch (error) {
    console.error("Admin paid-trip alert lookup failed:", error);
  }
}

export async function notifyAdminsOfAdminCampaignClaim(userId: string) {
  if (!isValidEntityId(userId)) return;
  const user = await prisma.user.findFirst({
    where: { id: userId, referralClaimType: "admin_campaign" },
    select: {
      id: true,
      name: true,
      userNumber: true,
      phone: true,
      email: true,
      referralClaimedAt: true,
    },
  });
  if (!user) return;

  const usage = await prisma.adminReferralUsage.findUnique({
    where: { recipientUserId: user.id },
    select: { campaignId: true, rewardAmountMinor: true },
  });
  const rewardAmount = usage ? fromMinor(usage.rewardAmountMinor) : null;

  await notifyAdmins({
    eventType: "admin_campaign_claim",
    dedupeKey: `campaign-claim:user:${user.id}`,
    title: `Campaign reward claimed by ${user.name}`,
    body: `User #${user.userNumber ?? "—"} claimed an admin campaign reward${rewardAmount !== null ? ` (${rewardAmount} EGP)` : ""}.`,
    data: {
      userId: user.id,
      userName: user.name,
      userNumber: user.userNumber ?? null,
      phone: user.phone,
      email: user.email ?? "",
      claimedAt: user.referralClaimedAt?.toISOString() ?? null,
      rewardAmount,
      campaignId: usage ? usage.campaignId : null,
      href: "/admin/users",
    },
  });
}
