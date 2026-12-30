import { NextRequest, NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { prisma } from "@/lib/db/prisma";
import { isValidEntityId } from "@/lib/db/ids";
import { getSession } from "@/lib/auth/session";
import { validateMutationRequest } from "@/lib/security/request";
import {
  PASSWORD_RULES_MESSAGE,
  isStrongPassword,
} from "@/lib/auth/validation";
import { consumeSmsOtp } from "@/lib/auth/smsOtp";
import {
  getActiveVerificationMethod,
  isPlausibleSecurityAnswer,
  verifySecurityAnswer,
} from "@/lib/auth/securityQuestion";
import { isValidSecurityQuestionId } from "@/lib/config/verification";

export async function POST(req: NextRequest) {
  const invalidRequest = validateMutationRequest(req);
  if (invalidRequest) return invalidRequest;

  const session = await getSession();
  if (!session || !isValidEntityId(session.userId))
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  try {
    const {
      newPassword,
      confirmPassword,
      otp,
      securityAnswer,
      securityQuestionId,
      forceReset,
    } = await req.json();

    if (typeof newPassword !== "string" || typeof confirmPassword !== "string")
      return NextResponse.json(
        { error: PASSWORD_RULES_MESSAGE },
        { status: 400 },
      );

    if (!isStrongPassword(newPassword))
      return NextResponse.json(
        { error: PASSWORD_RULES_MESSAGE },
        { status: 400 },
      );

    if (newPassword !== confirmPassword)
      return NextResponse.json(
        { error: "New passwords do not match." },
        { status: 400 },
      );

    const user = await prisma.user.findUnique({
      where: { id: session.userId },
      select: {
        id: true,
        phone: true,
        role: true,
        securityQuestionId: true,
        securityAnswerHash: true,
        resetPassword: true,
      },
    });
    if (!user)
      return NextResponse.json({ error: "User not found." }, { status: 404 });

    if (forceReset === true && user.resetPassword === true) {
      const method = await getActiveVerificationMethod();
      let nextQuestionId: string | undefined;
      let nextAnswerHash: string | undefined;

      if (method === "security_question") {
        if (!isValidSecurityQuestionId(securityQuestionId)) {
          return NextResponse.json(
            { error: "Choose a valid security question." },
            { status: 400 },
          );
        }
        if (!isPlausibleSecurityAnswer(securityAnswer)) {
          return NextResponse.json(
            { error: "Enter the answer to your security question." },
            { status: 400 },
          );
        }
        nextQuestionId = securityQuestionId;
        nextAnswerHash = await bcrypt.hash(securityAnswer.trim(), 12);
      } else {
        const validOtp = await consumeSmsOtp(
          {
            purpose: "password_change",
            userId: session.userId,
            phone: user.phone,
            role: user.role,
          },
          otp,
        );
        if (!validOtp) {
          return NextResponse.json(
            { error: "Invalid or expired verification code." },
            { status: 400 },
          );
        }
      }

      const passwordHash = await bcrypt.hash(newPassword, 12);
      await prisma.user.update({
        where: { id: user.id },
        data: {
          passwordHash,
          resetPassword: false,
          ...(nextQuestionId !== undefined
            ? { securityQuestionId: nextQuestionId }
            : {}),
          ...(nextAnswerHash !== undefined
            ? { securityAnswerHash: nextAnswerHash }
            : {}),
        },
      });
      return NextResponse.json({ ok: true });
    }

    const method = await getActiveVerificationMethod();
    if (method === "security_question") {
      if (!user.securityAnswerHash || !user.securityQuestionId) {
        return NextResponse.json(
          {
            error:
              "Set a security question in your profile before changing your password.",
          },
          { status: 409 },
        );
      }
      if (!isPlausibleSecurityAnswer(securityAnswer)) {
        return NextResponse.json(
          { error: "Enter the answer to your security question." },
          { status: 400 },
        );
      }
      const ok = await verifySecurityAnswer(
        securityAnswer,
        user.securityAnswerHash,
      );
      if (!ok) {
        return NextResponse.json(
          { error: "The security answer is incorrect." },
          { status: 400 },
        );
      }
    } else {
      const validOtp = await consumeSmsOtp(
        {
          purpose: "password_change",
          userId: session.userId,
          phone: user.phone,
          role: user.role === "driver" ? "driver" : "passenger",
        },
        otp,
      );
      if (!validOtp)
        return NextResponse.json(
          { error: "Invalid or expired verification code." },
          { status: 400 },
        );
    }

    const passwordHash = await bcrypt.hash(newPassword, 12);
    await prisma.user.update({
      where: { id: user.id },
      data: { passwordHash },
    });

    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json(
      { error: "Failed to change password." },
      { status: 500 },
    );
  }
}
