import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { prisma } from "@/lib/db/prisma";
import { isValidEntityId } from "@/lib/db/ids";
import { hasPermission, type PermissionKey } from "@/lib/auth/permissions";
import {
  RegionAccessError,
  resolveActiveRegion,
  type ActiveRegion,
} from "@/lib/regions/resolveActiveRegion";

type AdminAuthFailure = {
  authorized: false;
  response: NextResponse;
};

type AdminAuthSuccess = {
  authorized: true;
  userId: string;
  permissions: string[];
};

type RegionAdminAuthSuccess = AdminAuthSuccess & {
  region: ActiveRegion;
};

export function adminAuth(
  requiredPermission: PermissionKey | undefined,
  requestedRegion: string | null,
  requestedCity?: string | null,
): Promise<AdminAuthFailure | RegionAdminAuthSuccess>;
export function adminAuth(
  requiredPermission?: PermissionKey,
): Promise<AdminAuthFailure | AdminAuthSuccess>;
export async function adminAuth(
  requiredPermission?: PermissionKey,
  requestedRegion?: string | null,
  requestedCity?: string | null,
): Promise<AdminAuthFailure | AdminAuthSuccess | RegionAdminAuthSuccess> {
  const session = await getSession();
  if (!session || !isValidEntityId(session.userId)) {
    return {
      authorized: false as const,
      response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }),
    };
  }

  const user = await prisma.user.findUnique({
    where: { id: session.userId },
    select: { role: true, permissions: true },
  });

  if (!user || user.role !== "admin") {
    return {
      authorized: false as const,
      response: NextResponse.json(
        { error: "Admin access required" },
        { status: 403 },
      ),
    };
  }

  if (
    requiredPermission &&
    !hasPermission(user.role, user.permissions, requiredPermission)
  ) {
    return {
      authorized: false as const,
      response: NextResponse.json(
        { error: `Missing permission: ${requiredPermission}` },
        { status: 403 },
      ),
    };
  }

  if (requestedRegion !== undefined) {
    try {
      const region = await resolveActiveRegion({
        userId: session.userId,
        requested: requestedRegion,
        requestedCity,
        allowInactiveCity: true,
      });
      return {
        authorized: true as const,
        userId: session.userId,
        permissions: user.permissions ?? [],
        region,
      };
    } catch (error) {
      const status = error instanceof RegionAccessError ? error.status : 403;
      const message =
        error instanceof Error ? error.message : "Region access denied.";
      return {
        authorized: false as const,
        response: NextResponse.json({ error: message }, { status }),
      };
    }
  }

  return {
    authorized: true as const,
    userId: session.userId,
    permissions: user.permissions ?? [],
  };
}
