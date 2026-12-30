import "server-only";
import bcrypt from "bcryptjs";
import { prisma } from "@/lib/db/prisma";
import {
  DEFAULT_VERIFICATION_METHOD,
  isVerificationMethod,
  type VerificationMethod,
} from "@/lib/config/verification";

export async function getActiveVerificationMethod(): Promise<VerificationMethod> {
  const settings = await prisma.adminSettings.findFirst({
    select: { verificationMethod: true },
  });
  const v = settings?.verificationMethod;
  return isVerificationMethod(v) ? v : DEFAULT_VERIFICATION_METHOD;
}

function normalizeAnswer(raw: string) {
  return raw.normalize("NFKC").trim().toLowerCase().replace(/\s+/g, " ");
}

export function isPlausibleSecurityAnswer(raw: unknown): raw is string {
  if (typeof raw !== "string") return false;
  const n = normalizeAnswer(raw);
  return n.length >= 2 && n.length <= 120;
}

export async function hashSecurityAnswer(answer: string) {
  return bcrypt.hash(normalizeAnswer(answer), 12);
}

export async function verifySecurityAnswer(answer: string, hash: string) {
  if (!hash) return false;
  return bcrypt.compare(normalizeAnswer(answer), hash);
}
