import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db/prisma";
import { isValidEntityId } from "@/lib/db/ids";
import { getSession } from "@/lib/auth/session";
import {
  normalizePlainText,
  validateMutationRequest,
} from "@/lib/security/request";

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const invalidRequest = validateMutationRequest(req);
  if (invalidRequest) return invalidRequest;
  if (!isValidEntityId(id))
    return NextResponse.json({ error: "Invalid id." }, { status: 400 });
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

    if (lat !== undefined && (!Number.isFinite(lat) || lat < -90 || lat > 90))
      return NextResponse.json({ error: "Invalid latitude." }, { status: 400 });
    if (lng !== undefined && (!Number.isFinite(lng) || lng < -180 || lng > 180))
      return NextResponse.json(
        { error: "Invalid longitude." },
        { status: 400 },
      );

    const existing = await prisma.userSavedAddress.findFirst({
      where: { id, userId: session.userId },
    });
    if (!existing)
      return NextResponse.json({ error: "Address not found." }, { status: 404 });

    const updated = await prisma.userSavedAddress.update({
      where: { id },
      data: {
        label: safeLabel,
        address: safeAddress,
        ...(lat !== undefined ? { lat } : {}),
        ...(lng !== undefined ? { lng } : {}),
      },
    });

    return NextResponse.json({
      savedAddress: {
        _id: updated.id,
        label: updated.label,
        address: updated.address,
        lat: updated.lat,
        lng: updated.lng,
      },
    });
  } catch {
    return NextResponse.json({ error: "Update failed." }, { status: 500 });
  }
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const invalidRequest = validateMutationRequest(req, { requireJson: false });
  if (invalidRequest) return invalidRequest;
  if (!isValidEntityId(id))
    return NextResponse.json({ error: "Invalid id." }, { status: 400 });
  const session = await getSession();
  if (!session || !isValidEntityId(session.userId))
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  await prisma.userSavedAddress.deleteMany({
    where: { id, userId: session.userId },
  });
  return NextResponse.json({ ok: true });
}
