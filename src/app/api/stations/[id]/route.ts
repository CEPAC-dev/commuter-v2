import { NextRequest, NextResponse } from "next/server";
import { adminAuth } from "@/lib/middleware/adminAuth";
import { prisma, withTx } from "@/lib/db/prisma";
import { newEntityId } from "@/lib/db/ids";
import { mapStationToDto } from "@/lib/mappers/dto";
import { PERMISSIONS } from "@/lib/auth/permissions";
import type { Prisma } from "@prisma/client";

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await adminAuth(
    PERMISSIONS.STATIONS_MANAGE,
    req.nextUrl.searchParams.get("region"),
    req.nextUrl.searchParams.get("cityCode"),
  );
  if (!auth.authorized) return auth.response;

  const { id } = await params;
  const objectId = Number(id);
  if (!Number.isFinite(objectId)) {
    return NextResponse.json({ error: "Invalid id" }, { status: 400 });
  }

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const patch: Prisma.StationUpdateInput = {};
  const overrideFields: Record<string, unknown> = {};

  if (body.name !== undefined) {
    patch.name = String(body.name);
    overrideFields.name = patch.name;
  }
  if (body.direction !== undefined) {
    patch.direction = String(body.direction);
    overrideFields.direction = patch.direction;
  }
  if (body.zones !== undefined) {
    patch.zones = String(body.zones);
    overrideFields.zones = patch.zones;
  }
  if (body.description !== undefined) {
    patch.description = String(body.description);
    overrideFields.description = patch.description;
  }
  if (body.landmark !== undefined) {
    patch.landmark = String(body.landmark);
    overrideFields.landmark = patch.landmark;
  }
  if (body.stationType !== undefined) {
    patch.stationType = String(body.stationType);
    overrideFields.stationType = patch.stationType;
  }
  if (body.active !== undefined) {
    patch.active = Boolean(body.active);
    overrideFields.active = patch.active;
  }
  if (body.lat !== undefined) {
    const lat = Number(body.lat);
    if (!Number.isFinite(lat))
      return NextResponse.json({ error: "Invalid lat" }, { status: 400 });
    if (lat < -90 || lat > 90)
      return NextResponse.json(
        { error: "Coordinates are outside valid ranges." },
        { status: 400 },
      );
    patch.lat = lat;
    overrideFields.lat = lat;
  }
  if (body.lng !== undefined) {
    const lng = Number(body.lng);
    if (!Number.isFinite(lng))
      return NextResponse.json({ error: "Invalid lng" }, { status: 400 });
    if (lng < -180 || lng > 180)
      return NextResponse.json(
        { error: "Coordinates are outside valid ranges." },
        { status: 400 },
      );
    patch.lng = lng;
    overrideFields.lng = lng;
  }

  const intObjId = Math.trunc(objectId);
  const before = await prisma.station.findUnique({
    where: {
      regionCode_cityCode_objectId: {
        regionCode: auth.region.code,
        cityCode: auth.region.cityCode,
        objectId: intObjId,
      },
    },
  });
  if (!before)
    return NextResponse.json({ error: "Not found" }, { status: 404 });

  const station = await withTx(async (tx) => {
    const updated = await tx.station.update({
      where: { id: before.id },
      data: patch,
    });

    await tx.stationOverride.upsert({
      where: {
        regionCode_cityCode_objectId: {
          regionCode: auth.region.code,
          cityCode: auth.region.cityCode,
          objectId: intObjId,
        },
      },
      create: {
        id: newEntityId(),
        regionCode: auth.region.code,
        cityCode: auth.region.cityCode,
        stationId: before.id,
        objectId: intObjId,
        fields: overrideFields as Prisma.InputJsonValue,
        actorId: auth.userId,
        sourceRemoved: false,
      },
      update: {
        stationId: before.id,
        fields: overrideFields as Prisma.InputJsonValue,
        actorId: auth.userId,
        sourceRemoved: false,
      },
    });

    await tx.stationAuditLog.create({
      data: {
        id: newEntityId(),
        action: "manual_update",
        regionCode: auth.region.code,
        cityCode: auth.region.cityCode,
        actorId: auth.userId,
        stationId: before.id,
        metadata: {
          objectId: intObjId,
          fields: Object.keys(overrideFields),
          before: JSON.parse(JSON.stringify(mapStationToDto(before))),
          after: JSON.parse(JSON.stringify(mapStationToDto(updated))),
        },
      },
    });

    return updated;
  });

  return NextResponse.json({
    station: {
      id: station.objectId,
      name: station.name,
      direction: station.direction,
      stationType: station.stationType,
      lat: station.lat,
      lng: station.lng,
    },
  });
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await adminAuth(
    PERMISSIONS.STATIONS_MANAGE,
    req.nextUrl.searchParams.get("region"),
    req.nextUrl.searchParams.get("cityCode"),
  );
  if (!auth.authorized) return auth.response;

  const { id } = await params;
  const objectId = Number(id);
  if (!Number.isFinite(objectId)) {
    return NextResponse.json({ error: "Invalid id" }, { status: 400 });
  }

  const intObjId = Math.trunc(objectId);
  const existing = await prisma.station.findUnique({
    where: {
      regionCode_cityCode_objectId: {
        regionCode: auth.region.code,
        cityCode: auth.region.cityCode,
        objectId: intObjId,
      },
    },
    select: { id: true },
  });
  if (!existing)
    return NextResponse.json({ error: "Not found" }, { status: 404 });

  await withTx(async (tx) => {
    await tx.station.update({
      where: { id: existing.id },
      data: { active: false },
    });
    await tx.stationAuditLog.create({
      data: {
        id: newEntityId(),
        action: "manual_deactivate",
        regionCode: auth.region.code,
        cityCode: auth.region.cityCode,
        actorId: auth.userId,
        stationId: existing.id,
        metadata: { objectId: intObjId, softDeactivate: true },
      },
    });
  });

  return NextResponse.json({ ok: true });
}
