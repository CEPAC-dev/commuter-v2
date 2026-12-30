import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { isValidEntityId } from "@/lib/db/ids";
import { verifyAndSettleBooking } from "@/lib/payments/kashier";
import { validateMutationRequest } from "@/lib/security/request";

export async function POST(req: NextRequest) {
  const invalidRequest = validateMutationRequest(req);
  if (invalidRequest) return invalidRequest;

  const session = await getSession();
  if (!session)
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  let bookingId: string;
  let paymentId: string | undefined;
  try {
    ({ bookingId, paymentId } = await req.json());
  } catch {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }
  if (typeof bookingId !== "string" || !isValidEntityId(bookingId))
    return NextResponse.json({ error: "Invalid bookingId" }, { status: 400 });

  const paymentStatus = await verifyAndSettleBooking(
    bookingId,
    session.userId,
    paymentId,
  );
  return NextResponse.json({ paymentStatus });
}
