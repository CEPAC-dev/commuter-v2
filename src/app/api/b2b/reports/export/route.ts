import { NextRequest, NextResponse } from "next/server";
import ExcelJS from "exceljs";
import { requireClientOrgPermission } from "@/lib/b2b/rbac";
import { listTenantAuditLogs } from "@/lib/b2b/audit";
import {
  listEmployees,
  listOrganizationTrips,
} from "@/lib/repositories/b2b.repo";
import { listOrgWalletTransactions } from "@/lib/repositories/b2b-finance.repo";

export const dynamic = "force-dynamic";

type ReportType =
  | "mobility"
  | "department_spend"
  | "wallet_ledger"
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
    "mobility") as ReportType;
  const format =
    req.nextUrl.searchParams.get("format") === "csv" ? "csv" : "xlsx";

  const requiredPermission =
    typeParam === "audit_logs" ? "audit:export" : "reports:export";
  const auth = await requireClientOrgPermission({
    permission: requiredPermission,
    orgIdOrSlug: req.nextUrl.searchParams.get("org"),
  });
  if (!auth.authorized) return auth.response;

  const orgId = auth.organization.id;
  const currency = auth.organization.currencyCode;

  let headers: string[] = [];
  let rows: Array<Array<string | number>> = [];
  let filenameBase = `${auth.organization.slug}-${typeParam}`;

  if (typeParam === "department_spend") {
    const employees = await listEmployees(orgId);
    const byDept = new Map<
      string,
      { count: number; eligible: number; budget: number; spent: number; reserved: number }
    >();
    for (const emp of employees) {
      const key = emp.department || "Unassigned";
      const cur = byDept.get(key) ?? {
        count: 0,
        eligible: 0,
        budget: 0,
        spent: 0,
        reserved: 0,
      };
      cur.count += 1;
      if (emp.eligible) cur.eligible += 1;
      cur.budget += emp.budget;
      cur.spent += emp.spent;
      cur.reserved += emp.reserved ?? 0;
      byDept.set(key, cur);
    }
    headers = [
      "Department",
      "Employees",
      "Eligible",
      `Monthly Budget (${currency})`,
      `Spent (${currency})`,
      `Reserved (${currency})`,
      `Remaining (${currency})`,
    ];
    rows = Array.from(byDept.entries()).map(([dept, v]) => [
      dept,
      v.count,
      v.eligible,
      v.budget,
      v.spent,
      v.reserved,
      Math.max(0, v.budget - v.spent - v.reserved),
    ]);
  } else if (typeParam === "wallet_ledger") {
    const txs = await listOrgWalletTransactions(orgId, 200);
    headers = [
      "Transaction ID",
      "Type",
      `Amount (${currency})`,
      `Balance After (${currency})`,
      `Reserved After (${currency})`,
      "Reference Type",
      "Reference ID",
      "Description",
      "Created At",
    ];
    rows = txs.map((tx) => [
      tx.id,
      tx.type,
      tx.amount,
      tx.balanceAfter,
      tx.reservedAfter,
      tx.referenceType ?? "",
      tx.referenceId ?? "",
      tx.description,
      tx.createdAt.toISOString(),
    ]);
  } else if (typeParam === "audit_logs") {
    const logs = await listTenantAuditLogs({
      tenantType: "client_org",
      tenantId: orgId,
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
    filenameBase = `${auth.organization.slug}-mobility`;
    const trips = await listOrganizationTrips(orgId, 500);
    headers = [
      "Trip",
      "Employee",
      "Driver",
      "Vehicle",
      "Pickup",
      "Dropoff",
      "Status",
      `Fare (${currency})`,
      "Pickup Time",
      "Distance",
    ];
    rows = trips.map((t) => [
      t.id,
      t.employee,
      t.driver,
      t.vehicle,
      t.pickup,
      t.dropoff,
      t.status,
      t.fare,
      t.time,
      t.distance,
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
