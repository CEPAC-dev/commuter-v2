import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { prisma } from "@/lib/db/prisma";
import { isValidEntityId } from "@/lib/db/ids";
import { mapPaymentToDto } from "@/lib/repositories/ledger.repo";

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getSession();
  if (!session)
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await params;
  if (!id || !isValidEntityId(id))
    return NextResponse.json({ error: "Invalid id" }, { status: 400 });

  const paymentRow = await prisma.payment.findFirst({
    where: {
      id,
      userId: session.userId,
    },
    include: {
      timeline: { orderBy: { idx: "asc" } },
    },
  });

  if (!paymentRow)
    return NextResponse.json({ error: "Not found" }, { status: 404 });

  const payment = mapPaymentToDto(paymentRow);

  return NextResponse.json({
    id: payment.id,
    bookingId: payment.bookingId,
    totalEgp: payment.totalEgp,
    walletAmountEgp: payment.walletAmountEgp,
    gatewayAmountEgp: payment.gatewayAmountEgp,
    walletStatus: payment.walletStatus,
    gatewayStatus: payment.gatewayStatus,
    overallStatus: payment.overallStatus,
    paidAt: payment.paidAt,
    timeline: payment.timeline ?? [],
  });
}
