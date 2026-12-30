import { NextRequest, NextResponse } from "next/server";
import { adminAuth } from "@/lib/middleware/adminAuth";
import { prisma } from "@/lib/db/prisma";
import { newEntityId } from "@/lib/db/ids";
import { isPrismaUniqueViolation } from "@/lib/repositories/ledger.repo";
import { ensureDefaultNotificationTemplates } from "@/lib/notifications/ensureDefaultTemplates";

function serialize(item: {
  id: string;
  name: string;
  title: string;
  message: string;
  titleAr: string;
  messageAr: string;
  icon: string;
  style: string;
  linkUrl: string;
  linkLabel: string;
  linkLabelAr: string;
}) {
  return {
    id: item.id,
    name: item.name,
    title: item.title,
    message: item.message,
    titleAr: item.titleAr ?? "",
    messageAr: item.messageAr ?? "",
    icon: item.icon,
    style: item.style,
    linkUrl: item.linkUrl ?? "",
    linkLabel: item.linkLabel ?? "",
    linkLabelAr: item.linkLabelAr ?? "",
  };
}

export async function GET() {
  const auth = await adminAuth();
  if (!auth.authorized) return auth.response;
  await ensureDefaultNotificationTemplates(auth.userId);
  const templates = await prisma.notificationTemplate.findMany({
    where: { createdById: auth.userId },
    orderBy: { createdAt: "asc" },
  });
  return NextResponse.json({ data: templates.map(serialize) });
}

export async function POST(req: NextRequest) {
  const auth = await adminAuth();
  if (!auth.authorized) return auth.response;
  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const fields = ["name", "title", "message"] as const;
  for (const field of fields) {
    if (typeof body[field] !== "string" || !String(body[field]).trim()) {
      return NextResponse.json(
        { error: `${field} is required` },
        { status: 400 },
      );
    }
  }

  try {
    const template = await prisma.notificationTemplate.create({
      data: {
        id: newEntityId(),
        createdById: auth.userId,
        name: String(body.name).trim().slice(0, 80),
        title: String(body.title).trim().slice(0, 120),
        message: String(body.message).trim().slice(0, 1000),
        titleAr:
          typeof body.titleAr === "string"
            ? body.titleAr.trim().slice(0, 120)
            : "",
        messageAr:
          typeof body.messageAr === "string"
            ? body.messageAr.trim().slice(0, 1000)
            : "",
        icon: typeof body.icon === "string" ? body.icon : "bell",
        style: typeof body.style === "string" ? body.style : "info",
        linkUrl:
          typeof body.linkUrl === "string"
            ? body.linkUrl.trim().slice(0, 300)
            : "",
        linkLabel:
          typeof body.linkLabel === "string"
            ? body.linkLabel.trim().slice(0, 40)
            : "",
        linkLabelAr:
          typeof body.linkLabelAr === "string"
            ? body.linkLabelAr.trim().slice(0, 40)
            : "",
      },
    });
    return NextResponse.json({ data: serialize(template) }, { status: 201 });
  } catch (error) {
    if (isPrismaUniqueViolation(error)) {
      return NextResponse.json(
        { error: "A template with this name already exists" },
        { status: 409 },
      );
    }
    throw error;
  }
}
