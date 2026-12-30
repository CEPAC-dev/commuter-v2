import { createHash, timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { prisma } from "@/lib/db/prisma";
import { isValidEntityId, newEntityId } from "@/lib/db/ids";
import { enforceRateLimit } from "@/lib/security/rateLimit";
import { validateMutationRequest } from "@/lib/security/request";

interface RouteContext {
  params: Promise<{ id: string }>;
}

type ConversationAccess = {
  id: string;
  userId: string | null;
  guestAccessTokenHash: string | null;
  status: string;
  customerLastReadAt: Date | null;
  adminLastReadAt: Date | null;
};

async function loadAccessibleConversation(
  id: string,
  request: Request,
): Promise<{ conversation: ConversationAccess; userId: string | null } | null> {
  if (!isValidEntityId(id)) return null;
  const session = await getSession();
  if (session?.role === "admin") return null;

  const conversation = await prisma.supportConversation.findUnique({
    where: { id },
    select: {
      id: true,
      userId: true,
      guestAccessTokenHash: true,
      status: true,
      customerLastReadAt: true,
      adminLastReadAt: true,
    },
  });
  if (!conversation) return null;

  if (session && conversation.userId === session.userId) {
    return { conversation, userId: session.userId };
  }

  const token = request.headers.get("x-support-access-token");
  if (
    !session &&
    !conversation.userId &&
    token &&
    conversation.guestAccessTokenHash
  ) {
    const actual = createHash("sha256").update(token).digest();
    const expected = Buffer.from(conversation.guestAccessTokenHash, "hex");
    if (expected.length === actual.length && timingSafeEqual(actual, expected)) {
      return { conversation, userId: null };
    }
  }
  return null;
}

export async function GET(request: Request, { params }: RouteContext) {
  const { id } = await params;
  const access = await loadAccessibleConversation(id, request);
  if (!access) {
    return NextResponse.json(
      { error: "Conversation not found." },
      { status: 404 },
    );
  }

  const messages = await prisma.supportMessage.findMany({
    where: { conversationId: access.conversation.id },
    orderBy: { createdAt: "desc" },
  });
  const latestSupportMessage = messages.find(
    (message) => message.senderRole === "admin" || message.senderRole === "system",
  );
  if (
    latestSupportMessage &&
    (!access.conversation.customerLastReadAt ||
      latestSupportMessage.createdAt > access.conversation.customerLastReadAt)
  ) {
    await prisma.supportConversation.update({
      where: { id: access.conversation.id },
      data: { customerLastReadAt: latestSupportMessage.createdAt },
    });
  }
  const adminLastReadAt = access.conversation.adminLastReadAt?.getTime() ?? 0;

  return NextResponse.json({
    data: messages.reverse().map((message) => ({
      id: message.id,
      senderRole: message.senderRole,
      eventType: message.eventType,
      status: message.status,
      text: message.text,
      createdAt: message.createdAt,
      isRead:
        message.senderRole === "customer" &&
        message.createdAt.getTime() <= adminLastReadAt,
    })),
  });
}

export async function POST(request: NextRequest, { params }: RouteContext) {
  const invalidRequest = validateMutationRequest(request, { maxBytes: 5000 });
  if (invalidRequest) return invalidRequest;
  const limited = await enforceRateLimit(request, "support-customer-message", {
    limit: 60,
    windowMs: 15 * 60 * 1000,
  });
  if (limited) return limited;

  const { id } = await params;
  let body: { text?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Invalid request body." },
      { status: 400 },
    );
  }

  const text = typeof body.text === "string" ? body.text.trim() : "";
  if (!text || text.length > 2000) {
    return NextResponse.json(
      { error: "Message must be between 1 and 2,000 characters." },
      { status: 400 },
    );
  }

  const access = await loadAccessibleConversation(id, request);
  if (!access) {
    return NextResponse.json(
      { error: "Conversation not found." },
      { status: 404 },
    );
  }

  const created = await prisma.supportMessage.create({
    data: {
      id: newEntityId(),
      conversationId: access.conversation.id,
      senderId: access.userId,
      senderRole: "customer",
      text,
    },
  });
  await prisma.supportConversation.update({
    where: { id: access.conversation.id },
    data: {
      status: "open",
      lastMessage: text.slice(0, 240),
      lastMessageAt: created.createdAt,
    },
  });

  return NextResponse.json(
    {
      data: {
        id: created.id,
        senderRole: created.senderRole,
        text: created.text,
        createdAt: created.createdAt,
      },
    },
    { status: 201 },
  );
}
