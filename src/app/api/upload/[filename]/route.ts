import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { adminAuth } from "@/lib/middleware/adminAuth";
import { findSensitiveDocumentOwner } from "@/lib/repositories/user.repo";
import { getMediaObject } from "@/lib/storage/mediaStorage";
import {
  ALLOWED_UPLOAD_EXTENSIONS,
  UPLOAD_CONTENT_TYPES,
  type AllowedUploadExtension,
} from "@/lib/uploads";

export const runtime = "nodejs";

interface RouteContext {
  params: Promise<{ filename: string }>;
}

export async function GET(_req: NextRequest, { params }: RouteContext) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { filename } = await params;
  const extension = filename.slice(filename.lastIndexOf(".")).toLowerCase() as
    | AllowedUploadExtension
    | string;
  if (
    !/^[a-f0-9-]+\.[a-z0-9]+$/i.test(filename) ||
    !ALLOWED_UPLOAD_EXTENSIONS.includes(extension as AllowedUploadExtension)
  ) {
    return NextResponse.json({ error: "Invalid file name" }, { status: 400 });
  }

  try {
    const relativePath = `/api/upload/${filename}`;
    const sensitiveDriver = await findSensitiveDocumentOwner(relativePath);

    if (sensitiveDriver) {
      const adminAuthorization = await adminAuth();
      const isOwner = String(sensitiveDriver.userId) === String(session.userId);
      if (!adminAuthorization.authorized && !isOwner) {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      }
    }

    const media = await getMediaObject(filename);
    if (!media) {
      return NextResponse.json({ error: "File not found" }, { status: 404 });
    }

    return new NextResponse(new Uint8Array(media.buffer), {
      headers: {
        "Content-Type":
          UPLOAD_CONTENT_TYPES[extension as AllowedUploadExtension],
        "Content-Length": String(media.buffer.byteLength),
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    return NextResponse.json({ error: "Unable to read file" }, { status: 500 });
  }
}
