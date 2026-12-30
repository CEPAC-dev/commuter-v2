import { NextResponse } from "next/server";
import { adminAuth } from "@/lib/middleware/adminAuth";
import { prisma } from "@/lib/db/prisma";
import { isValidEntityId } from "@/lib/db/ids";
import { validateChatReportReviewInput } from "@/lib/chatReports";

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function PATCH(req: Request, { params }: RouteContext) {
  const authorization = await adminAuth();
  if (!authorization.authorized) return authorization.response;

  const { id } = await params;
  if (!isValidEntityId(id)) {
    return NextResponse.json(
      { errorCode: "REPORT_NOT_FOUND", error: "Chat report not found." },
      { status: 404 },
    );
  }

  let body: { status?: unknown; adminNote?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json(
      { errorCode: "INVALID_BODY", error: "Invalid request body." },
      { status: 400 },
    );
  }
  const validated = validateChatReportReviewInput(body);
  if (!validated.ok) {
    const messages: Record<string, string> = {
      INVALID_REVIEW_STATUS: "Status must be reviewed or dismissed.",
      INVALID_ADMIN_NOTE: "The admin note is invalid.",
      ADMIN_NOTE_TOO_LONG: "The note must be 1000 characters or fewer.",
    };
    return NextResponse.json(
      {
        errorCode: validated.errorCode,
        error: messages[validated.errorCode],
      },
      { status: 400 },
    );
  }

  const now = new Date();
  const updated = await prisma.chatReport.updateMany({
    where: { id, status: "open" },
    data: {
      status: validated.status,
      adminNote: validated.adminNote,
      reviewedById: authorization.userId,
      reviewedAt: now,
    },
  });
  if (updated.count === 1) {
    const row = await prisma.chatReport.findUniqueOrThrow({
      where: { id },
      select: { id: true, status: true, adminNote: true, reviewedAt: true },
    });
    return NextResponse.json({
      id: row.id,
      status: row.status,
      adminNote: row.adminNote ?? "",
      reviewedAt: row.reviewedAt,
    });
  }

  const exists = await prisma.chatReport.findUnique({
    where: { id },
    select: { id: true },
  });
  return exists
    ? NextResponse.json(
        {
          errorCode: "REPORT_NOT_OPEN",
          error: "This report has already been reviewed.",
        },
        { status: 409 },
      )
    : NextResponse.json(
        { errorCode: "REPORT_NOT_FOUND", error: "Chat report not found." },
        { status: 404 },
      );
}
