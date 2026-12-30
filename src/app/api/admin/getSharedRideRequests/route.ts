import ExcelJS from "exceljs";
import JSZip from "jszip";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db/prisma";
import { adminAuth } from "@/lib/middleware/adminAuth";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// TODO: restrict to admin once dashboard exists
// GET /api/admin/getSharedRideRequests

interface Row {
  rideId: number;
  passId: number | null;
  originNearestStationNo: number | null;
  destinationNearestStationNo: number | null;
  readyFrom: string;
  shouldArrivebefore: string;
  rideType: number;
  extraPassengers: number;
}

const COLUMNS: (keyof Row)[] = [
  "rideId",
  "passId",
  "originNearestStationNo",
  "destinationNearestStationNo",
  "readyFrom",
  "shouldArrivebefore",
  "rideType",
  "extraPassengers",
];

const RIDE_TYPE_BY_VEHICLE: Record<string, number> = {
  taxi_shared: 3,
  van_shared: 4,
  microbus_shared: 5,
};

function getTomorrowDate() {
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);

  const year = tomorrow.getFullYear();
  const month = String(tomorrow.getMonth() + 1).padStart(2, "0");
  const day = String(tomorrow.getDate()).padStart(2, "0");

  return `${year}-${month}-${day}`;
}

function extractStationId(station: unknown): number | null {
  if (!station || typeof station !== "object") return null;
  const raw = (station as { id?: unknown }).id;
  return typeof raw === "number" && Number.isFinite(raw) ? raw : null;
}

export async function GET(_req: NextRequest) {
  const auth = await adminAuth();
  if (!auth.authorized) return auth.response;

  const tomorrow = getTomorrowDate();

  const trips = await prisma.trip.findMany({
    where: {
      date: tomorrow,
      status: "submitted",
      paymentStatus: "paid",
      vehicleType: { in: ["taxi_shared", "van_shared", "microbus_shared"] },
    },
    select: {
      tripNumber: true,
      userId: true,
      pickupStation: true,
      dropoffStation: true,
      pickupTime: true,
      arrivalTime: true,
      vehicleType: true,
      extraPassengers: true,
    },
  });

  const userIds = Array.from(new Set(trips.map((t) => t.userId)));
  const users =
    userIds.length > 0
      ? await prisma.user.findMany({
          where: { id: { in: userIds } },
          select: { id: true, userNumber: true },
        })
      : [];
  const userNumberMap = new Map(users.map((u) => [u.id, u.userNumber]));

  const rows: Row[] = trips.map((trip) => ({
    rideId: trip.tripNumber,
    passId: userNumberMap.get(trip.userId) ?? null,
    originNearestStationNo: extractStationId(trip.pickupStation),
    destinationNearestStationNo: extractStationId(trip.dropoffStation),
    readyFrom: trip.pickupTime,
    shouldArrivebefore: trip.arrivalTime,
    rideType: RIDE_TYPE_BY_VEHICLE[trip.vehicleType],
    extraPassengers: trip.extraPassengers,
  }));

  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("SharedRideRequests");
  ws.addRow(COLUMNS);
  for (const r of rows) ws.addRow(COLUMNS.map((c) => r[c]));

  const zip = new JSZip();
  zip.file("shared-ride-requests.json", JSON.stringify(rows, null, 2));
  zip.file(
    "shared-ride-requests.xlsx",
    Buffer.from(await wb.xlsx.writeBuffer()),
  );

  const body = await zip.generateAsync({ type: "blob" });
  return new NextResponse(body, {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": 'attachment; filename="shared-ride-requests.zip"',
    },
  });
}
