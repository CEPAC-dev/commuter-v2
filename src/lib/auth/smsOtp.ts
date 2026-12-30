import "server-only";
import { createHmac, randomInt, timingSafeEqual } from "crypto";
import { prisma } from "@/lib/db/prisma";
import { newEntityId } from "@/lib/db/ids";

export type SmsOtpPurpose =
  | "phone_verification"
  | "password_change"
  | "password_reset";

type OtpTarget = {
  purpose: SmsOtpPurpose;
  userId?: string;
  phone: string;
  role?: "passenger" | "driver" | "admin";
};

const OTP_TTL_MS = 10 * 60 * 1000;
const MAX_ATTEMPTS = 5;

function otpSecret() {
  const secret = process.env.OTP_SECRET || process.env.JWT_SECRET;
  if (!secret) throw new Error("OTP_SECRET or JWT_SECRET is not set");
  return secret;
}

function hashOtp(code: string) {
  return createHmac("sha256", otpSecret()).update(code).digest("hex");
}

function targetWhere(target: OtpTarget) {
  return {
    purpose: target.purpose,
    phone: target.phone,
    ...(target.userId ? { userId: target.userId } : {}),
    ...(target.role ? { role: target.role } : {}),
  };
}

export async function createSmsOtp(target: OtpTarget) {
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  const where = targetWhere(target);
  const expiresAt = new Date(Date.now() + OTP_TTL_MS);

  await prisma.$transaction([
    prisma.smsOtp.deleteMany({ where }),
    prisma.smsOtp.create({
      data: {
        id: newEntityId(),
        purpose: target.purpose,
        phone: target.phone,
        userId: target.userId ?? null,
        role: target.role ?? null,
        codeHash: hashOtp(code),
        attempts: 0,
        expiresAt,
      },
    }),
  ]);
  return code;
}

export async function deleteSmsOtp(target: OtpTarget) {
  await prisma.smsOtp.deleteMany({ where: targetWhere(target) });
}

export async function consumeSmsOtp(target: OtpTarget, code: unknown) {
  if (typeof code !== "string" || !/^\d{6}$/.test(code)) return false;

  const record = await prisma.smsOtp.findFirst({
    where: {
      ...targetWhere(target),
      expiresAt: { gt: new Date() },
    },
    orderBy: { createdAt: "desc" },
  });
  if (!record) return false;
  if (record.attempts >= MAX_ATTEMPTS) {
    await prisma.smsOtp.deleteMany({ where: { id: record.id } });
    return false;
  }

  const expected = Buffer.from(record.codeHash, "hex");
  const actual = Buffer.from(hashOtp(code), "hex");
  const matches =
    expected.length === actual.length && timingSafeEqual(expected, actual);
  if (!matches) {
    await prisma.smsOtp.updateMany({
      where: { id: record.id },
      data: { attempts: { increment: 1 } },
    });
    return false;
  }

  const consumed = await prisma.smsOtp.deleteMany({
    where: {
      id: record.id,
      codeHash: record.codeHash,
      expiresAt: { gt: new Date() },
    },
  });
  return consumed.count === 1;
}
