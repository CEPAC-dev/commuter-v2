import { NextRequest, NextResponse } from "next/server";
import type { Prisma, UserRole } from "@prisma/client";
import { adminAuth } from "@/lib/middleware/adminAuth";
import { prisma } from "@/lib/db/prisma";
import { isValidEntityId, newEntityId } from "@/lib/db/ids";
import { sendPushToUserNotification } from "@/lib/notifications/webPush";

const ICONS = new Set(["bell", "info", "megaphone", "check", "alert"]);
const STYLES = new Set(["info", "success", "warning", "urgent"]);

function getBroadcastStatus(item: {
  deliveryStatus?: string | null;
  deliveredAt?: Date | null;
  seenAt?: Date | null;
  isRead?: boolean;
}) {
  if (item.isRead) return "read";
  if (item.seenAt) return "seen";
  if (item.deliveredAt || item.deliveryStatus === "delivered")
    return "delivered";
  if (item.deliveryStatus === "seen") return "seen";
  return item.deliveryStatus ?? "pending";
}

type Audience = "all" | "passengers" | "drivers" | "created" | "selected";

function startOfDay(value: string) {
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isNaN(date.getTime()) ? null : date;
}

function endOfDay(value: string) {
  const date = new Date(`${value}T23:59:59.999Z`);
  return Number.isNaN(date.getTime()) ? null : date;
}

function normalisePath(value: unknown) {
  if (typeof value !== "string" || !value.trim()) return null;
  const link = value.trim();
  if (link.startsWith("/")) return link.slice(0, 300);
  try {
    const url = new URL(link);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    return url.toString().slice(0, 300);
  } catch {
    return null;
  }
}

export async function GET(req: NextRequest) {
  const auth = await adminAuth();
  if (!auth.authorized) return auth.response;

  const page = Math.max(
    1,
    Number.parseInt(req.nextUrl.searchParams.get("page") ?? "1", 10) || 1,
  );
  const pageSize = Math.min(
    Math.max(
      1,
      Number.parseInt(req.nextUrl.searchParams.get("limit") ?? "5", 10) || 5,
    ),
    25,
  );
  const status = (req.nextUrl.searchParams.get("status") ?? "all").trim();
  const role = (req.nextUrl.searchParams.get("role") ?? "all").trim();
  const query = (req.nextUrl.searchParams.get("q") ?? "").trim().slice(0, 80);

  const userWhere: Prisma.UserWhereInput = {
    role:
      role === "passenger" || role === "driver"
        ? (role as UserRole)
        : { in: ["passenger", "driver"] },
    ...(query
      ? {
          OR: [
            { name: { contains: query, mode: "insensitive" } },
            { email: { contains: query, mode: "insensitive" } },
            { phone: { contains: query, mode: "insensitive" } },
          ],
        }
      : {}),
  };

  const matchingUsers = await prisma.user.findMany({
    where: userWhere,
    select: { id: true, name: true, email: true, phone: true, role: true },
  });
  const matchingUserIds = matchingUsers.map((u) => u.id);
  const userById = new Map(matchingUsers.map((u) => [u.id, u]));

  const where: Prisma.NotificationWhereInput = {
    type: "admin_broadcast",
    userId: { in: matchingUserIds },
  };

  if (status !== "all") {
    switch (status) {
      case "pending":
        where.OR = [
          { deliveryStatus: "pending" },
          { deliveredAt: null, seenAt: null, isRead: false },
        ];
        break;
      case "delivered":
        where.OR = [
          { deliveryStatus: "delivered" },
          { deliveredAt: { not: null }, seenAt: null, isRead: false },
        ];
        break;
      case "seen":
        where.OR = [
          { deliveryStatus: "seen" },
          { seenAt: { not: null }, isRead: false },
        ];
        break;
      case "read":
        where.isRead = true;
        break;
      default:
        break;
    }
  }

  const [total, broadcasts, unreadCount] = await Promise.all([
    prisma.notification.count({ where }),
    prisma.notification.findMany({
      where,
      orderBy: [{ sentAt: "desc" }, { createdAt: "desc" }],
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.notification.count({
      where: { type: "admin_broadcast", isRead: false },
    }),
  ]);

  const data = broadcasts.map((item) => {
    const user = userById.get(item.userId);
    const recipient = user
      ? {
          id: user.id,
          name: user.name ?? "Unknown user",
          email: user.email ?? undefined,
          phone: user.phone ?? undefined,
          role: (user.role as "passenger" | "driver") ?? "passenger",
        }
      : {
          id: item.userId || "unknown",
          name: "Unknown user",
          role: "passenger" as const,
        };
    return {
      id: item.id,
      source: "broadcast",
      title: item.title,
      body: item.body,
      message: item.body,
      createdAt: item.sentAt ?? item.createdAt ?? new Date(),
      recipient,
      isRead: Boolean(item.isRead),
      readAt: item.readAt?.toISOString() ?? null,
      seenAt: item.seenAt?.toISOString() ?? null,
      deliveredAt: item.deliveredAt?.toISOString() ?? null,
      status: getBroadcastStatus(item),
    };
  });

  return NextResponse.json(
    {
      success: true,
      data,
      meta: {
        page,
        pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / pageSize)),
        unreadCount,
      },
    },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}

export async function POST(req: NextRequest) {
  const auth = await adminAuth();
  if (!auth.authorized) return auth.response;

  let body: {
    title?: string;
    message?: string;
    titleAr?: string;
    messageAr?: string;
    audience?: Audience;
    userIds?: string[];
    createdFrom?: string;
    createdTo?: string;
    icon?: string;
    style?: string;
    linkUrl?: string;
    linkLabel?: string;
    linkLabelAr?: string;
  };

  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const title = typeof body.title === "string" ? body.title.trim() : "";
  const message = typeof body.message === "string" ? body.message.trim() : "";
  const titleAr =
    typeof body.titleAr === "string" ? body.titleAr.trim().slice(0, 120) : "";
  const messageAr =
    typeof body.messageAr === "string"
      ? body.messageAr.trim().slice(0, 1000)
      : "";
  const audience = body.audience ?? "all";
  const icon = body.icon ?? "bell";
  const style = body.style ?? "info";
  const linkUrl = normalisePath(body.linkUrl);
  const linkLabel =
    typeof body.linkLabel === "string"
      ? body.linkLabel.trim().slice(0, 40)
      : "";
  const linkLabelAr =
    typeof body.linkLabelAr === "string"
      ? body.linkLabelAr.trim().slice(0, 40)
      : "";

  if (!title || title.length > 120) {
    return NextResponse.json(
      { error: "Title is required and must be 120 characters or fewer" },
      { status: 400 },
    );
  }
  if (!message || message.length > 1000) {
    return NextResponse.json(
      { error: "Message is required and must be 1000 characters or fewer" },
      { status: 400 },
    );
  }
  if (
    !["all", "passengers", "drivers", "created", "selected"].includes(audience)
  ) {
    return NextResponse.json({ error: "Invalid audience" }, { status: 400 });
  }
  if (!ICONS.has(icon) || !STYLES.has(style)) {
    return NextResponse.json(
      { error: "Invalid notification customization" },
      { status: 400 },
    );
  }
  if (body.linkUrl && !linkUrl) {
    return NextResponse.json(
      { error: "Link must be an app path or a valid http(s) URL" },
      { status: 400 },
    );
  }
  if (linkUrl && !linkLabel) {
    return NextResponse.json(
      { error: "Link label is required when a link is provided" },
      { status: 400 },
    );
  }
  if (
    audience === "selected" &&
    (!Array.isArray(body.userIds) || body.userIds.length === 0)
  ) {
    return NextResponse.json(
      { error: "Select at least one recipient" },
      { status: 400 },
    );
  }

  let createdFromDate: Date | undefined;
  let createdToDate: Date | undefined;
  if (body.createdFrom) {
    const from = startOfDay(body.createdFrom);
    if (!from)
      return NextResponse.json(
        { error: "Invalid created-from date" },
        { status: 400 },
      );
    createdFromDate = from;
  }
  if (body.createdTo) {
    const to = endOfDay(body.createdTo);
    if (!to)
      return NextResponse.json(
        { error: "Invalid created-to date" },
        { status: 400 },
      );
    createdToDate = to;
  }
  if (createdFromDate && createdToDate && createdFromDate > createdToDate) {
    return NextResponse.json(
      { error: "Created-from date must be before created-to date" },
      { status: 400 },
    );
  }

  const userWhere: Prisma.UserWhereInput = {
    role:
      audience === "passengers"
        ? "passenger"
        : audience === "drivers"
          ? "driver"
          : { in: ["passenger", "driver"] },
  };
  if (audience === "selected") {
    const validIds = (body.userIds ?? []).filter(isValidEntityId);
    if (validIds.length !== (body.userIds ?? []).length) {
      return NextResponse.json(
        { error: "One or more selected users are invalid" },
        { status: 400 },
      );
    }
    userWhere.id = { in: validIds };
  }
  if (createdFromDate || createdToDate) {
    userWhere.createdAt = {
      ...(createdFromDate ? { gte: createdFromDate } : {}),
      ...(createdToDate ? { lte: createdToDate } : {}),
    };
  }

  const recipients = await prisma.user.findMany({
    where: userWhere,
    select: { id: true },
  });
  if (recipients.length === 0) {
    return NextResponse.json(
      { error: "No users match the selected audience" },
      { status: 404 },
    );
  }

  const now = new Date();
  const data = {
    icon,
    style,
    ...(linkUrl ? { linkUrl, linkLabel, linkLabelAr } : {}),
    deliveredBy: auth.userId,
  };
  const docs = recipients.map((recipient) => ({
    id: newEntityId(),
    userId: recipient.id,
    type: "admin_broadcast",
    title,
    body: message,
    titleAr,
    bodyAr: messageAr,
    data,
    sentAt: now,
    deliveryStatus: "delivered",
    deliveredAt: now,
    seenAt: null,
    isRead: false,
    readAt: null,
  }));

  await prisma.notification.createMany({ data: docs });
  for (let offset = 0; offset < docs.length; offset += 50) {
    await Promise.all(
      docs
        .slice(offset, offset + 50)
        .map((n) => sendPushToUserNotification(n.id)),
    );
  }
  return NextResponse.json(
    { success: true, sent: docs.length },
    { status: 201 },
  );
}
