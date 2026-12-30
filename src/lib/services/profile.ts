import "server-only";
import { prisma } from "@/lib/db/prisma";
import { isValidEntityId } from "@/lib/db/ids";
import { mapDriverToDto } from "@/lib/mappers/dto";
import type { UserRole } from "@/lib/auth/session";
import type { SavedAddress } from "@/types/shared";
import { normalizeCarType, type CarType } from "@/lib/config/driver";
import {
  isRegionKey,
  normalizeRegion,
  type RegionCode,
} from "@/lib/config/regions";
import { capitalCityCode } from "@/lib/regions/cities";

interface ProfileUser {
  userNumber: number;
  name: string;
  email: string;
  phone: string;
  phoneVerifiedAt: string | null;
  hasSecurityQuestion: boolean;
  region: RegionCode | null;
  cityCode: string | null;
  savedAddresses: SavedAddress[];
  gender: "male" | "female" | null;
}

export interface PassengerProfile extends ProfileUser {
  role: "passenger" | "admin";
  profilePic: string | null;
}

export interface DriverProfile extends ProfileUser {
  role: "driver";
  profilePic: string | null;
  gender: "male" | "female";
  carType: CarType | "";
  carBrand: string;
  carModel: string;
  modelYear: number | null;
  vehicleColor: string;
  plateChar1: string;
  plateChar2: string;
  plateChar3: string;
  plateDigits: string;
  licenseExpiry: string;
  carCapacity?: number;
  verificationStatus: "incomplete" | "pending" | "verified";
  documents: Record<string, string | null>;
  profileSince: string;
}

export async function getProfile(
  userId: string,
  role: UserRole,
): Promise<PassengerProfile | DriverProfile | null> {
  if (!isValidEntityId(userId)) return null;

  const user = await prisma.user.findUnique({
    where: { id: userId },
    include: {
      savedAddresses: { orderBy: { sortOrder: "asc" } },
    },
  });
  if (!user) return null;

  const region = isRegionKey(user.defaultRegionCode)
    ? normalizeRegion(user.defaultRegionCode)
    : isRegionKey(user.region)
      ? normalizeRegion(user.region)
      : null;

  const profileUser: ProfileUser = {
    userNumber: user.userNumber,
    name: user.name,
    email: user.email ?? "",
    phone: user.phone ?? "",
    phoneVerifiedAt: user.phoneVerifiedAt
      ? user.phoneVerifiedAt.toISOString()
      : null,
    hasSecurityQuestion: Boolean(
      user.securityQuestionId && user.securityAnswerHash,
    ),
    region,
    cityCode: region ? user.defaultCityCode ?? capitalCityCode(region) : null,
    savedAddresses: user.savedAddresses.map((addr) => ({
      _id: addr.id,
      label: addr.label,
      address: addr.address,
      lat: addr.lat,
      lng: addr.lng,
    })),
    gender: user.gender ?? null,
  };

  if (role !== "driver") {
    return {
      ...profileUser,
      role,
      profilePic: user.profilePic ?? null,
    };
  }

  const driver = await prisma.driver.findUnique({ where: { userId } });
  if (!driver) return null;
  const driverDto = mapDriverToDto(driver);

  return {
    ...profileUser,
    role: "driver",
    profilePic: user.profilePic ?? null,
    gender: driver.gender,
    carType: normalizeCarType(driver.carType ?? undefined),
    carBrand: driver.carBrand ?? "",
    carModel: driver.carModel ?? "",
    modelYear: driver.modelYear ?? null,
    vehicleColor: driver.vehicleColor ?? "",
    plateChar1: driver.plateChar1 ?? "",
    plateChar2: driver.plateChar2 ?? "",
    plateChar3: driver.plateChar3 ?? "",
    plateDigits: driver.plateDigits ?? "",
    licenseExpiry: driver.licenseExpiry ?? "",
    carCapacity: driver.carCapacity ?? undefined,
    verificationStatus: driver.verificationStatus,
    documents: driverDto.documents,
    profileSince: driver.createdAt.toISOString(),
  };
}
