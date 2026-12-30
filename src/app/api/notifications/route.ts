import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { prisma } from "@/lib/db/prisma";

const PAGE_SIZE = 20;

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const pageParam = Number.parseInt(
    req.nextUrl.searchParams.get("page") ?? "1",
    10,
  );
  const page = Number.isFinite(pageParam) && pageParam > 0 ? pageParam : 1;

  const where = { userId: session.userId };
  const [items, total] = await Promise.all([
    prisma.notification.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
    }),
    prisma.notification.count({ where }),
  ]);

  return NextResponse.json({
    success: true,
    data: items.map((item) => ({
      id: item.id,
      type: item.type,
      title: item.title,
      body: item.body,
      titleAr: item.titleAr ?? "",
      bodyAr: item.bodyAr ?? "",
      data: item.data ?? {},
      isRead: Boolean(item.isRead),
      readAt: item.readAt?.toISOString() ?? null,
      createdAt: item.createdAt.toISOString(),
    })),
    meta: {
      currentPage: page,
      lastPage: Math.max(1, Math.ceil(total / PAGE_SIZE)),
      total,
    },
  });
}
