import ExcelJS from "exceljs";
import JSZip from "jszip";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db/prisma";
import { adminAuth } from "@/lib/middleware/adminAuth";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// TODO: restrict to admin once dashboard exists
// GET /api/admin/getDriverRequests

interface Row {
  driverId: number | null;
  availabilityId: number;
  startLat: number;
  startLong: number;
  startNearestStationNo: number | null;
  endLat: number | null;
  endLong: number | null;
  endNearestStationNo: number | null;
  startTime: string;
  endTime: string;
  vehicleType: number | null;
}

const COLUMNS: (keyof Row)[] = [
  "driverId",
  "availabilityId",
  "startLat",
  "startLong",
  "startNearestStationNo",
  "endLat",
  "endLong",
  "endNearestStationNo",
  "startTime",
  "endTime",
  "vehicleType",
];

const VEHICLE_TYPE_BY_CAR_TYPE: Record<string, number> = {
  passenger_car: 1,
  taxi: 2,
  van: 3,
  microbus: 4,
  minibus: 5,
};

function getTomorrowDate() {
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);

  const year = tomorrow.getFullYear();
  const month = String(tomorrow.getMonth() + 1).padStart(2, "0");
  const day = String(tomorrow.getDate()).padStart(2, "0");

  return `${year}-${month}-${day}`;
}

function getAvailabilityWeekday(dateText: string): string | null {
  const parsedDate = new Date(`${dateText}T00:00:00`);
  if (Number.isNaN(parsedDate.getTime())) return null;
  return ["sun", "mon", "tue", "wed", "thu", "fri", "sat"][parsedDate.getDay()];
}

function extractStationId(station: unknown): number | null {
  if (!station || typeof station !== "object") return null;
  const raw = (station as { id?: unknown }).id;
  return typeof raw === "number" && Number.isFinite(raw) ? raw : null;
}

export async function GET(req: NextRequest) {
  const auth = await adminAuth(
    undefined,
    req.nextUrl.searchParams.get("region"),
    req.nextUrl.searchParams.get("cityCode"),
  );
  if (!auth.authorized) return auth.response;

  const tomorrow = getTomorrowDate();
  const tomorrowWeekday = getAvailabilityWeekday(tomorrow);

  const availabilities = tomorrowWeekday
    ? await prisma.availability.findMany({
        where: {
          dayOfWeek: tomorrowWeekday,
          regionCode: auth.region.code,
          cityCode: auth.region.cityCode,
          active: true,
        },
        orderBy: [{ startTime: "asc" }, { id: "asc" }],
      })
    : [];

  const driverIds = Array.from(
    new Set(availabilities.map((availability) => availability.driverId)),
  );
  const [users, drivers] =
    driverIds.length > 0
      ? await Promise.all([
          prisma.user.findMany({
            where: { id: { in: driverIds } },
            select: { id: true, userNumber: true },
          }),
          prisma.driver.findMany({
            where: { userId: { in: driverIds } },
            select: { userId: true, carType: true },
          }),
        ])
      : [[], []];

  const userNumberMap = new Map(
    users.map((user) => [user.id, user.userNumber]),
  );
  const carTypeMap = new Map(
    drivers.map((driver) => [driver.userId, driver.carType]),
  );

  const rows: Row[] = availabilities.map((availability, index) => {
    const carType = carTypeMap.get(availability.driverId);
    return {
      driverId: userNumberMap.get(availability.driverId) ?? null,
      availabilityId: index + 1,
      startLat: availability.originLat,
      startLong: availability.originLng,
      startNearestStationNo: extractStationId(
        availability.startNearestStation,
      ),
      endLat: availability.destinationLat ?? null,
      endLong: availability.destinationLng ?? null,
      endNearestStationNo: extractStationId(
        availability.destinationNearestStation,
      ),
      startTime: availability.startTime,
      endTime: availability.endTime,
      vehicleType: carType ? (VEHICLE_TYPE_BY_CAR_TYPE[carType] ?? null) : null,
    };
  });

  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("DriverRequests");
  ws.addRow(COLUMNS);
  for (const row of rows) ws.addRow(COLUMNS.map((column) => row[column]));

  const zip = new JSZip();
  zip.file("driver-requests.json", JSON.stringify(rows, null, 2));
  zip.file("driver-requests.xlsx", Buffer.from(await wb.xlsx.writeBuffer()));

  const body = await zip.generateAsync({ type: "blob" });
  return new NextResponse(body, {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": 'attachment; filename="driver-requests.zip"',
    },
  });
}
