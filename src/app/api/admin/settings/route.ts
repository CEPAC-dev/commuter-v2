import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { prisma } from "@/lib/db/prisma";
import {
  mapAdminSettingsToDto,
  upsertSingletonAdminSettings,
} from "@/lib/repositories/catalog.repo";
import { DEFAULT_ADMIN_SETTINGS } from "@/lib/cancellationPolicy";
import { isVerificationMethod } from "@/lib/config/verification";

export async function GET() {
  const session = await getSession();
  if (!session || session.role !== "admin") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const settings = await prisma.adminSettings.findFirst({
    orderBy: { createdAt: "asc" },
  });
  if (!settings) {
    return NextResponse.json({ data: DEFAULT_ADMIN_SETTINGS });
  }

  return NextResponse.json({ data: mapAdminSettingsToDto(settings) });
}

export async function PUT(req: NextRequest) {
  const session = await getSession();
  if (!session || session.role !== "admin") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const body = await req.json();
    const {
      walletReserveAmount,
      defaultWithdrawalLimit,
      availabilityLockTime,
      nomatchCutoffTime,
      cancellationTiers,
      passengerCancellationTiers,
      verificationMethod,
      broadcastOriginFilter,
      broadcastDestinationFilter,
    } = body;

    if (
      typeof walletReserveAmount !== "number" ||
      walletReserveAmount < 0 ||
      !Number.isFinite(walletReserveAmount)
    ) {
      return NextResponse.json(
        { error: "walletReserveAmount must be a non-negative number." },
        { status: 400 },
      );
    }

    if (
      defaultWithdrawalLimit !== undefined &&
      defaultWithdrawalLimit !== null &&
      (typeof defaultWithdrawalLimit !== "number" ||
        defaultWithdrawalLimit <= 0 ||
        !Number.isFinite(defaultWithdrawalLimit))
    ) {
      return NextResponse.json(
        { error: "defaultWithdrawalLimit must be a positive number or null." },
        { status: 400 },
      );
    }

    if (
      typeof availabilityLockTime !== "string" ||
      !/^\d{2}:\d{2}$/.test(availabilityLockTime)
    ) {
      return NextResponse.json(
        {
          error: "availabilityLockTime must be in HH:MM format (e.g. 17:00).",
        },
        { status: 400 },
      );
    }

    if (
      typeof nomatchCutoffTime !== "string" ||
      !/^\d{2}:\d{2}$/.test(nomatchCutoffTime)
    ) {
      return NextResponse.json(
        { error: "nomatchCutoffTime must be in HH:MM format (e.g. 23:00)." },
        { status: 400 },
      );
    }

    if (cancellationTiers && !Array.isArray(cancellationTiers)) {
      return NextResponse.json(
        { error: "cancellationTiers must be an array." },
        { status: 400 },
      );
    }

    if (
      passengerCancellationTiers &&
      !Array.isArray(passengerCancellationTiers)
    ) {
      return NextResponse.json(
        { error: "passengerCancellationTiers must be an array." },
        { status: 400 },
      );
    }

    if (
      verificationMethod !== undefined &&
      !isVerificationMethod(verificationMethod)
    ) {
      return NextResponse.json(
        {
          error: "verificationMethod must be 'sms_otp' or 'security_question'.",
        },
        { status: 400 },
      );
    }

    const defaultBroadcastFilter = { enabled: true, radiusKm: 7 };
    const originFilter = broadcastOriginFilter ?? defaultBroadcastFilter;
    const destinationFilter =
      broadcastDestinationFilter ?? defaultBroadcastFilter;
    const validBroadcastFilter = (value: unknown) => {
      if (!value || typeof value !== "object") return false;
      const filter = value as { enabled?: unknown; radiusKm?: unknown };
      return (
        typeof filter.enabled === "boolean" &&
        typeof filter.radiusKm === "number" &&
        Number.isFinite(filter.radiusKm) &&
        filter.radiusKm >= 0
      );
    };
    if (!validBroadcastFilter(originFilter)) {
      return NextResponse.json(
        {
          error:
            "broadcastOriginFilter must include enabled and a non-negative radiusKm.",
        },
        { status: 400 },
      );
    }
    if (!validBroadcastFilter(destinationFilter)) {
      return NextResponse.json(
        {
          error:
            "broadcastDestinationFilter must include enabled and a non-negative radiusKm.",
        },
        { status: 400 },
      );
    }

    const updated = await upsertSingletonAdminSettings({
      walletReserveAmount,
      defaultWithdrawalLimit: defaultWithdrawalLimit ?? null,
      availabilityLockTime,
      nomatchCutoffTime,
      ...(cancellationTiers ? { cancellationTiers } : {}),
      ...(passengerCancellationTiers ? { passengerCancellationTiers } : {}),
      ...(verificationMethod ? { verificationMethod } : {}),
      broadcastOriginFilter: originFilter,
      broadcastDestinationFilter: destinationFilter,
    });

    return NextResponse.json({
      ok: true,
      data: mapAdminSettingsToDto(updated),
    });
  } catch (err: unknown) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Failed to update admin settings",
      },
      { status: 500 },
    );
  }
}
