import ExcelJS from "exceljs";
import JSZip from "jszip";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db/prisma";
import { fetchDirections } from "@/app/api/directions/route";
import { adminAuth } from "@/lib/middleware/adminAuth";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// TODO: restrict to admin once dashboard exists
// GET /api/admin/getPrivateRideRequests

interface Row {
  rideId: number;
  passId: number | null;
  originNearestStationNo: number | null;
  originLat: number | null;
  originLong: number | null;
  destinationNearestStationNo: number | null;
  destinationLat: number | null;
  destinationLong: number | null;
  stop1Lat: number | null;
  stop1Long: number | null;
  stop1Alighting: number | null;
  stop1Boarding: number | null;
  stop1WaitingTime: number | null;
  stop2Lat: number | null;
  stop2Long: number | null;
  stop2Alighting: number | null;
  stop2Boarding: number | null;
  stop2WaitingTime: number | null;
  stop3Lat: number | null;
  stop3Long: number | null;
  stop3Alighting: number | null;
  stop3Boarding: number | null;
  stop3WaitingTime: number | null;
  stop4Lat: number | null;
  stop4Long: number | null;
  stop4Alighting: number | null;
  stop4Boarding: number | null;
  stop4WaitingTime: number | null;
  readyFrom: string;
  shouldArrivebefore: string;
  rideType: number;
  totalStartedPassengers: number;
}

const COLUMNS: (keyof Row)[] = [
  "rideId",
  "passId",
  "originNearestStationNo",
  "originLat",
  "originLong",
  "destinationNearestStationNo",
  "destinationLat",
  "destinationLong",
  "stop1Lat",
  "stop1Long",
  "stop1Alighting",
  "stop1Boarding",
  "stop1WaitingTime",
  "stop2Lat",
  "stop2Long",
  "stop2Alighting",
  "stop2Boarding",
  "stop2WaitingTime",
  "stop3Lat",
  "stop3Long",
  "stop3Alighting",
  "stop3Boarding",
  "stop3WaitingTime",
  "stop4Lat",
  "stop4Long",
  "stop4Alighting",
  "stop4Boarding",
  "stop4WaitingTime",
  "readyFrom",
  "shouldArrivebefore",
  "rideType",
  "totalStartedPassengers",
];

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

export async function GET(req: NextRequest) {
  const auth = await adminAuth(
    undefined,
    req.nextUrl.searchParams.get("region"),
    req.nextUrl.searchParams.get("cityCode"),
  );
  if (!auth.authorized) return auth.response;

  const tomorrow = getTomorrowDate();

  const trips = await prisma.trip.findMany({
    where: {
      date: tomorrow,
      regionCode: auth.region.code,
      cityCode: auth.region.cityCode,
      status: "submitted",
      paymentStatus: "paid",
      vehicleType: { in: ["private_car", "taxi_private"] },
    },
    include: {
      stops: { orderBy: { idx: "asc" } },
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

  const rows: Row[] = trips.map((trip) => {
    const s = trip.stops ?? [];
    return {
      rideId: trip.tripNumber,
      passId: userNumberMap.get(trip.userId) ?? null,
      originNearestStationNo: extractStationId(trip.pickupStation),
      originLat: trip.pickupLat ?? null,
      originLong: trip.pickupLng ?? null,
      destinationNearestStationNo: extractStationId(trip.dropoffStation),
      destinationLat: trip.dropoffLat ?? null,
      destinationLong: trip.dropoffLng ?? null,
      stop1Lat: s[0]?.pointLat ?? null,
      stop1Long: s[0]?.pointLng ?? null,
      stop1Alighting: s[0]?.alighting ?? null,
      stop1Boarding: s[0]?.boarding ?? null,
      stop1WaitingTime: s[0]?.waitingMinutes ?? null,
      stop2Lat: s[1]?.pointLat ?? null,
      stop2Long: s[1]?.pointLng ?? null,
      stop2Alighting: s[1]?.alighting ?? null,
      stop2Boarding: s[1]?.boarding ?? null,
      stop2WaitingTime: s[1]?.waitingMinutes ?? null,
      stop3Lat: s[2]?.pointLat ?? null,
      stop3Long: s[2]?.pointLng ?? null,
      stop3Alighting: s[2]?.alighting ?? null,
      stop3Boarding: s[2]?.boarding ?? null,
      stop3WaitingTime: s[2]?.waitingMinutes ?? null,
      stop4Lat: s[3]?.pointLat ?? null,
      stop4Long: s[3]?.pointLng ?? null,
      stop4Alighting: s[3]?.alighting ?? null,
      stop4Boarding: s[3]?.boarding ?? null,
      stop4WaitingTime: s[3]?.waitingMinutes ?? null,
      readyFrom: trip.pickupTime,
      shouldArrivebefore: trip.arrivalTime,
      rideType: trip.vehicleType === "private_car" ? 1 : 2,
      totalStartedPassengers: trip.numberOfPassengers,
    };
  });

  const stationIds = Array.from(
    new Set(
      rows
        .map((row) => [
          row.originNearestStationNo,
          row.destinationNearestStationNo,
        ])
        .flat()
        .filter(
          (id): id is number => typeof id === "number" && Number.isFinite(id),
        ),
    ),
  );

  const stations =
    stationIds.length > 0
      ? await prisma.station.findMany({
          where: {
            objectId: { in: stationIds },
            regionCode: auth.region.code,
            cityCode: auth.region.cityCode,
          },
          select: {
            objectId: true,
            name: true,
            lat: true,
            lng: true,
          },
        })
      : [];

  const stationMap = new Map(
    stations.map((station) => [station.objectId, station]),
  );
  const orderedStations = stationIds
    .map((id) => stationMap.get(id))
    .filter(
      (
        station,
      ): station is {
        objectId: number;
        name: string;
        lat: number;
        lng: number;
      } => Boolean(station),
    );

  async function getDistanceKm(
    from: { lat: number; lng: number },
    to: { lat: number; lng: number },
  ) {
    if (from.lat === to.lat && from.lng === to.lng) return 0;
    const origin = `${from.lat},${from.lng}`;
    const dest = `${to.lat},${to.lng}`;
    const result = await fetchDirections(origin, dest);
    return result[0]?.distance_km ?? 0;
  }

  async function getDurationMin(
    from: { lat: number; lng: number },
    to: { lat: number; lng: number },
  ) {
    if (from.lat === to.lat && from.lng === to.lng) return 0;
    const origin = `${from.lat},${from.lng}`;
    const dest = `${to.lat},${to.lng}`;
    const result = await fetchDirections(origin, dest);
    return result[0]?.duration_minutes ?? 0;
  }

  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("PrivateRideRequests");
  ws.addRow(COLUMNS);
  for (const r of rows) ws.addRow(COLUMNS.map((c) => r[c]));

  const matrixSheet = wb.addWorksheet("StationMatrixDistance");
  matrixSheet.getCell("A1").value = "District Name";
  matrixSheet.getCell("B2").value = "District Id";

  orderedStations.forEach((station, index) => {
    const column = index + 3;
    matrixSheet.getRow(1).getCell(column).value =
      station.name || String(station.objectId);
    matrixSheet.getRow(2).getCell(column).value = station.objectId;
    matrixSheet.getRow(index + 3).getCell(1).value =
      station.name || String(station.objectId);
    matrixSheet.getRow(index + 3).getCell(2).value = station.objectId;
  });

  for (let rowIndex = 0; rowIndex < orderedStations.length; rowIndex++) {
    for (let colIndex = 0; colIndex < orderedStations.length; colIndex++) {
      const originStation = orderedStations[rowIndex];
      const destStation = orderedStations[colIndex];
      const distanceKm = await getDistanceKm(originStation, destStation);
      matrixSheet.getRow(rowIndex + 3).getCell(colIndex + 3).value = distanceKm;
    }
  }

  const durationSheet = wb.addWorksheet("StationMatrixDuration");
  durationSheet.getCell("A1").value = "District Name";
  durationSheet.getCell("B2").value = "District Id";

  orderedStations.forEach((station, index) => {
    const column = index + 3;
    durationSheet.getRow(1).getCell(column).value =
      station.name || String(station.objectId);
    durationSheet.getRow(2).getCell(column).value = station.objectId;
    durationSheet.getRow(index + 3).getCell(1).value =
      station.name || String(station.objectId);
    durationSheet.getRow(index + 3).getCell(2).value = station.objectId;
  });

  for (let rowIndex = 0; rowIndex < orderedStations.length; rowIndex++) {
    for (let colIndex = 0; colIndex < orderedStations.length; colIndex++) {
      const originStation = orderedStations[rowIndex];
      const destStation = orderedStations[colIndex];
      const durationMin = await getDurationMin(originStation, destStation);
      durationSheet.getRow(rowIndex + 3).getCell(colIndex + 3).value =
        durationMin;
    }
  }

  const stationsSheet = wb.addWorksheet("Stations");
  stationsSheet.addRow(["District Id", "lat", "lng", "District Name"]);
  orderedStations.forEach((station) => {
    stationsSheet.addRow([
      station.objectId,
      station.lat,
      station.lng,
      station.name || "",
    ]);
  });

  const zip = new JSZip();
  zip.file("private-ride-requests.json", JSON.stringify(rows, null, 2));
  zip.file(
    "private-ride-requests.xlsx",
    Buffer.from(await wb.xlsx.writeBuffer()),
  );

  const body = await zip.generateAsync({ type: "blob" });
  return new NextResponse(body, {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": 'attachment; filename="private-ride-requests.zip"',
    },
  });
}
