import "server-only";
import { prisma } from "@/lib/db/prisma";
import { isValidEntityId } from "@/lib/db/ids";
import { fromMinor, fromOptionalMinor } from "@/lib/db/money";
import { driverEarningFromTrip } from "@/lib/config/earnings";
import { creditDriverEarning } from "@/lib/wallet/wallet";
import { captureEmployeeTripAllowanceIfB2b } from "@/lib/services/b2b/allowanceEngine";
import { creditProviderTripEarning } from "@/lib/repositories/fleet-finance.repo";

/**
 * Credit the assigned driver when a trip is marked completed.
 * Idempotent — safe to call multiple times for the same trip.
 */
export async function settleTripEarning(tripId: string): Promise<number | null> {
  if (!isValidEntityId(tripId)) return null;

  const trip = await prisma.trip.findUnique({
    where: { id: tripId },
    select: {
      driverId: true,
      fleetProviderId: true,
      priceMinor: true,
      basePriceMinor: true,
      status: true,
      tripNumber: true,
    },
  });
  if (!trip || trip.status !== "completed") return null;
  await captureEmployeeTripAllowanceIfB2b(tripId);

  const fareEgp =
    fromOptionalMinor(trip.basePriceMinor) ?? fromMinor(trip.priceMinor);

  if (trip.fleetProviderId && fareEgp > 0) {
    try {
      await creditProviderTripEarning({
        providerId: trip.fleetProviderId,
        referenceType: "trip",
        referenceId: tripId,
        grossAmountMajor: fareEgp,
        description: trip.tripNumber
          ? `Provider settlement for Trip #${trip.tripNumber}`
          : "Provider trip settlement",
      });
    } catch (err) {
      console.error(
        `[fleet-provider] Failed to credit provider earning for trip ${tripId}:`,
        err,
      );
    }
  }

  if (!trip.driverId) return null;
  const earning = driverEarningFromTrip(fareEgp);
  if (earning <= 0) return null;

  const label = trip.tripNumber
    ? `Trip #${trip.tripNumber} earnings`
    : "Trip earnings";

  return creditDriverEarning(trip.driverId, earning, {
    description: label,
    tripId,
  });
}

/** Batch-settle any completed trips that somehow missed driver credit. */
export async function reconcileDriverEarnings(driverId: string): Promise<number> {
  if (!isValidEntityId(driverId)) return 0;

  const [completed, existingCredits] = await Promise.all([
    prisma.trip.findMany({
      where: {
        driverId,
        status: "completed",
        paymentStatus: "paid",
      },
      select: { id: true },
    }),
    prisma.walletTransaction.findMany({
      where: {
        userId: driverId,
        type: "earning",
        status: "completed",
        tripId: { not: null },
      },
      select: { tripId: true },
    }),
  ]);

  const creditedTripIds = new Set(
    existingCredits.map((t) => t.tripId).filter((id): id is string => Boolean(id)),
  );

  let credited = 0;
  for (const trip of completed) {
    if (creditedTripIds.has(trip.id)) continue;
    const balance = await settleTripEarning(trip.id);
    if (balance !== null) credited += 1;
  }
  return credited;
}
