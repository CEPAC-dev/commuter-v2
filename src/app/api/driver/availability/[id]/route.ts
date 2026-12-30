import { NextResponse } from "next/server";
import { prisma } from "@/lib/db/prisma";
import { isValidEntityId } from "@/lib/db/ids";
import { getSession } from "@/lib/auth/session";
import { resolveActiveRegion } from "@/lib/regions/resolveActiveRegion";

export async function DELETE(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getSession();
  if (!session || session.role !== "driver")
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await params;
  if (!isValidEntityId(id))
    return NextResponse.json({ error: "Not found." }, { status: 404 });

  const region = await resolveActiveRegion({ userId: session.userId });
  const result = await prisma.availability.deleteMany({
    where: {
      id,
      driverId: session.userId,
      regionCode: region.code,
      cityCode: region.cityCode,
    },
  });

  if (result.count === 0)
    return NextResponse.json({ error: "Not found." }, { status: 404 });

  return NextResponse.json({ ok: true });
}
