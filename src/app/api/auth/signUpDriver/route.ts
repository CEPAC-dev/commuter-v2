import { NextRequest, NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import {
  createDriverWithAccount,
  findUserByEmailAndRole,
  findUserByPhoneAndRole,
} from "@/lib/repositories/user.repo";
import { createSession } from "@/lib/auth/session";
import { applyReferralOnSignup, generateReferralCode } from "@/lib/referral";
import {
  isStrongPassword,
  normalizeEgyptPhone,
  PASSWORD_RULES_MESSAGE,
  PHONE_RULES_MESSAGE,
} from "@/lib/auth/validation";
import {
  isSafePassword,
  normalizeEmail,
  normalizePlainText,
  validateMutationRequest,
} from "@/lib/security/request";
import {
  getActiveVerificationMethod,
  hashSecurityAnswer,
  isPlausibleSecurityAnswer,
} from "@/lib/auth/securityQuestion";
import { isValidSecurityQuestionId } from "@/lib/config/verification";
import {
  DEFAULT_REGION,
  isRegionCode,
  type RegionCode,
} from "@/lib/config/regions";
import { createWelcomeNotification } from "@/lib/notifications/welcomeNotification";
import { normalizeCarColor } from "@/lib/carColors";
import { isOperatingCityInRegion } from "@/lib/regions/cities";

export async function POST(req: NextRequest) {
  const invalidRequest = validateMutationRequest(req);
  if (invalidRequest) return invalidRequest;
  try {
    const {
      name,
      phone,
      password,
      email,
      gender,
      vehicleColor,
      referralCodeUsed,
      securityQuestionId,
      securityAnswer,
      regionCode,
      cityCode,
    } = await req.json();
    const safeName = normalizePlainText(name, { maxLength: 100 });
    const safeVehicleColor = normalizeCarColor(vehicleColor);

    if (
      !safeName ||
      !safeVehicleColor ||
      typeof phone !== "string" ||
      !phone.trim() ||
      !password
    )
      return NextResponse.json(
        { error: "Name, phone, password and vehicle color are required." },
        { status: 400 },
      );
    if (!isSafePassword(password) || !isStrongPassword(password))
      return NextResponse.json(
        { error: PASSWORD_RULES_MESSAGE },
        { status: 400 },
      );
    const normalizedPhone = normalizeEgyptPhone(phone);
    if (!normalizedPhone)
      return NextResponse.json({ error: PHONE_RULES_MESSAGE }, { status: 400 });
    if (email !== undefined && typeof email !== "string")
      return NextResponse.json(
        { error: "Invalid email address." },
        { status: 400 },
      );
    const normalizedEmail = email?.trim() ? normalizeEmail(email) : undefined;
    if (email?.trim() && !normalizedEmail)
      return NextResponse.json(
        { error: "Invalid email address." },
        { status: 400 },
      );
    if (gender !== "male" && gender !== "female")
      return NextResponse.json(
        { error: "Gender is required." },
        { status: 400 },
      );
    const selectedRegion: RegionCode = isRegionCode(regionCode)
      ? regionCode
      : DEFAULT_REGION;
    if (!(await isOperatingCityInRegion(selectedRegion, cityCode))) {
      return NextResponse.json(
        { error: "Choose an active City/State within the selected Region." },
        { status: 400 },
      );
    }

    const verificationMethod = await getActiveVerificationMethod();
    let securityAnswerHash: string | null = null;
    let normalizedQuestionId: string | null = null;
    if (verificationMethod === "security_question") {
      if (!isValidSecurityQuestionId(securityQuestionId)) {
        return NextResponse.json(
          { error: "Choose a valid security question." },
          { status: 400 },
        );
      }
      if (!isPlausibleSecurityAnswer(securityAnswer)) {
        return NextResponse.json(
          { error: "Enter a security answer (2–120 characters)." },
          { status: 400 },
        );
      }
      normalizedQuestionId = securityQuestionId;
      securityAnswerHash = await hashSecurityAnswer(securityAnswer);
    }

    const existing = await findUserByPhoneAndRole(normalizedPhone, "driver");
    if (existing)
      return NextResponse.json(
        { error: "A driver account with this phone number already exists." },
        { status: 409 },
      );

    if (normalizedEmail) {
      const existingEmail = await findUserByEmailAndRole(
        normalizedEmail,
        "driver",
      );
      if (existingEmail)
        return NextResponse.json(
          { error: "A driver account with this email already exists." },
          { status: 409 },
        );
    }

    const passwordHash = await bcrypt.hash(password, 12);
    const referralCode = await generateReferralCode();

    const { user } = await createDriverWithAccount({
      user: {
        name: safeName,
        phone: normalizedPhone,
        passwordHash,
        email: normalizedEmail ?? null,
        role: "driver",
        region: selectedRegion,
        defaultRegionCode: selectedRegion,
        defaultCityCode: String(cityCode).trim().toLowerCase(),
        allowedRegionCodes: [selectedRegion],
        referralCode,
        gender,
        securityQuestionId: normalizedQuestionId,
        securityAnswerHash,
      },
      vehicleColor: safeVehicleColor,
    });

    await createWelcomeNotification(user.id);

    let referralWarning: string | undefined;
    const safeReferralCode = normalizePlainText(referralCodeUsed, {
      maxLength: 32,
      allowEmpty: true,
    });
    if (safeReferralCode) {
      const referralResult = await applyReferralOnSignup(
        safeReferralCode.toUpperCase(),
        user.id,
      );
      if (!referralResult.success) referralWarning = referralResult.message;
    }

    await createSession({
      userId: user.id,
      email: user.email ?? "",
      role: "driver",
    });

    return NextResponse.json(
      {
        ok: true,
        role: "driver",
        verificationStatus: "incomplete",
        ...(referralWarning ? { referralWarning } : {}),
      },
      { status: 201 },
    );
  } catch (err) {
    console.error("Driver registration failed:", err);
    return NextResponse.json(
      { error: "Driver registration failed. Please try again." },
      { status: 500 },
    );
  }
}
