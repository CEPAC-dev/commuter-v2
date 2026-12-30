import { NextRequest, NextResponse } from "next/server";
import { adminAuth } from "@/lib/middleware/adminAuth";
import { prisma } from "@/lib/db/prisma";
import { enforceRateLimit } from "@/lib/security/rateLimit";

export async function GET(request: NextRequest) {
  const auth = await adminAuth();
  if (!auth.authorized) return auth.response;

  const limited = await enforceRateLimit(request, "admin-support-user-search", {
    limit: 30,
    windowMs: 15 * 60 * 1000,
  });
  if (limited) return limited;

  const query = request.nextUrl.searchParams.get("q")?.trim() ?? "";
  if (query.length < 2 || query.length > 100)
    return NextResponse.json({ data: [] });

  const isNumberSearch =
    query.startsWith("#") && /^\d+$/.test(query.slice(1).trim());

  const users = await prisma.user.findMany({
    where: {
      role: { in: ["passenger", "driver"] },
      ...(isNumberSearch
        ? { userNumber: Number(query.slice(1).trim()) }
        : {
            OR: [
              { name: { contains: query, mode: "insensitive" } },
              { email: { contains: query, mode: "insensitive" } },
              { phone: { contains: query, mode: "insensitive" } },
            ],
          }),
    },
    select: {
      id: true,
      userNumber: true,
      name: true,
      email: true,
      phone: true,
      role: true,
    },
    take: 10,
  });

  return NextResponse.json({
    data: users.map((user) => ({
      id: user.id,
      userNumber: user.userNumber ?? null,
      name: user.name,
      email: user.email ?? "",
      phone: user.phone,
      role: user.role,
    })),
  });
}
