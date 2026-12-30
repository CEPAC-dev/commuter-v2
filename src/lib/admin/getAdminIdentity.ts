import "server-only";
import { prisma } from "@/lib/db/prisma";
import { isValidEntityId } from "@/lib/db/ids";

export interface AdminIdentity {
  name: string;
  email: string;
  profilePic: string | null;
}

export async function getAdminIdentity(userId: string): Promise<AdminIdentity | null> {
  if (!isValidEntityId(userId)) return null;
  const user = await prisma.user.findFirst({
    where: { id: userId, role: "admin" },
    select: { name: true, email: true, profilePic: true },
  });

  if (!user) return null;
  return {
    name: user.name ?? "Admin",
    email: user.email ?? "",
    profilePic: user.profilePic ?? null,
  };
}
