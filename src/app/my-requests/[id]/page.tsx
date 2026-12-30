import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth/session";
import { isValidEntityId } from "@/lib/db/ids";
import { prisma } from "@/lib/db/prisma";

export const dynamic = "force-dynamic";

export default async function MyRequestRedirectPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const session = await getSession();
  if (!session) redirect("/login?redirect=/my-trips");
  if (session.role === "admin") redirect("/admin/dashboard");

  const { id } = await params;
  if (!isValidEntityId(id)) redirect("/my-trips");

  const request = await prisma.request.findFirst({
    where: {
      id,
      userId: session.userId,
    },
    select: { id: true },
  });
  if (!request) redirect("/my-trips");

  const trip = await prisma.trip.findFirst({
    where: {
      requestId: request.id,
      userId: session.userId,
    },
    orderBy: [{ date: "asc" }, { cycleIndex: "asc" }],
    select: { id: true },
  });
  if (!trip) redirect("/my-trips");

  redirect(`/my-trips/${trip.id}`);
}