import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { prisma } from "@/lib/db/prisma";
import { isValidEntityId } from "@/lib/db/ids";

export async function PATCH(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await params;
  if (!isValidEntityId(id)) {
    return NextResponse.json(
      { error: "Notification not found" },
      { status: 404 },
    );
  }

  const result = await prisma.notification.updateMany({
    where: { id, userId: session.userId },
    data: { isRead: true, readAt: new Date() },
  });

  if (result.count === 0) {
    return NextResponse.json(
      { error: "Notification not found" },
      { status: 404 },
    );
  }

  return NextResponse.json({ ok: true });
}
