import "server-only";
import { connectDB } from "@/lib/db/mongoose";
import type { UserRole } from "@/lib/auth/session";
import { Driver } from "@/models/Driver";
import { User } from "@/models/User";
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

function serializeAddresses(addresses: SavedAddress[] = []): SavedAddress[] {
  return addresses.map((address) => ({ ...address, _id: String(address._id) }));
}

export async function getProfile(
  userId: string,
  role: UserRole,
): Promise<PassengerProfile | DriverProfile | null> {
  await connectDB();

  const user = await User.findById(userId)
    .select(
      "userNumber name email phone phoneVerifiedAt securityQuestionId +securityAnswerHash profilePic region defaultRegionCode defaultCityCode gender savedAddresses",
    )
    .lean<{
      userNumber: number;
      name: string;
      email: string;
      phone?: string;
      phoneVerifiedAt?: Date | string | null;
      securityQuestionId?: string | null;
      securityAnswerHash?: string | null;
      profilePic?: string | null;
      region?: string;
      defaultRegionCode?: string | null;
      defaultCityCode?: string | null;
      savedAddresses?: SavedAddress[];
      gender?: "male" | "female" | null;
    }>();
  if (!user) return null;

  const region = isRegionKey(user.defaultRegionCode)
    ? normalizeRegion(user.defaultRegionCode)
    : isRegionKey(user.region)
      ? normalizeRegion(user.region)
      : null;
  const profileUser: ProfileUser = {
    userNumber: user.userNumber,
    name: user.name,
    email: user.email,
    phone: user.phone ?? "",
    phoneVerifiedAt: user.phoneVerifiedAt
      ? new Date(user.phoneVerifiedAt).toISOString()
      : null,
    hasSecurityQuestion: Boolean(
      user.securityQuestionId && user.securityAnswerHash,
    ),
    region,
    cityCode: region
      ? user.defaultCityCode ?? capitalCityCode(region)
      : null,
    savedAddresses: serializeAddresses(user.savedAddresses),
    gender: user.gender ?? null,
  };
  if (role !== "driver")
    return {
      ...profileUser,
      role,
      profilePic: user.profilePic ?? null,
    };

  const driver = await Driver.findOne({ userId }).lean<{
    gender: "male" | "female";
    carType?: string;
    carBrand?: string;
    carModel?: string;
    modelYear?: number;
    vehicleColor?: string;
    plateChar1?: string;
    plateChar2?: string;
    plateChar3?: string;
    plateDigits?: string;
    licenseExpiry?: string;
    carCapacity?: number;
    verificationStatus: "incomplete" | "pending" | "verified";
    documents: Record<string, string | null>;
    createdAt: Date | string;
  }>();
  if (!driver) return null;

  const documents = { ...(driver.documents ?? {}) };
  delete documents.profilePic;

  return {
    ...profileUser,
    role: "driver",
    profilePic: user.profilePic ?? null,
    gender: driver.gender,
    carType: normalizeCarType(driver.carType),
    carBrand: driver.carBrand ?? "",
    carModel: driver.carModel ?? "",
    modelYear: driver.modelYear ?? null,
    vehicleColor: driver.vehicleColor ?? "",
    plateChar1: driver.plateChar1 ?? "",
    plateChar2: driver.plateChar2 ?? "",
    plateChar3: driver.plateChar3 ?? "",
    plateDigits: driver.plateDigits ?? "",
    licenseExpiry: driver.licenseExpiry ?? "",
    carCapacity: driver.carCapacity,
    verificationStatus: driver.verificationStatus,
    documents,
    profileSince:
      driver.createdAt instanceof Date
        ? driver.createdAt.toISOString()
        : String(driver.createdAt),
  };
}
