import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth/session";
import { prisma } from "@/lib/db/prisma";
import { mapDriverToDto } from "@/lib/mappers/dto";
import DriverManagementClient from "@/components/admin/DriverManagementClient";
import { AdminPageContainer, AdminPageHeader } from "@/components/admin/layout";

export default async function AdminDriversPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await getSession();
  if (!session || session.role !== "admin") redirect("/admin/signup");

  const params = await searchParams;
  const initialDriverId =
    typeof params.driver === "string" && params.driver.length > 0
      ? params.driver
      : undefined;

  const driverProfiles = await prisma.driver.findMany({
    orderBy: { createdAt: "desc" },
    include: {
      user: {
        select: {
          id: true,
          name: true,
          email: true,
          phone: true,
          userNumber: true,
          createdAt: true,
        },
      },
    },
  });

  const requiredDocs = [
    "nationalIdFront",
    "nationalIdBack",
    "drivingLicense",
    "carLicenseFront",
    "carLicenseBack",
    "criminalRecord",
    "profilePic",
    "carImage",
  ] as const;

  const rows = driverProfiles.map((driverRow) => {
    const dto = mapDriverToDto(driverRow);
    const docs = dto.documents as Record<string, string | null>;
    const missingDocs = requiredDocs.filter((doc) => !docs?.[doc]);
    const hasAllDocs = missingDocs.length === 0;

    const hasVehicleInfo = !!(
      driverRow.carType &&
      driverRow.carBrand &&
      driverRow.carModel &&
      driverRow.modelYear &&
      driverRow.vehicleColor &&
      driverRow.plateChar1 &&
      driverRow.plateChar2 &&
      driverRow.plateChar3 &&
      driverRow.plateDigits &&
      driverRow.licenseExpiry
    );

    return {
      _id: driverRow.id,
      userId: driverRow.userId,
      userName: driverRow.user?.name ?? undefined,
      userEmail: driverRow.user?.email ?? undefined,
      userPhone: driverRow.user?.phone ?? undefined,
      userNumber: driverRow.user?.userNumber ?? undefined,
      gender: driverRow.gender,
      verificationStatus: driverRow.verificationStatus,
      carType: driverRow.carType ?? undefined,
      carBrand: driverRow.carBrand ?? undefined,
      carModel: driverRow.carModel ?? undefined,
      modelYear: driverRow.modelYear ?? undefined,
      vehicleColor: driverRow.vehicleColor ?? undefined,
      plateChar1: driverRow.plateChar1 ?? undefined,
      plateChar2: driverRow.plateChar2 ?? undefined,
      plateChar3: driverRow.plateChar3 ?? undefined,
      plateDigits: driverRow.plateDigits ?? undefined,
      licenseExpiry: driverRow.licenseExpiry ?? undefined,
      carCapacity: driverRow.carCapacity ?? undefined,
      documents: docs,
      missingDocuments: [...missingDocs],
      hasAllDocuments: hasAllDocs,
      hasVehicleInfo,
      createdAt: driverRow.createdAt.toISOString(),
    };
  });

  return (
    <AdminPageContainer>
      <AdminPageHeader
        title="Driver Management"
        description="Review driver applications, verify documents, and manage driver status."
      />
      <DriverManagementClient
        initialDrivers={rows}
        initialDriverId={initialDriverId}
      />
    </AdminPageContainer>
  );
}
