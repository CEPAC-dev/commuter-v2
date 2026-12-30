import { NextRequest, NextResponse } from "next/server";
import { adminAuth } from "@/lib/middleware/adminAuth";
import { prisma } from "@/lib/db/prisma";

function isValidDate(value: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value);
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

  const { searchParams } = new URL(req.url);
  const date = searchParams.get("date")?.trim();

  if (date && !isValidDate(date)) {
    return NextResponse.json(
      { error: "date must be a valid YYYY-MM-DD string." },
      { status: 400 },
    );
  }

  const result = await prisma.ride.deleteMany({
    where: date ? { date } : {},
  });

  return NextResponse.json({
    ok: true,
    deletedCount: result.count,
    scope: date ? "date" : "all",
    date: date ?? null,
  });
}
