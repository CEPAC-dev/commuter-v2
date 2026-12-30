import { prisma } from "@/lib/db/prisma";
import { isValidEntityId } from "@/lib/db/ids";
import { mapRequestToDto, mapTripToDto } from "@/lib/mappers/dto";
import { isTripSettlementBlockedStatus } from "@/lib/payments/tripSettlement";
import {
  resolvePayableBookingWith,
} from "@/lib/payments/resolvePayableBookingRecord";

export {
  isApprovedTripPickupPast,
  isStandaloneTripPayable,
  isStandaloneTripRecord,
  resolvePayableBookingWith,
} from "@/lib/payments/resolvePayableBookingRecord";

export type PayableTripDto = ReturnType<typeof mapTripToDto>;
export type PayableRequestDto = ReturnType<typeof mapRequestToDto>;

export type PayableBooking =
  | {
      kind: "trip";
      doc: PayableTripDto;
      amountEgp: number;
      paymentStatus: string;
      status: string;
    }
  | {
      kind: "request";
      doc: PayableRequestDto;
      amountEgp: number;
      paymentStatus: string;
      status: string;
    };

export async function resolvePayableBooking(
  bookingId: string,
  userId?: string,
): Promise<PayableBooking | null> {
  if (!isValidEntityId(bookingId)) return null;
  if (userId && !isValidEntityId(userId)) return null;

  return resolvePayableBookingWith(
    async () => {
      const trip = await prisma.trip.findFirst({
        where: {
          id: bookingId,
          requestId: null,
          ...(userId ? { userId } : {}),
        },
      });
      return trip ? mapTripToDto(trip) : null;
    },
    async () => {
      const req = await prisma.request.findFirst({
        where: {
          id: bookingId,
          ...(userId ? { userId } : {}),
        },
        include: {
          trips: {
            select: { id: true },
            orderBy: [{ date: "asc" }, { cycleIndex: "asc" }],
          },
        },
      });
      return req ? mapRequestToDto(req) : null;
    },
  );
}

export const isTripSettlementBlocked = isTripSettlementBlockedStatus;
