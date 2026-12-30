import { NextRequest, NextResponse } from "next/server";
import type { PayoutMethod } from "@prisma/client";
import { getSession } from "@/lib/auth/session";
import { prisma } from "@/lib/db/prisma";
import {
  normalizePlainText,
  validateMutationRequest,
} from "@/lib/security/request";

export async function GET() {
  const session = await getSession();
  if (!session || session.role !== "driver") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const driver = await prisma.driver.findUnique({
    where: { userId: session.userId },
    select: {
      payoutMethod: true,
      payoutMobile: true,
      payoutBankName: true,
      payoutAccountNumber: true,
      payoutAccountHolder: true,
    },
  });

  if (!driver) {
    return NextResponse.json({ error: "Driver not found." }, { status: 404 });
  }

  return NextResponse.json({
    payoutMethod: driver.payoutMethod ?? null,
    payoutMobile: driver.payoutMobile ?? "",
    payoutBankName: driver.payoutBankName ?? "",
    payoutAccountNumber: driver.payoutAccountNumber ?? "",
    payoutAccountHolder: driver.payoutAccountHolder ?? "",
  });
}

export async function PATCH(req: NextRequest) {
  const invalidRequest = validateMutationRequest(req);
  if (invalidRequest) return invalidRequest;

  const session = await getSession();
  if (!session || session.role !== "driver") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }

  const method = body.payoutMethod;
  if (method !== "mobile_wallet" && method !== "bank") {
    return NextResponse.json(
      { error: "payoutMethod must be mobile_wallet or bank." },
      { status: 400 },
    );
  }

  const existing = await prisma.driver.findUnique({
    where: { userId: session.userId },
    select: { id: true },
  });
  if (!existing) {
    return NextResponse.json({ error: "Driver not found." }, { status: 404 });
  }

  let payoutMobile: string | null = null;
  let payoutBankName: string | null = null;
  let payoutAccountNumber: string | null = null;
  let payoutAccountHolder: string | null = null;

  if (method === "mobile_wallet") {
    const mobile = String(body.payoutMobile ?? "").replace(/\D/g, "");
    if (!/^01\d{9}$/.test(mobile)) {
      return NextResponse.json(
        { error: "Mobile wallet must be a valid 01xxxxxxxxx number." },
        { status: 400 },
      );
    }
    payoutMobile = mobile;
  } else {
    const bankName = normalizePlainText(body.payoutBankName, {
      maxLength: 100,
    });
    const accountNumber =
      typeof body.payoutAccountNumber === "string"
        ? body.payoutAccountNumber.normalize("NFKC").trim()
        : "";
    const accountHolder = normalizePlainText(body.payoutAccountHolder, {
      maxLength: 100,
    });
    if (
      !bankName ||
      !/^[A-Za-z0-9 -]{6,34}$/.test(accountNumber) ||
      !accountHolder
    ) {
      return NextResponse.json(
        { error: "Bank name, account number, and holder name are required." },
        { status: 400 },
      );
    }
    payoutBankName = bankName;
    payoutAccountNumber = accountNumber;
    payoutAccountHolder = accountHolder;
  }

  const driver = await prisma.driver.update({
    where: { userId: session.userId },
    data: {
      payoutMethod: method as PayoutMethod,
      payoutMobile,
      payoutBankName,
      payoutAccountNumber,
      payoutAccountHolder,
    },
    select: {
      payoutMethod: true,
      payoutMobile: true,
      payoutBankName: true,
      payoutAccountNumber: true,
      payoutAccountHolder: true,
    },
  });

  return NextResponse.json({
    payoutMethod: driver.payoutMethod,
    payoutMobile: driver.payoutMobile ?? "",
    payoutBankName: driver.payoutBankName ?? "",
    payoutAccountNumber: driver.payoutAccountNumber ?? "",
    payoutAccountHolder: driver.payoutAccountHolder ?? "",
  });
}
