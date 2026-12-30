import { NextRequest, NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { adminAuth } from "@/lib/middleware/adminAuth";
import { prisma } from "@/lib/db/prisma";
import { isValidEntityId } from "@/lib/db/ids";
import { mapNotificationTemplateToDto } from "@/lib/repositories/comms.repo";

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await adminAuth();
  if (!auth.authorized) return auth.response;
  const { id } = await params;
  if (!isValidEntityId(id))
    return NextResponse.json({ error: "Invalid template id" }, { status: 400 });

  const body = await req.json();
  const data: Prisma.NotificationTemplateUpdateInput = {};
  for (const key of [
    "name",
    "title",
    "message",
    "titleAr",
    "messageAr",
    "icon",
    "style",
    "linkUrl",
    "linkLabel",
    "linkLabelAr",
  ] as const) {
    if (typeof body[key] === "string") {
      data[key] = body[key].trim();
    }
  }

  const updated = await prisma.notificationTemplate.updateMany({
    where: { id, createdById: auth.userId },
    data,
  });
  if (updated.count === 0)
    return NextResponse.json({ error: "Template not found" }, { status: 404 });

  const template = await prisma.notificationTemplate.findUniqueOrThrow({
    where: { id },
  });
  return NextResponse.json({ data: mapNotificationTemplateToDto(template) });
}

export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await adminAuth();
  if (!auth.authorized) return auth.response;
  const { id } = await params;
  if (!isValidEntityId(id))
    return NextResponse.json({ error: "Invalid template id" }, { status: 400 });

  const result = await prisma.notificationTemplate.deleteMany({
    where: { id, createdById: auth.userId },
  });
  if (!result.count)
    return NextResponse.json({ error: "Template not found" }, { status: 404 });
  return NextResponse.json({ success: true });
}
