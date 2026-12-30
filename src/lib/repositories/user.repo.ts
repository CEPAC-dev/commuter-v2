import "server-only";
import { prisma, withTx, type TxClient } from "@/lib/db/prisma";
import { isValidEntityId, newEntityId, nextPublicNumber } from "@/lib/db/ids";
import { mapDriverToDto, mapUserToDto } from "@/lib/mappers/dto";
import type {
  DriverVerificationStatus,
  Gender,
  PayoutMethod,
  Prisma,
  RegionCode,
  UserRole,
} from "@prisma/client";

export const SENSITIVE_DRIVER_DOC_COLUMNS = [
  "docNationalIdFront",
  "docNationalIdBack",
  "docDrivingLicense",
  "docCarLicenseFront",
  "docCarLicenseBack",
  "docCriminalRecord",
] as const;

export async function findUserById(id: string) {
  if (!isValidEntityId(id)) return null;
  return prisma.user.findUnique({
    where: { id },
    include: { savedAddresses: { orderBy: { sortOrder: "asc" } } },
  });
}

export async function findUserByPhoneAndRole(phone: string, role: UserRole) {
  return prisma.user.findUnique({
    where: { phone_role: { phone, role } },
  });
}

export async function findUserByEmailAndRole(email: string, role: UserRole) {
  return prisma.user.findFirst({
    where: {
      email: { equals: email.toLowerCase(), mode: "insensitive" },
      role,
    },
  });
}

export async function createUserAccount(
  input: {
    name: string;
    phone: string;
    passwordHash: string;
    role: UserRole;
    email?: string | null;
    gender?: Gender | null;
    region?: RegionCode | null;
    defaultRegionCode?: RegionCode | null;
    defaultCityCode?: string | null;
    allowedRegionCodes?: RegionCode[];
    referralCode?: string | null;
    securityQuestionId?: string | null;
    securityAnswerHash?: string | null;
  },
  tx?: TxClient,
) {
  const client = tx ?? prisma;
  const userNumber = await nextPublicNumber("user", client);
  return client.user.create({
    data: {
      id: newEntityId(),
      userNumber,
      name: input.name,
      phone: input.phone,
      passwordHash: input.passwordHash,
      role: input.role,
      email: input.email ? input.email.toLowerCase() : null,
      gender: input.gender ?? null,
      region: input.region ?? null,
      defaultRegionCode: input.defaultRegionCode ?? null,
      defaultCityCode: input.defaultCityCode ?? null,
      allowedRegionCodes: input.allowedRegionCodes ?? [],
      referralCode: input.referralCode ?? null,
      securityQuestionId: input.securityQuestionId ?? null,
      securityAnswerHash: input.securityAnswerHash ?? null,
    },
  });
}

export async function createDriverWithAccount(input: {
  user: Parameters<typeof createUserAccount>[0] & { gender: Gender };
  vehicleColor: string;
}) {
  return withTx(async (tx) => {
    const user = await createUserAccount(input.user, tx);
    const driver = await tx.driver.create({
      data: {
        id: newEntityId(),
        userId: user.id,
        gender: input.user.gender,
        vehicleColor: input.vehicleColor,
        verificationStatus: "incomplete",
      },
    });
    return { user, driver };
  });
}

export async function findDriverByUserId(userId: string) {
  if (!isValidEntityId(userId)) return null;
  return prisma.driver.findUnique({ where: { userId } });
}

export async function findDriverById(id: string) {
  if (!isValidEntityId(id)) return null;
  return prisma.driver.findUnique({ where: { id } });
}

export async function findSensitiveDocumentOwner(relativePath: string) {
  return prisma.driver.findFirst({
    where: {
      OR: [
        { docNationalIdFront: relativePath },
        { docNationalIdBack: relativePath },
        { docDrivingLicense: relativePath },
        { docCarLicenseFront: relativePath },
        { docCarLicenseBack: relativePath },
        { docCriminalRecord: relativePath },
      ],
    },
    select: { userId: true },
  });
}

export type DriverUpdatePatch = {
  gender?: Gender;
  carType?: string;
  carCapacity?: number;
  carBrand?: string;
  carModel?: string;
  modelYear?: number;
  vehicleColor?: string;
  plateChar1?: string;
  plateChar2?: string;
  plateChar3?: string;
  plateDigits?: string;
  licenseExpiry?: string;
  verificationStatus?: DriverVerificationStatus;
  payoutMethod?: PayoutMethod | null;
  payoutMobile?: string | null;
  payoutBankName?: string | null;
  payoutAccountNumber?: string | null;
  payoutAccountHolder?: string | null;
  documents?: Partial<{
    nationalIdFront: string;
    nationalIdBack: string;
    drivingLicense: string;
    carLicenseFront: string;
    carLicenseBack: string;
    criminalRecord: string;
    profilePic: string;
    carImage: string;
  }>;
};

export function buildDriverPrismaUpdate(
  patch: DriverUpdatePatch,
): Prisma.DriverUpdateInput {
  const data: Prisma.DriverUpdateInput = {};
  if (patch.gender !== undefined) data.gender = patch.gender;
  if (patch.carType !== undefined) data.carType = patch.carType;
  if (patch.carCapacity !== undefined) data.carCapacity = patch.carCapacity;
  if (patch.carBrand !== undefined) data.carBrand = patch.carBrand;
  if (patch.carModel !== undefined) data.carModel = patch.carModel;
  if (patch.modelYear !== undefined) data.modelYear = patch.modelYear;
  if (patch.vehicleColor !== undefined) data.vehicleColor = patch.vehicleColor;
  if (patch.plateChar1 !== undefined) data.plateChar1 = patch.plateChar1;
  if (patch.plateChar2 !== undefined) data.plateChar2 = patch.plateChar2;
  if (patch.plateChar3 !== undefined) data.plateChar3 = patch.plateChar3;
  if (patch.plateDigits !== undefined) data.plateDigits = patch.plateDigits;
  if (patch.licenseExpiry !== undefined) data.licenseExpiry = patch.licenseExpiry;
  if (patch.verificationStatus !== undefined)
    data.verificationStatus = patch.verificationStatus;
  if (patch.payoutMethod !== undefined) data.payoutMethod = patch.payoutMethod;
  if (patch.payoutMobile !== undefined) data.payoutMobile = patch.payoutMobile;
  if (patch.payoutBankName !== undefined) data.payoutBankName = patch.payoutBankName;
  if (patch.payoutAccountNumber !== undefined)
    data.payoutAccountNumber = patch.payoutAccountNumber;
  if (patch.payoutAccountHolder !== undefined)
    data.payoutAccountHolder = patch.payoutAccountHolder;

  if (patch.documents) {
    const d = patch.documents;
    if (d.nationalIdFront !== undefined) data.docNationalIdFront = d.nationalIdFront;
    if (d.nationalIdBack !== undefined) data.docNationalIdBack = d.nationalIdBack;
    if (d.drivingLicense !== undefined) data.docDrivingLicense = d.drivingLicense;
    if (d.carLicenseFront !== undefined) data.docCarLicenseFront = d.carLicenseFront;
    if (d.carLicenseBack !== undefined) data.docCarLicenseBack = d.carLicenseBack;
    if (d.criminalRecord !== undefined) data.docCriminalRecord = d.criminalRecord;
    if (d.profilePic !== undefined) data.docProfilePic = d.profilePic;
    if (d.carImage !== undefined) data.docCarImage = d.carImage;
  }
  return data;
}

export { mapUserToDto, mapDriverToDto };
