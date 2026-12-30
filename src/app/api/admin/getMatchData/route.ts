import ExcelJS from "exceljs";
import JSZip from "jszip";
import { NextRequest, NextResponse } from "next/server";
import { adminAuth } from "@/lib/middleware/adminAuth";
import { prisma } from "@/lib/db/prisma";
import { mapAvailabilityToDto } from "@/lib/repositories/ride.repo";
import {
  fetchDirectionsMatrix,
  isMatrixProvider,
} from "@/app/api/directions/route";
import { haversineKm } from "@/lib/geo/stations";
import { VEHICLES, VEHICLE_LIST } from "@/lib/config/vehicles";

function extractStationId(station: unknown): number | null {
  if (!station || typeof station !== "object") return null;
  const raw = (station as { id?: unknown }).id;
  return typeof raw === "number" && Number.isFinite(raw) ? raw : null;
}

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function getTomorrowDate() {
  const today = new Date();
  today.setDate(today.getDate() + 1);

  const year = today.getFullYear();
  const month = String(today.getMonth() + 1).padStart(2, "0");
  const day = String(today.getDate()).padStart(2, "0");

  return `${year}-${month}-${day}`;
}

function getAvailabilityWeekday(dateText: string): string | null {
  const parsedDate = new Date(`${dateText}T00:00:00`);
  if (Number.isNaN(parsedDate.getTime())) return null;

  return ["sun", "mon", "tue", "wed", "thu", "fri", "sat"][parsedDate.getDay()];
}

interface PrivateRow {
  Ride_ID: number;
  Pass_ID: number | null;
  originStationNo: number | null;
  destinationStationNo: number | null;
  stop1Number: number | null;
  stop1Lat: number | null;
  stop1Long: number | null;
  stop1Address: string | null;
  stop1Alighting: number | null;
  stop1Boarding: number | null;
  stop1WaitingTime: number | null;
  stop2Number: number | null;
  stop2Lat: number | null;
  stop2Long: number | null;
  stop2Address: string | null;
  stop2Alighting: number | null;
  stop2Boarding: number | null;
  stop2WaitingTime: number | null;
  stop3Number: number | null;
  stop3Lat: number | null;
  stop3Long: number | null;
  stop3Address: string | null;
  stop3Alighting: number | null;
  stop3Boarding: number | null;
  stop3WaitingTime: number | null;
  stop4Number: number | null;
  stop4Lat: number | null;
  stop4Long: number | null;
  stop4Address: string | null;
  stop4Alighting: number | null;
  stop4Boarding: number | null;
  stop4WaitingTime: number | null;
  readyFrom: string;
  shouldArrivebefore: string;
  Ride_Type: number;
  Origin_Boarding: number;
}

interface SharedRow {
  Ride_ID: number;
  Pass_ID: number | null;
  Origin_Reg_ID: number | null;
  Dest_Reg_ID: number | null;
  readyFrom: string;
  shouldArrivebefore: string;
  Ride_Type: number;
  Origin_Boarding: number;
}

interface AvailabilityRow {
  driverId: number | null;
  startStationNo: number | null;
  endStationNo: number | null;
  startTime: string;
  endTime: string;
  vehicleType: number;
}

interface StationInfo {
  objectId: number;
  name: string;
  lat: number;
  lng: number;
  regionCode?: string;
  zones?: string;
  direction?: string;
  description?: string;
}

const PRIVATE_COLUMNS: (keyof PrivateRow)[] = [
  "Ride_ID",
  "Pass_ID",
  "originStationNo",
  "destinationStationNo",
  "readyFrom",
  "shouldArrivebefore",
  "Ride_Type",
  "Origin_Boarding",
  "stop1Number",
  "stop1Alighting",
  "stop1Boarding",
  "stop1WaitingTime",
  "stop2Number",
  "stop2Alighting",
  "stop2Boarding",
  "stop2WaitingTime",
  "stop3Number",
  "stop3Alighting",
  "stop3Boarding",
  "stop3WaitingTime",
  "stop4Number",
  "stop4Alighting",
  "stop4Boarding",
  "stop4WaitingTime",
];

const SHARED_COLUMNS: (keyof SharedRow)[] = [
  "Ride_ID",
  "Pass_ID",
  "Origin_Reg_ID",
  "Dest_Reg_ID",
  "readyFrom",
  "shouldArrivebefore",
  "Ride_Type",
  "Origin_Boarding",
];

const AVAILABILITY_COLUMNS: (keyof AvailabilityRow)[] = [
  "driverId",
  "startStationNo",
  "endStationNo",
  "startTime",
  "endTime",
  "vehicleType",
];

const SHARED_HEADER_LABELS: Record<string, string> = {
  readyFrom: "Ready From",
  shouldArrivebefore: "Should arrive before",
};

const AVAILABILITY_HEADER_LABELS: Record<string, string> = {
  driverId: "Driver_ID",
  startStationNo: "Origin_Reg_ID",
  endStationNo: "Dest_Reg_ID",
  startTime: "Ready work From",
  endTime: "Ready Work To",
  vehicleType: "Vehicle_Type",
};

const PRIVATE_HEADER_LABELS: Record<string, string> = {
  Ride_ID: "Ride_ID",
  Pass_ID: "Pass_ID",
  originStationNo: "Origin_Req_ID",
  destinationStationNo: "Dest_Req_ID",
  readyFrom: "Ready From",
  shouldArrivebefore: "Should arrive before",
  Ride_Type: "Ride_Type",
  Origin_Boarding: "Origin_Boarding",
  stop1Number: "ID_Stop_1",
  stop1Alighting: "Alighting_Stop_1",
  stop1Boarding: "Boarding_Stop_1",
  stop1WaitingTime: "Waiting_Stop_1",
  stop2Number: "ID_Stop_2",
  stop2Alighting: "Alighting_Stop_2",
  stop2Boarding: "Boarding_Stop_2",
  stop2WaitingTime: "Waiting_Stop_2",
  stop3Number: "ID_Stop_3",
  stop3Alighting: "Alighting_Stop_3",
  stop3Boarding: "Boarding_Stop_3",
  stop3WaitingTime: "Waiting_Stop_3",
  stop4Number: "ID_Stop_4",
  stop4Alighting: "Alighting_Stop_4",
  stop4Boarding: "Boarding_Stop_4",
  stop4WaitingTime: "Waiting_Stop_4",
};

const CAR_TYPE_TO_VEHICLE_TYPE: Record<string, number> = {
  passenger_car: 1,
  taxi: 2,
  van: 3,
  microbus: 4,
  minibus: 5,
};

const DISTANCE_MATRIX_FACTOR = 1.081;
const DURATION_MATRIX_FACTOR = 1.524;

function styleWorksheet(sheet: ExcelJS.Worksheet) {
  const thinBorder = {
    style: "thin" as ExcelJS.BorderStyle,
    color: { argb: "FF999999" },
  };
  const borderSet: Partial<ExcelJS.Borders> = {
    top: thinBorder,
    bottom: thinBorder,
    left: thinBorder,
    right: thinBorder,
  };

  sheet.eachRow((row, rowNumber) => {
    row.eachCell((cell) => {
      if (typeof cell.value === "string") {
        cell.value = cell.value.trim().replace(/\s+/g, " ");
      }
      cell.alignment = {
        vertical: "middle",
        horizontal: "center",
        wrapText: false,
      };
      cell.border = borderSet;
      if (rowNumber === 1) {
        cell.font = { bold: true };
      }
    });
  });
}

function adjustWorksheetSizing(sheet: ExcelJS.Worksheet) {
  sheet.columns.forEach((column) => {
    const values = Array.isArray(column.values)
      ? (column.values as ReadonlyArray<unknown>)
      : [];
    const maxLength = values.reduce((max: number, value: unknown) => {
      const text =
        value == null ? "" : String(value).trim().replace(/\s+/g, " ");
      return Math.max(max, text.length);
    }, 10);
    column.width = maxLength + 2;
  });
}

function formatTime24Hour(value: string | null | undefined): string {
  if (!value) return "";
  const trimmed = String(value).trim();
  if (!trimmed) return "";

  const meridiemMatch = trimmed.match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
  if (meridiemMatch) {
    const hour = Number(meridiemMatch[1]);
    const minute = Number(meridiemMatch[2]);
    const isPm = meridiemMatch[3].toUpperCase() === "PM";
    const normalizedHour = ((hour % 12) + (isPm ? 12 : 0)) % 24;
    return `${String(normalizedHour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
  }

  const match = trimmed.match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return trimmed;

  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (!Number.isFinite(hour) || !Number.isFinite(minute)) return trimmed;

  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

function toExcelTimeValue(value: string | null | undefined): number | string {
  const formatted = formatTime24Hour(value);
  if (!formatted) return "";

  const match = formatted.match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return formatted;

  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (!Number.isFinite(hour) || !Number.isFinite(minute)) return formatted;

  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return formatted;

  return (hour * 60 + minute) / (24 * 60);
}

function formatWaitingMinutes(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return "";
  const totalMinutes = Math.max(0, Math.floor(Number(value)));
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

function getDisplayValueForColumn<T extends PrivateRow | SharedRow>(
  row: T,
  column: keyof T,
): string | number | null {
  if (
    (column === "readyFrom" || column === "shouldArrivebefore") &&
    typeof row[column] === "string"
  ) {
    return formatTime24Hour(row[column] as string | null | undefined);
  }

  if (
    typeof column === "string" &&
    /^(stop\d+WaitingTime)$/.test(column) &&
    (row as PrivateRow)[column as keyof PrivateRow] != null
  ) {
    return formatWaitingMinutes(
      (row as PrivateRow)[column as keyof PrivateRow] as number | null,
    );
  }

  return row[column] as string | number | null;
}

function getExcelValueForColumn<T extends PrivateRow | SharedRow>(
  row: T,
  column: keyof T,
): string | number | null {
  if (
    (column === "readyFrom" || column === "shouldArrivebefore") &&
    typeof row[column] === "string"
  ) {
    return toExcelTimeValue(row[column] as string | null | undefined);
  }

  return getDisplayValueForColumn(row, column);
}

export async function GET(req: NextRequest) {
  const auth = await adminAuth(
    undefined,
    req.nextUrl.searchParams.get("region"),
    req.nextUrl.searchParams.get("cityCode"),
  );
  if (!auth.authorized) return auth.response;

  const requestedDate = req.nextUrl.searchParams.get("date")?.trim();
  const targetDate = requestedDate || getTomorrowDate();
  const requestedMatrixProvider =
    req.nextUrl.searchParams.get("matrixProvider");
  const matrixProvider = isMatrixProvider(requestedMatrixProvider)
    ? requestedMatrixProvider
    : "osrm";
  const requestedValhallaCosting =
    req.nextUrl.searchParams.get("valhallaCosting");
  const valhallaCosting =
    requestedValhallaCosting === "taxi" || requestedValhallaCosting === "bus"
      ? requestedValhallaCosting
      : "auto";
  const requestedValhallaDateTimeType = req.nextUrl.searchParams.get(
    "valhallaDateTimeType",
  );
  const valhallaDateTimeType =
    requestedValhallaDateTimeType === "depart_at" ||
    requestedValhallaDateTimeType === "arrive_by"
      ? requestedValhallaDateTimeType
      : "current";
  const valhallaDateTime = req.nextUrl.searchParams
    .get("valhallaDateTime")
    ?.trim();
  const requestedTravelTimeTransportation = req.nextUrl.searchParams.get(
    "travelTimeTransportation",
  );
  const travelTimeTransportation =
    requestedTravelTimeTransportation === "walking" ||
    requestedTravelTimeTransportation === "cycling"
      ? requestedTravelTimeTransportation
      : "driving";
  const requestedTravelTimeDepartureTime = req.nextUrl.searchParams
    .get("travelTimeDepartureTime")
    ?.trim();
  const travelTimeDepartureTime =
    requestedTravelTimeDepartureTime &&
    !Number.isNaN(Date.parse(requestedTravelTimeDepartureTime))
      ? requestedTravelTimeDepartureTime
      : new Date().toISOString();

  const targetAvailabilityWeekday = getAvailabilityWeekday(targetDate);

  const privateTripRows = await prisma.trip.findMany({
    where: {
      date: targetDate,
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
  const privateTrips = privateTripRows.map((trip) => ({
    tripNumber: trip.tripNumber,
    userId: trip.userId,
    regionCode: trip.regionCode,
    pickup: {
      address: trip.pickupAddress,
      lat: trip.pickupLat,
      lng: trip.pickupLng,
    },
    dropoff: {
      address: trip.dropoffAddress,
      lat: trip.dropoffLat,
      lng: trip.dropoffLng,
    },
    pickupStation: { id: extractStationId(trip.pickupStation) },
    dropoffStation: { id: extractStationId(trip.dropoffStation) },
    stops: trip.stops.map((s) => ({
      point: { address: s.pointAddress, lat: s.pointLat, lng: s.pointLng },
      alighting: s.alighting,
      boarding: s.boarding,
      waitingMinutes: s.waitingMinutes,
    })),
    pickupTime: trip.pickupTime,
    arrivalTime: trip.arrivalTime,
    vehicleType: trip.vehicleType,
    numberOfPassengers: trip.numberOfPassengers,
  }));

  const sharedTripRows = await prisma.trip.findMany({
    where: {
      date: targetDate,
      regionCode: auth.region.code,
      cityCode: auth.region.cityCode,
      status: "submitted",
      paymentStatus: "paid",
      vehicleType: {
        in: ["shared_car", "taxi_shared", "van_shared", "microbus_shared"],
      },
    },
  });
  const sharedTrips = sharedTripRows.map((trip) => ({
    tripNumber: trip.tripNumber,
    userId: trip.userId,
    regionCode: trip.regionCode,
    pickup: {
      address: trip.pickupAddress,
      lat: trip.pickupLat,
      lng: trip.pickupLng,
    },
    dropoff: {
      address: trip.dropoffAddress,
      lat: trip.dropoffLat,
      lng: trip.dropoffLng,
    },
    pickupStation: { id: extractStationId(trip.pickupStation) },
    dropoffStation: { id: extractStationId(trip.dropoffStation) },
    pickupTime: trip.pickupTime,
    arrivalTime: trip.arrivalTime,
    vehicleType: trip.vehicleType,
    extraPassengers: trip.extraPassengers,
  }));

  const availabilityRowsDb = targetAvailabilityWeekday
    ? await prisma.availability.findMany({
        where: {
          regionCode: auth.region.code,
          cityCode: auth.region.cityCode,
          dayOfWeek: targetAvailabilityWeekday,
          active: true,
        },
      })
    : [];
  const availabilities = availabilityRowsDb.map(mapAvailabilityToDto);

  const userIds = Array.from(
    new Set([
      ...privateTrips.map((t) => String(t.userId)),
      ...sharedTrips.map((t) => String(t.userId)),
      ...availabilities.map((a) => String(a.driverId)),
    ]),
  );

  const users =
    userIds.length > 0
      ? await prisma.user.findMany({
          where: { id: { in: userIds } },
          select: { id: true, userNumber: true },
        })
      : [];
  const userNumberMap = new Map(
    users.map((u) => [String(u.id), u.userNumber]),
  );

  const drivers =
    userIds.length > 0
      ? await prisma.driver.findMany({
          where: { userId: { in: userIds } },
          select: { userId: true, carType: true },
        })
      : [];
  const carTypeMap = new Map(
    drivers.map((driver) => [String(driver.userId), driver.carType]),
  );

  const syntheticStations: StationInfo[] = [];
  const syntheticStationKeyToId = new Map<string, number>();
  const syntheticStationCoordinateToId = new Map<string, number>();
  const stopStationIdRef = { current: 5000 };
  const sharedStationIdRef = { current: 6000 };
  const privateStationIdRef = { current: 7000 };
  const availabilityStationIdRef = { current: 8000 };

  function buildCoordinateKey(lat: number, lng: number) {
    return `${lat.toFixed(6)}|${lng.toFixed(6)}`;
  }

  function buildSyntheticStationKey(point: {
    lat: number;
    lng: number;
    address?: string | null;
  }) {
    return [
      buildCoordinateKey(point.lat, point.lng),
      (point.address ?? "").trim().replace(/\s+/g, " "),
    ].join("|");
  }

  function addSyntheticStation(
    point:
      | { lat: number; lng: number; address?: string | null }
      | null
      | undefined,
    nextIdRef: { current: number },
  ): number | null {
    if (point?.lat == null || point?.lng == null) return null;
    const key = buildSyntheticStationKey(point);
    const existingId = syntheticStationKeyToId.get(key);
    if (existingId != null) return existingId;

    const objectId = nextIdRef.current;
    nextIdRef.current += 1;

    syntheticStations.push({
      objectId,
      name: point.address ?? "",
      lat: point.lat,
      lng: point.lng,
    });
    syntheticStationKeyToId.set(key, objectId);
    syntheticStationCoordinateToId.set(
      buildCoordinateKey(point.lat, point.lng),
      objectId,
    );
    return objectId;
  }

  const privateRows: PrivateRow[] = privateTrips.map((trip) => {
    const s = trip.stops ?? [];
    const originStationNo = addSyntheticStation(
      trip.pickup,
      privateStationIdRef,
    );
    const destinationStationNo = addSyntheticStation(
      trip.dropoff,
      privateStationIdRef,
    );
    const row: PrivateRow = {
      Ride_ID: trip.tripNumber,
      Pass_ID: userNumberMap.get(String(trip.userId)) ?? null,
      originStationNo,
      destinationStationNo,
      stop1Number: null,
      stop1Lat: null,
      stop1Long: null,
      stop1Address: null,
      stop1Alighting: null,
      stop1Boarding: null,
      stop1WaitingTime: null,
      stop2Number: null,
      stop2Lat: null,
      stop2Long: null,
      stop2Address: null,
      stop2Alighting: null,
      stop2Boarding: null,
      stop2WaitingTime: null,
      stop3Number: null,
      stop3Lat: null,
      stop3Long: null,
      stop3Address: null,
      stop3Alighting: null,
      stop3Boarding: null,
      stop3WaitingTime: null,
      stop4Number: null,
      stop4Lat: null,
      stop4Long: null,
      stop4Address: null,
      stop4Alighting: null,
      stop4Boarding: null,
      stop4WaitingTime: null,
      readyFrom: trip.pickupTime,
      shouldArrivebefore: trip.arrivalTime,
      Ride_Type:
        VEHICLES[trip.vehicleType as keyof typeof VEHICLES]?.trip_type ?? 0,
      Origin_Boarding: trip.numberOfPassengers,
    };

    const assignStop = (
      index: number,
      stop: (typeof s)[number] | undefined,
    ) => {
      const point = stop?.point;
      const stopKey = `stop${index}` as const;
      const numberKey = `${stopKey}Number` as keyof PrivateRow;
      const latKey = `${stopKey}Lat` as keyof PrivateRow;
      const longKey = `${stopKey}Long` as keyof PrivateRow;
      const addressKey = `${stopKey}Address` as keyof PrivateRow;
      const alightingKey = `${stopKey}Alighting` as keyof PrivateRow;
      const boardingKey = `${stopKey}Boarding` as keyof PrivateRow;
      const waitingKey = `${stopKey}WaitingTime` as keyof PrivateRow;

      if (point?.lat != null && point?.lng != null) {
        const stopId = addSyntheticStation(point, stopStationIdRef);
        row[numberKey] = (stopId ?? 0) as never;
        row[latKey] = point.lat as never;
        row[longKey] = point.lng as never;
        row[addressKey] = (point.address ?? null) as never;
      } else {
        row[numberKey] = 0 as never;
        row[latKey] = 0 as never;
        row[longKey] = 0 as never;
        row[addressKey] = null as never;
      }

      row[alightingKey] = (stop?.alighting ?? 0) as never;
      row[boardingKey] = (stop?.boarding ?? 0) as never;
      row[waitingKey] = (stop?.waitingMinutes ?? 0) as never;
    };

    assignStop(1, s[0]);
    assignStop(2, s[1]);
    assignStop(3, s[2]);
    assignStop(4, s[3]);

    return row;
  });

  const existingStationRows = await prisma.station.findMany({
    where: {
      regionCode: auth.region.code,
      cityCode: auth.region.cityCode,
    },
    select: {
      objectId: true,
      name: true,
      lat: true,
      lng: true,
      regionCode: true,
      zones: true,
      direction: true,
      description: true,
    },
  });
  const existingStations: StationInfo[] = existingStationRows.map(
    (station) => ({
      objectId: station.objectId,
      name: station.name,
      lat: station.lat,
      lng: station.lng,
      ...(station.regionCode ? { regionCode: station.regionCode } : {}),
      zones: station.zones,
      direction: station.direction,
      description: station.description,
    }),
  );
  const existingStationCoordinateToId = new Map(
    existingStations.map((station) => [
      buildCoordinateKey(station.lat, station.lng),
      station.objectId,
    ]),
  );

  function resolveCoordinateStationNo(
    point:
      | { lat: number; lng: number; address?: string | null }
      | null
      | undefined,
    nextIdRef: { current: number },
  ) {
    if (point?.lat == null || point?.lng == null) return null;

    const coordinateKey = buildCoordinateKey(point.lat, point.lng);
    const existingStationId =
      existingStationCoordinateToId.get(coordinateKey) ??
      syntheticStationCoordinateToId.get(coordinateKey);

    if (existingStationId != null) return existingStationId;

    return addSyntheticStation(point, nextIdRef);
  }

  function resolveSharedStationNo(
    stationId: number | null | undefined,
    point:
      | { lat: number; lng: number; address?: string | null }
      | null
      | undefined,
  ) {
    if (typeof stationId === "number" && Number.isFinite(stationId)) {
      return stationId;
    }

    return resolveCoordinateStationNo(point, sharedStationIdRef);
  }

  const sharedRows: SharedRow[] = sharedTrips.map((trip) => ({
    Ride_ID: trip.tripNumber,
    Pass_ID: userNumberMap.get(String(trip.userId)) ?? null,
    Origin_Reg_ID: resolveSharedStationNo(trip.pickupStation?.id, trip.pickup),
    Dest_Reg_ID: resolveSharedStationNo(trip.dropoffStation?.id, trip.dropoff),
    readyFrom: trip.pickupTime,
    shouldArrivebefore: trip.arrivalTime,
    Ride_Type:
      VEHICLES[trip.vehicleType as keyof typeof VEHICLES]?.trip_type ?? 0,
    Origin_Boarding: trip.extraPassengers + 1,
  }));

  const availabilityRows: AvailabilityRow[] = availabilities.map(
    (availability) => {
      const carType = carTypeMap.get(String(availability.driverId));
      const startStationNo = resolveCoordinateStationNo(
        availability.origin,
        availabilityStationIdRef,
      );
      const endStationNo = resolveCoordinateStationNo(
        availability.destination,
        availabilityStationIdRef,
      );
      return {
        driverId: userNumberMap.get(String(availability.driverId)) ?? null,
        startStationNo,
        endStationNo,
        startTime: availability.startTime,
        endTime: availability.endTime,
        vehicleType: carType ? (CAR_TYPE_TO_VEHICLE_TYPE[carType] ?? 0) : 0,
      };
    },
  );

  const stationIds = Array.from(
    new Set(
      [
        ...privateRows
          .map((row) => [row.originStationNo, row.destinationStationNo])
          .flat(),
        ...sharedRows.map((row) => [row.Origin_Reg_ID, row.Dest_Reg_ID]).flat(),
        ...availabilityRows
          .map((row) => [row.startStationNo, row.endStationNo])
          .flat(),
        ...syntheticStations.map((station) => station.objectId),
      ].filter(
        (id): id is number => typeof id === "number" && Number.isFinite(id),
      ),
    ),
  );

  const stationRows =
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
            regionCode: true,
            zones: true,
            direction: true,
            description: true,
          },
        })
      : [];
  const stations: StationInfo[] = stationRows.map((station) => ({
    objectId: station.objectId,
    name: station.name,
    lat: station.lat,
    lng: station.lng,
    ...(station.regionCode ? { regionCode: station.regionCode } : {}),
    zones: station.zones,
    direction: station.direction,
    description: station.description,
  }));

  const stationMap = new Map(
    stations.map((station) => [station.objectId, station]),
  );
  const syntheticStationMap = new Map(
    syntheticStations.map((station) => [station.objectId, station]),
  );
  const stationsSheetRows = stationIds
    .map((id) => stationMap.get(id) ?? syntheticStationMap.get(id))
    .filter((station): station is StationInfo => Boolean(station));

  const directionsTable = await fetchDirectionsMatrix(
    matrixProvider,
    stationsSheetRows,
    {
      valhalla: {
        costing: valhallaCosting,
        dateTimeType: valhallaDateTimeType,
        dateTime: valhallaDateTime || undefined,
      },
      travelTime: {
        transportation: travelTimeTransportation,
        departureTime: travelTimeDepartureTime,
      },
    },
  );
  console.log(
    "[Admin matrix] Provider result",
    JSON.stringify({
      provider: matrixProvider,
      pointCount: stationsSheetRows.length,
      receivedTable: directionsTable !== null,
      distanceRows: directionsTable?.distancesKm.length ?? 0,
      durationRows: directionsTable?.durationsMinutes.length ?? 0,
    }),
  );
  const skimMetrics = stationsSheetRows.map((originStation, rowIndex) =>
    stationsSheetRows.map((destStation, colIndex) => {
      if (
        originStation.lat === destStation.lat &&
        originStation.lng === destStation.lng
      ) {
        return {
          distance_km: 0,
          duration_minutes: 0,
          usedDistanceFallback: false,
          usedDurationFallback: false,
          usedGraphHopperDistance: false,
          usedGraphHopperDuration: false,
        };
      }

      const directDistanceKm = haversineKm(
        originStation.lat,
        originStation.lng,
        destStation.lat,
        destStation.lng,
      );
      const estimatedDurationMinutes = Math.max(
        1,
        Math.round((directDistanceKm / 35) * 60),
      );
      const routeDistanceKm =
        directionsTable?.distancesKm[rowIndex]?.[colIndex];
      const routeDurationMinutes =
        directionsTable?.durationsMinutes[rowIndex]?.[colIndex];
      const hasRouteDistance =
        typeof routeDistanceKm === "number" && routeDistanceKm > 0;
      const hasRouteDuration =
        typeof routeDurationMinutes === "number" && routeDurationMinutes > 0;

      return {
        distance_km: hasRouteDistance
          ? routeDistanceKm
          : Math.round(directDistanceKm * 1000) / 1000,
        duration_minutes: hasRouteDuration
          ? routeDurationMinutes
          : estimatedDurationMinutes,
        usedDistanceFallback: !hasRouteDistance,
        usedDurationFallback: !hasRouteDuration,
        usedGraphHopperDistance:
          matrixProvider === "graphhopper" && hasRouteDistance,
        usedGraphHopperDuration:
          matrixProvider === "graphhopper" && hasRouteDuration,
      };
    }),
  );
  const fallbackSummary = skimMetrics.reduce(
    (summary, row) => {
      for (const metrics of row) {
        if (metrics.usedDistanceFallback) summary.distanceCells += 1;
        if (metrics.usedDurationFallback) summary.durationCells += 1;
      }
      return summary;
    },
    { distanceCells: 0, durationCells: 0 },
  );
  console.log(
    "[Admin matrix] Fallback summary",
    JSON.stringify({
      provider: matrixProvider,
      ...fallbackSummary,
      reason:
        directionsTable === null
          ? "provider returned no matrix"
          : "provider matrix contained missing or non-positive cells",
    }),
  );

  const wb = new ExcelJS.Workbook();

  const policiesSheet = wb.addWorksheet("Policies");
  policiesSheet.addRow([
    "Ride_Type",
    "Veh_Type",
    "Trip_Type",
    "Cap",
    "Rate (LE/Km)",
    "Waiting Rate (LE/hour)",
    "Additional Rate (LE/km/person)",
    "Margin (min)",
    "Min_Av_Occupancy",
    "Min_Charge",
  ]);

  VEHICLE_LIST.forEach((vehicle, index) => {
    const rowNumber = index + 2;
    const waitingRateFormula = `=ROUND(E${rowNumber}*30*I${rowNumber},0)`;
    const additionalRateFormula = `=${vehicle.additional_rate}*E${rowNumber}`;
    const waitingRateValue =
      vehicle.rate * Math.pow(50, 0.8) * vehicle.min_occupancy;
    const additionalRateValue = vehicle.additional_rate * vehicle.rate;

    const row = policiesSheet.addRow([
      vehicle.label,
      vehicle.vehicle_type,
      vehicle.trip_type,
      vehicle.capacity,
      vehicle.rate,
      { formula: waitingRateFormula, result: waitingRateValue },
      { formula: additionalRateFormula, result: additionalRateValue },
      vehicle.window,
      vehicle.min_occupancy,
      vehicle.minimum_charge,
    ]);

    row.getCell(6).numFmt = "0.00";
    row.getCell(7).numFmt = "0.00";
  });

  styleWorksheet(policiesSheet);
  adjustWorksheetSizing(policiesSheet);

  const stationsSheet = wb.addWorksheet("Stops");
  stationsSheet.addRow([
    "Stop",
    "Lat",
    "Long",
    "Stop_Name",
    "Zone",
    "Direction",
    "Description",
  ]);
  for (const station of stationsSheetRows) {
    stationsSheet.addRow([
      station.objectId,
      station.lat,
      station.lng,
      station.name || "",
      station.zones || "",
      station.direction || "",
      station.description || "",
    ]);
  }
  styleWorksheet(stationsSheet);
  adjustWorksheetSizing(stationsSheet);

  const matrixDistance = wb.addWorksheet("Dist_Skim");
  matrixDistance.getCell("A1").value = "District Id";

  const matrixDuration = wb.addWorksheet("Time_Skim");
  matrixDuration.getCell("A1").value = "District Id";
  const fallbackCellColor = "FF00FFFF";
  const graphHopperCellColor = "FF00B050";

  stationsSheetRows.forEach((station, index) => {
    const column = index + 2;
    const label = station.name || String(station.objectId);

    matrixDistance.getRow(1).getCell(column).value = station.objectId;
    matrixDistance.getRow(index + 2).getCell(1).value = station.objectId;
    matrixDistance.getRow(index + 2).getCell(2).value = label;

    matrixDuration.getRow(1).getCell(column).value = station.objectId;
    matrixDuration.getRow(index + 2).getCell(1).value = station.objectId;
    matrixDuration.getRow(index + 2).getCell(2).value = label;
  });

  for (let rowIndex = 0; rowIndex < stationsSheetRows.length; rowIndex++) {
    for (let colIndex = 0; colIndex < stationsSheetRows.length; colIndex++) {
      const metrics = skimMetrics[rowIndex][colIndex];
      const distanceCell = matrixDistance
        .getRow(rowIndex + 2)
        .getCell(colIndex + 2);
      const durationCell = matrixDuration
        .getRow(rowIndex + 2)
        .getCell(colIndex + 2);

      distanceCell.value = metrics.distance_km * DISTANCE_MATRIX_FACTOR;
      distanceCell.numFmt = "0.000";
      durationCell.value = metrics.duration_minutes * DURATION_MATRIX_FACTOR;

      if (metrics.usedDistanceFallback) {
        distanceCell.fill = {
          type: "pattern",
          pattern: "solid",
          fgColor: { argb: fallbackCellColor },
        };
      } else if (metrics.usedGraphHopperDistance) {
        distanceCell.fill = {
          type: "pattern",
          pattern: "solid",
          fgColor: { argb: graphHopperCellColor },
        };
      }

      if (metrics.usedDurationFallback) {
        durationCell.fill = {
          type: "pattern",
          pattern: "solid",
          fgColor: { argb: fallbackCellColor },
        };
      } else if (metrics.usedGraphHopperDuration) {
        durationCell.fill = {
          type: "pattern",
          pattern: "solid",
          fgColor: { argb: graphHopperCellColor },
        };
      }
    }
  }
  styleWorksheet(matrixDistance);
  adjustWorksheetSizing(matrixDistance);
  styleWorksheet(matrixDuration);
  adjustWorksheetSizing(matrixDuration);

  const privateSheet = wb.addWorksheet("Private_Requests");
  privateSheet.addRow(
    PRIVATE_COLUMNS.map((column) => PRIVATE_HEADER_LABELS[column] ?? column),
  );
  for (const row of privateRows) {
    const sheetRow = privateSheet.addRow(
      PRIVATE_COLUMNS.map((column) => getExcelValueForColumn(row, column)),
    );
    sheetRow.eachCell((cell, cellIndex) => {
      const column = PRIVATE_COLUMNS[cellIndex - 1];
      if (column === "readyFrom" || column === "shouldArrivebefore") {
        cell.numFmt = "HH:mm";
      }
    });
  }
  styleWorksheet(privateSheet);
  adjustWorksheetSizing(privateSheet);

  const sharedSheet = wb.addWorksheet("Shared_Requests");
  sharedSheet.addRow(
    SHARED_COLUMNS.map((column) => SHARED_HEADER_LABELS[column] ?? column),
  );
  for (const row of sharedRows) {
    const sheetRow = sharedSheet.addRow(
      SHARED_COLUMNS.map((column) => getExcelValueForColumn(row, column)),
    );
    sheetRow.eachCell((cell, cellIndex) => {
      const column = SHARED_COLUMNS[cellIndex - 1];
      if (column === "readyFrom" || column === "shouldArrivebefore") {
        cell.numFmt = "HH:mm";
      }
    });
  }
  styleWorksheet(sharedSheet);
  adjustWorksheetSizing(sharedSheet);

  const availabilitySheet = wb.addWorksheet("Trip_Requests");
  availabilitySheet.addRow(
    AVAILABILITY_COLUMNS.map(
      (column) => AVAILABILITY_HEADER_LABELS[column] ?? column,
    ),
  );
  for (const row of availabilityRows) {
    const sheetRow = availabilitySheet.addRow(
      AVAILABILITY_COLUMNS.map((column) => {
        if (column === "startTime" || column === "endTime") {
          return toExcelTimeValue(row[column]);
        }
        return row[column];
      }),
    );
    sheetRow.eachCell((cell, cellIndex) => {
      const column = AVAILABILITY_COLUMNS[cellIndex - 1];
      if (column === "startTime" || column === "endTime") {
        cell.numFmt = "HH:mm";
      }
    });
  }
  styleWorksheet(availabilitySheet);
  adjustWorksheetSizing(availabilitySheet);

  const logsRows: Array<{
    validationName: string;
    description: string;
    testedSheets: string;
    solution: string;
    numberOfViolations: number;
  }> = [];

  const timeValidationColor = "FFFFC7CE";
  const vehicleValidationColor = "FFFFEB9C";
  const timeToMinutes = (time: string) => {
    const formatted = formatTime24Hour(time);
    const match = formatted.match(/^(\d{2}):(\d{2})$/);
    if (!match) return null;
    const hour = Number(match[1]);
    const minute = Number(match[2]);
    return hour * 60 + minute;
  };
  const highlightCells = (
    row: ExcelJS.Row,
    cellIndexes: number[],
    color: string,
  ) => {
    cellIndexes.forEach((cellIndex) => {
      const cell = row.getCell(cellIndex);
      const existingFill = cell.fill as unknown as
        | Record<string, unknown>
        | undefined;
      const hasExistingColor = Boolean(existingFill?.fgColor);
      if (hasExistingColor) return;

      cell.fill = {
        type: "pattern",
        pattern: "solid",
        fgColor: { argb: color },
      };
    });
  };

  const privateTimeCellIndexes = [
    PRIVATE_COLUMNS.indexOf("readyFrom") + 1,
    PRIVATE_COLUMNS.indexOf("shouldArrivebefore") + 1,
  ];
  const sharedTimeCellIndexes = [
    SHARED_COLUMNS.indexOf("readyFrom") + 1,
    SHARED_COLUMNS.indexOf("shouldArrivebefore") + 1,
  ];
  const privateRideTypeCellIndex = PRIVATE_COLUMNS.indexOf("Ride_Type") + 1;
  const sharedRideTypeCellIndex = SHARED_COLUMNS.indexOf("Ride_Type") + 1;

  const availabilityStartTimes = availabilityRows
    .map((row) => timeToMinutes(row.startTime))
    .filter((time): time is number => time !== null);
  const availabilityEndTimes = availabilityRows
    .map((row) => timeToMinutes(row.endTime))
    .filter((time): time is number => time !== null);

  if (availabilityStartTimes.length > 0 && availabilityEndTimes.length > 0) {
    const earliestAvailability = Math.min(...availabilityStartTimes);
    const latestAvailability = Math.max(...availabilityEndTimes);
    let timeViolationsCount = 0;

    const validateRequestTimes = (
      sheet: ExcelJS.Worksheet,
      rows: Array<PrivateRow | SharedRow>,
    ) => {
      rows.forEach((request, index) => {
        const readyFrom = timeToMinutes(request.readyFrom);
        const shouldArriveBefore = timeToMinutes(request.shouldArrivebefore);
        if (
          (readyFrom !== null && readyFrom < earliestAvailability) ||
          (shouldArriveBefore !== null &&
            shouldArriveBefore > latestAvailability)
        ) {
          const row = sheet.getRow(index + 2);
          const targetCellIndexes =
            sheet.name === "Private_Requests"
              ? privateTimeCellIndexes
              : sharedTimeCellIndexes;
          highlightCells(row, targetCellIndexes, timeValidationColor);
          timeViolationsCount += 1;
        }
      });
    };

    validateRequestTimes(privateSheet, privateRows);
    validateRequestTimes(sharedSheet, sharedRows);

    if (timeViolationsCount > 0) {
      logsRows.push({
        validationName: "Driver availability time window",
        description: `Requests must be between ${formatTime24Hour(
          availabilityRows.find(
            (row) => timeToMinutes(row.startTime) === earliestAvailability,
          )?.startTime,
        )} and ${formatTime24Hour(
          availabilityRows.find(
            (row) => timeToMinutes(row.endTime) === latestAvailability,
          )?.endTime,
        )}. Violating request rows are red.`,
        testedSheets: "Trip_Requests, Private_Requests, Shared_Requests",
        solution:
          "Adjust the request time or add driver availability covering the request.",
        numberOfViolations: timeViolationsCount,
      });
    }
  }

  const availableVehicles = availabilityRows.reduce(
    (counts, row) => {
      if (row.vehicleType >= 1 && row.vehicleType <= 4) {
        counts[row.vehicleType] += 1;
      }
      return counts;
    },
    { 1: 0, 2: 0, 3: 0, 4: 0 } as Record<number, number>,
  );
  const vehicleTypeForRideType: Record<number, number> = {
    1: 1,
    2: 1,
    3: 2,
    4: 2,
    5: 3,
    6: 4,
  };
  let vehicleViolationsCount = 0;

  const validateVehicleAvailability = (
    sheet: ExcelJS.Worksheet,
    rows: Array<PrivateRow | SharedRow>,
  ) => {
    rows.forEach((request, index) => {
      const vehicleType = vehicleTypeForRideType[request.Ride_Type];
      if (vehicleType && availableVehicles[vehicleType] > 0) {
        availableVehicles[vehicleType] -= 1;
        return;
      }

      const row = sheet.getRow(index + 2);
      const targetCellIndex =
        sheet.name === "Private_Requests"
          ? privateRideTypeCellIndex
          : sharedRideTypeCellIndex;
      highlightCells(row, [targetCellIndex], vehicleValidationColor);
      vehicleViolationsCount += 1;
    });
  };

  validateVehicleAvailability(privateSheet, privateRows);
  validateVehicleAvailability(sharedSheet, sharedRows);

  if (vehicleViolationsCount > 0) {
    logsRows.push({
      validationName: "Vehicle availability capacity",
      description:
        "Each request requires one matching available vehicle. private_car/shared_car use vehicle type 1; taxi_private/taxi_shared use vehicle type 2; van_shared uses vehicle type 3; microbus_shared uses vehicle type 4. Unmatched request rows are amber.",
      testedSheets: "Trip_Requests, Private_Requests, Shared_Requests",
      solution:
        "Add matching vehicle availability or reduce the number of requests for that vehicle type.",
      numberOfViolations: vehicleViolationsCount,
    });
  }

  if (logsRows.length > 0) {
    const logsSheet = wb.addWorksheet("logs");
    logsSheet.addRow([
      "Validation Name",
      "Description",
      "Tested Sheet/s",
      "Solution",
      "numberOfViolations",
    ]);

    logsRows.forEach((logRow) => {
      const row = logsSheet.addRow([
        logRow.validationName,
        logRow.description,
        logRow.testedSheets,
        logRow.solution,
        logRow.numberOfViolations,
      ]);
      highlightCells(
        row,
        [1, 2, 3, 4, 5],
        logRow.validationName === "Driver availability time window"
          ? timeValidationColor
          : vehicleValidationColor,
      );
    });

    styleWorksheet(logsSheet);
    adjustWorksheetSizing(logsSheet);
  }

  const outputJson = {
    privateRideRequests: privateRows,
    sharedRideRequests: sharedRows,
    availability: availabilityRows,
    stations: stationsSheetRows,
    stationMatrixDistance: skimMetrics.map((row) =>
      row.map((metrics) => metrics.distance_km),
    ),
    stationMatrixDuration: skimMetrics.map((row) =>
      row.map((metrics) => metrics.duration_minutes),
    ),
  };

  const zip = new JSZip();
  const xlsxFileName =
    logsRows.length > 0
      ? `match-data-${targetDate}-V.xlsx`
      : `match-data-${targetDate}.xlsx`;
  zip.file("match-data.json", JSON.stringify(outputJson, null, 2));
  zip.file(xlsxFileName, Buffer.from(await wb.xlsx.writeBuffer()));

  const body = await zip.generateAsync({ type: "blob" });
  return new NextResponse(body, {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": 'attachment; filename="match-data.zip"',
    },
  });
}
