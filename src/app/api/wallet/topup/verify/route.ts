import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { isValidEntityId } from "@/lib/db/ids";
import { verifyAndSettleTopup } from "@/lib/payments/kashier";
import { validateMutationRequest } from "@/lib/security/request";

export async function POST(req: NextRequest) {
  const invalidRequest = validateMutationRequest(req);
  if (invalidRequest) return invalidRequest;

  const session = await getSession();
  if (!session)
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  let topupId: string;
  try {
    ({ topupId } = await req.json());
  } catch {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }
  if (typeof topupId !== "string" || !isValidEntityId(topupId))
    return NextResponse.json({ error: "Invalid topupId" }, { status: 400 });

  const status = await verifyAndSettleTopup(topupId, session.userId);
  return NextResponse.json({ status });
}
