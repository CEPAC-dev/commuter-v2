import { NextRequest, NextResponse } from "next/server";
import { adminAuth } from "@/lib/middleware/adminAuth";
import { prisma } from "@/lib/db/prisma";
import { isValidEntityId, newEntityId } from "@/lib/db/ids";

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await adminAuth();
  if (!auth.authorized) return auth.response;

  const { id } = await params;
  if (!isValidEntityId(id)) {
    return NextResponse.json({ error: "Invalid user ID." }, { status: 400 });
  }

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON." }, { status: 400 });
  }

  if (typeof body.unlimited !== "boolean") {
    return NextResponse.json(
      { error: "unlimited must be a boolean." },
      { status: 400 },
    );
  }

  const existingUser = await prisma.user.findUnique({
    where: { id },
    select: { id: true, referralUnlimited: true },
  });
  if (!existingUser) {
    return NextResponse.json({ error: "User not found." }, { status: 404 });
  }

  const user = await prisma.user.update({
    where: { id },
    data: { referralUnlimited: body.unlimited },
    select: {
      id: true,
      userNumber: true,
      name: true,
      role: true,
      phone: true,
      referralUnlimited: true,
    },
  });

  let auditWarning: string | undefined;
  if (Boolean(existingUser.referralUnlimited) !== body.unlimited) {
    try {
      const admin = await prisma.user.findUnique({
        where: { id: auth.userId },
        select: { name: true, userNumber: true, phone: true },
      });
      await prisma.referralAuditLog.create({
        data: {
          id: newEntityId(),
          eventType: body.unlimited
            ? "unlimited_activated"
            : "unlimited_deactivated",
          actorId: auth.userId,
          targetUserId: user.id,
          actorSnapshot: {
            name: admin?.name ?? "Unknown admin",
            userNumber: admin?.userNumber ?? null,
            phone: admin?.phone ?? "",
          },
          targetSnapshot: {
            name: user.name ?? "Unknown user",
            userNumber: user.userNumber ?? null,
            phone: user.phone ?? "",
          },
        },
      });
    } catch (error) {
      console.error("Referral unlimited audit log failed:", error);
      auditWarning =
        "Unlimited Referral changed, but the history entry could not be saved.";
    }
  }

  return NextResponse.json({
    data: {
      id: user.id,
      referralUnlimited: Boolean(user.referralUnlimited),
      ...(auditWarning ? { auditWarning } : {}),
    },
  });
}
