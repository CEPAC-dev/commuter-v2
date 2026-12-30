import ExcelJS from "exceljs";
import type { Prisma } from "@prisma/client";
import { NextRequest, NextResponse } from "next/server";
import { adminAuth } from "@/lib/middleware/adminAuth";
import { prisma } from "@/lib/db/prisma";
import { fromMinor } from "@/lib/db/money";
import { VEHICLES } from "@/lib/config/vehicles";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const MAX_RANGE_DAYS = 31;
const MAX_RIDES = 2_000;
const MAX_LOCATION_SAMPLES = 900_000;
const MAX_DISTANCE_ACCURACY_METERS = 100;
const DEPARTURE_RADIUS_METERS = 75;
const MAX_SAMPLE_GAP_SECONDS = 120;
const MAX_SEGMENT_SPEED_METERS_PER_SECOND = 60;

type Point = { lat: number; lng: number; address?: string };
type RouteStop = {
  point?: Point;
  arrival?: string;
  departure?: string;
  waitingMinutes?: number;
  boardingNumber?: number;
  alightingNumber?: number;
};
type SampleRecord = {
  rideId: string;
  lat: number;
  lng: number;
  accuracy?: number | null;
  heading?: number | null;
  speed?: number | null;
  recordedAt: Date;
  receivedAt: Date;
};
type StopEvent = {
  stationIndex: number | null;
  stationName?: string | null;
  actionTimestamp?: Date;
  createdAt?: Date;
  metadata?: unknown;
};

function isValidDateOnly(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return (
    Number.isFinite(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === value
  );
}

function pointFrom(value: unknown): Point | null {
  if (!value || typeof value !== "object") return null;
  const point = value as Record<string, unknown>;
  if (
    typeof point.lat !== "number" ||
    !Number.isFinite(point.lat) ||
    typeof point.lng !== "number" ||
    !Number.isFinite(point.lng)
  ) {
    return null;
  }
  return {
    lat: point.lat,
    lng: point.lng,
    ...(typeof point.address === "string" ? { address: point.address } : {}),
  };
}

function toDate(value: unknown): Date | null {
  if (value instanceof Date && Number.isFinite(value.getTime())) return value;
  if (typeof value === "string" || typeof value === "number") {
    const parsed = new Date(value);
    if (Number.isFinite(parsed.getTime())) return parsed;
  }
  return null;
}

function haversineMeters(from: Point, to: Point): number {
  const radians = (degrees: number) => (degrees * Math.PI) / 180;
  const latitudeDelta = radians(to.lat - from.lat);
  const longitudeDelta = radians(to.lng - from.lng);
  const fromLatitude = radians(from.lat);
  const toLatitude = radians(to.lat);
  const value =
    Math.sin(latitudeDelta / 2) ** 2 +
    Math.cos(fromLatitude) *
      Math.cos(toLatitude) *
      Math.sin(longitudeDelta / 2) ** 2;
  return 6_371_000 * 2 * Math.atan2(Math.sqrt(value), Math.sqrt(1 - value));
}

function setupSheet(sheet: ExcelJS.Worksheet, headers: string[]) {
  sheet.addRow(headers);
  sheet.views = [{ state: "frozen", ySplit: 1 }];
  sheet.autoFilter = {
    from: { row: 1, column: 1 },
    to: { row: 1, column: headers.length },
  };
  const header = sheet.getRow(1);
  header.font = { bold: true };
  header.eachCell((cell) => {
    cell.alignment = { vertical: "middle", wrapText: true };
  });
}

function setWidths(sheet: ExcelJS.Worksheet, maxWidth = 34) {
  sheet.columns.forEach((column) => {
    const values = Array.isArray(column.values) ? column.values : [];
    const longest = values.reduce((width, value) => {
      return Math.max(width, String(value ?? "").length);
    }, 10);
    column.width = Math.min(maxWidth, longest + 2);
  });
}

function getStopEventsByIndex(events: StopEvent[]): Map<number, StopEvent> {
  const result = new Map<number, StopEvent>();
  for (const event of events) {
    if (
      typeof event.stationIndex !== "number" ||
      !Number.isInteger(event.stationIndex) ||
      event.stationIndex < 1
    ) {
      continue;
    }
    const existing = result.get(event.stationIndex);
    const eventTime = toDate(event.actionTimestamp) ?? toDate(event.createdAt);
    const existingTime = existing
      ? (toDate(existing.actionTimestamp) ?? toDate(existing.createdAt))
      : null;
    if (
      !existing ||
      (eventTime && (!existingTime || eventTime < existingTime))
    ) {
      result.set(event.stationIndex, event);
    }
  }
  return result;
}

function estimateDeparture(
  stop: Point | null,
  confirmedAt: Date | null,
  samples: SampleRecord[],
): { time: Date | null; source: string } {
  if (!confirmedAt) return { time: null, source: "missing_stop_confirmation" };
  if (!stop) return { time: confirmedAt, source: "stop_confirmation_proxy" };

  const departureSample = samples.find((sample) => {
    const recordedAt = toDate(sample.recordedAt);
    if (!recordedAt || recordedAt <= confirmedAt) return false;
    if (
      typeof sample.accuracy !== "number" ||
      sample.accuracy > MAX_DISTANCE_ACCURACY_METERS
    ) {
      return false;
    }
    return (
      haversineMeters(stop, { lat: sample.lat, lng: sample.lng }) >=
      DEPARTURE_RADIUS_METERS
    );
  });

  return departureSample
    ? { time: departureSample.recordedAt, source: "gps_geofence_estimate" }
    : { time: confirmedAt, source: "stop_confirmation_proxy" };
}

function estimateArrival(
  stop: Point | null,
  confirmedAt: Date | null,
  previousStopConfirmedAt: Date | null,
  samples: SampleRecord[],
): Date | null {
  if (!stop || !confirmedAt) return null;
  const searchStart =
    previousStopConfirmedAt ??
    new Date(confirmedAt.getTime() - 6 * 60 * 60 * 1_000);
  const arrivalSample = samples.find((sample) => {
    const recordedAt = toDate(sample.recordedAt);
    if (!recordedAt || recordedAt < searchStart || recordedAt > confirmedAt) {
      return false;
    }
    if (
      typeof sample.accuracy !== "number" ||
      sample.accuracy > MAX_DISTANCE_ACCURACY_METERS
    ) {
      return false;
    }
    return (
      haversineMeters(stop, { lat: sample.lat, lng: sample.lng }) <=
      DEPARTURE_RADIUS_METERS
    );
  });
  return arrivalSample ? toDate(arrivalSample.recordedAt) : null;
}

function estimateLegDistance(
  fromStop: Point | null,
  toStop: Point | null,
  startAt: Date | null,
  endAt: Date | null,
  samples: SampleRecord[],
): { distanceKm: number | null; source: string; segmentCount: number } {
  const points = samples
    .filter((sample) => {
      const recordedAt = toDate(sample.recordedAt);
      return Boolean(
        recordedAt &&
          startAt &&
          endAt &&
          recordedAt >= startAt &&
          recordedAt <= endAt &&
          typeof sample.accuracy === "number" &&
          sample.accuracy <= MAX_DISTANCE_ACCURACY_METERS,
      );
    })
    .map((sample) => ({
      point: { lat: sample.lat, lng: sample.lng },
      recordedAt: toDate(sample.recordedAt)!,
    }));

  if (fromStop && startAt) {
    points.unshift({ point: fromStop, recordedAt: startAt });
  }
  if (toStop && endAt) {
    points.push({ point: toStop, recordedAt: endAt });
  }

  points.sort(
    (left, right) => left.recordedAt.getTime() - right.recordedAt.getTime(),
  );

  let distanceMeters = 0;
  let segmentCount = 0;
  for (let index = 1; index < points.length; index += 1) {
    const previous = points[index - 1];
    const current = points[index];
    const durationSeconds =
      (current.recordedAt.getTime() - previous.recordedAt.getTime()) / 1_000;
    if (durationSeconds <= 0 || durationSeconds > MAX_SAMPLE_GAP_SECONDS)
      continue;

    const segmentMeters = haversineMeters(previous.point, current.point);
    if (
      segmentMeters < 3 ||
      segmentMeters / durationSeconds > MAX_SEGMENT_SPEED_METERS_PER_SECOND
    ) {
      continue;
    }
    distanceMeters += segmentMeters;
    segmentCount += 1;
  }

  if (segmentCount > 0) {
    return {
      distanceKm: distanceMeters / 1_000,
      source: "filtered_phone_location_samples",
      segmentCount,
    };
  }
  if (fromStop && toStop) {
    return {
      distanceKm: haversineMeters(fromStop, toStop) / 1_000,
      source: "straight_line_fallback",
      segmentCount: 0,
    };
  }
  return { distanceKm: null, source: "unavailable", segmentCount: 0 };
}

export async function GET(req: NextRequest) {
  const auth = await adminAuth(
    undefined,
    req.nextUrl.searchParams.get("region"),
    req.nextUrl.searchParams.get("cityCode"),
  );
  if (!auth.authorized) return auth.response;

  const fromDate = req.nextUrl.searchParams.get("from")?.trim() ?? "";
  const endDate = req.nextUrl.searchParams.get("to")?.trim() ?? "";
  if (
    !isValidDateOnly(fromDate) ||
    !isValidDateOnly(endDate) ||
    fromDate > endDate
  ) {
    return NextResponse.json(
      { error: "A valid from/to date range is required." },
      { status: 400 },
    );
  }
  const rangeDays =
    (Date.parse(`${endDate}T00:00:00.000Z`) -
      Date.parse(`${fromDate}T00:00:00.000Z`)) /
      86_400_000 +
    1;
  if (rangeDays > MAX_RANGE_DAYS) {
    return NextResponse.json(
      { error: `Date range cannot exceed ${MAX_RANGE_DAYS} days.` },
      { status: 400 },
    );
  }

  const statusFilter = req.nextUrl.searchParams.get("status") || "completed";
  if (statusFilter !== "completed" && statusFilter !== "all") {
    return NextResponse.json(
      { error: "Invalid status filter." },
      { status: 400 },
    );
  }
  const vehicleType = req.nextUrl.searchParams.get("vehicleType")?.trim();
  if (
    vehicleType &&
    !Object.prototype.hasOwnProperty.call(VEHICLES, vehicleType)
  ) {
    return NextResponse.json(
      { error: "Invalid vehicle type filter." },
      { status: 400 },
    );
  }

  const rideNumberValue = req.nextUrl.searchParams.get("rideNumber")?.trim();
  const rideNumber = rideNumberValue ? Number(rideNumberValue) : null;
  if (
    rideNumberValue &&
    (!Number.isSafeInteger(rideNumber) || (rideNumber ?? 0) < 1)
  ) {
    return NextResponse.json(
      { error: "Ride number must be a positive integer." },
      { status: 400 },
    );
  }

  const now = new Date();
  await prisma.rideLocationSample
    .deleteMany({ where: { expiresAt: { lt: now } } })
    .catch(() => null);

  const rideWhere: Prisma.RideWhereInput = {
    regionCode: auth.region.code,
    cityCode: auth.region.cityCode,
    date: { gte: fromDate, lte: endDate },
    ...(statusFilter === "completed" ? { status: "completed" } : {}),
    ...(vehicleType ? { vehicleType } : {}),
    ...(rideNumber !== null ? { rideNumber } : {}),
  };

  const rideRows = await prisma.ride.findMany({
    where: rideWhere,
    orderBy: [{ date: "asc" }, { startTime: "asc" }, { rideNumber: "asc" }],
    take: MAX_RIDES + 1,
    include: {
      stops: { orderBy: { idx: "asc" } },
      passengers: { select: { tripNumber: true, status: true } },
    },
  });
  if (rideRows.length > MAX_RIDES) {
    return NextResponse.json(
      {
        error: `More than ${MAX_RIDES} rides match. Narrow the date or vehicle filters.`,
      },
      { status: 413 },
    );
  }

  const rideIds = rideRows.map((ride) => ride.id);
  const driverIds = Array.from(
    new Set(rideRows.map((ride) => ride.driverId ?? "").filter(Boolean)),
  );
  const [drivers, trips, samples] = await Promise.all([
    driverIds.length
      ? prisma.user.findMany({
          where: { id: { in: driverIds } },
          select: { id: true, userNumber: true, name: true },
        })
      : Promise.resolve([]),
    rideIds.length
      ? prisma.trip.findMany({
          where: { rideId: { in: rideIds } },
          select: { id: true, rideId: true },
        })
      : Promise.resolve([]),
    rideIds.length
      ? prisma.rideLocationSample.findMany({
          where: {
            rideId: { in: rideIds },
            expiresAt: { gt: now },
          },
          orderBy: [{ rideId: "asc" }, { recordedAt: "asc" }],
          take: MAX_LOCATION_SAMPLES + 1,
          select: {
            rideId: true,
            lat: true,
            lng: true,
            accuracy: true,
            heading: true,
            speed: true,
            recordedAt: true,
            receivedAt: true,
          },
        })
      : Promise.resolve([]),
  ]);
  if (samples.length > MAX_LOCATION_SAMPLES) {
    return NextResponse.json(
      {
        error:
          "Too many location samples match. Narrow the date or ride filters.",
      },
      { status: 413 },
    );
  }
  const driverById = new Map(drivers.map((driver) => [driver.id, driver]));
  const tripToRideId = new Map(
    trips.map((trip) => [trip.id, String(trip.rideId ?? "")]),
  );
  const tripIds = trips.map((trip) => trip.id);
  const logs = rideIds.length
    ? await prisma.auditLog.findMany({
        where: {
          action: "station_arrived",
          OR: [
            { rideId: { in: rideIds } },
            ...(tripIds.length ? [{ tripId: { in: tripIds } }] : []),
          ],
        },
        select: {
          rideId: true,
          tripId: true,
          stationIndex: true,
          stationName: true,
          actionTimestamp: true,
          createdAt: true,
          metadata: true,
        },
        orderBy: [{ actionTimestamp: "asc" }, { createdAt: "asc" }],
      })
    : [];

  const eventsByRide = new Map<string, StopEvent[]>();
  for (const log of logs) {
    const rideId = log.rideId
      ? String(log.rideId)
      : tripToRideId.get(String(log.tripId ?? ""));
    if (!rideId) continue;
    const events = eventsByRide.get(rideId) ?? [];
    events.push(log);
    eventsByRide.set(rideId, events);
  }
  const samplesByRide = new Map<string, SampleRecord[]>();
  for (const sample of samples) {
    const key = sample.rideId;
    const grouped = samplesByRide.get(key) ?? [];
    grouped.push(sample);
    samplesByRide.set(key, grouped);
  }

  const workbook = new ExcelJS.Workbook();
  const ridesSheet = workbook.addWorksheet("Rides");
  setupSheet(ridesSheet, [
    "Ride_ID",
    "Ride_Number",
    "Date",
    "Status",
    "Ride_Type",
    "Vehicle_Type",
    "Driver_ID",
    "Driver_Number",
    "Driver_Name",
    "Start_Time",
    "End_Time",
    "Completed_At",
    "Passengers_Count",
    "Total_Cost",
  ]);

  const stopsSheet = workbook.addWorksheet("Stops");
  setupSheet(stopsSheet, [
    "Ride_Number",
    "Stop_Index",
    "Station_Name",
    "Latitude",
    "Longitude",
    "Planned_Arrival",
    "Planned_Departure",
    "Estimated_Arrival_At",
    "Stop_Confirmed_At",
    "Waiting_Minutes",
    "Boarding_Count",
    "Alighting_Count",
  ]);

  const legsSheet = workbook.addWorksheet("Legs");
  setupSheet(legsSheet, [
    "Ride_Number",
    "From_Stop_Index",
    "From_Station",
    "Estimated_Departure_At",
    "Departure_Time_Source",
    "To_Stop_Index",
    "To_Station",
    "Estimated_Arrival_At",
    "To_Stop_Confirmed_At",
    "Elapsed_Minutes",
    "Estimated_Distance_Km",
    "Distance_Source",
    "Estimated_Average_Speed_Kmh",
    "Phone_Reported_Avg_Speed_Kmh",
    "GPS_Segments_Used",
  ]);

  const samplesSheet = workbook.addWorksheet("Location_Samples");
  setupSheet(samplesSheet, [
    "Ride_Number",
    "Driver_Number",
    "Recorded_At",
    "Received_At",
    "Latitude",
    "Longitude",
    "Accuracy_Meters",
    "Heading_Degrees",
    "Phone_Reported_Speed_Kmh",
  ]);

  for (const ride of rideRows) {
    const rideId = ride.id;
    const driver = driverById.get(ride.driverId ?? "");
    const rideSamples = samplesByRide.get(rideId) ?? [];
    const eventsByIndex = getStopEventsByIndex(eventsByRide.get(rideId) ?? []);
    const assignedDriver =
      ride.assignedDriver && typeof ride.assignedDriver === "object"
        ? (ride.assignedDriver as { name?: string })
        : null;
    const route: RouteStop[] = ride.stops.map((stop) => ({
      point: {
        address: stop.pointAddress,
        lat: stop.pointLat,
        lng: stop.pointLng,
      },
      arrival: stop.arrival ?? undefined,
      departure: stop.departure ?? undefined,
      waitingMinutes: stop.waitingMinutes,
      boardingNumber: stop.boardingNumber,
      alightingNumber: stop.alightingNumber,
    }));

    ridesSheet.addRow([
      rideId,
      ride.rideNumber,
      ride.date,
      ride.status,
      ride.rideType,
      ride.vehicleType,
      ride.driverId ?? "",
      driver?.userNumber ?? "",
      assignedDriver?.name ?? driver?.name ?? "",
      ride.startTime,
      ride.endTime,
      ride.completedAt ?? "",
      ride.passengersCount ?? ride.passengers.length,
      fromMinor(ride.totalCostMinor),
    ]);

    route.forEach((stop, index) => {
      const event = eventsByIndex.get(index + 1);
      const previousEvent = eventsByIndex.get(index);
      const point = pointFrom(stop.point);
      const confirmedAt =
        toDate(event?.actionTimestamp) ?? toDate(event?.createdAt);
      const previousConfirmedAt = previousEvent
        ? (toDate(previousEvent.actionTimestamp) ??
          toDate(previousEvent.createdAt))
        : null;
      stopsSheet.addRow([
        ride.rideNumber,
        index + 1,
        event?.stationName ?? point?.address ?? "",
        point?.lat ?? "",
        point?.lng ?? "",
        stop.arrival ?? "",
        stop.departure ?? "",
        estimateArrival(point, confirmedAt, previousConfirmedAt, rideSamples) ??
          "",
        confirmedAt ?? "",
        stop.waitingMinutes ?? 0,
        stop.boardingNumber ?? 0,
        stop.alightingNumber ?? 0,
      ]);
    });

    for (let index = 0; index < route.length - 1; index += 1) {
      const fromStop = route[index];
      const toStop = route[index + 1];
      const fromEvent = eventsByIndex.get(index + 1);
      const toEvent = eventsByIndex.get(index + 2);
      const fromConfirmedAt =
        toDate(fromEvent?.actionTimestamp) ?? toDate(fromEvent?.createdAt);
      const toConfirmedAt =
        toDate(toEvent?.actionTimestamp) ?? toDate(toEvent?.createdAt);
      const fromPoint = pointFrom(fromStop.point);
      const toPoint = pointFrom(toStop.point);
      const departure = estimateDeparture(
        fromPoint,
        fromConfirmedAt,
        rideSamples,
      );
      const estimatedArrivalAt = estimateArrival(
        toPoint,
        toConfirmedAt,
        fromConfirmedAt,
        rideSamples,
      );
      const legEndAt = estimatedArrivalAt ?? toConfirmedAt;
      const elapsedMinutes =
        departure.time && legEndAt
          ? Math.max(
              0,
              (legEndAt.getTime() - departure.time.getTime()) / 60_000,
            )
          : null;
      const legSamples = rideSamples.filter((sample) => {
        const recordedAt = toDate(sample.recordedAt);
        return Boolean(
          recordedAt &&
            departure.time &&
            legEndAt &&
            recordedAt >= departure.time &&
            recordedAt <= legEndAt,
        );
      });
      const distance = estimateLegDistance(
        fromPoint,
        toPoint,
        departure.time,
        legEndAt,
        legSamples,
      );
      const phoneSpeeds = legSamples
        .filter(
          (sample) =>
            typeof sample.speed === "number" &&
            Number.isFinite(sample.speed) &&
            sample.speed >= 0 &&
            sample.speed <= MAX_SEGMENT_SPEED_METERS_PER_SECOND &&
            typeof sample.accuracy === "number" &&
            sample.accuracy <= MAX_DISTANCE_ACCURACY_METERS,
        )
        .map((sample) => sample.speed! * 3.6);
      const phoneAverageSpeed = phoneSpeeds.length
        ? phoneSpeeds.reduce((sum, speed) => sum + speed, 0) /
          phoneSpeeds.length
        : null;
      const calculatedAverageSpeed =
        distance.distanceKm !== null &&
        elapsedMinutes !== null &&
        elapsedMinutes > 0
          ? (distance.distanceKm / elapsedMinutes) * 60
          : null;

      legsSheet.addRow([
        ride.rideNumber,
        index + 1,
        fromEvent?.stationName ?? fromPoint?.address ?? "",
        departure.time ?? "",
        departure.source,
        index + 2,
        toEvent?.stationName ?? toPoint?.address ?? "",
        estimatedArrivalAt ?? "",
        toConfirmedAt ?? "",
        elapsedMinutes === null ? "" : Number(elapsedMinutes.toFixed(2)),
        distance.distanceKm === null
          ? ""
          : Number(distance.distanceKm.toFixed(3)),
        distance.source,
        calculatedAverageSpeed === null
          ? ""
          : Number(calculatedAverageSpeed.toFixed(1)),
        phoneAverageSpeed === null ? "" : Number(phoneAverageSpeed.toFixed(1)),
        distance.segmentCount,
      ]);
    }

    for (const sample of rideSamples) {
      const recordedSpeedKmh =
        typeof sample.speed === "number" && Number.isFinite(sample.speed)
          ? sample.speed * 3.6
          : "";
      samplesSheet.addRow([
        ride.rideNumber,
        driver?.userNumber ?? "",
        sample.recordedAt,
        sample.receivedAt,
        sample.lat,
        sample.lng,
        sample.accuracy ?? "",
        sample.heading ?? "",
        recordedSpeedKmh === "" ? "" : Number(recordedSpeedKmh.toFixed(1)),
      ]);
    }
  }

  const notesSheet = workbook.addWorksheet("Data_Notes");
  notesSheet.addRows([
    ["Field", "Meaning / limitation"],
    [
      "Estimated_Arrival_At",
      "First accurate phone sample within 75 m of the route stop before the driver confirms passenger handling; it is a geofence estimate.",
    ],
    [
      "Stop_Confirmed_At",
      "Time the driver submitted the station passenger-confirmation action; it may be later than physical arrival.",
    ],
    [
      "Estimated_Departure_At",
      "First accurate phone sample at least 75 m from the stop after confirmation; otherwise the stop-confirmation time is used as a proxy.",
    ],
    [
      "Estimated_Distance_Km",
      "Sum of filtered phone-location segments between stop anchors; straight-line fallback is labeled when GPS segments are unavailable.",
    ],
    [
      "Estimated_Average_Speed_Kmh",
      "Estimated distance divided by estimated leg elapsed time; not instrument-measured vehicle speed.",
    ],
    [
      "Phone_Reported_Avg_Speed_Kmh",
      "Average of available phone geolocation speed values; the browser/device may report null or noisy estimates.",
    ],
    [
      "Filtering",
      `Distance samples require accuracy <= ${MAX_DISTANCE_ACCURACY_METERS} m; gaps over ${MAX_SAMPLE_GAP_SECONDS} seconds and implausible segments are excluded.`,
    ],
    [
      "Retention",
      "Ride location samples are automatically deleted after 90 days.",
    ],
  ]);
  notesSheet.getRow(1).font = { bold: true };
  notesSheet.getColumn(1).width = 32;
  notesSheet.getColumn(2).width = 110;
  notesSheet.getColumn(2).alignment = { wrapText: true, vertical: "top" };

  for (const sheet of [ridesSheet, stopsSheet, legsSheet, samplesSheet]) {
    setWidths(sheet);
  }

  const buffer = Buffer.from(await workbook.xlsx.writeBuffer());
  const fileName = `ride-analytics-${auth.region.code}-${fromDate}-to-${endDate}.xlsx`;
  return new NextResponse(buffer, {
    headers: {
      "Content-Type":
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${fileName}"`,
      "Cache-Control": "private, no-store",
    },
  });
}
