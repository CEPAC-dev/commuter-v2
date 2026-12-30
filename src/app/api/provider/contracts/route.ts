import { NextRequest, NextResponse } from "next/server";
import type { ProviderContractStatus } from "@prisma/client";
import { requireFleetProviderPermission } from "@/lib/b2b/rbac";
import {
  listProviderContracts,
  upsertProviderContract,
} from "@/lib/repositories/fleet.repo";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await requireFleetProviderPermission({
    permission: "contracts:read",
    providerIdOrSlug: req.nextUrl.searchParams.get("provider"),
  });
  if (!auth.authorized) return auth.response;

  return NextResponse.json({
    provider: auth.provider,
    data: await listProviderContracts(auth.provider.id),
  });
}

export async function POST(req: NextRequest) {
  const auth = await requireFleetProviderPermission({
    permission: "contracts:write",
    providerIdOrSlug: req.nextUrl.searchParams.get("provider"),
  });
  if (!auth.authorized) return auth.response;

  const body = await req.json().catch(() => null);
  const contractValue = Number(body?.contractValue);
  if (
    !body?.contractNumber ||
    !body?.startDate ||
    !body?.endDate ||
    !Number.isFinite(contractValue) ||
    contractValue < 0
  ) {
    return NextResponse.json(
      {
        error:
          "contractNumber, startDate, endDate, and valid contractValue are required",
      },
      { status: 400 },
    );
  }

  const validStatuses = new Set<ProviderContractStatus>([
    "draft",
    "active",
    "renewal",
    "expired",
    "terminated",
  ]);
  const status =
    body.status && validStatuses.has(body.status as ProviderContractStatus)
      ? (body.status as ProviderContractStatus)
      : undefined;

  const saved = await upsertProviderContract(
    auth.provider.id,
    {
      contractNumber: String(body.contractNumber),
      status,
      startDate: String(body.startDate),
      endDate: String(body.endDate),
      contractValue,
      commissionBps:
        body.commissionBps !== undefined
          ? Number(body.commissionBps)
          : undefined,
      perKmRate:
        body.perKmRate !== undefined ? Number(body.perKmRate) : undefined,
      baseFare: body.baseFare !== undefined ? Number(body.baseFare) : undefined,
      slaOnTimeTargetPct:
        body.slaOnTimeTargetPct !== undefined
          ? Number(body.slaOnTimeTargetPct)
          : undefined,
    },
    auth.actor,
  );

  return NextResponse.json({ data: saved }, { status: 201 });
}
