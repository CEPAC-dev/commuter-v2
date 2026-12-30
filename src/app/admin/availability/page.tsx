import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth/session";
import { prisma } from "@/lib/db/prisma";
import { findAvailabilityDtos, type AvailabilityDto } from "@/lib/repositories/ride.repo";
import AdminAvailabilityTable from "@/components/admin/AdminAvailabilityTable";
import { AdminPageContainer, AdminPageHeader } from "@/components/admin/layout";

type Day = "sun" | "mon" | "tue" | "wed" | "thu" | "fri" | "sat";
type NearestStation = {
  id: number;
  lat: number;
  lng: number;
  name: string;
};

export default async function AdminAvailabilityPage() {
  const session = await getSession();
  if (!session) redirect("/admin/signup");
  if (session.role !== "admin") redirect("/admin/signup");

  const records = await findAvailabilityDtos({}, { orderBy: { dayOfWeek: "asc" } });
  const driverIds = Array.from(new Set(records.map((record) => record.driverId)));
  const drivers =
    driverIds.length > 0
      ? await prisma.user.findMany({
          where: { id: { in: driverIds }, role: "driver" },
          select: { id: true, name: true, phone: true, userNumber: true },
          orderBy: { name: "asc" },
        })
      : [];
  const byDriver = new Map<
    string,
    { _id: string; name: string; phone: string; userNumber?: number; records: AvailabilityDto[] }
  >();
  for (const driver of drivers) {
    byDriver.set(driver.id, {
      _id: driver.id,
      name: driver.name ?? "",
      phone: driver.phone ?? "",
      userNumber: driver.userNumber,
      records: [],
    });
  }
  for (const record of records) {
    const driver = byDriver.get(record.driverId);
    if (driver) driver.records.push(record);
  }

  return (
    <AdminPageContainer>
      <AdminPageHeader
        title="Availability"
        description={`${byDriver.size} driver${byDriver.size === 1 ? "" : "s"} with recurring weekly schedules.`}
      />
      <AdminAvailabilityTable
        initialRecords={Array.from(byDriver.values()).map((driver) => ({
          id: driver._id,
          name: driver.name,
          phone: driver.phone,
          userNumber: driver.userNumber,
          records: driver.records.map((record) => ({
            _id: record._id,
            dayOfWeek: record.dayOfWeek as Day,
            origin: record.origin,
            destination: record.destination ?? null,
            startNearestStation:
              (record.startNearestStation as NearestStation | null) ?? null,
            destinationNearestStation:
              (record.destinationNearestStation as NearestStation | null) ??
              null,
            startTime: record.startTime,
            endTime: record.endTime,
            active: record.active,
          })),
        }))}
      />
    </AdminPageContainer>
  );
}