import "server-only";
import type {
  CurrencyCode,
  OrgWalletTxType,
  Prisma,
  PurchaseOrder,
  PurchaseOrderStatus,
  WalletStatus,
} from "@prisma/client";
import { prisma, withTx, type TxClient } from "@/lib/db/prisma";
import { newEntityId } from "@/lib/db/ids";
import { fromMinor, toMinor } from "@/lib/db/money";
import { appendTenantAuditLog } from "@/lib/b2b/audit";

const ZERO = BigInt(0);

export interface LockedOrgWalletRow {
  id: string;
  organization_id: string;
  currency_code: CurrencyCode;
  balance_minor: bigint;
  reserved_minor: bigint;
  total_credited_minor: bigint;
  total_debited_minor: bigint;
  status: WalletStatus;
}

/**
 * Acquires a row-level `SELECT ... FOR UPDATE` lock on `public.organization_wallets`
 * inside an active transaction, creating the wallet row first if absent.
 */
export async function lockOrCreateOrgWallet(
  tx: TxClient,
  organizationId: string,
  currencyCode?: CurrencyCode,
): Promise<LockedOrgWalletRow> {
  let effectiveCurrency = currencyCode;
  if (!effectiveCurrency) {
    const org = await tx.organization.findUnique({
      where: { id: organizationId },
      select: { currencyCode: true },
    });
    if (!org) throw new Error(`Organization not found: ${organizationId}`);
    effectiveCurrency = org.currencyCode;
  }

  await tx.organizationWallet.upsert({
    where: { organizationId },
    create: {
      id: newEntityId(),
      organizationId,
      currencyCode: effectiveCurrency,
    },
    update: {},
  });

  const rows = await tx.$queryRaw<LockedOrgWalletRow[]>`
    SELECT id, organization_id, currency_code, balance_minor, reserved_minor,
           total_credited_minor, total_debited_minor, status
      FROM public.organization_wallets
     WHERE organization_id = ${organizationId}
       FOR UPDATE
  `;

  const row = rows[0];
  if (!row) {
    throw new Error(`Failed to lock organization wallet for ${organizationId}`);
  }
  return row;
}

export function mapOrgWalletSummary(row: {
  id: string;
  organizationId: string;
  currencyCode: CurrencyCode;
  balanceMinor: bigint;
  reservedMinor: bigint;
  totalCreditedMinor: bigint;
  totalDebitedMinor: bigint;
  status: WalletStatus;
}) {
  const availableMinor = row.balanceMinor - row.reservedMinor;
  return {
    id: row.id,
    organizationId: row.organizationId,
    currencyCode: row.currencyCode,
    status: row.status,
    balance: fromMinor(row.balanceMinor),
    reserved: fromMinor(row.reservedMinor),
    available: fromMinor(availableMinor > ZERO ? availableMinor : ZERO),
    totalCredited: fromMinor(row.totalCreditedMinor),
    totalDebited: fromMinor(row.totalDebitedMinor),
  };
}

export async function getOrgWalletSummary(organizationId: string) {
  const org = await prisma.organization.findUnique({
    where: { id: organizationId },
    select: { id: true, currencyCode: true },
  });
  if (!org) return null;

  const wallet = await prisma.organizationWallet.upsert({
    where: { organizationId },
    create: {
      id: newEntityId(),
      organizationId,
      currencyCode: org.currencyCode,
    },
    update: {},
  });
  return mapOrgWalletSummary(wallet);
}

export async function listOrgWalletTransactions(
  organizationId: string,
  take = 50,
) {
  const rows = await prisma.organizationWalletTransaction.findMany({
    where: { organizationId },
    orderBy: { createdAt: "desc" },
    take: Math.min(Math.max(take, 1), 200),
  });
  return rows.map((r) => ({
    id: r.id,
    organizationId: r.organizationId,
    currencyCode: r.currencyCode,
    type: r.type,
    amount: fromMinor(r.amountMinor),
    balanceAfter: fromMinor(r.balanceAfterMinor),
    reservedAfter: fromMinor(r.reservedAfterMinor),
    referenceType: r.referenceType,
    referenceId: r.referenceId,
    idempotencyKey: r.idempotencyKey,
    description: r.description,
    actorUserId: r.actorUserId,
    createdAt: r.createdAt,
  }));
}

export function mapPurchaseOrderToDto(po: PurchaseOrder) {
  return {
    id: po.id,
    organizationId: po.organizationId,
    poNumber: po.poNumber,
    currencyCode: po.currencyCode,
    amount: fromMinor(po.amountMinor),
    title: po.title,
    description: po.description,
    billingReference: po.billingReference,
    status: po.status,
    requestedByUserId: po.requestedByUserId,
    approvedByUserId: po.approvedByUserId,
    approvedAt: po.approvedAt,
    rejectedByUserId: po.rejectedByUserId,
    rejectedAt: po.rejectedAt,
    rejectionReason: po.rejectionReason,
    fundedByUserId: po.fundedByUserId,
    fundedAt: po.fundedAt,
    walletTransactionId: po.walletTransactionId,
    createdAt: po.createdAt,
    updatedAt: po.updatedAt,
  };
}

export async function listPurchaseOrders(
  organizationId: string,
  status?: PurchaseOrderStatus,
) {
  const rows = await prisma.purchaseOrder.findMany({
    where: { organizationId, ...(status ? { status } : {}) },
    orderBy: { createdAt: "desc" },
  });
  return rows.map(mapPurchaseOrderToDto);
}

export async function createPurchaseOrder(input: {
  organizationId: string;
  poNumber: string;
  amountMajor: number;
  currencyCode?: CurrencyCode;
  title: string;
  description?: string;
  billingReference?: string | null;
  submitForApproval?: boolean;
  actorUserId: string;
  actorRole: string;
  isPlatformOverride?: boolean;
}) {
  const amountMinor = toMinor(input.amountMajor);
  if (amountMinor <= ZERO) {
    throw new RangeError("Purchase order amount must be positive");
  }

  return withTx(async (tx) => {
    const org = await tx.organization.findUnique({
      where: { id: input.organizationId },
      select: { id: true, currencyCode: true },
    });
    if (!org) throw new Error("Organization not found");

    const currencyCode = input.currencyCode ?? org.currencyCode;
    if (currencyCode !== org.currencyCode) {
      throw new Error(
        `Purchase order currency (${currencyCode}) must match organization currency (${org.currencyCode})`,
      );
    }

    const status: PurchaseOrderStatus = input.submitForApproval
      ? "pending_approval"
      : "draft";

    const created = await tx.purchaseOrder.create({
      data: {
        id: newEntityId(),
        organizationId: org.id,
        poNumber: input.poNumber.trim(),
        currencyCode,
        amountMinor,
        title: input.title.trim(),
        description: input.description?.trim() ?? "",
        billingReference: input.billingReference ?? null,
        status,
        requestedByUserId: input.actorUserId,
      },
    });

    await appendTenantAuditLog(tx, {
      tenantType: "client_org",
      tenantId: org.id,
      actorUserId: input.actorUserId,
      actorRole: input.actorRole,
      isPlatformOverride: input.isPlatformOverride,
      action: "purchase_order.created",
      entityType: "purchase_order",
      entityId: created.id,
      after: mapPurchaseOrderToDto(created),
    });

    return mapPurchaseOrderToDto(created);
  });
}

export async function approvePurchaseOrder(input: {
  organizationId: string;
  poId: string;
  actorUserId: string;
  actorRole: string;
  isPlatformOverride?: boolean;
}) {
  return withTx(async (tx) => {
    const existing = await tx.purchaseOrder.findFirst({
      where: { id: input.poId, organizationId: input.organizationId },
    });
    if (!existing) throw new Error("Purchase order not found");
    if (
      existing.status !== "pending_approval" &&
      existing.status !== "draft"
    ) {
      throw new Error(
        `Cannot approve purchase order in status ${existing.status}`,
      );
    }

    const updated = await tx.purchaseOrder.update({
      where: { id: existing.id },
      data: {
        status: "approved",
        approvedByUserId: input.actorUserId,
        approvedAt: new Date(),
      },
    });

    await appendTenantAuditLog(tx, {
      tenantType: "client_org",
      tenantId: input.organizationId,
      actorUserId: input.actorUserId,
      actorRole: input.actorRole,
      isPlatformOverride: input.isPlatformOverride,
      action: "purchase_order.approved",
      entityType: "purchase_order",
      entityId: updated.id,
      before: mapPurchaseOrderToDto(existing),
      after: mapPurchaseOrderToDto(updated),
    });

    return mapPurchaseOrderToDto(updated);
  });
}

/**
 * Atomically funds an approved Purchase Order into `organization_wallets` and writes
 * both an immutable `organization_wallet_transactions` ledger entry and a `tenant_audit_logs` entry.
 * Idempotent on repeated calls if already funded.
 */
export async function fundPurchaseOrder(input: {
  organizationId: string;
  poId: string;
  actorUserId: string;
  actorRole: string;
  isPlatformOverride?: boolean;
}) {
  return withTx(async (tx) => {
    const poRows = await tx.$queryRaw<
      Array<{
        id: string;
        organization_id: string;
        po_number: string;
        currency_code: CurrencyCode;
        amount_minor: bigint;
        status: PurchaseOrderStatus;
        wallet_transaction_id: string | null;
      }>
    >`
      SELECT id, organization_id, po_number, currency_code, amount_minor, status, wallet_transaction_id
        FROM public.purchase_orders
       WHERE id = ${input.poId}
         AND organization_id = ${input.organizationId}
         FOR UPDATE
    `;
    const lockedPo = poRows[0];
    if (!lockedPo) throw new Error("Purchase order not found");

    if (lockedPo.status === "funded" && lockedPo.wallet_transaction_id) {
      const po = await tx.purchaseOrder.findUniqueOrThrow({
        where: { id: lockedPo.id },
      });
      const wallet = await tx.organizationWallet.findUniqueOrThrow({
        where: { organizationId: input.organizationId },
      });
      return {
        alreadyFunded: true,
        purchaseOrder: mapPurchaseOrderToDto(po),
        wallet: mapOrgWalletSummary(wallet),
      };
    }

    if (lockedPo.status !== "approved") {
      throw new Error(
        `Purchase order must be approved before funding (current: ${lockedPo.status})`,
      );
    }

    const wallet = await lockOrCreateOrgWallet(
      tx,
      input.organizationId,
      lockedPo.currency_code,
    );
    if (wallet.status !== "active") {
      throw new Error("Organization wallet is frozen");
    }
    if (wallet.currency_code !== lockedPo.currency_code) {
      throw new Error("Wallet currency mismatch");
    }

    const nextBalance = wallet.balance_minor + lockedPo.amount_minor;
    const nextCredited = wallet.total_credited_minor + lockedPo.amount_minor;

    const updatedWallet = await tx.organizationWallet.update({
      where: { id: wallet.id },
      data: {
        balanceMinor: nextBalance,
        totalCreditedMinor: nextCredited,
      },
    });

    const ledgerEntry = await tx.organizationWalletTransaction.create({
      data: {
        id: newEntityId(),
        walletId: wallet.id,
        organizationId: input.organizationId,
        currencyCode: wallet.currency_code,
        type: "allocation_credit" satisfies OrgWalletTxType,
        amountMinor: lockedPo.amount_minor,
        balanceAfterMinor: nextBalance,
        reservedAfterMinor: wallet.reserved_minor,
        referenceType: "purchase_order",
        referenceId: lockedPo.id,
        idempotencyKey: `po_fund:${lockedPo.id}`,
        description: `Purchase order ${lockedPo.po_number} funded`,
        actorUserId: input.actorUserId,
        metadata: { poNumber: lockedPo.po_number } as Prisma.InputJsonValue,
      },
    });

    const updatedPo = await tx.purchaseOrder.update({
      where: { id: lockedPo.id },
      data: {
        status: "funded",
        fundedByUserId: input.actorUserId,
        fundedAt: new Date(),
        walletTransactionId: ledgerEntry.id,
      },
    });

    await appendTenantAuditLog(tx, {
      tenantType: "client_org",
      tenantId: input.organizationId,
      actorUserId: input.actorUserId,
      actorRole: input.actorRole,
      isPlatformOverride: input.isPlatformOverride,
      action: "purchase_order.funded",
      entityType: "purchase_order",
      entityId: updatedPo.id,
      after: {
        purchaseOrder: mapPurchaseOrderToDto(updatedPo),
        walletTransactionId: ledgerEntry.id,
        balanceAfter: fromMinor(nextBalance),
      },
    });

    return {
      alreadyFunded: false,
      purchaseOrder: mapPurchaseOrderToDto(updatedPo),
      wallet: mapOrgWalletSummary(updatedWallet),
    };
  });
}

/**
 * Reserves corporate wallet funds for a B2B trip/request inside an active `withTx`.
 * Ready for Phase 1B / Milestone 1 allowance booking engine.
 */
export async function reserveOrgWalletMinor(
  tx: TxClient,
  input: {
    organizationId: string;
    amountMinor: bigint;
    referenceType: "trip" | "request";
    referenceId: string;
    idempotencyKey: string;
    description: string;
    actorUserId?: string | null;
  },
) {
  if (input.amountMinor <= ZERO) {
    throw new RangeError("Reservation amount must be positive");
  }

  const existingTx = await tx.organizationWalletTransaction.findUnique({
    where: { idempotencyKey: input.idempotencyKey },
  });
  if (existingTx) return existingTx;

  const wallet = await lockOrCreateOrgWallet(tx, input.organizationId);
  if (wallet.status !== "active") {
    throw new Error("Organization wallet is frozen");
  }
  const available = wallet.balance_minor - wallet.reserved_minor;
  if (available < input.amountMinor) {
    throw new Error("Insufficient corporate wallet balance");
  }

  const nextReserved = wallet.reserved_minor + input.amountMinor;
  await tx.organizationWallet.update({
    where: { id: wallet.id },
    data: { reservedMinor: nextReserved },
  });

  return tx.organizationWalletTransaction.create({
    data: {
      id: newEntityId(),
      walletId: wallet.id,
      organizationId: input.organizationId,
      currencyCode: wallet.currency_code,
      type: "trip_reserve",
      amountMinor: input.amountMinor,
      balanceAfterMinor: wallet.balance_minor,
      reservedAfterMinor: nextReserved,
      referenceType: input.referenceType,
      referenceId: input.referenceId,
      idempotencyKey: input.idempotencyKey,
      description: input.description,
      actorUserId: input.actorUserId ?? null,
    },
  });
}

/**
 * Captures a previously reserved corporate wallet amount upon trip completion.
 * Decrements both `reservedMinor` and `balanceMinor`, increments `totalDebitedMinor`,
 * and records an immutable `trip_capture` ledger row. Idempotent on `idempotencyKey`.
 */
export async function captureOrgWalletReservationMinor(
  tx: TxClient,
  input: {
    organizationId: string;
    amountMinor: bigint;
    referenceType: "trip" | "request";
    referenceId: string;
    idempotencyKey: string;
    releaseIdempotencyKey?: string;
    description: string;
    actorUserId?: string | null;
  },
) {
  if (input.amountMinor <= ZERO) {
    throw new RangeError("Capture amount must be positive");
  }

  const existingCapture = await tx.organizationWalletTransaction.findUnique({
    where: { idempotencyKey: input.idempotencyKey },
  });
  if (existingCapture) return existingCapture;

  if (input.releaseIdempotencyKey) {
    const alreadyReleased = await tx.organizationWalletTransaction.findUnique({
      where: { idempotencyKey: input.releaseIdempotencyKey },
    });
    if (alreadyReleased) {
      throw new Error(
        "Cannot capture a corporate wallet reservation that was already released",
      );
    }
  }

  const wallet = await lockOrCreateOrgWallet(tx, input.organizationId);
  if (wallet.reserved_minor < input.amountMinor) {
    throw new Error(
      "Insufficient reserved corporate wallet funds to capture",
    );
  }
  if (wallet.balance_minor < input.amountMinor) {
    throw new Error("Insufficient corporate wallet balance to capture");
  }

  const nextReserved = wallet.reserved_minor - input.amountMinor;
  const nextBalance = wallet.balance_minor - input.amountMinor;
  const nextDebited = wallet.total_debited_minor + input.amountMinor;

  await tx.organizationWallet.update({
    where: { id: wallet.id },
    data: {
      reservedMinor: nextReserved,
      balanceMinor: nextBalance,
      totalDebitedMinor: nextDebited,
    },
  });

  return tx.organizationWalletTransaction.create({
    data: {
      id: newEntityId(),
      walletId: wallet.id,
      organizationId: input.organizationId,
      currencyCode: wallet.currency_code,
      type: "trip_capture",
      amountMinor: input.amountMinor,
      balanceAfterMinor: nextBalance,
      reservedAfterMinor: nextReserved,
      referenceType: input.referenceType,
      referenceId: input.referenceId,
      idempotencyKey: input.idempotencyKey,
      description: input.description,
      actorUserId: input.actorUserId ?? null,
    },
  });
}

/**
 * Releases a corporate wallet reservation back to available balance on cancellation.
 * Decrements `reservedMinor` without reducing `balanceMinor`, and records an immutable
 * `trip_release` ledger row. Idempotent on `idempotencyKey`.
 */
export async function releaseOrgWalletReservationMinor(
  tx: TxClient,
  input: {
    organizationId: string;
    amountMinor: bigint;
    referenceType: "trip" | "request";
    referenceId: string;
    idempotencyKey: string;
    captureIdempotencyKey?: string;
    description: string;
    actorUserId?: string | null;
  },
) {
  if (input.amountMinor <= ZERO) {
    throw new RangeError("Release amount must be positive");
  }

  const existingRelease = await tx.organizationWalletTransaction.findUnique({
    where: { idempotencyKey: input.idempotencyKey },
  });
  if (existingRelease) return existingRelease;

  if (input.captureIdempotencyKey) {
    const alreadyCaptured = await tx.organizationWalletTransaction.findUnique({
      where: { idempotencyKey: input.captureIdempotencyKey },
    });
    if (alreadyCaptured) {
      throw new Error(
        "Cannot release an already-captured corporate wallet reservation",
      );
    }
  }

  const wallet = await lockOrCreateOrgWallet(tx, input.organizationId);
  const releaseDelta =
    wallet.reserved_minor >= input.amountMinor
      ? input.amountMinor
      : wallet.reserved_minor;
  if (releaseDelta <= ZERO) {
    throw new Error("No reserved corporate wallet balance to release");
  }

  const nextReserved = wallet.reserved_minor - releaseDelta;
  await tx.organizationWallet.update({
    where: { id: wallet.id },
    data: { reservedMinor: nextReserved },
  });

  return tx.organizationWalletTransaction.create({
    data: {
      id: newEntityId(),
      walletId: wallet.id,
      organizationId: input.organizationId,
      currencyCode: wallet.currency_code,
      type: "trip_release",
      amountMinor: releaseDelta,
      balanceAfterMinor: wallet.balance_minor,
      reservedAfterMinor: nextReserved,
      referenceType: input.referenceType,
      referenceId: input.referenceId,
      idempotencyKey: input.idempotencyKey,
      description: input.description,
      actorUserId: input.actorUserId ?? null,
    },
  });
}
