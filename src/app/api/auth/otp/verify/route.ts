import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db/prisma";
import { isValidEntityId } from "@/lib/db/ids";
import { getSession } from "@/lib/auth/session";
import { consumeSmsOtp } from "@/lib/auth/smsOtp";
import { validateMutationRequest } from "@/lib/security/request";
import { enforceRateLimit } from "@/lib/security/rateLimit";

export async function POST(req: NextRequest) {
  const invalidRequest = validateMutationRequest(req);
  if (invalidRequest) return invalidRequest;
  const limited = await enforceRateLimit(req, "sms-otp-verify", {
    limit: 10,
    windowMs: 15 * 60 * 1000,
  });
  if (limited) return limited;

  const session = await getSession();
  if (!session || !isValidEntityId(session.userId))
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  try {
    const { otp } = await req.json();
    const user = await prisma.user.findUnique({
      where: { id: session.userId },
      select: { phone: true, role: true },
    });
    if (!user?.phone)
      return NextResponse.json(
        { error: "Phone number not found." },
        { status: 400 },
      );

    const verified = await consumeSmsOtp(
      {
        purpose: "phone_verification",
        userId: session.userId,
        phone: user.phone,
        role: user.role === "driver" ? "driver" : "passenger",
      },
      otp,
    );
    if (!verified) {
      return NextResponse.json(
        { error: "Invalid or expired verification code." },
        { status: 400 },
      );
    }

    await prisma.user.update({
      where: { id: session.userId },
      data: { phoneVerifiedAt: new Date() },
    });
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json(
      { error: "Failed to verify this phone number." },
      { status: 500 },
    );
  }
}
