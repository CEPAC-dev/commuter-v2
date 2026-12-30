import { NextResponse } from "next/server";
import { withTx } from "@/lib/db/prisma";
import { isValidEntityId } from "@/lib/db/ids";
import { getSession } from "@/lib/auth/session";
import { findRideDto } from "@/lib/repositories/booking.repo";
import { logDriverRejected } from "@/lib/services/logActionHelpers";

export async function POST(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getSession();
  if (!session || session.role !== "driver")
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await params;
  if (!isValidEntityId(id)) {
    return NextResponse.json(
      { error: "This ride offer is no longer available." },
      { status: 409 },
    );
  }

  const outcome = await withTx(async (tx) => {
    const ride = await tx.ride.findFirst({
      where: {
        id,
        status: "matched",
        driverId: null,
        driverOffers: {
          some: { driverId: session.userId, state: "offered" },
        },
      },
      include: { passengers: true },
    });
    if (!ride) return null;

    await tx.rideDriverOffer.update({
      where: { rideId_driverId: { rideId: id, driverId: session.userId } },
      data: { state: "rejected", updatedAt: new Date() },
    });

    const remainingOffered = await tx.rideDriverOffer.count({
      where: { rideId: id, state: "offered" },
    });
    if (remainingOffered === 0) {
      await tx.ride.updateMany({
        where: { id, status: "matched", driverId: null },
        data: { needsManualAssignment: true },
      });
    }

    const dto = await findRideDto(id, tx);
    return {
      ride: dto,
      passengers: ride.passengers.map((p) => ({
        tripId: p.tripId,
        userId: p.userId,
      })),
    };
  });

  if (!outcome) {
    return NextResponse.json(
      { error: "This ride offer is no longer available." },
      { status: 409 },
    );
  }

  await Promise.all(
    outcome.passengers
      .filter((passenger) => passenger.userId)
      .map((passenger) =>
        logDriverRejected(passenger.tripId, passenger.userId, session.userId, undefined, {
          rideId: id,
        }),
      ),
  );

  return NextResponse.json({ ok: true, ride: outcome.ride });
}
