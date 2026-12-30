import { prisma } from "@/lib/db/prisma";
import { isValidEntityId } from "@/lib/db/ids";
import { buildRequestSummaryUpdate } from "@/lib/payments/requestSummary";

export async function reconcileRequestSummary(
  requestId: string,
): Promise<void> {
  if (!isValidEntityId(requestId)) return;

  const [request, trips, payment] = await Promise.all([
    prisma.request.findUnique({
      where: { id: requestId },
      select: { status: true, paymentStatus: true },
    }),
    prisma.trip.findMany({
      where: { requestId },
      select: { status: true },
    }),
    prisma.payment.findFirst({
      where: { bookingId: requestId },
      orderBy: { createdAt: "desc" },
      select: { overallStatus: true },
    }),
  ]);
  if (!request) return;

  const update = buildRequestSummaryUpdate({
    tripStatuses: trips.map((trip) => trip.status),
    paymentOverallStatus: payment?.overallStatus,
  });

  if (Object.keys(update).length > 0) {
    await prisma.request.update({
      where: { id: requestId },
      data: update,
    });
  }
}
