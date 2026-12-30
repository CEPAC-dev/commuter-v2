import { NextRequest, NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import {
  findDriverByUserId,
  findUserByEmailAndRole,
  findUserByPhoneAndRole,
} from "@/lib/repositories/user.repo";
import { createSession } from "@/lib/auth/session";
import { normalizeEgyptPhone } from "@/lib/auth/validation";
import {
  isPasswordInput,
  normalizeEmail,
  validateMutationRequest,
} from "@/lib/security/request";

export async function POST(req: NextRequest) {
  const invalidRequest = validateMutationRequest(req);
  if (invalidRequest) return invalidRequest;
  try {
    const { phone, password, role: rawRole } = await req.json();
    if (rawRole !== "driver" && rawRole !== "passenger")
      return NextResponse.json({ error: "Invalid role." }, { status: 400 });
    const role = rawRole;

    if (
      typeof phone !== "string" ||
      !phone.trim() ||
      !isPasswordInput(password)
    )
      return NextResponse.json(
        { error: "Phone and password are required." },
        { status: 400 },
      );

    const rawIdentifier = phone.normalize("NFKC").trim();
    const isEmail = rawIdentifier.includes("@");
    const identifier = isEmail
      ? normalizeEmail(rawIdentifier)
      : (normalizeEgyptPhone(rawIdentifier) ?? rawIdentifier);

    if (!identifier)
      return NextResponse.json(
        { error: "Invalid phone or password." },
        { status: 401 },
      );

    const user = isEmail
      ? await findUserByEmailAndRole(identifier, role)
      : await findUserByPhoneAndRole(identifier, role);

    if (!user) {
      return NextResponse.json(
        { error: "Invalid phone or password." },
        { status: 401 },
      );
    }

    const valid = await bcrypt.compare(password, user.passwordHash);
    if (!valid)
      return NextResponse.json(
        { error: "Invalid phone or password." },
        { status: 401 },
      );

    await createSession({
      userId: user.id,
      email: user.email ?? "",
      role,
    });

    if (user.resetPassword) {
      return NextResponse.json({ ok: true, role, mustChangePassword: true });
    }

    if (role !== "driver") return NextResponse.json({ ok: true, role });

    const driver = await findDriverByUserId(user.id);
    return NextResponse.json({
      ok: true,
      role,
      verificationStatus: driver?.verificationStatus ?? "incomplete",
    });
  } catch (err) {
    console.error("Login error:", err);
    return NextResponse.json(
      { error: "Login failed. Please try again." },
      { status: 500 },
    );
  }
}
