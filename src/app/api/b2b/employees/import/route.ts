import { NextRequest, NextResponse } from "next/server";
import ExcelJS from "exceljs";
import { requireClientOrgPermission } from "@/lib/b2b/rbac";
import {
  bulkImportEmployees,
  type BulkEmployeeRowInput,
} from "@/lib/repositories/b2b.repo";

export const dynamic = "force-dynamic";

function normalizeHeader(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, "");
}

function mapRecordToRowInput(record: Record<string, unknown>): BulkEmployeeRowInput {
  const normalized = new Map<string, unknown>();
  for (const [k, v] of Object.entries(record)) {
    normalized.set(normalizeHeader(k), v);
  }
  const pickStr = (...keys: string[]) => {
    for (const k of keys) {
      const val = normalized.get(k);
      if (val !== undefined && val !== null && String(val).trim()) {
        return String(val).trim();
      }
    }
    return undefined;
  };

  const budgetRaw = pickStr("budget", "monthlybudget", "limit", "monthlylimit");
  const budgetNum = budgetRaw !== undefined ? Number(budgetRaw) : undefined;
  const eligRaw = pickStr("eligible", "status", "active");
  let eligible: boolean | undefined;
  if (eligRaw !== undefined) {
    const low = eligRaw.toLowerCase();
    eligible = !["false", "0", "no", "inactive", "suspended"].includes(low);
  }

  return {
    employeeCode: pickStr("employeecode", "employeeid", "code", "id"),
    name: pickStr("name", "fullname", "employeename"),
    nameAr: pickStr("namear", "arabicname"),
    phone: pickStr("phone", "phonenumber", "mobile"),
    department: pickStr("department", "sector", "dept"),
    departmentAr: pickStr("departmentar", "arabicdepartment"),
    packageName: pickStr("packagename", "package", "category", "tier"),
    budget:
      budgetNum !== undefined && Number.isFinite(budgetNum)
        ? budgetNum
        : undefined,
    eligible,
  };
}

function parseCsvText(csv: string): BulkEmployeeRowInput[] {
  const lines = csv
    .replace(/^\uFEFF/, "")
    .split(/\r?\n/)
    .filter((l) => l.trim().length > 0);
  if (lines.length < 2) return [];

  const splitCsvLine = (line: string) => {
    const cells: string[] = [];
    let cur = "";
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === "," && !inQuotes) {
        cells.push(cur);
        cur = "";
      } else {
        cur += ch;
      }
    }
    cells.push(cur);
    return cells;
  };

  const headers = splitCsvLine(lines[0]);
  return lines.slice(1).map((line) => {
    const values = splitCsvLine(line);
    const rec: Record<string, unknown> = {};
    headers.forEach((h, idx) => {
      rec[h] = values[idx] ?? "";
    });
    return mapRecordToRowInput(rec);
  });
}

async function parseXlsxBuffer(buf: ArrayBuffer): Promise<BulkEmployeeRowInput[]> {
  const wb = new ExcelJS.Workbook();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await wb.xlsx.load(Buffer.from(buf) as any);
  const sheet = wb.worksheets[0];
  if (!sheet) return [];

  const headers: string[] = [];
  sheet.getRow(1).eachCell({ includeEmpty: true }, (cell, colNumber) => {
    headers[colNumber] = String(cell.text ?? cell.value ?? "").trim();
  });

  const rows: BulkEmployeeRowInput[] = [];
  for (let r = 2; r <= sheet.rowCount; r++) {
    const row = sheet.getRow(r);
    if (!row.hasValues) continue;
    const rec: Record<string, unknown> = {};
    headers.forEach((h, colNumber) => {
      if (!h) return;
      const cell = row.getCell(colNumber);
      rec[h] = cell.text ?? cell.value ?? "";
    });
    rows.push(mapRecordToRowInput(rec));
  }
  return rows;
}

export async function POST(req: NextRequest) {
  const auth = await requireClientOrgPermission({
    permission: "employees:write",
    orgIdOrSlug: req.nextUrl.searchParams.get("org"),
  });
  if (!auth.authorized) return auth.response;

  const contentType = req.headers.get("content-type") ?? "";
  let rows: BulkEmployeeRowInput[] = [];

  try {
    if (contentType.includes("multipart/form-data")) {
      const form = await req.formData();
      const file = form.get("file");
      if (!(file instanceof File)) {
        return NextResponse.json(
          { error: 'Multipart field "file" (.xlsx or .csv) is required' },
          { status: 400 },
        );
      }
      const lowerName = file.name.toLowerCase();
      if (lowerName.endsWith(".xlsx")) {
        rows = await parseXlsxBuffer(await file.arrayBuffer());
      } else {
        rows = parseCsvText(await file.text());
      }
    } else {
      const body = await req.json().catch(() => null);
      if (typeof body?.csv === "string") {
        rows = parseCsvText(body.csv);
      } else if (Array.isArray(body?.rows)) {
        rows = body.rows.map((r: Record<string, unknown>) =>
          mapRecordToRowInput(r),
        );
      } else {
        return NextResponse.json(
          { error: 'Provide multipart "file", JSON "rows", or JSON "csv"' },
          { status: 400 },
        );
      }
    }
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to parse import file";
    return NextResponse.json({ error: message }, { status: 400 });
  }

  const result = await bulkImportEmployees(
    auth.organization.id,
    rows,
    auth.actor,
  );
  return NextResponse.json({ organization: auth.organization, ...result });
}
