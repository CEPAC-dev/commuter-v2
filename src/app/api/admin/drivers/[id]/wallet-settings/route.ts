import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { prisma } from "@/lib/db/prisma";
import { isValidEntityId, newEntityId } from "@/lib/db/ids";
import { fromOptionalMinor, toOptionalMinor } from "@/lib/db/money";
import type { Prisma } from "@prisma/client";

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getSession();
  if (!session || session.role !== "admin") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await params;
  if (!id || !isValidEntityId(id)) {
    return NextResponse.json(
      { error: "Missing driver user ID" },
      { status: 400 },
    );
  }

  try {
    const body = await req.json();
    const { reserveAmount, withdrawalLimit } = body;

    const updates: Prisma.WalletUpdateInput = {};
    const createOverrides: Partial<Prisma.WalletUncheckedCreateInput> = {};

    if (reserveAmount !== undefined) {
      if (
        reserveAmount !== null &&
        (typeof reserveAmount !== "number" ||
          reserveAmount < 0 ||
          !Number.isFinite(reserveAmount))
      ) {
        return NextResponse.json(
          { error: "reserveAmount must be a non-negative number or null." },
          { status: 400 },
        );
      }
      const val = toOptionalMinor(reserveAmount);
      updates.reserveMinor = val;
      createOverrides.reserveMinor = val;
    }

    if (withdrawalLimit !== undefined) {
      if (
        withdrawalLimit !== null &&
        (typeof withdrawalLimit !== "number" ||
          withdrawalLimit <= 0 ||
          !Number.isFinite(withdrawalLimit))
      ) {
        return NextResponse.json(
          { error: "withdrawalLimit must be a positive number or null." },
          { status: 400 },
        );
      }
      const val = toOptionalMinor(withdrawalLimit);
      updates.withdrawalLimitMinor = val;
      createOverrides.withdrawalLimitMinor = val;
    }

    const user = await prisma.user.findUnique({
      where: { id },
      select: { id: true, role: true },
    });
    if (!user || user.role !== "driver") {
      return NextResponse.json(
        { error: "Driver user not found." },
        { status: 404 },
      );
    }

    const wallet = await prisma.wallet.upsert({
      where: { userId: id },
      create: {
        id: newEntityId(),
        userId: id,
        ...createOverrides,
      },
      update: updates,
    });

    return NextResponse.json({
      ok: true,
      data: {
        userId: wallet.userId,
        reserveAmount: fromOptionalMinor(wallet.reserveMinor),
        withdrawalLimit: fromOptionalMinor(wallet.withdrawalLimitMinor),
      },
    });
  } catch (err: unknown) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Failed to update driver wallet settings.",
      },
      { status: 500 },
    );
  }
}
