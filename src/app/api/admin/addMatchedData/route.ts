import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import ExcelJS from "exceljs";
import { prisma, withTx } from "@/lib/db/prisma";
import {
  isValidEntityId,
  newEntityId,
  nextPublicNumber,
} from "@/lib/db/ids";
import { toMinor } from "@/lib/db/money";
import { isRegionCode } from "@/lib/config/regions";
import {
  isTransientTxConflict,
  mapTripToDto,
  tripInclude,
} from "@/lib/repositories/booking.repo";
import { getDriverSummaryByUserNumber } from "@/lib/services/trips";
import { createRide } from "@/lib/services/rideService";
import {
  getTripPassengerCount,
  isRideWithinCapacity,
} from "@/lib/rideCapacity";
import { countRidePassengers } from "@/lib/ridePassengerCount";
import { adminAuth } from "@/lib/middleware/adminAuth";
import {
  evaluateTripClaim,
  isTripClaimTransactionConflict,
  TripClaimConflictError,
} from "@/lib/matchingEndpointGuards";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function normalizeHeader(value: unknown): string {
  return String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "");
}

function normalizeLookupKey(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "");
}

function normalizeTimeValue(value: unknown): string {
  if (value == null || value === "") return "";

  if (value instanceof Date) {
    return `${String(value.getHours()).padStart(2, "0")}:${String(value.getMinutes()).padStart(2, "0")}`;
  }

  const trimmed = String(value).trim();
  if (!trimmed) return "";

  const simpleMatch = trimmed.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (simpleMatch) {
    const hours = Number(simpleMatch[1]);
    const minutes = Number(simpleMatch[2]);
    if (hours >= 0 && hours <= 23 && minutes >= 0 && minutes <= 59) {
      return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
    }
  }

  const ampmMatch = trimmed.match(/^(\d{1,2}):(\d{2})\s*(am|pm)$/i);
  if (ampmMatch) {
    let hours = Number(ampmMatch[1]);
    const minutes = Number(ampmMatch[2]);
    const suffix = ampmMatch[3].toLowerCase();
    if (suffix === "pm" && hours < 12) hours += 12;
    if (suffix === "am" && hours === 12) hours = 0;
    if (hours >= 0 && hours <= 23 && minutes >= 0 && minutes <= 59) {
      return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
    }
  }

  const numericValue = Number(trimmed);
  if (Number.isFinite(numericValue) && numericValue >= 0 && numericValue <= 1) {
    const totalMinutes = Math.round(numericValue * 24 * 60);
    const hours = Math.floor(totalMinutes / 60) % 24;
    const minutes = totalMinutes % 60;
    return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
  }

  return trimmed;
}

function parseWaitingMinutes(value: string): number {
  if (!value || isNullValue(value)) return 0;

  const durationMatch = value.trim().match(/^(\d+):(\d{2})(?::\d{2})?$/);
  if (durationMatch) {
    const hours = Number(durationMatch[1]);
    const minutes = Number(durationMatch[2]);
    return minutes <= 59 ? hours * 60 + minutes : 0;
  }

  const numericValue = Number(value);
  if (Number.isFinite(numericValue) && numericValue >= 0) {
    return numericValue <= 1
      ? Math.round(numericValue * 24 * 60)
      : Math.round(numericValue);
  }

  return 0;
}

function getHeaderIndexes(headerRow: ExcelJS.Row): Map<string, number> {
  const map = new Map<string, number>();
  headerRow.eachCell((cell, colNumber) => {
    const key = normalizeHeader(cell.value);
    if (key) map.set(key, colNumber);
  });
  return map;
}

function findHeaderRow(
  sheet: ExcelJS.Worksheet,
  aliases: string[],
): { row: ExcelJS.Row; index: number; indexes: Map<string, number> } | null {
  const rows = getSheetRows(sheet);
  const normalizedAliases = aliases.map((alias) => normalizeHeader(alias));

  let bestMatch: {
    row: ExcelJS.Row;
    index: number;
    indexes: Map<string, number>;
    score: number;
  } | null = null;

  for (const [index, row] of rows
    .slice(0, Math.min(8, rows.length))
    .entries()) {
    const indexes = getHeaderIndexes(row);
    const score = Array.from(indexes.keys()).reduce((total, headerKey) => {
      const normalizedHeader = normalizeHeader(headerKey);
      const matched = normalizedAliases.some(
        (alias) =>
          normalizedHeader === alias ||
          normalizedHeader.includes(alias) ||
          alias.includes(normalizedHeader),
      );
      return matched ? total + 1 : total;
    }, 0);

    if (score > 0 && (!bestMatch || score > bestMatch.score)) {
      bestMatch = { row, index, indexes, score };
    }
  }

  if (bestMatch) {
    return {
      row: bestMatch.row,
      index: bestMatch.index,
      indexes: bestMatch.indexes,
    };
  }

  const firstRow = rows[0];
  return firstRow
    ? { row: firstRow, index: 0, indexes: getHeaderIndexes(firstRow) }
    : null;
}

function getCellText(cell: ExcelJS.Cell): string {
  const rawValue = cell.value;
  if (rawValue == null || rawValue === "") return "";

  if (rawValue instanceof Date) {
    return `${String(rawValue.getHours()).padStart(2, "0")}:${String(rawValue.getMinutes()).padStart(2, "0")}`;
  }

  if (typeof rawValue === "object") {
    const payload = rawValue as unknown as Record<string, unknown>;
    const candidate =
      payload.result ?? payload.text ?? payload.formula ?? payload.value;
    if (candidate != null && candidate !== "") {
      return String(candidate).trim();
    }
  }

  if (cell.result != null && cell.result !== "") {
    return String(cell.result).trim();
  }

  if (typeof rawValue === "string") {
    return rawValue.trim();
  }

  return String(rawValue).trim();
}

function getCellValue(
  row: ExcelJS.Row,
  indexes: Map<string, number>,
  header: string,
): string {
  const column = indexes.get(normalizeHeader(header));
  if (column == null) return "";
  return getCellText(row.getCell(column));
}

function pickValue(
  row: ExcelJS.Row,
  indexes: Map<string, number>,
  aliases: string[],
): string {
  for (const alias of aliases) {
    const value = getCellValue(row, indexes, alias);
    if (value) return value;
  }

  const normalizedAliases = aliases.map((alias) => normalizeLookupKey(alias));
  for (const [header, column] of indexes.entries()) {
    const normalizedHeader = normalizeLookupKey(header);
    const matches = normalizedAliases.some((alias) =>
      normalizedHeader.includes(alias),
    );
    if (!matches) continue;
    const value = getCellText(row.getCell(column));
    if (!value) continue;
    return value;
  }

  return "";
}

function parseNumber(value: string): number | null {
  if (!value) return null;
  const cleaned = value
    .trim()
    .replace(/[^0-9.+-]/g, "")
    .replace(/(?!^)-/g, "");
  if (!cleaned) return null;
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : null;
}

function getSheetRows(sheet: ExcelJS.Worksheet): ExcelJS.Row[] {
  const rows: ExcelJS.Row[] = [];
  sheet.eachRow((row) => rows.push(row));
  return rows;
}

function parseTripNumber(value: string): number | null {
  if (!value) return null;
  const normalized = value.trim().replace(/,/g, "");
  const parsed = Number(normalized);
  if (!Number.isFinite(parsed)) return null;
  return Number.isInteger(parsed) ? parsed : null;
}

function normalizeRideType(value: string): "private" | "shared" {
  const normalized = normalizeLookupKey(value);
  if (["private", "privatecar", "passengercar", "1"].includes(normalized))
    return "private";
  return "shared";
}

function isNullValue(value: string): boolean {
  const normalized = value.trim().toLowerCase();
  return (
    normalized === "" ||
    normalized === "-" ||
    normalized === "0" ||
    normalized === "null"
  );
}

type StopLookupEntry = {
  lat: number;
  lng: number;
  address: string;
  id?: number;
  name?: string;
};

function buildStationFromStopValue(
  stopValue: string,
  stopLookup: Map<string, StopLookupEntry>,
) {
  if (!stopValue) return null;
  const entry = stopLookup.get(normalizeLookupKey(stopValue));
  const resolvedName = entry?.name || entry?.address || stopValue || "Unknown";
  const resolvedAddress = entry?.address || stopValue || resolvedName;
  if (!entry) {
    return {
      id: 0,
      lat: 0,
      lng: 0,
      address: resolvedAddress,
      name: resolvedName,
    };
  }
  return {
    id: entry.id ?? 0,
    lat: entry.lat,
    lng: entry.lng,
    address: resolvedAddress,
    name: resolvedName,
  };
}

function getWorksheetByName(
  workbook: ExcelJS.Workbook,
  candidates: string[],
): ExcelJS.Worksheet | undefined {
  for (const candidate of candidates) {
    const sheet = workbook.getWorksheet(candidate);
    if (sheet) return sheet;
  }

  const normalizedCandidates = new Set(
    candidates.map((candidate) => normalizeLookupKey(candidate)),
  );

  for (const sheet of workbook.worksheets) {
    if (normalizedCandidates.has(normalizeLookupKey(sheet.name))) {
      return sheet;
    }
  }

  return undefined;
}

function parsePointFromStopRow(row: ExcelJS.Row, indexes: Map<string, number>) {
  const lat = parseNumber(
    pickValue(row, indexes, ["lat", "latitude", "latitute"]),
  );
  const lng = parseNumber(
    pickValue(row, indexes, ["lng", "lon", "long", "longitude"]),
  );
  const address = pickValue(row, indexes, [
    "stop_name",
    "stopname",
    "stop",
    "name",
    "stationname",
    "label",
    "station",
    "stationnameen",
    "stationnamear",
    "address",
    "stopaddress",
    "location",
    "locationname",
  ]);

  if (lat == null || lng == null) return null;

  return {
    lat,
    lng,
    address: address || "",
  };
}

function buildStopLookup(sheet: ExcelJS.Worksheet) {
  const headerRow = sheet.getRow(1);
  const indexes = getHeaderIndexes(headerRow);
  const rows = getSheetRows(sheet).slice(1);
  const map = new Map<string, StopLookupEntry>();

  for (const row of rows) {
    if (!row) continue;
    const point = parsePointFromStopRow(row, indexes);
    if (!point) continue;

    const stopName = pickValue(row, indexes, [
      "Stop",
      "Station",
      "StationName",
      "Name",
      "StopName",
      "StationNameEn",
      "StationNameAr",
      "Address",
    ]);

    const entry: StopLookupEntry = {
      ...point,
      id:
        parseNumber(
          pickValue(row, indexes, ["id", "stopid", "stationid", "station_id"]),
        ) ?? undefined,
      name: stopName || point.address || "",
    };

    if (stopName || entry.address) {
      map.set(normalizeLookupKey(stopName || entry.address), entry);
    }
    // Details sheet's "Stop" cell holds the numeric Stop id â€” index by id too.
    if (entry.id != null) {
      map.set(String(entry.id), entry);
    }
  }

  return map;
}

type AvailabilityRecord = {
  _id: unknown;
  regionCode?: string | null;
  date?: string;
  startTime?: string;
  endTime?: string;
  startLocation?: { address?: string; lat?: number; lng?: number };
  driverId?: { _id?: unknown } | unknown;
};

async function adminGetJson<T>(
  req: NextRequest,
  path: string,
): Promise<T | null> {
  try {
    const url = new URL(path, req.nextUrl.origin);
    const res = await fetch(url.toString(), {
      headers: { cookie: req.headers.get("cookie") ?? "" },
      cache: "no-store",
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

async function fetchAvailabilityByNumber(
  req: NextRequest,
  availabilityNumber: number,
): Promise<AvailabilityRecord | null> {
  const data = await adminGetJson<{ records?: AvailabilityRecord[] }>(
    req,
    `/api/admin/availability?availabilityNumber=${availabilityNumber}`,
  );
  return data?.records?.[0] ?? null;
}

type TripRecord = {
  _id: unknown;
  tripNumber: number;
  userId?: unknown;
  pickup?: { address?: string; lat?: number; lng?: number } | null;
  dropoff?: { address?: string; lat?: number; lng?: number } | null;
  numberOfPassengers?: number;
  extraPassengers?: number;
  vehicleType?: string;
  summary?: Record<string, unknown> | null;
  details?: Record<string, unknown> | null;
};

async function fetchTripByNumber(
  req: NextRequest,
  tripNumber: number,
): Promise<TripRecord | null> {
  const data = await adminGetJson<{ trips?: TripRecord[] }>(
    req,
    `/api/admin/trips?tripNumber=${tripNumber}`,
  );
  return data?.trips?.[0] ?? null;
}

function mapCarTypeToVehicle(carType: number | null): string {
  switch (carType) {
    case 1:
      return "private_car";
    case 2:
      return "taxi_shared";
    case 3:
      return "van_shared";
    case 4:
      return "microbus_shared";
    case 5:
      return "mini_bus";
    default:
      return "taxi_shared";
  }
}

function splitCommaRefs(raw: string): number[] {
  if (!raw || isNullValue(raw)) return [];
  return raw
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => Number(part.replace(/[^0-9]/g, "")))
    .filter((n) => Number.isFinite(n) && n > 0);
}

async function getDriverBundleByUserId(userId: unknown) {
  if (!isValidEntityId(userId)) return { driverSummary: null, driverDoc: null };
  const [user, driver] = await Promise.all([
    prisma.user.findUnique({
      where: { id: userId },
      select: { name: true, phone: true },
    }),
    prisma.driver.findUnique({
      where: { userId },
      select: {
        carBrand: true,
        carModel: true,
        carType: true,
        modelYear: true,
        vehicleColor: true,
        carCapacity: true,
        docProfilePic: true,
        docCarImage: true,
        plateChar1: true,
        plateChar2: true,
        plateChar3: true,
        plateDigits: true,
      },
    }),
  ]);
  if (!user && !driver) return { driverSummary: null, driverDoc: null };
  return {
    driverSummary: {
      name: user?.name,
      phone: user?.phone,
      profilePicture: driver?.docProfilePic ?? undefined,
      carBrand: driver?.carBrand ?? undefined,
      carModel: driver?.carModel ?? undefined,
      carType: driver?.carType ?? undefined,
      modelYear: driver?.modelYear ? String(driver.modelYear) : undefined,
      vehicleColor: driver?.vehicleColor ?? undefined,
      carCapacity: driver?.carCapacity ?? undefined,
      carImage: driver?.docCarImage ?? undefined,
    },
    driverDoc: driver ?? null,
  };
}

type ImportedMatchSummary = {
  date: string;
  startTime: string;
  endTime: string;
  vehicleType: string;
  rideType: "private" | "shared";
  totalCost: number;
  additionalFees: number;
  kmRate: number;
  hrRate: number;
};

function rowMatchKey(row: ExcelJS.Row, indexes: Map<string, number>): string {
  const value = pickValue(row, indexes, [
    "Ride_ID",
    "RideID",
    "Match_ID",
    "MatchID",
    "Ride_Number",
    "RideNumber",
    "Match_Number",
    "MatchNumber",
  ]);
  return value ? String(parseTripNumber(value) ?? value).trim() : "";
}

function rowTripNumbers(
  row: ExcelJS.Row,
  indexes: Map<string, number>,
): number[] {
  const values: number[] = [];
  for (const [header, column] of indexes) {
    const normalized = normalizeLookupKey(header);
    if (
      !normalized.includes("trip") &&
      !normalized.includes("pass") &&
      !normalized.includes("boarding") &&
      !normalized.includes("alighting") &&
      !normalized.includes("board") &&
      !normalized.includes("alight")
    ) {
      continue;
    }
    const raw = getCellText(row.getCell(column));
    values.push(...splitCommaRefs(raw));
  }
  return [...new Set(values)];
}

function importedSummary(
  row: ExcelJS.Row,
  indexes: Map<string, number>,
): ImportedMatchSummary {
  const carType = parseNumber(
    pickValue(row, indexes, [
      "Car_Type",
      "CarType",
      "Vehicle_Type",
      "VehicleType",
    ]),
  );
  const vehicleValue = pickValue(row, indexes, [
    "Vehicle",
    "VehicleType",
    "Vehicle_Type",
  ]);
  const vehicleType =
    vehicleValue && !/^\d+$/.test(vehicleValue.trim())
      ? vehicleValue.trim()
      : mapCarTypeToVehicle(carType);
  const rideTypeValue = pickValue(row, indexes, [
    "Ride_Type",
    "RideType",
    "Type",
  ]);
  const rideType = normalizeRideType(rideTypeValue || vehicleType);
  const totalFees =
    parseNumber(
      pickValue(row, indexes, [
        "Trip_Fees",
        "TripFees",
        "Total_Fees",
        "TotalFees",
        "Amount",
        "Price",
      ]),
    ) ?? 0;
  const additionalFees =
    parseNumber(
      pickValue(row, indexes, [
        "Additional_Fees",
        "AdditionalFees",
        "ExtraFees",
      ]),
    ) ?? 0;
  return {
    date: pickValue(row, indexes, [
      "Date",
      "Trip_Date",
      "Ride_Date",
      "Match_Date",
    ]),
    startTime: normalizeTimeValue(
      pickValue(row, indexes, [
        "Departure",
        "Depart",
        "StartTime",
        "PickupTime",
      ]),
    ),
    endTime: normalizeTimeValue(
      pickValue(row, indexes, ["Arrival", "Arrive", "EndTime", "DropoffTime"]),
    ),
    vehicleType,
    rideType,
    totalCost: totalFees + additionalFees,
    additionalFees,
    kmRate:
      parseNumber(
        pickValue(row, indexes, ["KmRate", "KMRate", "DistanceRate"]),
      ) ?? 0,
    hrRate:
      parseNumber(
        pickValue(row, indexes, ["HrRate", "HRRate", "HourlyRate"]),
      ) ?? 0,
  };
}

async function importNewMatchWorkbook(workbook: ExcelJS.Workbook) {
  const acceptSheet = getWorksheetByName(workbook, [
    "Match_Accept",
    "Match Accept",
  ]);
  const summarySheet = getWorksheetByName(workbook, [
    "Match_Summary",
    "Match Summary",
  ]);
  const detailsSheet = getWorksheetByName(workbook, [
    "Match_Details",
    "Match Details",
  ]);
  if (!acceptSheet || !summarySheet || !detailsSheet) return null;

  const summaryHeader = findHeaderRow(summarySheet, [
    "Ride_ID",
    "Match_ID",
    "Ride_Number",
  ]);
  const detailsHeader = findHeaderRow(detailsSheet, [
    "Ride_ID",
    "Match_ID",
    "Stop",
  ]);
  if (!summaryHeader || !detailsHeader) {
    throw new Error(
      "Match_Accept, Match_Summary, and Match_Details must contain match and stop headers.",
    );
  }

  const summaries = new Map<string, ImportedMatchSummary>();
  for (const row of getSheetRows(summarySheet).filter(
    (item) => item.number > summaryHeader.row.number,
  )) {
    const key = rowMatchKey(row, summaryHeader.indexes);
    if (key) summaries.set(key, importedSummary(row, summaryHeader.indexes));
  }

  const acceptHeader = findHeaderRow(acceptSheet, [
    "Ride_ID",
    "Match_ID",
    "Trip_Number",
  ]);
  const acceptedTripsByKey = new Map<string, number[]>();
  if (acceptHeader) {
    for (const row of getSheetRows(acceptSheet).filter(
      (item) => item.number > acceptHeader.row.number,
    )) {
      const key = rowMatchKey(row, acceptHeader.indexes);
      if (!key) continue;
      acceptedTripsByKey.set(key, [
        ...new Set([
          ...(acceptedTripsByKey.get(key) ?? []),
          ...rowTripNumbers(row, acceptHeader.indexes),
        ]),
      ]);
    }
  }

  const detailRows = getSheetRows(detailsSheet).filter(
    (item) => item.number > detailsHeader.row.number,
  );
  const detailsByKey = new Map<string, ExcelJS.Row[]>();
  for (const row of detailRows) {
    const key = rowMatchKey(row, detailsHeader.indexes);
    if (!key) continue;
    const rows = detailsByKey.get(key) ?? [];
    rows.push(row);
    detailsByKey.set(key, rows);
  }

  const stopColumns: number[] = [];
  detailsHeader.row.eachCell((cell, column) => {
    if (normalizeHeader(cell.value) === "stop") stopColumns.push(column);
  });
  if (stopColumns.length === 0)
    throw new Error("Match_Details does not contain Stop columns.");

  const stopLookup = buildStopLookup(
    getWorksheetByName(workbook, ["Stops", "Stop"]) ?? detailsSheet,
  );
  const imported: string[] = [];
  let skippedGroups = 0;

  for (const [matchKey, rows] of detailsByKey) {
    const summary = summaries.get(matchKey) ?? {
      date: "",
      startTime: "",
      endTime: "",
      vehicleType: "taxi_shared",
      rideType: "shared" as const,
      totalCost: 0,
      additionalFees: 0,
      kmRate: 0,
      hrRate: 0,
    };
    const route: Array<{
      point: { address: string; lat: number; lng: number };
      arrival: string;
      departure: string;
      waitingMinutes: number;
      boardingNumber: number;
      alightingNumber: number;
      boarding: [];
      alighting: [];
    }> = [];
    const boardingRefs: number[] = [];
    const alightingRefs: number[] = [];

    for (const row of rows) {
      for (const stopColumn of stopColumns) {
        const stopRaw = getCellText(row.getCell(stopColumn));
        if (!stopRaw || isNullValue(stopRaw)) continue;
        const stopEntry =
          stopLookup.get(String(parseNumber(stopRaw) ?? stopRaw)) ??
          stopLookup.get(normalizeLookupKey(stopRaw));
        const boarding = splitCommaRefs(
          getCellText(row.getCell(stopColumn + 3)),
        );
        const alighting = splitCommaRefs(
          getCellText(row.getCell(stopColumn + 2)),
        );
        boardingRefs.push(...boarding);
        alightingRefs.push(...alighting);
        route.push({
          point: stopEntry
            ? {
                address: stopEntry.address || stopEntry.name || stopRaw,
                lat: stopEntry.lat,
                lng: stopEntry.lng,
              }
            : { address: stopRaw, lat: 0, lng: 0 },
          arrival: normalizeTimeValue(getCellText(row.getCell(stopColumn + 1))),
          departure: normalizeTimeValue(
            getCellText(row.getCell(stopColumn + 5)),
          ),
          waitingMinutes: parseWaitingMinutes(
            getCellText(row.getCell(stopColumn + 4)),
          ),
          boardingNumber: boarding.length,
          alightingNumber: alighting.length,
          boarding: [],
          alighting: [],
        });
      }
    }

    const tripNumbers = [
      ...new Set([
        ...boardingRefs,
        ...alightingRefs,
        ...(acceptedTripsByKey.get(matchKey) ?? []),
      ]),
    ];
    if (tripNumbers.length === 0) {
      throw new Error(
        `Match ${matchKey} has no passenger trip references in Match_Details.`,
      );
    }
    const tripRows = await prisma.trip.findMany({
      where: { tripNumber: { in: tripNumbers } },
      include: tripInclude,
    });
    const trips = tripRows.map(mapTripToDto);
    const tripByNumber = new Map(
      trips.map((trip) => [Number(trip.tripNumber), trip]),
    );
    const missingTrip = tripNumbers.find((number) => !tripByNumber.has(number));
    if (missingTrip != null)
      throw new Error(
        `Match ${matchKey} references unknown trip ${missingTrip}.`,
      );

    const firstTrip = trips[0];
    const date = summary.date || firstTrip?.date;
    const startTime = summary.startTime || firstTrip?.pickupTime || "00:00";
    const endTime = summary.endTime || firstTrip?.arrivalTime || startTime;
    if (!date) throw new Error(`Match ${matchKey} has no date.`);
    const pickupOrder = new Map<number, number>();
    const dropoffOrder = new Map<number, number>();
    let order = 0;
    for (const number of boardingRefs) pickupOrder.set(number, ++order);
    for (const number of alightingRefs) dropoffOrder.set(number, ++order);

    const passengers = tripNumbers.map((number) => {
      const trip = tripByNumber.get(number)!;
      return {
        tripId: trip.id,
        userId: trip.userId,
        pickup: trip.pickup,
        dropoff: trip.dropoff,
        pickupOrder: pickupOrder.get(number) ?? 0,
        dropoffOrder: dropoffOrder.get(number) ?? 0,
        numberOfPassengers: getTripPassengerCount(
          summary.vehicleType,
          trip.numberOfPassengers ?? 1,
          trip.extraPassengers ?? 0,
        ),
        tripCost: trip.priceEgp ?? 0,
        priceEgp: trip.priceEgp ?? 0,
        seatNumbers: trip.seatNumbers ?? [],
      };
    });

    if (
      !isRideWithinCapacity(
        summary.vehicleType,
        passengers.map((passenger) => passenger.numberOfPassengers),
      )
    ) {
      continue;
    }

    let ride;
    try {
      ride = await createRide({
        availabilityId: null,
        driverId: null,
        date,
        vehicleType: summary.vehicleType,
        rideType: summary.rideType,
        startTime,
        endTime,
        passengers,
        route,
      });
    } catch (error) {
      if (!(error instanceof TripClaimConflictError)) throw error;
      skippedGroups += 1;
      continue;
    }
    const createdRideId = String(
      (ride as { id?: unknown; _id?: unknown }).id ??
        (ride as { _id?: unknown })._id,
    );
    const existingTotalCost = Number(
      (ride as { totalCost?: unknown }).totalCost ?? 0,
    );
    await prisma.ride.update({
      where: { id: createdRideId },
      data: {
        totalCostMinor: toMinor(summary.totalCost || existingTotalCost),
        additionalFeesMinor: toMinor(summary.additionalFees),
        kmRate: summary.kmRate,
        hrRate: summary.hrRate,
      },
    });
    imported.push(createdRideId);
  }

  return { imported, skippedGroups };
}

export async function POST(req: NextRequest) {
  const auth = await adminAuth();
  if (!auth.authorized) return auth.response;

  try {
    const formData = await req.formData();
    const file = formData.get("file");
    if (!(file instanceof File)) {
      return NextResponse.json(
        { error: "Excel file is required" },
        { status: 400 },
      );
    }

    const buffer = await file.arrayBuffer();
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer as ArrayBuffer);

    const newMatchImport = await importNewMatchWorkbook(workbook);
    if (newMatchImport) {
      return NextResponse.json(
        {
          ok: true,
          updatedCount: newMatchImport.imported.length,
          skippedGroups: newMatchImport.skippedGroups,
          rideIds: newMatchImport.imported,
          message:
            "Matched rides were imported; ineligible groups were skipped.",
        },
        {
          status:
            newMatchImport.imported.length === 0 &&
            newMatchImport.skippedGroups > 0
              ? 409
              : 200,
        },
      );
    }

    const tripsSummarySheet = getWorksheetByName(workbook, [
      "Trips_Summary",
      "Trips Summary",
      "Rides_Summary",
      "Rides Summary",
      "Summary",
    ]);
    const tripsDetailsSheet = getWorksheetByName(workbook, [
      "Trips_Details",
      "Trips Details",
      "Rides_Details",
      "Rides Details",
      "Details",
    ]);
    const ridesSummarySheet = tripsSummarySheet;
    const stopsSheet = getWorksheetByName(workbook, ["Stops", "Stop"]);
    if (!ridesSummarySheet) {
      return NextResponse.json(
        { error: "A summary sheet is required" },
        { status: 400 },
      );
    }
    if (!stopsSheet) {
      return NextResponse.json(
        { error: "A stops sheet is required" },
        { status: 400 },
      );
    }

    const stopLookup = buildStopLookup(stopsSheet);
    const summaryHeader = findHeaderRow(tripsSummarySheet, [
      "Ride_ID",
      "Trip_Number",
      "TripID",
      "Total_Pers",
      "Trip_Dist",
      "NumberOfTrips",
      "Max Load",
      "NumberOfStops",
      "First Stop",
      "Last Stop",
      "Departure",
      "Arrival",
    ]);
    const summaryHeaderRow = summaryHeader?.row ?? tripsSummarySheet.getRow(1);
    const summaryIndexes =
      summaryHeader?.indexes ?? getHeaderIndexes(summaryHeaderRow);
    const summaryRows = getSheetRows(tripsSummarySheet).filter(
      (row) => row.number > summaryHeaderRow.number,
    );
    const updatedTripIds: string[] = [];
    let skippedGroups = 0;
    const summaryByTripNumber = new Map<string, Record<string, unknown>>();

    for (const row of summaryRows) {
      if (!row) continue;
      const rideIdValue = pickValue(row, summaryIndexes, [
        "Ride_ID",
        "RideID",
        "Trip_Number",
        "TripNumber",
        "TripID",
        "TripNo",
        "RideNo",
        "TripNo.",
        "RideNo.",
      ]);
      if (!rideIdValue) continue;

      const tripNumber = parseTripNumber(rideIdValue);
      if (tripNumber == null) continue;

      const trip = await prisma.trip.findUnique({
        where: { tripNumber },
        select: { id: true, tripNumber: true },
      });

      const driverIdValue = pickValue(row, summaryIndexes, [
        "Driver_ID",
        "DriverID",
        "DriverNo",
      ]);
      const totalPersonsValue = pickValue(row, summaryIndexes, [
        "Total_Pers",
        "TotalPersons",
        "Total_Pax",
        "Passengers",
        "Persons",
        "NoOfPassengers",
        "PassengerCount",
        "No_Passengers",
        "NumberOfPersons",
      ]);
      const totalFeesValue = pickValue(row, summaryIndexes, [
        "Trip_Fees",
        "TripFees",
        "TripFee",
        "Total_Fees",
        "TotalFees",
        "TotalFee",
        "Fees",
        "Amount",
        "Amount_EGP",
        "Price",
        "TotalAmount",
        "NetAmount",
      ]);
      const additionalFeesValue = pickValue(row, summaryIndexes, [
        "Additional_Fees",
        "AdditionalFees",
        "Add_Fees",
        "AddFees",
        "extra_fees",
        "ExtraFees",
      ]);
      const kmRateValue = pickValue(row, summaryIndexes, [
        "KmRate",
        "KMRate",
        "kmRate",
        "KM_Rate",
        "RateKm",
        "KilometerRate",
      ]);
      const hrRateValue = pickValue(row, summaryIndexes, [
        "HrRate",
        "HRRate",
        "hrRate",
        "HR_Rate",
        "RateHr",
        "HourlyRate",
      ]);
      const totalDistanceValue = pickValue(row, summaryIndexes, [
        "Trip_Dist",
        "TripDist",
        "TripDistance",
        "Total_Distance",
        "TotalDistance",
        "Distance",
        "Dist",
        "DistanceKm",
        "Distance_Km",
        "Distance_KM",
        "DistKm",
      ]);
      const numberOfTripsValue = pickValue(row, summaryIndexes, [
        "Rides",
        "rides",
        "NumberOfTrips",
        "Trips",
        "TripCount",
        "NoOfTrips",
        "TripsCount",
        "No_Trips",
      ]);
      const maxLoadValue = pickValue(row, summaryIndexes, [
        "Max Load",
        "MaxLoad",
        "maxload",
        "Max_Load",
        "MaxLoadValue",
        "Load",
        "Capacity",
        "MaxCapacity",
      ]);
      const numberOfStopsValue = pickValue(row, summaryIndexes, [
        "Stops",
        "stops",
        "NumberOfStops",
        "StopCount",
        "NoOfStops",
        "No_Stops",
        "StopsCount",
      ]);
      const firstStopValue = pickValue(row, summaryIndexes, [
        "First Stop",
        "FirstStop",
        "Origin",
        "Pickup",
        "PickUp",
        "StartPoint",
        "From",
        "BoardingPoint",
      ]);
      const boardingValue = pickValue(row, summaryIndexes, [
        "Boarding",
        "BoardingCount",
        "Board",
        "PassengersBoarding",
      ]);
      const departureValue = pickValue(row, summaryIndexes, [
        "Departure",
        "Depart",
        "StartTime",
        "PickupTime",
        "DepTime",
        "Dep",
      ]);
      const lastStopValue = pickValue(row, summaryIndexes, [
        "Last Stop",
        "LastStop",
        "Destination",
        "Dropoff",
        "DropOff",
        "EndPoint",
        "To",
        "AlightPoint",
      ]);
      const alightingValue = pickValue(row, summaryIndexes, [
        "Alighting",
        "AlightingCount",
        "Alight",
        "AlightCount",
        "Disembarking",
        "DropOffCount",
      ]);
      const arrivalValue = pickValue(row, summaryIndexes, [
        "Arrival",
        "Arrive",
        "EndTime",
        "DropoffTime",
        "ArriveTime",
        "AlightTime",
      ]);

      const driverSummary = await getDriverSummaryByUserNumber(driverIdValue);
      const pickUpStopPoint = stopLookup.get(
        normalizeLookupKey(firstStopValue),
      );
      const dropOffStopPoint = stopLookup.get(
        normalizeLookupKey(lastStopValue),
      );

      const firstStop = buildStationFromStopValue(firstStopValue, stopLookup);
      const lastStop = buildStationFromStopValue(lastStopValue, stopLookup);

      const tripFees = Math.round(parseNumber(totalFeesValue) ?? 0);
      const additionalFees = Math.round(parseNumber(additionalFeesValue) ?? 0);
      const kmRate = Number(parseNumber(kmRateValue) ?? 0);
      const hrRate = Number(parseNumber(hrRateValue) ?? 0);
      const totalCost = tripFees + additionalFees;

      const summary = {
        driver: driverSummary,
        totalPersons: parseNumber(totalPersonsValue),
        totalFees: totalCost,
        additionalFees,
        kmRate,
        hrRate,
        pickupPoint: pickUpStopPoint
          ? {
              lat: pickUpStopPoint.lat,
              lng: pickUpStopPoint.lng,
              address: pickUpStopPoint.address,
            }
          : null,
        boarding: parseNumber(boardingValue),
        departureTime: normalizeTimeValue(departureValue),
        dropoffPoint: dropOffStopPoint
          ? {
              lat: dropOffStopPoint.lat,
              lng: dropOffStopPoint.lng,
              address: dropOffStopPoint.address,
            }
          : null,
        alighting: parseNumber(alightingValue),
        arrivalTime: normalizeTimeValue(arrivalValue),
      };
      const rideSummary = {
        totalFees: totalCost,
        additionalFees,
        kmRate,
        hrRate,
        totalPersons: parseNumber(totalPersonsValue),
        boarding: parseNumber(boardingValue),
        alighting: parseNumber(alightingValue),
        totalDistance: Math.round(parseNumber(totalDistanceValue) ?? 0),
        numberOfTrips: Math.round(parseNumber(numberOfTripsValue) ?? 0),
        maxLoad: Math.round(parseNumber(maxLoadValue) ?? 0),
        numberOfStops: Math.round(parseNumber(numberOfStopsValue) ?? 0),
        firstStop,
        departure: normalizeTimeValue(departureValue),
        lastStop,
        arrival: normalizeTimeValue(arrivalValue),
      };

      summaryByTripNumber.set(String(tripNumber), rideSummary);
      if (trip) {
        await prisma.trip.update({
          where: { id: trip.id },
          data: { summary: summary as unknown as Prisma.InputJsonValue },
        });
        updatedTripIds.push(String(trip.tripNumber));
      }
    }

    if (tripsDetailsSheet) {
      const detailsHeaderRow = tripsDetailsSheet.getRow(1);
      // Column layout: Trip_ID(1) Driver_ID(2) Car_Type(3) then repeating
      // [Stop, Arrival, Alighting, Boarding, Waiting, Departure] blocks.
      const TRIP_ID_COL = 1;
      const CAR_TYPE_COL = 3;
      const stopColumnIndexes: number[] = [];
      detailsHeaderRow.eachCell((cell, colNumber) => {
        if (normalizeHeader(cell.value) === "stop") {
          stopColumnIndexes.push(colNumber);
        }
      });
      const detailsRows = getSheetRows(tripsDetailsSheet).filter(
        (row) => row.number > detailsHeaderRow.number,
      );
      for (const row of detailsRows) {
        if (!row) continue;

        const availabilityNumber = parseTripNumber(
          getCellText(row.getCell(TRIP_ID_COL)),
        );
        if (availabilityNumber == null) continue;

        const availability = await fetchAvailabilityByNumber(
          req,
          availabilityNumber,
        );
        if (!availability) {
          continue;
        }

        const driverIdCandidate =
          (availability.driverId as { _id?: unknown; id?: unknown } | null)
            ?._id ??
          (availability.driverId as { id?: unknown } | null)?.id ??
          (availability.driverId as unknown) ??
          null;
        const driverIdRaw = isValidEntityId(driverIdCandidate)
          ? driverIdCandidate
          : null;
        const { driverSummary, driverDoc } =
          await getDriverBundleByUserId(driverIdRaw);

        const carTypeNumber = parseNumber(
          getCellText(row.getCell(CAR_TYPE_COL)),
        );
        const vehicleType = mapCarTypeToVehicle(carTypeNumber);
        const rideType: "private" | "shared" =
          normalizeRideType(driverSummary?.carType ?? "") === "private" ||
          carTypeNumber === 1
            ? "private"
            : "shared";

        type RoutePassenger = {
          tripId: unknown;
          tripNumber: number;
          userId: unknown;
          pickup: { address: string; lat: number; lng: number };
          dropoff: { address: string; lat: number; lng: number };
          pickupOrder: number;
          dropoffOrder: number;
          numberOfPassengers: number;
          tripCost: number;
          seatNumber?: number;
        };
        type RouteEntry = {
          point: { address: string; lat: number; lng: number };
          arrival: string;
          departure: string;
          waitingMinutes: number;
          boardingNumber: number;
          alightingNumber: number;
          boarding: RoutePassenger[];
          alighting: RoutePassenger[];
        };
        const route: RouteEntry[] = [];
        const boardingRefsPerStop: number[][] = [];
        const alightingRefsPerStop: number[][] = [];

        for (const stopCol of stopColumnIndexes) {
          const stopRaw = getCellText(row.getCell(stopCol));
          if (!stopRaw || isNullValue(stopRaw)) continue;

          const stopIdKey = String(parseNumber(stopRaw) ?? stopRaw);
          const stopEntry =
            stopLookup.get(stopIdKey) ??
            stopLookup.get(normalizeLookupKey(stopRaw));
          const point = stopEntry
            ? {
                address: stopEntry.address || stopEntry.name || stopRaw,
                lat: stopEntry.lat,
                lng: stopEntry.lng,
              }
            : { address: stopRaw, lat: 0, lng: 0 };

          const arrival = normalizeTimeValue(
            getCellText(row.getCell(stopCol + 1)),
          );
          const alightingCell = getCellText(row.getCell(stopCol + 2));
          const boardingCell = getCellText(row.getCell(stopCol + 3));
          const waitingMinutes = parseWaitingMinutes(
            getCellText(row.getCell(stopCol + 4)),
          );
          const departure = normalizeTimeValue(
            getCellText(row.getCell(stopCol + 5)),
          );

          const alightingRefs = splitCommaRefs(alightingCell);
          const boardingRefs = splitCommaRefs(boardingCell);

          route.push({
            point,
            arrival,
            departure,
            waitingMinutes,
            boardingNumber: boardingRefs.length,
            alightingNumber: alightingRefs.length,
            boarding: [],
            alighting: [],
          });
          boardingRefsPerStop.push(boardingRefs);
          alightingRefsPerStop.push(alightingRefs);
        }

        if (route.length === 0) {
          continue;
        }

        // Pass 1: assign chronological pickup/dropoff order counters across all
        // boarding + alighting events in the row.
        const pickupOrderByTrip = new Map<number, number>();
        const dropoffOrderByTrip = new Map<number, number>();
        let orderCounter = 0;
        for (let i = 0; i < route.length; i++) {
          for (const ref of boardingRefsPerStop[i] ?? []) {
            orderCounter += 1;
            pickupOrderByTrip.set(ref, orderCounter);
          }
          for (const ref of alightingRefsPerStop[i] ?? []) {
            orderCounter += 1;
            dropoffOrderByTrip.set(ref, orderCounter);
          }
        }

        // Pass 2: resolve trips and materialize passenger objects on each stop.
        const tripRecordByNumber = new Map<number, TripRecord | null>();
        const resolveTrip = async (
          tripNumber: number,
        ): Promise<TripRecord | null> => {
          if (tripRecordByNumber.has(tripNumber)) {
            return tripRecordByNumber.get(tripNumber) ?? null;
          }
          const record = await fetchTripByNumber(req, tripNumber);
          tripRecordByNumber.set(tripNumber, record);
          return record;
        };

        const buildPassenger = (
          tripRecord: TripRecord | null,
          tripNumber: number,
        ): RoutePassenger | null => {
          if (!tripRecord) return null;
          const userIdRaw =
            (tripRecord.userId as { _id?: unknown } | null)?._id ??
            (tripRecord.userId as unknown) ??
            null;
          const pickup = tripRecord.pickup;
          const dropoff = tripRecord.dropoff;
          if (
            !pickup ||
            !dropoff ||
            pickup.lat == null ||
            pickup.lng == null ||
            dropoff.lat == null ||
            dropoff.lng == null
          ) {
            return null;
          }
          const summary = (tripRecord.summary ?? {}) as Record<string, unknown>;
          const details = (tripRecord.details ?? {}) as Record<string, unknown>;
          const rawSeat = details.seatNumber;
          const seatNumber =
            typeof rawSeat === "number"
              ? rawSeat
              : rawSeat != null
                ? Number(String(rawSeat).replace(/[^0-9-]/g, ""))
                : undefined;
          return {
            tripId: tripRecord._id,
            tripNumber: tripRecord.tripNumber,
            userId: userIdRaw,
            pickup: {
              address: pickup.address ?? "",
              lat: pickup.lat,
              lng: pickup.lng,
            },
            dropoff: {
              address: dropoff.address ?? "",
              lat: dropoff.lat,
              lng: dropoff.lng,
            },
            pickupOrder: pickupOrderByTrip.get(tripNumber) ?? 0,
            dropoffOrder: dropoffOrderByTrip.get(tripNumber) ?? 0,
            numberOfPassengers: getTripPassengerCount(
              String(summary.vehicleType ?? vehicleType),
              Math.max(1, Number(tripRecord.numberOfPassengers ?? 1) || 1),
              Number(tripRecord.extraPassengers ?? 0) || 0,
            ),
            tripCost: Number(summary.totalFees ?? 0) || 0,
            seatNumber:
              seatNumber != null && Number.isFinite(seatNumber)
                ? seatNumber
                : undefined,
          };
        };

        for (let i = 0; i < route.length; i++) {
          const stop = route[i]!;
          for (const ref of boardingRefsPerStop[i] ?? []) {
            const record = await resolveTrip(ref);
            const passenger = buildPassenger(record, ref);
            if (passenger) stop.boarding.push(passenger);
          }
          for (const ref of alightingRefsPerStop[i] ?? []) {
            const record = await resolveTrip(ref);
            const passenger = buildPassenger(record, ref);
            if (passenger) stop.alighting.push(passenger);
          }
        }

        const passengerCountsByTrip = new Map<string, number>();
        for (const stop of route) {
          for (const passenger of [...stop.boarding, ...stop.alighting]) {
            passengerCountsByTrip.set(
              String(passenger.tripId),
              Math.max(1, Number(passenger.numberOfPassengers ?? 1) || 1),
            );
          }
        }
        if (
          !isRideWithinCapacity(vehicleType, [
            ...passengerCountsByTrip.values(),
          ])
        ) {
          continue;
        }

        const matchedTripIds = Array.from(
          new Set(
            route.flatMap((stop) => [
              ...stop.boarding.map((passenger) =>
                String(passenger.tripId ?? ""),
              ),
              ...stop.alighting.map((passenger) =>
                String(passenger.tripId ?? ""),
              ),
            ]),
          ),
        ).filter((tripId) => isValidEntityId(tripId));
        if (matchedTripIds.length === 0) continue;
        const ridePassengersByTrip = new Map<string, RoutePassenger>();
        for (const stop of route) {
          for (const passenger of [...stop.boarding, ...stop.alighting]) {
            ridePassengersByTrip.set(String(passenger.tripId), passenger);
          }
        }

        const firstPoint = route[0]?.point;
        const lastPoint = route[route.length - 1]?.point;
        const summaryForRide = summaryByTripNumber.get(
          String(availabilityNumber),
        );
        const totalCost =
          Number(summaryForRide?.totalFees ?? 0) > 0
            ? Number(summaryForRide?.totalFees)
            : 0;
        const additionalFees =
          Number(summaryForRide?.additionalFees ?? 0) > 0
            ? Number(summaryForRide?.additionalFees)
            : 0;
        const kmRate = Number(summaryForRide?.kmRate ?? 0);
        const hrRate = Number(summaryForRide?.hrRate ?? 0);

        const toStationShape = (
          point: { address?: string; lat?: number; lng?: number } | undefined,
        ) => {
          if (
            !point ||
            typeof point.lat !== "number" ||
            typeof point.lng !== "number"
          ) {
            return undefined;
          }
          return {
            id: Number(point.lat && point.lng ? Date.now() % 1000000 : 0) || 0,
            lat: point.lat,
            lng: point.lng,
            name: point.address ?? "Station",
          };
        };

        const rawAvailabilityId =
          (availability as { id?: unknown; _id?: unknown }).id ??
          availability._id;
        const candidateAvailabilityId = isValidEntityId(rawAvailabilityId)
          ? rawAvailabilityId
          : null;
        const regionCode = isRegionCode(availability.regionCode)
          ? availability.regionCode
          : null;
        const assignedDriver = driverSummary
          ? {
              name: driverSummary.name,
              phone: driverSummary.phone,
              profilePic: driverSummary.profilePicture,
              profilePicture: driverSummary.profilePicture,
              carBrand: driverSummary.carBrand,
              carModel: driverSummary.carModel,
              carType: driverSummary.carType,
              vehicleColor: driverSummary.vehicleColor,
              carCapacity: driverSummary.carCapacity,
              modelYear: driverSummary.modelYear,
              carImage: driverSummary.carImage,
              plate: [
                driverDoc?.plateChar1,
                driverDoc?.plateChar2,
                driverDoc?.plateChar3,
                driverDoc?.plateDigits,
              ]
                .filter(Boolean)
                .join(" "),
              plateChar1: driverDoc?.plateChar1,
              plateChar2: driverDoc?.plateChar2,
              plateChar3: driverDoc?.plateChar3,
              plateDigits: driverDoc?.plateDigits,
            }
          : null;
        const pickupStation = toStationShape(firstPoint);
        const dropoffStation = toStationShape(lastPoint);
        const validPassengers = [...ridePassengersByTrip.values()].filter(
          (passenger) =>
            isValidEntityId(String(passenger.tripId ?? "")) &&
            isValidEntityId(String(passenger.userId ?? "")),
        );

        let claimConflict = false;
        try {
          await withTx(async (tx) => {
            const rideId = newEntityId();
            const rideNumber = await nextPublicNumber("ride", tx);
            const existingAvail = candidateAvailabilityId
              ? await tx.availability.findUnique({
                  where: { id: candidateAvailabilityId },
                  select: { id: true },
                })
              : null;

            await tx.ride.create({
              data: {
                id: rideId,
                rideNumber,
                availabilityId: existingAvail?.id ?? null,
                regionCode,
                driverId: driverIdRaw,
                assignedDriver: assignedDriver
                  ? (assignedDriver as unknown as Prisma.InputJsonValue)
                  : Prisma.DbNull,
                date: availability.date ?? "",
                rideType,
                vehicleType,
                pickupStation: pickupStation
                  ? (pickupStation as unknown as Prisma.InputJsonValue)
                  : undefined,
                dropoffStation: dropoffStation
                  ? (dropoffStation as unknown as Prisma.InputJsonValue)
                  : undefined,
                startTime: availability.startTime ?? "00:00",
                endTime: availability.endTime ?? "00:00",
                passengersCount: countRidePassengers([
                  ...passengerCountsByTrip.values(),
                ]),
                passengerNumberSequence: validPassengers.length,
                totalCostMinor: toMinor(totalCost),
                additionalFeesMinor: toMinor(additionalFees),
                kmRate,
                hrRate,
                status: "matched",
                stops: {
                  create: route.map((stop, idx) => ({
                    idx,
                    pointAddress: stop.point.address,
                    pointLat: stop.point.lat,
                    pointLng: stop.point.lng,
                    arrival: stop.arrival,
                    departure: stop.departure,
                    waitingMinutes: stop.waitingMinutes,
                    boardingNumber: stop.boardingNumber,
                    alightingNumber: stop.alightingNumber,
                    boarding: stop.boarding as unknown as Prisma.InputJsonValue,
                    alighting:
                      stop.alighting as unknown as Prisma.InputJsonValue,
                  })),
                },
                passengers: {
                  create: validPassengers.map((passenger, idx) => ({
                    tripId: String(passenger.tripId),
                    tripNumber: passenger.tripNumber,
                    userId: String(passenger.userId),
                    passengerNumber: idx + 1,
                    pickupAddress: passenger.pickup.address,
                    pickupLat: passenger.pickup.lat,
                    pickupLng: passenger.pickup.lng,
                    dropoffAddress: passenger.dropoff.address,
                    dropoffLat: passenger.dropoff.lat,
                    dropoffLng: passenger.dropoff.lng,
                    pickupOrder: passenger.pickupOrder,
                    dropoffOrder: passenger.dropoffOrder,
                    numberOfPassengers: passenger.numberOfPassengers,
                    tripCostMinor: toMinor(passenger.tripCost),
                    seatNumbers:
                      passenger.seatNumber != null
                        ? [passenger.seatNumber]
                        : [],
                    status: "waiting",
                  })),
                },
              },
            });

            const claimedTripIds: string[] = [];
            for (const tripId of matchedTripIds) {
              const claim = await tx.trip.updateMany({
                where: {
                  id: tripId,
                  status: "submitted",
                  paymentStatus: "paid",
                  rideId: null,
                },
                data: {
                  rideId,
                  status: "matched",
                  driverId: driverIdRaw,
                },
              });
              if (claim.count === 1) {
                claimedTripIds.push(tripId);
              }
            }
            const result = evaluateTripClaim(matchedTripIds, claimedTripIds);
            if (!result.ok) {
              throw new TripClaimConflictError(result.skippedCount);
            }

            const tripDocs = await tx.trip.findMany({
              where: { id: { in: matchedTripIds } },
              select: {
                id: true,
                tripNumber: true,
                summary: true,
                details: true,
              },
            });

            for (const tripDoc of tripDocs) {
              const tripNumber = Number(tripDoc.tripNumber);
              const importedSummaryForTrip =
                summaryByTripNumber.get(String(tripDoc.tripNumber)) ??
                summaryByTripNumber.get(String(tripNumber)) ??
                {};
              const matchedPassenger = route
                .flatMap((stop) => [...stop.boarding, ...stop.alighting])
                .find(
                  (passenger) =>
                    String(passenger.tripId) === String(tripDoc.id),
                );
              const existingSummary =
                tripDoc.summary &&
                typeof tripDoc.summary === "object" &&
                !Array.isArray(tripDoc.summary)
                  ? (tripDoc.summary as Record<string, unknown>)
                  : {};
              const existingDetails =
                tripDoc.details &&
                typeof tripDoc.details === "object" &&
                !Array.isArray(tripDoc.details)
                  ? (tripDoc.details as Record<string, unknown>)
                  : {};

              await tx.trip.update({
                where: { id: tripDoc.id },
                data: {
                  rideId,
                  status: "matched",
                  driverId: driverIdRaw,
                  assignedDriver: assignedDriver
                    ? (assignedDriver as unknown as Prisma.InputJsonValue)
                    : Prisma.DbNull,
                  summary: {
                    ...existingSummary,
                    ...importedSummaryForTrip,
                  } as unknown as Prisma.InputJsonValue,
                  details: {
                    ...existingDetails,
                    rideId,
                    rideNumber,
                    availabilityId:
                      existingAvail?.id ?? candidateAvailabilityId,
                    tripNumber,
                    date: availability.date ?? "",
                    startTime: availability.startTime ?? "00:00",
                    endTime: availability.endTime ?? "00:00",
                    pickupOrder: matchedPassenger?.pickupOrder ?? 0,
                    dropoffOrder: matchedPassenger?.dropoffOrder ?? 0,
                    numberOfPassengers:
                      matchedPassenger?.numberOfPassengers ?? 1,
                    tripCost: matchedPassenger?.tripCost ?? 0,
                    seatNumber: matchedPassenger?.seatNumber ?? null,
                    route: route.map((stop) => ({
                      point: stop.point,
                      arrival: stop.arrival,
                      departure: stop.departure,
                      waitingMinutes: stop.waitingMinutes,
                      boardingNumber: stop.boardingNumber,
                      alightingNumber: stop.alightingNumber,
                      boardingRefs: stop.boarding.map((p) => String(p.tripId)),
                      alightingRefs: stop.alighting.map((p) =>
                        String(p.tripId),
                      ),
                    })),
                    matchedAt: new Date().toISOString(),
                  } as unknown as Prisma.InputJsonValue,
                },
              });
            }
          });
        } catch (error) {
          if (
            !(error instanceof TripClaimConflictError) &&
            !isTripClaimTransactionConflict(error) &&
            !isTransientTxConflict(error)
          ) {
            throw error;
          }
          claimConflict = true;
        }
        if (claimConflict) {
          skippedGroups += 1;
          continue;
        }

        updatedTripIds.push(String(availabilityNumber));
      }
    }

    return NextResponse.json(
      {
        ok: true,
        updatedCount: updatedTripIds.length,
        skippedGroups,
        tripIds: updatedTripIds,
      },
      {
        status: updatedTripIds.length === 0 && skippedGroups > 0 ? 409 : 200,
      },
    );
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Unknown error";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
