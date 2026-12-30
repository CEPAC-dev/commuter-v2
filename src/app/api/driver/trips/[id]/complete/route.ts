import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { prisma } from "@/lib/db/prisma";
import { isValidEntityId } from "@/lib/db/ids";
import { settleTripEarning } from "@/lib/services/tripEarnings";
import { creditReferralBonusIfEligible } from "@/lib/referral";
import { createNotification } from "@/lib/notifications/createNotification";
import { notifyAdminsOfCompletedPaidTrip } from "@/lib/notifications/adminActivity";

export async function POST(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getSession();
  if (!session || session.role !== "driver") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id: tripId } = await params;
  if (!isValidEntityId(tripId)) {
    return NextResponse.json({ error: "Invalid trip id." }, { status: 400 });
  }

  const trip = await prisma.trip.findFirst({
    where: {
      id: tripId,
      driverId: session.userId,
    },
    select: { id: true, userId: true, status: true },
  });

  if (!trip) {
    return NextResponse.json({ error: "Trip not found." }, { status: 404 });
  }

  if (trip.status === "completed") {
    await creditReferralBonusIfEligible(trip.userId, tripId);
    const balance = await settleTripEarning(tripId);
    return NextResponse.json({
      status: "completed",
      balanceEgp: balance,
      message: "Trip already completed.",
    });
  }

  if (!["active", "confirmed"].includes(trip.status)) {
    return NextResponse.json(
      { error: "Trip cannot be completed in its current state." },
      { status: 400 },
    );
  }

  await prisma.trip.update({
    where: { id: tripId },
    data: { status: "completed" },
  });
  await notifyAdminsOfCompletedPaidTrip(tripId);

  await createNotification({
    userId: trip.userId,
    type: "trip_completed",
    title: "Trip completed",
    body: "Your trip has been completed. Thanks for riding with Commuter.",
    data: { tripId },
  });

  await creditReferralBonusIfEligible(trip.userId, tripId);
  const balance = await settleTripEarning(tripId);

  return NextResponse.json({
    status: "completed",
    balanceEgp: balance,
    message: "Trip completed. Earnings added to your wallet.",
  });
}
