import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { prisma } from "@/lib/db/prisma";
import { invalidateVehiclesCache } from "@/lib/db/getVehicles";
import type { Prisma, RideType } from "@prisma/client";

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ key: string }> },
) {
  const { key } = await params;
  const vehicle = await prisma.vehicle.findUnique({ where: { key } });
  if (!vehicle) {
    return NextResponse.json({ error: "Vehicle not found" }, { status: 404 });
  }
  return NextResponse.json({
    _id: vehicle.id,
    key: vehicle.key,
    label: vehicle.label,
    rate: vehicle.rate,
    ride: vehicle.ride,
    buffer: vehicle.buffer,
    window: vehicle.window,
    capacity: vehicle.capacity,
    occupancy: vehicle.occupancy,
    min_occupancy: vehicle.minOccupancy,
    active: vehicle.active,
  });
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ key: string }> },
) {
  const session = await getSession();
  if (!session || session.role !== "admin") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { key } = await params;

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const existing = await prisma.vehicle.findUnique({
    where: { key },
    select: { id: true },
  });
  if (!existing) {
    return NextResponse.json({ error: "Vehicle not found" }, { status: 404 });
  }

  const update: Prisma.VehicleUpdateInput = {};
  if (body.label !== undefined) update.label = String(body.label);
  if (body.rate !== undefined) {
    const v = Number(body.rate);
    if (!Number.isFinite(v))
      return NextResponse.json({ error: "Invalid rate" }, { status: 400 });
    update.rate = v;
  }
  if (body.ride !== undefined) {
    if (!["private", "shared"].includes(String(body.ride))) {
      return NextResponse.json({ error: "Invalid ride" }, { status: 400 });
    }
    update.ride = String(body.ride) as RideType;
  }
  if (body.buffer !== undefined) {
    const v = Number(body.buffer);
    if (!Number.isFinite(v))
      return NextResponse.json({ error: "Invalid buffer" }, { status: 400 });
    update.buffer = Math.round(v);
  }
  if (body.window !== undefined) {
    const v = Number(body.window);
    if (!Number.isFinite(v))
      return NextResponse.json({ error: "Invalid window" }, { status: 400 });
    update.window = Math.round(v);
  }
  if (body.capacity !== undefined) {
    const v = Number(body.capacity);
    if (!Number.isFinite(v))
      return NextResponse.json({ error: "Invalid capacity" }, { status: 400 });
    update.capacity = Math.round(v);
  }
  if (body.occupancy !== undefined) {
    const v = Number(body.occupancy);
    if (!Number.isFinite(v))
      return NextResponse.json({ error: "Invalid occupancy" }, { status: 400 });
    update.occupancy = Math.round(v);
  }
  if (body.min_occupancy !== undefined) {
    const v = Number(body.min_occupancy);
    if (!Number.isFinite(v))
      return NextResponse.json(
        { error: "Invalid min_occupancy" },
        { status: 400 },
      );
    update.minOccupancy = Math.round(v);
  }
  if (body.active !== undefined) update.active = Boolean(body.active);

  const vehicle = await prisma.vehicle.update({
    where: { id: existing.id },
    data: update,
  });
  invalidateVehiclesCache();

  return NextResponse.json({
    key: vehicle.key,
    label: vehicle.label,
    rate: vehicle.rate,
    ride: vehicle.ride,
    buffer: vehicle.buffer,
    window: vehicle.window,
    capacity: vehicle.capacity,
    occupancy: vehicle.occupancy,
    min_occupancy: vehicle.minOccupancy,
    active: vehicle.active,
  });
}

export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ key: string }> },
) {
  const session = await getSession();
  if (!session || session.role !== "admin") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { key } = await params;
  const existing = await prisma.vehicle.findUnique({
    where: { key },
    select: { id: true },
  });
  if (!existing) {
    return NextResponse.json({ error: "Vehicle not found" }, { status: 404 });
  }

  await prisma.vehicle.delete({ where: { id: existing.id } });
  invalidateVehiclesCache();
  return NextResponse.json({ deleted: true });
}
