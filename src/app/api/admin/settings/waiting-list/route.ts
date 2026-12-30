import { NextRequest, NextResponse } from "next/server";
import { adminAuth } from "@/lib/middleware/adminAuth";
import { prisma } from "@/lib/db/prisma";
import { isValidEntityId } from "@/lib/db/ids";
import { upsertSingletonAdminSettings } from "@/lib/repositories/catalog.repo";
import { getSharedRideWaitingListEnabled } from "@/lib/admin/waitingList";

async function serializeSettings() {
  const settings = await prisma.adminSettings.findFirst({
    orderBy: { createdAt: "asc" },
    select: {
      sharedRideWaitingListEnabled: true,
      sharedRideWaitingListEnabledUpdatedBy: true,
      sharedRideWaitingListEnabledUpdatedAt: true,
    },
  });

  const updatedById = settings?.sharedRideWaitingListEnabledUpdatedBy;
  const updatedBy =
    updatedById && isValidEntityId(updatedById)
      ? await prisma.user.findUnique({
          where: { id: updatedById },
          select: { name: true },
        })
      : null;

  return {
    sharedRideWaitingListEnabled: getSharedRideWaitingListEnabled(
      settings?.sharedRideWaitingListEnabled,
    ),
    updatedByName: updatedBy?.name ?? null,
    updatedAt:
      settings?.sharedRideWaitingListEnabledUpdatedAt?.toISOString() ?? null,
  };
}

export async function GET() {
  const auth = await adminAuth();
  if (!auth.authorized) return auth.response;

  return NextResponse.json({ data: await serializeSettings() });
}

export async function PATCH(req: NextRequest) {
  const auth = await adminAuth();
  if (!auth.authorized) return auth.response;

  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json(
      { error: "Invalid request body." },
      { status: 400 },
    );
  }

  const enabled = (body as Record<string, unknown>)
    .sharedRideWaitingListEnabled;
  if (typeof enabled !== "boolean") {
    return NextResponse.json(
      { error: "sharedRideWaitingListEnabled must be a boolean." },
      { status: 400 },
    );
  }

  await upsertSingletonAdminSettings({
    sharedRideWaitingListEnabled: enabled,
    sharedRideWaitingListEnabledUpdatedBy: auth.userId,
    sharedRideWaitingListEnabledUpdatedAt: new Date(),
  });

  return NextResponse.json({ data: await serializeSettings() });
}
