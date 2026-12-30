import { NextRequest, NextResponse } from "next/server";
import ExcelJS from "exceljs";
import { requireFleetProviderPermission } from "@/lib/b2b/rbac";
import { listTenantAuditLogs } from "@/lib/b2b/audit";
import {
  listFleetVehicles,
  listProviderDrivers,
  listProviderShifts,
} from "@/lib/repositories/fleet.repo";
import {
  listProviderPayoutRequests,
  listProviderWalletTransactions,
} from "@/lib/repositories/fleet-finance.repo";

export const dynamic = "force-dynamic";

type ProviderReportType =
  | "fleet_inventory"
  | "driver_compliance"
  | "shifts"
  | "payout_ledger"
  | "audit_logs";

function toCsv(headers: string[], rows: Array<Array<string | number>>): string {
  const esc = (v: string | number) => {
    const s = String(v ?? "");
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [
    headers.map(esc).join(","),
    ...rows.map((r) => r.map(esc).join(",")),
  ];
  return "\uFEFF" + lines.join("\r\n");
}

async function toXlsxBuffer(
  sheetName: string,
  headers: string[],
  rows: Array<Array<string | number>>,
): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(sheetName);
  ws.addRow(headers);
  ws.getRow(1).font = { bold: true };
  for (const r of rows) {
    ws.addRow(r);
  }
  const arrayBuf = await wb.xlsx.writeBuffer();
  return Buffer.from(arrayBuf);
}

export async function GET(req: NextRequest) {
  const typeParam = (req.nextUrl.searchParams.get("type") ??
    "fleet_inventory") as ProviderReportType;
  const format =
    req.nextUrl.searchParams.get("format") === "csv" ? "csv" : "xlsx";

  const requiredPermission =
    typeParam === "audit_logs" ? "audit:export" : "reports:export";
  const auth = await requireFleetProviderPermission({
    permission: requiredPermission,
    providerIdOrSlug: req.nextUrl.searchParams.get("provider"),
  });
  if (!auth.authorized) return auth.response;

  const providerId = auth.provider.id;
  const currency = auth.provider.currencyCode;

  let headers: string[] = [];
  let rows: Array<Array<string | number>> = [];
  let filenameBase = `${auth.provider.slug}-${typeParam}`;

  if (typeParam === "driver_compliance") {
    const drivers = await listProviderDrivers(providerId);
    headers = [
      "Driver Code",
      "Name",
      "Phone",
      "Email",
      "Shift",
      "Status",
      "License Number",
      "License Expiry",
      "Compliant",
      "Rating",
      "Completed Trips",
    ];
    rows = drivers.map((d) => [
      d.id,
      d.name,
      d.phone,
      d.email,
      d.shift,
      d.status,
      d.licenseNumber,
      d.licenseExpiry || "N/A",
      d.compliant ? "YES" : "NO",
      d.rating,
      d.completedTrips,
    ]);
  } else if (typeParam === "shifts") {
    const shifts = await listProviderShifts(providerId);
    headers = [
      "Shift Name",
      "Arabic Name",
      "Start Time",
      "End Time",
      "Coverage Zone",
      "Target Drivers",
      "Assigned Drivers",
      "Status",
    ];
    rows = shifts.map((s) => [
      s.name,
      s.nameAr,
      s.startTime,
      s.endTime,
      s.coverageZone || "All zones",
      s.targetDrivers,
      s.assignedDriversCount,
      s.status,
    ]);
  } else if (typeParam === "payout_ledger") {
    const [txs, payouts] = await Promise.all([
      listProviderWalletTransactions(providerId, 200),
      listProviderPayoutRequests(providerId),
    ]);
    const payoutById = new Map(payouts.map((p) => [p.id, p]));
    headers = [
      "Transaction ID",
      "Type",
      `Amount (${currency})`,
      `Balance After (${currency})`,
      `Pending Payout After (${currency})`,
      "Reference Type",
      "Reference / Payout #",
      "Payout Status",
      "Description",
      "Created At",
    ];
    rows = txs.map((tx) => {
      const linkedPayout =
        tx.referenceType === "payout_request" && tx.referenceId
          ? payoutById.get(tx.referenceId)
          : undefined;
      return [
        tx.id,
        tx.type,
        tx.amount,
        tx.balanceAfter,
        tx.pendingPayoutAfter,
        tx.referenceType ?? "",
        linkedPayout?.payoutNumber ?? tx.referenceId ?? "",
        linkedPayout?.status ?? "",
        tx.description,
        tx.createdAt,
      ];
    });
  } else if (typeParam === "audit_logs") {
    const logs = await listTenantAuditLogs({
      tenantType: "fleet_provider",
      tenantId: providerId,
      take: 200,
    });
    headers = [
      "Audit ID",
      "Action",
      "Entity Type",
      "Entity ID",
      "Actor User ID",
      "Actor Role",
      "Reason",
      "Timestamp",
    ];
    rows = logs.map((l) => [
      l.id,
      l.action,
      l.entityType,
      l.entityId ?? "",
      l.actorUserId ?? "",
      l.actorRole ?? "",
      l.reason ?? "",
      l.createdAt.toISOString(),
    ]);
  } else {
    filenameBase = `${auth.provider.slug}-fleet_inventory`;
    const [vehicles, drivers] = await Promise.all([
      listFleetVehicles(providerId),
      listProviderDrivers(providerId),
    ]);
    const driverNameByCode = new Map(drivers.map((d) => [d.id, d.name]));
    headers = [
      "Vehicle Code",
      "Plate",
      "Category",
      "Vehicle Type Key",
      "Manufacturer",
      "Model",
      "Year",
      "Color",
      "Capacity",
      "Fuel",
      "Transmission",
      "Status",
      "Assigned Driver",
      "Registration Expiry",
      "Insurance Expiry",
    ];
    rows = vehicles.map((v) => [
      v.id,
      v.plate,
      v.category,
      v.vehicleTypeKey,
      v.manufacturer,
      v.model,
      v.year,
      v.color,
      v.capacity,
      v.fuel,
      v.transmission,
      v.status,
      v.driverId
        ? `${driverNameByCode.get(v.driverId) ?? v.driverId} (${v.driverId})`
        : "Unassigned",
      v.registrationExpiry || "N/A",
      v.insuranceExpiry || "N/A",
    ]);
  }

  const stamp = new Date().toISOString().slice(0, 10);
  if (format === "csv") {
    const csv = toCsv(headers, rows);
    return new NextResponse(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${filenameBase}-${stamp}.csv"`,
        "Cache-Control": "no-store",
      },
    });
  }

  const buf = await toXlsxBuffer(typeParam, headers, rows);
  return new NextResponse(new Uint8Array(buf), {
    status: 200,
    headers: {
      "Content-Type":
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${filenameBase}-${stamp}.xlsx"`,
      "Cache-Control": "no-store",
    },
  });
}
