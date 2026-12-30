import { NextRequest, NextResponse } from "next/server";
import { adminAuth } from "@/lib/middleware/adminAuth";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { prisma, withTx } from "@/lib/db/prisma";
import { isValidEntityId, newEntityId } from "@/lib/db/ids";
import { mapStationToDto } from "@/lib/mappers/dto";
import {
  mapStationSuggestionToDto,
  nextStationObjectIdForCity,
} from "@/lib/repositories/catalog.repo";
import { createNotification } from "@/lib/notifications/createNotification";
import { findZoneAtPoint, getZoneName } from "@/lib/geo/zones";
import { loadServiceZones } from "@/lib/geo/zones.server";

type RouteContext = { params: Promise<{ id: string }> };

const STATION_TEXT_FIELDS = [
  "name",
  "direction",
  "zones",
  "landmark",
  "stationType",
] as const;

function validCoordinate(
  value: unknown,
  min: number,
  max: number,
): value is number {
  return (
    typeof value === "number" &&
    Number.isFinite(value) &&
    value >= min &&
    value <= max
  );
}

export async function GET(req: NextRequest, { params }: RouteContext) {
  const auth = await adminAuth(
    PERMISSIONS.STATIONS_MANAGE,
    req.nextUrl.searchParams.get("region"),
    req.nextUrl.searchParams.get("cityCode"),
  );
  if (!auth.authorized) return auth.response;

  const { id } = await params;
  if (!isValidEntityId(id)) {
    return NextResponse.json({ error: "Invalid request id." }, { status: 400 });
  }
  const request = await prisma.stationSuggestion.findFirst({
    where: {
      id,
      regionCode: auth.region.code,
      cityCode: auth.region.cityCode,
    },
  });
  if (!request) {
    return NextResponse.json(
      { error: "Station suggestion request not found." },
      { status: 404 },
    );
  }
  return NextResponse.json({ request: mapStationSuggestionToDto(request) });
}

export async function PATCH(req: NextRequest, { params }: RouteContext) {
  const auth = await adminAuth(
    PERMISSIONS.STATIONS_MANAGE,
    req.nextUrl.searchParams.get("region"),
    req.nextUrl.searchParams.get("cityCode"),
  );
  if (!auth.authorized) return auth.response;

  const { id } = await params;
  if (!isValidEntityId(id)) {
    return NextResponse.json({ error: "Invalid request id." }, { status: 400 });
  }
  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON." }, { status: 400 });
  }

  const action = body.action;
  if (action !== "approve" && action !== "reject") {
    return NextResponse.json(
      { error: "Choose approve or reject." },
      { status: 400 },
    );
  }

  const suggestion = await prisma.stationSuggestion.findFirst({
    where: {
      id,
      regionCode: auth.region.code,
      cityCode: auth.region.cityCode,
    },
  });
  if (!suggestion) {
    return NextResponse.json(
      { error: "Station suggestion request not found." },
      { status: 404 },
    );
  }
  if (suggestion.status !== "pending") {
    return NextResponse.json(
      {
        error: "This request has already been reviewed or is being processed.",
      },
      { status: 409 },
    );
  }

  const reviewedAt = new Date();
  if (action === "reject") {
    const rejectionReason =
      typeof body.rejectionReason === "string"
        ? body.rejectionReason.trim().slice(0, 400)
        : "";
    const claimed = await prisma.stationSuggestion.updateMany({
      where: {
        id,
        regionCode: auth.region.code,
        cityCode: auth.region.cityCode,
        status: "pending",
      },
      data: {
        status: "rejected",
        reviewedById: auth.userId,
        reviewedAt,
        rejectionReason,
      },
    });
    if (claimed.count !== 1) {
      return NextResponse.json(
        { error: "This request was already reviewed." },
        { status: 409 },
      );
    }
    const rejected = await prisma.stationSuggestion.findUniqueOrThrow({
      where: { id },
    });
    await createNotification({
      userId: rejected.requesterId,
      type: "station_suggestion_reviewed",
      title: `Station suggestion #${rejected.requestNumber} was not approved`,
      body: rejectionReason
        ? `Operations reviewed your suggestion and declined it: ${rejectionReason}`
        : "Operations reviewed your station suggestion and did not approve it.",
      titleAr: `لم تتم الموافقة على اقتراح المحطة رقم ${rejected.requestNumber}`,
      bodyAr: rejectionReason
        ? `راجع فريق العمليات اقتراحك ولم يوافق عليه: ${rejectionReason}`
        : "راجع فريق العمليات اقتراح المحطة ولم يوافق عليه.",
      data: { requestNumber: rejected.requestNumber, status: "rejected" },
    });
    return NextResponse.json({ request: mapStationSuggestionToDto(rejected) });
  }

  const stationInput =
    body.station && typeof body.station === "object"
      ? (body.station as Record<string, unknown>)
      : null;
  const lat = stationInput?.lat;
  const lng = stationInput?.lng;
  const stationType = stationInput?.stationType;
  const zones = await loadServiceZones(auth.region.code, auth.region.cityCode);
  const finalZoneName =
    validCoordinate(lat, -90, 90) && validCoordinate(lng, -180, 180)
      ? getZoneName(findZoneAtPoint([lng, lat], zones))
      : "";
  if (
    !stationInput ||
    !validCoordinate(lat, -90, 90) ||
    !validCoordinate(lng, -180, 180) ||
    !finalZoneName ||
    stationInput.zones !== finalZoneName ||
    typeof stationType !== "string" ||
    !["1", "2", "3"].includes(stationType) ||
    STATION_TEXT_FIELDS.some(
      (field) =>
        stationInput[field] != null &&
        (typeof stationInput[field] !== "string" ||
          stationInput[field].length > 300),
    )
  ) {
    return NextResponse.json(
      { error: "Provide valid station details at the suggested point." },
      { status: 400 },
    );
  }

  let approvedResult;
  try {
    approvedResult = await withTx(async (tx) => {
      const claimed = await tx.stationSuggestion.updateMany({
        where: {
          id,
          regionCode: auth.region.code,
          cityCode: auth.region.cityCode,
          status: "pending",
        },
        data: {
          status: "processing",
          reviewedById: auth.userId,
          reviewedAt,
        },
      });
      if (claimed.count !== 1) {
        throw new Error("ALREADY_REVIEWED");
      }

      const cityCode = suggestion.cityCode ?? auth.region.cityCode;
      const objectId = await nextStationObjectIdForCity(
        suggestion.regionCode,
        cityCode,
        tx,
      );

      const station = await tx.station.create({
        data: {
          id: newEntityId(),
          objectId,
          sourceObjectId: objectId,
          sourceKind: "manual",
          name: String(stationInput.name ?? "").trim(),
          direction: String(stationInput.direction ?? "").trim(),
          zones: finalZoneName,
          description: suggestion.description,
          landmark: String(stationInput.landmark ?? "").trim(),
          stationType,
          lat,
          lng,
          active: true,
          regionCode: suggestion.regionCode,
          cityCode,
        },
      });

      await tx.stationAuditLog.create({
        data: {
          id: newEntityId(),
          action: "manual_create",
          regionCode: suggestion.regionCode,
          cityCode,
          actorId: auth.userId,
          stationId: station.id,
          metadata: {
            objectId,
            after: JSON.parse(JSON.stringify(mapStationToDto(station))),
          },
        },
      });

      const approved = await tx.stationSuggestion.update({
        where: { id },
        data: {
          status: "approved",
          stationId: station.id,
          reviewedAt: new Date(),
        },
      });

      return { approved, station };
    });
  } catch (error) {
    if (error instanceof Error && error.message === "ALREADY_REVIEWED") {
      return NextResponse.json(
        { error: "This request was already reviewed." },
        { status: 409 },
      );
    }
    throw error;
  }

  const { approved, station } = approvedResult;
  await createNotification({
    userId: approved.requesterId,
    type: "station_suggestion_reviewed",
    title: `Station suggestion #${approved.requestNumber} approved`,
    body: `Operations approved your suggestion and added ${station.name || "the new station"}.`,
    titleAr: `تمت الموافقة على اقتراح المحطة رقم ${approved.requestNumber}`,
    bodyAr: `وافق فريق العمليات على اقتراحك وأضاف ${station.name || "المحطة الجديدة"}.`,
    data: {
      requestNumber: approved.requestNumber,
      status: "approved",
      stationId: station.id,
    },
  });
  return NextResponse.json({ request: mapStationSuggestionToDto(approved) });
}
