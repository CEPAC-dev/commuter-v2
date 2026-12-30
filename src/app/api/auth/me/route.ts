import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db/prisma";
import { isValidEntityId } from "@/lib/db/ids";
import {
  buildDriverPrismaUpdate,
  findDriverByUserId,
  mapDriverToDto,
  type DriverUpdatePatch,
} from "@/lib/repositories/user.repo";
import { getSession } from "@/lib/auth/session";
import { carTypeToCapacity, normalizeCarType } from "@/lib/config/driver";
import {
  isRegionCode,
  isRegionKey,
  normalizeRegion,
} from "@/lib/config/regions";
import {
  capitalCityCode,
  isOperatingCityInRegion,
} from "@/lib/regions/cities";
import { getProfile } from "@/lib/services/profile";
import {
  normalizePlainText,
  validateMutationRequest,
} from "@/lib/security/request";
import { notifyAdminsDriverUpdate } from "@/lib/services/driverNotification";
import { normalizeCarColor } from "@/lib/carColors";
import type { Prisma } from "@prisma/client";

export async function GET() {
  const session = await getSession();
  if (!session)
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const profile = await getProfile(session.userId, session.role);
  if (!profile)
    return NextResponse.json({ error: "Not found." }, { status: 404 });

  return NextResponse.json({ data: profile });
}

export async function PATCH(req: NextRequest) {
  const invalidRequest = validateMutationRequest(req);
  if (invalidRequest) return invalidRequest;

  const session = await getSession();
  if (!session || !isValidEntityId(session.userId))
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  try {
    const body = await req.json();
    const {
      name,
      phone,
      profilePic,
      region,
      regionCode,
      cityCode,
      gender: passengerGender,
    } = body;
    const safeName = normalizePlainText(name, { maxLength: 100 });
    if (!safeName)
      return NextResponse.json({ error: "Name is required." }, { status: 400 });

    const currentUser = await prisma.user.findUnique({
      where: { id: session.userId },
      select: {
        id: true,
        phone: true,
        defaultRegionCode: true,
        region: true,
        defaultCityCode: true,
      },
    });
    if (!currentUser)
      return NextResponse.json({ error: "User not found." }, { status: 404 });

    const userUpdate: Prisma.UserUpdateInput = { name: safeName };
    if (passengerGender !== undefined) {
      if (passengerGender !== "male" && passengerGender !== "female") {
        return NextResponse.json({ error: "Invalid gender." }, { status: 400 });
      }
      userUpdate.gender = passengerGender;
    }
    if (region !== undefined) {
      if (!isRegionKey(region)) {
        return NextResponse.json({ error: "Invalid region." }, { status: 400 });
      }
      userUpdate.region = normalizeRegion(region);
    }
    if (
      regionCode !== undefined ||
      cityCode !== undefined ||
      region !== undefined
    ) {
      const selectedRegion =
        regionCode !== undefined
          ? isRegionCode(regionCode)
            ? regionCode
            : null
          : region !== undefined && isRegionKey(region)
            ? normalizeRegion(region)
            : isRegionKey(currentUser.defaultRegionCode)
              ? normalizeRegion(currentUser.defaultRegionCode)
              : currentUser.region && isRegionKey(currentUser.region)
                ? normalizeRegion(currentUser.region)
                : null;
      if (!selectedRegion) {
        return NextResponse.json(
          { error: "Choose a valid Region." },
          { status: 400 },
        );
      }
      const selectedCity =
        typeof cityCode === "string" && cityCode.trim()
          ? cityCode.trim().toLowerCase()
          : isRegionKey(currentUser.defaultRegionCode) &&
              selectedRegion === normalizeRegion(currentUser.defaultRegionCode)
            ? (currentUser.defaultCityCode ?? capitalCityCode(selectedRegion))
            : capitalCityCode(selectedRegion);
      if (!(await isOperatingCityInRegion(selectedRegion, selectedCity))) {
        return NextResponse.json(
          { error: "Choose an active City/State within the selected Region." },
          { status: 400 },
        );
      }
      userUpdate.defaultRegionCode = selectedRegion;
      userUpdate.defaultCityCode = selectedCity;
      userUpdate.region = selectedRegion;
    }
    if (phone !== undefined) {
      const trimmed = typeof phone === "string" ? phone.trim() : "";
      if (trimmed && !/^\+20\d{10}$/.test(trimmed)) {
        return NextResponse.json(
          { error: "Phone must be +20 followed by 10 digits." },
          { status: 400 },
        );
      }
      if (trimmed) {
        userUpdate.phone = trimmed;
        if (currentUser.phone !== trimmed) {
          userUpdate.phoneVerifiedAt = null;
        }
      }
    }
    if (
      typeof profilePic === "string" &&
      /^\/(?:api\/upload\/[A-Za-z0-9-]+|assets\/uploads\/[A-Za-z0-9/_-]+)\.[A-Za-z0-9]+$/.test(
        profilePic,
      ) &&
      profilePic.length <= 300
    ) {
      userUpdate.profilePic = profilePic;
    }

    const updatedUser = await prisma.user.update({
      where: { id: session.userId },
      data: userUpdate,
      select: {
        id: true,
        name: true,
        email: true,
        phone: true,
        role: true,
        profilePic: true,
        region: true,
        defaultRegionCode: true,
        defaultCityCode: true,
      },
    });

    const userPayload = {
      _id: updatedUser.id,
      name: updatedUser.name,
      email: updatedUser.email,
      phone: updatedUser.phone,
      role: updatedUser.role,
      profilePic: updatedUser.profilePic,
      region: updatedUser.region,
      defaultRegionCode: updatedUser.defaultRegionCode,
      defaultCityCode: updatedUser.defaultCityCode,
    };

    if (session.role !== "driver") return NextResponse.json(userPayload);

    const {
      gender,
      carType,
      carBrand,
      carModel,
      modelYear,
      vehicleColor,
      plateChar1,
      plateChar2,
      plateChar3,
      plateDigits,
      licenseExpiry,
      documents,
    } = body;

    const patch: DriverUpdatePatch = {};
    if (gender === "male" || gender === "female") patch.gender = gender;
    const normalizedCarType = normalizeCarType(carType);
    if (normalizedCarType) {
      patch.carType = normalizedCarType;
      patch.carCapacity = carTypeToCapacity(normalizedCarType);
    }
    const safeCarBrand = normalizePlainText(carBrand, {
      maxLength: 60,
      allowEmpty: true,
    });
    const safeCarModel = normalizePlainText(carModel, {
      maxLength: 60,
      allowEmpty: true,
    });
    const safeVehicleColor = normalizeCarColor(vehicleColor);
    if (carBrand !== undefined && safeCarBrand === null)
      return NextResponse.json(
        { error: "Invalid car brand." },
        { status: 400 },
      );
    if (carModel !== undefined && safeCarModel === null)
      return NextResponse.json(
        { error: "Invalid car model." },
        { status: 400 },
      );
    if (vehicleColor !== undefined && safeVehicleColor === null)
      return NextResponse.json(
        { error: "Invalid vehicle color." },
        { status: 400 },
      );
    if (safeCarBrand) patch.carBrand = safeCarBrand;
    if (safeCarModel) patch.carModel = safeCarModel;
    if (Number.isInteger(Number(modelYear)) && Number(modelYear) > 0)
      patch.modelYear = Number(modelYear);
    if (safeVehicleColor) patch.vehicleColor = safeVehicleColor;
    if (typeof plateChar1 === "string" && /^[\u0600-\u06FF]$/.test(plateChar1))
      patch.plateChar1 = plateChar1;
    if (typeof plateChar2 === "string" && /^[\u0600-\u06FF]$/.test(plateChar2))
      patch.plateChar2 = plateChar2;
    if (typeof plateChar3 === "string") {
      if (/^[\u0600-\u06FF]$/.test(plateChar3)) {
        patch.plateChar3 = plateChar3;
      } else if (plateChar3 === "") {
        patch.plateChar3 = "";
      }
    }
    if (typeof plateDigits === "string" && /^\d{3,4}$/.test(plateDigits))
      patch.plateDigits = plateDigits;
    if (licenseExpiry?.trim()) patch.licenseExpiry = licenseExpiry.trim();

    const ALLOWED_DOC_KEYS = [
      "nationalIdFront",
      "nationalIdBack",
      "drivingLicense",
      "carLicenseFront",
      "carLicenseBack",
      "criminalRecord",
      "profilePic",
      "carImage",
    ] as const;

    if (documents && typeof documents === "object") {
      const docPatch: NonNullable<DriverUpdatePatch["documents"]> = {};
      for (const key of ALLOWED_DOC_KEYS) {
        if (typeof documents[key] === "string" && documents[key]) {
          docPatch[key] = documents[key];
        }
      }
      if (Object.keys(docPatch).length > 0) {
        patch.documents = docPatch;
      }
    }

    const hasVerificationChanges = Boolean(
      patch.carType ||
        patch.carBrand ||
        patch.carModel ||
        patch.modelYear ||
        patch.vehicleColor ||
        patch.plateChar1 ||
        patch.plateChar2 ||
        patch.plateChar3 !== undefined ||
        patch.plateDigits ||
        patch.licenseExpiry ||
        patch.documents,
    );

    const currentDriver = await findDriverByUserId(session.userId);
    if (
      hasVerificationChanges &&
      currentDriver &&
      (currentDriver.verificationStatus === "verified" ||
        currentDriver.verificationStatus === "pending")
    ) {
      patch.verificationStatus = "pending";
    }

    const prismaPatch = buildDriverPrismaUpdate(patch);
    const driverRow =
      Object.keys(prismaPatch).length > 0 && currentDriver
        ? await prisma.driver.update({
            where: { userId: session.userId },
            data: prismaPatch,
          })
        : currentDriver;

    if (
      hasVerificationChanges &&
      currentDriver?.verificationStatus === "verified" &&
      patch.verificationStatus === "pending" &&
      driverRow
    ) {
      await notifyAdminsDriverUpdate(driverRow.id, safeName, false);
    }

    return NextResponse.json({
      ...userPayload,
      driver: driverRow ? mapDriverToDto(driverRow) : null,
    });
  } catch {
    return NextResponse.json({ error: "Update failed." }, { status: 500 });
  }
}
