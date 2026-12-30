import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth/session";
import { prisma } from "@/lib/db/prisma";
import { mapUserToDto } from "@/lib/mappers/dto";
import UserManagementClient from "@/components/admin/UserManagementClient";
import UnlimitedReferralCards from "@/components/admin/UnlimitedReferralCards";
import { AdminPageContainer, AdminPageHeader } from "@/components/admin/layout";
import {
  isRegionKey,
  normalizeRegion,
  REGION_CODES,
} from "@/lib/config/regions";

export default async function AdminUsersPage() {
  const session = await getSession();
  if (!session || session.role !== "admin") redirect("/admin/signup");

  const [users, driverProfiles, referralUsages] = await Promise.all([
    prisma.user.findMany({
      orderBy: { createdAt: "desc" },
      include: { savedAddresses: { orderBy: { sortOrder: "asc" } } },
    }),
    prisma.driver.findMany(),
    prisma.referralUsage.findMany({
      orderBy: { createdAt: "desc" },
    }),
  ]);

  const userById = new Map(users.map((u) => [u.id, u]));
  const driverMap = new Map(driverProfiles.map((d) => [d.userId, d]));

  const referralUsageMap = new Map<string, number>();
  const referralAdditionsMap = new Map<
    string,
    { name: string; userNumber: number | null; phone: string }[]
  >();

  for (const usage of referralUsages) {
    referralUsageMap.set(
      usage.referrerId,
      (referralUsageMap.get(usage.referrerId) ?? 0) + 1,
    );
    const referred = userById.get(usage.referredUserId);
    if (!referred) continue;
    const additions = referralAdditionsMap.get(usage.referrerId) ?? [];
    additions.push({
      name: referred.name ?? "Unnamed user",
      userNumber: referred.userNumber ?? null,
      phone: referred.phone ?? "—",
    });
    referralAdditionsMap.set(usage.referrerId, additions);
  }

  const rows = users.map((user) => {
    const dto = JSON.parse(JSON.stringify(mapUserToDto(user))) as Record<
      string,
      unknown
    >;
    const driverProfile = driverMap.get(user.id);
    const securityQuestionVerified = Boolean(
      user.securityAnswerHash && user.securityAnswerHash.length > 0,
    );

    return {
      ...dto,
      _id: user.id,
      gender:
        user.gender === "male" || user.gender === "female"
          ? user.gender
          : (null as "male" | "female" | null),
      securityQuestionVerified,
      otpVerified: Boolean(user.phoneVerifiedAt),
      userNumber: user.userNumber,
      role: user.role,
      defaultRegionCode: isRegionKey(user.defaultRegionCode)
        ? normalizeRegion(user.defaultRegionCode)
        : undefined,
      allowedRegionCodes: Array.isArray(user.allowedRegionCodes)
        ? user.allowedRegionCodes
            .filter((code): code is (typeof REGION_CODES)[number] =>
              isRegionKey(code),
            )
            .map((code) => normalizeRegion(code))
        : [],
      referralCode: user.referralCode ?? undefined,
      referralUsageCount: referralUsageMap.get(user.id) ?? 0,
      referralAdditions: referralAdditionsMap.get(user.id) ?? [],
      driver: driverProfile
        ? {
            carType: driverProfile.carType ?? undefined,
            carBrand: driverProfile.carBrand ?? undefined,
            carModel: driverProfile.carModel ?? undefined,
            modelYear: driverProfile.modelYear ?? undefined,
            vehicleColor: driverProfile.vehicleColor ?? undefined,
            plateChar1: driverProfile.plateChar1 ?? undefined,
            plateChar2: driverProfile.plateChar2 ?? undefined,
            plateChar3: driverProfile.plateChar3 ?? undefined,
            plateDigits: driverProfile.plateDigits ?? undefined,
            licenseExpiry: driverProfile.licenseExpiry ?? undefined,
            carCapacity: driverProfile.carCapacity ?? undefined,
          }
        : undefined,
    };
  });

  return (
    <AdminPageContainer>
      <AdminPageHeader
        title="Users"
        description="Manage registered accounts and access levels."
      />
      <UserManagementClient
        initialUsers={rows}
        title="Registered accounts"
        description="Open any row to manage account details."
        emptyMessage="No users found."
      />
      <UnlimitedReferralCards />
    </AdminPageContainer>
  );
}
