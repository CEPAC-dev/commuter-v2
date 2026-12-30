import { NextRequest, NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { adminAuth } from "@/lib/middleware/adminAuth";
import { prisma } from "@/lib/db/prisma";
import { isValidEntityId } from "@/lib/db/ids";

const PAGE_SIZE = 25;

export async function GET(req: NextRequest) {
  const auth = await adminAuth();
  if (!auth.authorized) return auth.response;

  const pageParam = Number.parseInt(
    req.nextUrl.searchParams.get("page") ?? "1",
    10,
  );
  const page = Number.isFinite(pageParam) && pageParam > 0 ? pageParam : 1;
  const query = (req.nextUrl.searchParams.get("q") ?? "").trim().slice(0, 100);

  const orConditions: Prisma.AdminActivityNotificationWhereInput[] = [];
  if (query) {
    orConditions.push(
      { title: { contains: query, mode: "insensitive" } },
      { body: { contains: query, mode: "insensitive" } },
      { data: { path: ["userName"], string_contains: query } },
      { data: { path: ["phone"], string_contains: query } },
      { data: { path: ["email"], string_contains: query } },
    );
    if (/^\d+$/.test(query)) {
      const n = Number(query);
      orConditions.push(
        { data: { path: ["userNumber"], equals: n } },
        { data: { path: ["tripNumber"], equals: n } },
      );
    }
  }

  const where: Prisma.AdminActivityNotificationWhereInput = {
    adminId: auth.userId,
    ...(orConditions.length > 0 ? { OR: orConditions } : {}),
  };

  const [items, total, unreadCount] = await Promise.all([
    prisma.adminActivityNotification.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
    }),
    prisma.adminActivityNotification.count({ where }),
    prisma.adminActivityNotification.count({
      where: { adminId: auth.userId, isRead: false },
    }),
  ]);

  return NextResponse.json({
    data: items.map((item) => ({
      id: item.id,
      eventType: item.eventType,
      title: item.title,
      body: item.body,
      data: item.data ?? {},
      isRead: Boolean(item.isRead),
      createdAt: item.createdAt.toISOString(),
    })),
    meta: {
      page,
      pageSize: PAGE_SIZE,
      total,
      unreadCount,
      totalPages: Math.ceil(total / PAGE_SIZE),
    },
  });
}

export async function PATCH(req: NextRequest) {
  const auth = await adminAuth();
  if (!auth.authorized) return auth.response;

  let body: { id?: string; markAll?: boolean };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  if (body.markAll) {
    await prisma.adminActivityNotification.updateMany({
      where: { adminId: auth.userId, isRead: false },
      data: { isRead: true, readAt: new Date() },
    });
    return NextResponse.json({ success: true });
  }

  if (!body.id || !isValidEntityId(body.id)) {
    return NextResponse.json(
      { error: "Invalid notification id" },
      { status: 400 },
    );
  }
  const result = await prisma.adminActivityNotification.updateMany({
    where: { id: body.id, adminId: auth.userId },
    data: { isRead: true, readAt: new Date() },
  });
  if (result.count === 0)
    return NextResponse.json(
      { error: "Notification not found" },
      { status: 404 },
    );
  return NextResponse.json({ success: true });
}
