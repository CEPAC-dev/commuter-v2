import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "crypto";
import { getSession } from "@/lib/auth/session";
import { newEntityId } from "@/lib/db/ids";
import { putMediaObject } from "@/lib/storage/mediaStorage";
import {
  ALLOWED_UPLOAD_EXTENSIONS,
  UPLOAD_CONTENT_TYPES,
  type AllowedUploadExtension,
} from "@/lib/uploads";

const ALLOWED_TYPES: Record<string, AllowedUploadExtension> = {
  "image/jpeg": ".jpg",
  "image/jpg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
  "image/heic": ".heic",
  "image/heif": ".heif",
};

const MAX_SIZE = 5 * 1024 * 1024; // 5MB

function getFileExtension(file: File): AllowedUploadExtension | null {
  if (file.type && ALLOWED_TYPES[file.type]) {
    return ALLOWED_TYPES[file.type];
  }

  const name = file.name.toLowerCase();
  const lastDot = name.lastIndexOf(".");
  if (lastDot === -1) return null;

  const ext = name.slice(lastDot) as AllowedUploadExtension;
  return ALLOWED_UPLOAD_EXTENSIONS.includes(ext) ? ext : null;
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session)
    return NextResponse.json(
      {
        error: "Unauthorized",
        errorAr: "انتهت الجلسة. يرجى تسجيل الدخول مرة أخرى.",
      },
      { status: 401 },
    );

  try {
    const formData = await req.formData();
    const file = formData.get("file");

    if (!(file instanceof File))
      return NextResponse.json(
        { error: "No file provided.", errorAr: "لم يتم اختيار ملف." },
        { status: 400 },
      );

    const ext = getFileExtension(file);
    if (!ext)
      return NextResponse.json(
        {
          error: "Unsupported file type. Use JPG, PNG, WEBP or HEIC.",
          errorAr: "نوع الملف غير مدعوم. استخدم JPG أو PNG أو WEBP.",
          debug: {
            mimeType: file.type || "empty",
            filename: file.name,
          },
        },
        { status: 400 },
      );

    if (file.size > MAX_SIZE)
      return NextResponse.json(
        {
          error: "File too large. Max 5MB.",
          errorAr: "حجم الملف كبير جداً. الحد الأقصى 5 ميجابايت.",
        },
        { status: 400 },
      );

    const filename = `${randomUUID()}${ext}`;
    const buffer = Buffer.from(await file.arrayBuffer());

    await putMediaObject({
      id: newEntityId(),
      filename,
      buffer,
      contentType: file.type || UPLOAD_CONTENT_TYPES[ext],
      originalName: file.name,
      uploadedById: session.userId,
    });

    const relativePath = `/api/upload/${filename}`;
    return NextResponse.json({ ok: true, path: relativePath }, { status: 201 });
  } catch {
    return NextResponse.json(
      {
        error: "Upload failed.",
        errorAr: "فشل رفع الملف. يرجى المحاولة مرة أخرى.",
      },
      { status: 500 },
    );
  }
}
