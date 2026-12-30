import { NextResponse } from "next/server";
import { adminAuth } from "@/lib/middleware/adminAuth";
import { prisma } from "@/lib/db/prisma";

export async function GET() {
  const auth = await adminAuth();
  if (!auth.authorized) return auth.response;

  const users = await prisma.user.findMany({
    where: { role: "driver" },
    orderBy: { userNumber: "asc" },
    select: {
      id: true,
      name: true,
      phone: true,
      email: true,
      userNumber: true,
      driverProfile: {
        select: {
          carType: true,
          verificationStatus: true,
        },
      },
    },
  });

  return NextResponse.json(
    {
      drivers: users.map((user) => ({
        _id: user.id,
        name: user.name ?? "",
        phone: user.phone ?? "",
        email: user.email ?? "",
        userNumber: user.userNumber ?? null,
        carType: user.driverProfile?.carType ?? "",
        verificationStatus: user.driverProfile?.verificationStatus ?? "",
      })),
    },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
