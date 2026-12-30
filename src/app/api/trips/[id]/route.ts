import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { prisma } from "@/lib/db/prisma";
import { getUserTrip } from "@/lib/services/trips";
import { getTripDetailViewState } from "@/lib/statusDisplay.ts";
import { canShare } from "@/lib/liveShare/eligibility";

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getSession();
  if (!session)
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await params;
  const trip = await getUserTrip(session.userId, id, true);

  if (!trip) return NextResponse.json({ error: "Not found." }, { status: 404 });

  const now = new Date();
  await prisma.tripShare
    .deleteMany({ where: { deleteAt: { lt: now } } })
    .catch(() => {});

  const [reportRow, activeLiveShareRow] = await Promise.all([
    prisma.tripReport.findFirst({
      where: { tripId: trip.id, userId: session.userId },
      select: { id: true },
    }),
    prisma.tripShare.findFirst({
      where: {
        tripId: trip.id,
        userId: session.userId,
        active: true,
        revokedAt: null,
        expiresAt: { gt: now },
        deleteAt: { gt: now },
      },
      select: { id: true },
    }),
  ]);
  const liveShareEligible = canShare(
    {
      userId: trip.userId,
      driverId: trip.driverId,
      status: trip.status,
    },
    session.userId,
    trip.rideDetails,
  );
  const { displayStatus, availableActions } = getTripDetailViewState({
    request: {
      status: trip.parentRequestStatus ?? trip.status,
      paymentStatus: trip.parentPaymentStatus ?? trip.paymentStatus,
      rejectionReason: trip.rejectionReason,
      hasPastTrip: trip.hasPastTrip,
    },
    trip,
    hasReport: Boolean(reportRow),
    liveShareEligible,
    hasActiveLiveShare: Boolean(activeLiveShareRow),
  });

  return NextResponse.json(
    {
      data: {
        ...trip,
        hasReport: Boolean(reportRow),
        displayStatus,
        availableActions,
      },
    },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
