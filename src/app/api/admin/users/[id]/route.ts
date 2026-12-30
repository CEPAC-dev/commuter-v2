import { NextRequest, NextResponse } from "next/server";
import { adminAuth } from "@/lib/middleware/adminAuth";
import { prisma, withTx } from "@/lib/db/prisma";
import { isValidEntityId } from "@/lib/db/ids";
import { mapUserToDto } from "@/lib/mappers/dto";
import { validateMutationRequest } from "@/lib/security/request";
import { isRegionCode, type RegionCode } from "@/lib/config/regions";
import type { Prisma } from "@prisma/client";

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await adminAuth();
  if (!auth.authorized) return auth.response;

  const { id } = await params;
  if (!isValidEntityId(id))
    return NextResponse.json({ error: "Invalid user id" }, { status: 400 });

  const user = await prisma.user.findUnique({
    where: { id },
    select: {
      id: true,
      userNumber: true,
      name: true,
      phone: true,
      profilePic: true,
    },
  });
  if (!user) {
    return NextResponse.json({ error: "User not found" }, { status: 404 });
  }

  return NextResponse.json({
    data: {
      _id: user.id,
      userNumber: user.userNumber,
      name: user.name,
      phone: user.phone,
      profilePic: user.profilePic,
    },
  });
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const invalidRequest = validateMutationRequest(req);
  if (invalidRequest) return invalidRequest;

  const auth = await adminAuth();
  if (!auth.authorized) return auth.response;

  try {
    const { id } = await params;
    if (!isValidEntityId(id))
      return NextResponse.json({ error: "Invalid user id" }, { status: 400 });
    const body = await req.json();

    if (
      body &&
      typeof body === "object" &&
      Object.prototype.hasOwnProperty.call(body, "verificationStatus")
    ) {
      return NextResponse.json(
        {
          error: "Driver verification must be changed from /admin/drivers.",
          errorAr:
            "يجب تغيير حالة التحقق من السائق من خلال صفحة /admin/drivers.",
        },
        { status: 400 },
      );
    }

    if (
      body &&
      typeof body === "object" &&
      Object.prototype.hasOwnProperty.call(body, "role")
    ) {
      return NextResponse.json(
        {
          error: "Role changes are not allowed from the admin panel.",
          errorAr: "لا يُسمح بتغيير دور المستخدم من لوحة الإدارة.",
        },
        { status: 400 },
      );
    }

    const currentUser = await prisma.user.findUnique({
      where: { id },
      select: { id: true, defaultRegionCode: true },
    });
    if (!currentUser) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }

    const updates: Prisma.UserUpdateInput = {};

    if (body.defaultRegionCode !== undefined) {
      if (!isRegionCode(body.defaultRegionCode)) {
        return NextResponse.json(
          { error: "Invalid default region" },
          { status: 400 },
        );
      }
      updates.defaultRegionCode = body.defaultRegionCode;
    }

    if (body.allowedRegionCodes !== undefined) {
      if (
        !Array.isArray(body.allowedRegionCodes) ||
        !body.allowedRegionCodes.every(isRegionCode)
      ) {
        return NextResponse.json(
          { error: "Invalid allowed regions" },
          { status: 400 },
        );
      }
      const allowedRegionCodes = Array.from(
        new Set<RegionCode>(body.allowedRegionCodes),
      );
      const requestedDefault =
        body.defaultRegionCode ?? currentUser.defaultRegionCode ?? "EGY";
      if (
        !isRegionCode(requestedDefault) ||
        !allowedRegionCodes.includes(requestedDefault)
      ) {
        return NextResponse.json(
          { error: "Allowed regions must include the default region" },
          { status: 400 },
        );
      }
      updates.allowedRegionCodes = allowedRegionCodes;
    }

    const updated = await prisma.user.update({
      where: { id },
      data: updates,
      include: { savedAddresses: { orderBy: { sortOrder: "asc" } } },
    });

    return NextResponse.json({ data: mapUserToDto(updated) });
  } catch (error: unknown) {
    return NextResponse.json(
      {
        error: error instanceof Error ? error.message : "Unable to update user",
      },
      { status: 500 },
    );
  }
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const invalidRequest = validateMutationRequest(req);
  if (invalidRequest) return invalidRequest;

  const auth = await adminAuth();
  if (!auth.authorized) return auth.response;

  const expectedAdminPassword = process.env.ADMIN_PASSWORD?.trim();
  if (!expectedAdminPassword) {
    return NextResponse.json(
      { error: "ADMIN_PASSWORD is not configured on the server." },
      { status: 500 },
    );
  }
  if (req.headers.get("x-admin-password")?.trim() !== expectedAdminPassword) {
    return NextResponse.json(
      { error: "Invalid admin password." },
      { status: 401 },
    );
  }

  const { id } = await params;
  if (!isValidEntityId(id)) {
    return NextResponse.json({ error: "Invalid user id" }, { status: 400 });
  }

  try {
    const user = await prisma.user.findUnique({
      where: { id },
      select: { id: true, role: true },
    });
    if (!user)
      return NextResponse.json({ error: "User not found" }, { status: 404 });

    if (user.role === "admin" && id === auth.userId) {
      return NextResponse.json(
        { error: "You cannot delete your own admin account." },
        { status: 400 },
      );
    }

    if (user.role === "driver") {
      const wallet = await prisma.wallet.findUnique({
        where: { userId: id },
        select: { balanceMinor: true },
      });
      if ((wallet?.balanceMinor ?? BigInt(0)) > BigInt(0)) {
        return NextResponse.json(
          {
            error:
              "Cannot delete this user because the driver still has balance in their wallet.",
          },
          { status: 409 },
        );
      }

      const attachedRide = await prisma.ride.findFirst({
        where: { driverId: id },
        select: { id: true },
      });
      if (attachedRide) {
        return NextResponse.json(
          {
            error:
              "Cannot delete this user because the driver is attached to one or more rides.",
          },
          { status: 409 },
        );
      }
    }

    await withTx(async (tx) => {
      await tx.availability.deleteMany({ where: { driverId: id } });
      await tx.driver.deleteMany({ where: { userId: id } });
      await tx.wallet.deleteMany({ where: { userId: id } });
      await tx.user.delete({ where: { id } });
    });

    return NextResponse.json({ ok: true });
  } catch (error: unknown) {
    return NextResponse.json(
      {
        error: error instanceof Error ? error.message : "Unable to delete user",
      },
      { status: 500 },
    );
  }
}
