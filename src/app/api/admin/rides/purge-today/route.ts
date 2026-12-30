import { NextRequest, NextResponse } from "next/server";
import { adminAuth } from "@/lib/middleware/adminAuth";
import { prisma } from "@/lib/db/prisma";

function getCairoDayRange(now = new Date()) {
  const cairoFormatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Cairo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });

  const parts = cairoFormatter.formatToParts(now);
  const year = Number(parts.find((p) => p.type === "year")?.value);
  const month = Number(parts.find((p) => p.type === "month")?.value);
  const day = Number(parts.find((p) => p.type === "day")?.value);

  const startUtc = new Date(Date.UTC(year, month - 1, day, 0, 0, 0, 0));
  const endUtc = new Date(Date.UTC(year, month - 1, day + 1, 0, 0, 0, 0));

  return {
    label: `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`,
    startUtc,
    endUtc,
  };
}

function requireAdminPassword(req: NextRequest) {
  const expectedPassword = process.env.ADMIN_PASSWORD?.trim();
  const providedPassword = req.headers.get("x-admin-password")?.trim();

  if (!expectedPassword) {
    return {
      ok: false as const,
      response: NextResponse.json(
        { error: "ADMIN_PASSWORD is not configured on the server." },
        { status: 500 },
      ),
    };
  }

  if (!providedPassword || providedPassword !== expectedPassword) {
    return {
      ok: false as const,
      response: NextResponse.json(
        { error: "Invalid admin password." },
        { status: 401 },
      ),
    };
  }

  return { ok: true as const };
}

export async function DELETE(req: NextRequest) {
  const auth = await adminAuth();
  if (!auth.authorized) return auth.response;

  const passwordCheck = requireAdminPassword(req);
  if (!passwordCheck.ok) return passwordCheck.response;

  const { label, startUtc, endUtc } = getCairoDayRange();
  const result = await prisma.ride.deleteMany({
    where: {
      createdAt: { gte: startUtc, lt: endUtc },
    },
  });

  return NextResponse.json({
    ok: true,
    date: label,
    deletedCount: result.count,
  });
}
