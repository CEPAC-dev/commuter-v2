import { NextRequest, NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";
import { isValidEntityId } from "@/lib/db/ids";
import { createSession, getSession } from "@/lib/auth/session";
import {
  normalizeEgyptPhone,
  PHONE_RULES_MESSAGE,
} from "@/lib/auth/validation";
import {
  isPasswordInput,
  normalizeEmail,
  normalizePlainText,
  validateMutationRequest,
} from "@/lib/security/request";

export async function GET() {
  const session = await getSession();
  if (!session || session.role !== "admin" || !isValidEntityId(session.userId))
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const admin = await prisma.user.findFirst({
    where: { id: session.userId, role: "admin" },
    select: { id: true, name: true, email: true, phone: true, profilePic: true },
  });
  if (!admin)
    return NextResponse.json(
      { error: "Admin account not found." },
      { status: 404 },
    );

  return NextResponse.json({
    data: {
      _id: admin.id,
      name: admin.name,
      email: admin.email,
      phone: admin.phone,
      profilePic: admin.profilePic,
    },
  });
}

export async function PATCH(req: NextRequest) {
  const invalidRequest = validateMutationRequest(req);
  if (invalidRequest) return invalidRequest;

  const session = await getSession();
  if (!session || session.role !== "admin" || !isValidEntityId(session.userId))
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  try {
    const body = await req.json();
    const name = normalizePlainText(body.name, { maxLength: 100 });
    const phone = normalizeEgyptPhone(body.phone);
    if (typeof body.email !== "string")
      return NextResponse.json(
        { error: "Enter a valid email address." },
        { status: 400 },
      );
    const emailInput = body.email.trim();
    const email = emailInput ? normalizeEmail(emailInput) : null;

    if (!name)
      return NextResponse.json({ error: "Name is required." }, { status: 400 });
    if (!phone)
      return NextResponse.json({ error: PHONE_RULES_MESSAGE }, { status: 400 });
    if (emailInput && !email)
      return NextResponse.json(
        { error: "Enter a valid email address." },
        { status: 400 },
      );

    const currentAdmin = await prisma.user.findFirst({
      where: { id: session.userId, role: "admin" },
      select: { passwordHash: true, email: true, phone: true },
    });
    if (!currentAdmin?.passwordHash)
      return NextResponse.json(
        { error: "Admin account not found." },
        { status: 404 },
      );

    const contactChanged =
      currentAdmin.phone !== phone ||
      (currentAdmin.email ?? "") !== (email ?? "");
    if (contactChanged) {
      if (!isPasswordInput(body.currentPassword))
        return NextResponse.json(
          {
            error:
              "Enter your current password to change your contact details.",
          },
          { status: 400 },
        );
      const validPassword = await bcrypt.compare(
        body.currentPassword,
        currentAdmin.passwordHash,
      );
      if (!validPassword)
        return NextResponse.json(
          { error: "Current password is incorrect." },
          { status: 403 },
        );
    }

    const updatedAdmin = await prisma.user.update({
      where: { id: session.userId },
      data: {
        name,
        phone,
        email: email ?? null,
        ...(currentAdmin.phone !== phone ? { phoneVerifiedAt: null } : {}),
      },
      select: { id: true, name: true, email: true, phone: true, profilePic: true },
    });

    if ((currentAdmin.email ?? "") !== (email ?? "")) {
      await createSession({
        userId: session.userId,
        email: updatedAdmin.email ?? "",
        role: "admin",
      });
    }

    return NextResponse.json({
      data: {
        _id: updatedAdmin.id,
        name: updatedAdmin.name,
        email: updatedAdmin.email,
        phone: updatedAdmin.phone,
        profilePic: updatedAdmin.profilePic,
      },
    });
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      return NextResponse.json(
        {
          error: "That email or phone number is already used by another admin.",
        },
        { status: 409 },
      );
    }
    console.error("Admin profile update error:", error);
    return NextResponse.json(
      { error: "Failed to update admin profile." },
      { status: 500 },
    );
  }
}
