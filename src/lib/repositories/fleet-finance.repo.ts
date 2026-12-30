import "server-only";
import type {
  CurrencyCode,
  Prisma,
  ProviderPayoutRequest,
  ProviderPayoutStatus,
  WalletStatus,
} from "@prisma/client";
import { prisma, withTx, type TxClient } from "@/lib/db/prisma";
import { newEntityId } from "@/lib/db/ids";
import { fromMinor, toMinor } from "@/lib/db/money";
import { appendTenantAuditLog } from "@/lib/b2b/audit";
import type { B2bActorContext } from "@/lib/b2b/rbac";

const ZERO = BigInt(0);
const TEN_THOUSAND = BigInt(10_000);

export interface LockedProviderWalletRow {
  id: string;
  provider_id: string;
  currency_code: CurrencyCode;
  balance_minor: bigint;
  pending_payout_minor: bigint;
  total_earned_minor: bigint;
  total_settled_minor: bigint;
  total_penalties_minor: bigint;
  status: WalletStatus;
}

/**
 * Acquires a row-level `SELECT ... FOR UPDATE` lock on `public.provider_wallets`
 * inside an active transaction, creating the wallet row first if absent.
 */
export async function lockOrCreateProviderWallet(
  tx: TxClient,
  providerId: string,
  currencyCode?: CurrencyCode,
): Promise<LockedProviderWalletRow> {
  let effectiveCurrency = currencyCode;
  if (!effectiveCurrency) {
    const provider = await tx.fleetProvider.findUnique({
      where: { id: providerId },
      select: { currencyCode: true },
    });
    if (!provider) throw new Error(`FleetProvider not found: ${providerId}`);
    effectiveCurrency = provider.currencyCode;
  }

  await tx.providerWallet.upsert({
    where: { providerId },
    create: {
      id: newEntityId(),
      providerId,
      currencyCode: effectiveCurrency,
    },
    update: {},
  });

  const rows = await tx.$queryRaw<LockedProviderWalletRow[]>`
    SELECT id, provider_id, currency_code, balance_minor, pending_payout_minor,
           total_earned_minor, total_settled_minor, total_penalties_minor, status
      FROM public.provider_wallets
     WHERE provider_id = ${providerId}
       FOR UPDATE
  `;

  const row = rows[0];
  if (!row) {
    throw new Error(`Failed to lock provider wallet for ${providerId}`);
  }
  return row;
}

export function mapProviderWalletSummary(row: {
  id: string;
  providerId: string;
  currencyCode: CurrencyCode;
  balanceMinor: bigint;
  pendingPayoutMinor: bigint;
  totalEarnedMinor: bigint;
  totalSettledMinor: bigint;
  totalPenaltiesMinor: bigint;
  status: WalletStatus;
}) {
  const withdrawableMinor = row.balanceMinor - row.pendingPayoutMinor;
  return {
    id: row.id,
    providerId: row.providerId,
    currencyCode: row.currencyCode,
    status: row.status,
    balance: fromMinor(row.balanceMinor),
    pendingPayout: fromMinor(row.pendingPayoutMinor),
    withdrawable: fromMinor(
      withdrawableMinor > ZERO ? withdrawableMinor : ZERO,
    ),
    totalEarned: fromMinor(row.totalEarnedMinor),
    totalSettled: fromMinor(row.totalSettledMinor),
    totalPenalties: fromMinor(row.totalPenaltiesMinor),
  };
}

export async function getProviderWalletSummary(providerId: string) {
  const provider = await prisma.fleetProvider.findUnique({
    where: { id: providerId },
    select: { id: true, currencyCode: true },
  });
  if (!provider) return null;

  const wallet = await prisma.providerWallet.upsert({
    where: { providerId },
    create: {
      id: newEntityId(),
      providerId,
      currencyCode: provider.currencyCode,
    },
    update: {},
  });
  return mapProviderWalletSummary(wallet);
}

export async function listProviderWalletTransactions(
  providerId: string,
  take = 50,
) {
  const rows = await prisma.providerWalletTransaction.findMany({
    where: { providerId },
    orderBy: { createdAt: "desc" },
    take: Math.min(Math.max(take, 1), 200),
  });
  return rows.map((r) => ({
    id: r.id,
    providerId: r.providerId,
    currencyCode: r.currencyCode,
    type: r.type,
    amount: fromMinor(r.amountMinor),
    balanceAfter: fromMinor(r.balanceAfterMinor),
    pendingPayoutAfter: fromMinor(r.pendingPayoutAfterMinor),
    referenceType: r.referenceType,
    referenceId: r.referenceId,
    idempotencyKey: r.idempotencyKey,
    description: r.description,
    createdAt: r.createdAt.toISOString(),
  }));
}

/**
 * Credits a Fleet Provider's wallet for a completed trip/ride net of Commuter's active
 * contract commission (`commissionBps`, default 1500 = 15%). Idempotent per `referenceId`.
 */
export async function creditProviderTripEarning(input: {
  providerId: string;
  referenceType: "trip" | "ride";
  referenceId: string;
  grossAmountMajor: number;
  providerDriverId?: string | null;
  description?: string;
  actorUserId?: string | null;
}) {
  const grossMinor = toMinor(input.grossAmountMajor);
  if (grossMinor <= ZERO) {
    throw new RangeError("Gross trip amount must be positive");
  }
  const idempotencyKey = `provider_${input.referenceType}_earning:${input.referenceId}`;

  return withTx(async (tx) => {
    const existing = await tx.providerWalletTransaction.findUnique({
      where: { idempotencyKey },
    });
    if (existing) {
      return {
        alreadyCredited: true,
        netCredited: fromMinor(existing.amountMinor),
        transactionId: existing.id,
      };
    }

    const activeContract = await tx.providerContract.findFirst({
      where: { providerId: input.providerId, status: "active" },
      orderBy: { startDate: "desc" },
      select: { id: true, contractNumber: true, commissionBps: true },
    });
    const commissionBps = activeContract?.commissionBps ?? 1500;
    const commissionMinor =
      (grossMinor * BigInt(commissionBps)) / TEN_THOUSAND;
    const netMinor = grossMinor - commissionMinor;
    if (netMinor <= ZERO) {
      throw new Error("Net provider payout after commission must be positive");
    }

    const wallet = await lockOrCreateProviderWallet(tx, input.providerId);
    if (wallet.status !== "active") {
      throw new Error("Provider wallet is frozen");
    }

    const nextBalance = wallet.balance_minor + netMinor;
    const nextEarned = wallet.total_earned_minor + netMinor;

    await tx.providerWallet.update({
      where: { id: wallet.id },
      data: {
        balanceMinor: nextBalance,
        totalEarnedMinor: nextEarned,
      },
    });

    const ledgerEntry = await tx.providerWalletTransaction.create({
      data: {
        id: newEntityId(),
        walletId: wallet.id,
        providerId: input.providerId,
        currencyCode: wallet.currency_code,
        type: "trip_earning_credit",
        amountMinor: netMinor,
        balanceAfterMinor: nextBalance,
        pendingPayoutAfterMinor: wallet.pending_payout_minor,
        referenceType: input.referenceType,
        referenceId: input.referenceId,
        idempotencyKey,
        description:
          input.description ??
          `Net trip earning (${(100 - commissionBps / 100).toFixed(1)}% of ${fromMinor(grossMinor)} ${wallet.currency_code})`,
        actorUserId: input.actorUserId ?? null,
        metadata: {
          grossMinor: grossMinor.toString(),
          commissionBps,
          commissionMinor: commissionMinor.toString(),
          netMinor: netMinor.toString(),
          contractNumber: activeContract?.contractNumber ?? null,
        } as Prisma.InputJsonValue,
      },
    });

    if (input.providerDriverId) {
      await tx.providerDriver.updateMany({
        where: { id: input.providerDriverId, providerId: input.providerId },
        data: { completedTrips: { increment: 1 } },
      });
    }

    return {
      alreadyCredited: false,
      gross: fromMinor(grossMinor),
      commission: fromMinor(commissionMinor),
      commissionBps,
      netCredited: fromMinor(netMinor),
      transactionId: ledgerEntry.id,
    };
  });
}

export function mapPayoutRequestToDto(p: ProviderPayoutRequest) {
  return {
    id: p.id,
    providerId: p.providerId,
    payoutNumber: p.payoutNumber,
    currencyCode: p.currencyCode,
    amount: fromMinor(p.amountMinor),
    status: p.status,
    bankReference: p.bankReference,
    note: p.note,
    requestedByUserId: p.requestedByUserId,
    reviewedByUserId: p.reviewedByUserId,
    reviewedAt: p.reviewedAt ? p.reviewedAt.toISOString() : null,
    settledAt: p.settledAt ? p.settledAt.toISOString() : null,
    rejectionReason: p.rejectionReason,
    createdAt: p.createdAt.toISOString(),
  };
}

export async function listProviderPayoutRequests(
  providerId: string,
  status?: ProviderPayoutStatus,
) {
  const rows = await prisma.providerPayoutRequest.findMany({
    where: { providerId, ...(status ? { status } : {}) },
    orderBy: { createdAt: "desc" },
  });
  return rows.map(mapPayoutRequestToDto);
}

/**
 * Reserves withdrawable provider balance into `pendingPayoutMinor` and creates a
 * `ProviderPayoutRequest` (`status: "pending"`).
 */
export async function requestProviderPayout(input: {
  providerId: string;
  payoutNumber: string;
  amountMajor: number;
  note?: string;
  actor: Pick<B2bActorContext, "userId" | "tenantRole" | "isPlatformOverride">;
}) {
  const amountMinor = toMinor(input.amountMajor);
  if (amountMinor <= ZERO) {
    throw new RangeError("Payout amount must be positive");
  }

  return withTx(async (tx) => {
    const wallet = await lockOrCreateProviderWallet(tx, input.providerId);
    if (wallet.status !== "active") {
      throw new Error("Provider wallet is frozen");
    }
    const withdrawable = wallet.balance_minor - wallet.pending_payout_minor;
    if (withdrawable < amountMinor) {
      throw new Error("Insufficient withdrawable provider wallet balance");
    }

    const payoutId = newEntityId();
    const nextPending = wallet.pending_payout_minor + amountMinor;

    await tx.providerWallet.update({
      where: { id: wallet.id },
      data: { pendingPayoutMinor: nextPending },
    });

    const created = await tx.providerPayoutRequest.create({
      data: {
        id: payoutId,
        providerId: input.providerId,
        payoutNumber: input.payoutNumber.trim(),
        currencyCode: wallet.currency_code,
        amountMinor,
        status: "pending",
        note: input.note?.trim() ?? "",
        requestedByUserId: input.actor.userId,
      },
    });

    await tx.providerWalletTransaction.create({
      data: {
        id: newEntityId(),
        walletId: wallet.id,
        providerId: input.providerId,
        currencyCode: wallet.currency_code,
        type: "payout_reserve",
        amountMinor,
        balanceAfterMinor: wallet.balance_minor,
        pendingPayoutAfterMinor: nextPending,
        referenceType: "payout_request",
        referenceId: created.id,
        idempotencyKey: `payout_reserve:${created.id}`,
        description: `Payout request ${created.payoutNumber} reserved`,
        actorUserId: input.actor.userId,
      },
    });

    await appendTenantAuditLog(tx, {
      tenantType: "fleet_provider",
      tenantId: input.providerId,
      actorUserId: input.actor.userId,
      actorRole: input.actor.tenantRole,
      isPlatformOverride: input.actor.isPlatformOverride,
      action: "provider_payout.requested",
      entityType: "provider_payout_request",
      entityId: created.id,
      after: mapPayoutRequestToDto(created),
    });

    return mapPayoutRequestToDto(created);
  });
}

/**
 * Settles or rejects a `ProviderPayoutRequest` atomically under `FOR UPDATE` locks.
 */
export async function reviewProviderPayout(input: {
  providerId: string;
  payoutId: string;
  action: "approve" | "settle" | "reject";
  bankReference?: string;
  rejectionReason?: string;
  actor: Pick<B2bActorContext, "userId" | "tenantRole" | "isPlatformOverride">;
}) {
  return withTx(async (tx) => {
    const rows = await tx.$queryRaw<
      Array<{
        id: string;
        provider_id: string;
        payout_number: string;
        amount_minor: bigint;
        status: ProviderPayoutStatus;
      }>
    >`
      SELECT id, provider_id, payout_number, amount_minor, status
        FROM public.provider_payout_requests
       WHERE id = ${input.payoutId}
         AND provider_id = ${input.providerId}
         FOR UPDATE
    `;
    const locked = rows[0];
    if (!locked) throw new Error("Payout request not found");

    if (input.action === "approve") {
      if (locked.status !== "pending") {
        throw new Error(`Cannot approve payout in status ${locked.status}`);
      }
      const updated = await tx.providerPayoutRequest.update({
        where: { id: locked.id },
        data: {
          status: "approved",
          reviewedByUserId: input.actor.userId,
          reviewedAt: new Date(),
        },
      });
      await appendTenantAuditLog(tx, {
        tenantType: "fleet_provider",
        tenantId: input.providerId,
        actorUserId: input.actor.userId,
        actorRole: input.actor.tenantRole,
        isPlatformOverride: input.actor.isPlatformOverride,
        action: "provider_payout.approved",
        entityType: "provider_payout_request",
        entityId: updated.id,
        after: mapPayoutRequestToDto(updated),
      });
      return mapPayoutRequestToDto(updated);
    }

    const wallet = await lockOrCreateProviderWallet(tx, input.providerId);

    if (input.action === "reject") {
      if (locked.status !== "pending" && locked.status !== "approved") {
        throw new Error(`Cannot reject payout in status ${locked.status}`);
      }
      const nextPending =
        wallet.pending_payout_minor >= locked.amount_minor
          ? wallet.pending_payout_minor - locked.amount_minor
          : ZERO;

      await tx.providerWallet.update({
        where: { id: wallet.id },
        data: { pendingPayoutMinor: nextPending },
      });

      await tx.providerWalletTransaction.create({
        data: {
          id: newEntityId(),
          walletId: wallet.id,
          providerId: input.providerId,
          currencyCode: wallet.currency_code,
          type: "payout_release",
          amountMinor: locked.amount_minor,
          balanceAfterMinor: wallet.balance_minor,
          pendingPayoutAfterMinor: nextPending,
          referenceType: "payout_request",
          referenceId: locked.id,
          idempotencyKey: `payout_release:${locked.id}`,
          description: `Payout ${locked.payout_number} rejected and funds released`,
          actorUserId: input.actor.userId,
        },
      });

      const updated = await tx.providerPayoutRequest.update({
        where: { id: locked.id },
        data: {
          status: "rejected",
          reviewedByUserId: input.actor.userId,
          reviewedAt: new Date(),
          rejectionReason: input.rejectionReason?.trim() || "Rejected",
        },
      });

      await appendTenantAuditLog(tx, {
        tenantType: "fleet_provider",
        tenantId: input.providerId,
        actorUserId: input.actor.userId,
        actorRole: input.actor.tenantRole,
        isPlatformOverride: input.actor.isPlatformOverride,
        action: "provider_payout.rejected",
        entityType: "provider_payout_request",
        entityId: updated.id,
        reason: updated.rejectionReason,
        after: mapPayoutRequestToDto(updated),
      });
      return mapPayoutRequestToDto(updated);
    }

    // action === "settle"
    if (locked.status === "paid") {
      const existing = await tx.providerPayoutRequest.findUniqueOrThrow({
        where: { id: locked.id },
      });
      return mapPayoutRequestToDto(existing);
    }
    if (locked.status !== "approved" && locked.status !== "pending") {
      throw new Error(`Cannot settle payout in status ${locked.status}`);
    }
    if (
      wallet.pending_payout_minor < locked.amount_minor ||
      wallet.balance_minor < locked.amount_minor
    ) {
      throw new Error("Insufficient reserved provider wallet balance to settle");
    }

    const nextPending = wallet.pending_payout_minor - locked.amount_minor;
    const nextBalance = wallet.balance_minor - locked.amount_minor;
    const nextSettled = wallet.total_settled_minor + locked.amount_minor;

    await tx.providerWallet.update({
      where: { id: wallet.id },
      data: {
        pendingPayoutMinor: nextPending,
        balanceMinor: nextBalance,
        totalSettledMinor: nextSettled,
      },
    });

    await tx.providerWalletTransaction.create({
      data: {
        id: newEntityId(),
        walletId: wallet.id,
        providerId: input.providerId,
        currencyCode: wallet.currency_code,
        type: "payout_settled",
        amountMinor: locked.amount_minor,
        balanceAfterMinor: nextBalance,
        pendingPayoutAfterMinor: nextPending,
        referenceType: "payout_request",
        referenceId: locked.id,
        idempotencyKey: `payout_settle:${locked.id}`,
        description: `Payout ${locked.payout_number} settled`,
        actorUserId: input.actor.userId,
        metadata: {
          bankReference: input.bankReference ?? null,
        } as Prisma.InputJsonValue,
      },
    });

    const updated = await tx.providerPayoutRequest.update({
      where: { id: locked.id },
      data: {
        status: "paid",
        bankReference: input.bankReference?.trim() || null,
        reviewedByUserId: input.actor.userId,
        reviewedAt: new Date(),
        settledAt: new Date(),
      },
    });

    await appendTenantAuditLog(tx, {
      tenantType: "fleet_provider",
      tenantId: input.providerId,
      actorUserId: input.actor.userId,
      actorRole: input.actor.tenantRole,
      isPlatformOverride: input.actor.isPlatformOverride,
      action: "provider_payout.settled",
      entityType: "provider_payout_request",
      entityId: updated.id,
      after: mapPayoutRequestToDto(updated),
    });

    return mapPayoutRequestToDto(updated);
  });
}
