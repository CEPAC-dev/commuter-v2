import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db/prisma";
import { isValidEntityId, newEntityId } from "@/lib/db/ids";
import { getSession } from "@/lib/auth/session";
import {
  normalizePlainText,
  validateMutationRequest,
} from "@/lib/security/request";

export async function GET() {
  const session = await getSession();
  if (!session || !isValidEntityId(session.userId))
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const user = await prisma.user.findUnique({
    where: { id: session.userId },
    select: {
      id: true,
      savedAddresses: { orderBy: { sortOrder: "asc" } },
    },
  });
  if (!user) return NextResponse.json({ error: "Not found." }, { status: 404 });

  return NextResponse.json({
    savedAddresses: user.savedAddresses.map((a) => ({
      _id: a.id,
      label: a.label,
      address: a.address,
      lat: a.lat,
      lng: a.lng,
    })),
  });
}

export async function POST(req: NextRequest) {
  const invalidRequest = validateMutationRequest(req);
  if (invalidRequest) return invalidRequest;

  const session = await getSession();
  if (!session || !isValidEntityId(session.userId))
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  try {
    const { label, address, lat, lng } = await req.json();
    const safeLabel = normalizePlainText(label, { maxLength: 60 });
    const safeAddress = normalizePlainText(address, { maxLength: 300 });
    if (!safeLabel)
      return NextResponse.json({ error: "Label required." }, { status: 400 });
    if (!safeAddress)
      return NextResponse.json({ error: "Address required." }, { status: 400 });
    if (
      !Number.isFinite(lat) ||
      !Number.isFinite(lng) ||
      lat < -90 ||
      lat > 90 ||
      lng < -180 ||
      lng > 180
    )
      return NextResponse.json(
        { error: "lat and lng are required numbers." },
        { status: 400 },
      );

    const user = await prisma.user.findUnique({
      where: { id: session.userId },
      select: { id: true },
    });
    if (!user)
      return NextResponse.json({ error: "User not found." }, { status: 404 });

    const maxOrder = await prisma.userSavedAddress.aggregate({
      where: { userId: session.userId },
      _max: { sortOrder: true },
    });

    const created = await prisma.userSavedAddress.create({
      data: {
        id: newEntityId(),
        userId: session.userId,
        label: safeLabel,
        address: safeAddress,
        lat,
        lng,
        sortOrder: (maxOrder._max.sortOrder ?? -1) + 1,
      },
    });

    return NextResponse.json(
      {
        savedAddress: {
          _id: created.id,
          label: created.label,
          address: created.address,
          lat: created.lat,
          lng: created.lng,
        },
      },
      { status: 201 },
    );
  } catch {
    return NextResponse.json(
      { error: "Failed to save address." },
      { status: 500 },
    );
  }
}
