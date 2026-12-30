import { createHash, randomBytes } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { prisma, withTx } from "@/lib/db/prisma";
import { newEntityId } from "@/lib/db/ids";
import { enforceRateLimit } from "@/lib/security/rateLimit";
import { validateMutationRequest } from "@/lib/security/request";
import { isSupportCategory } from "@/lib/support/decisionTree";
import { getUnreadMessageCounts } from "@/lib/support/unread";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function GET() {
  const session = await getSession();
  if (session?.role === "admin") {
    return NextResponse.json(
      { error: "Customer account required." },
      { status: 403 },
    );
  }

  if (!session) {
    return NextResponse.json({
      mode: "guest",
      customer: null,
      data: [],
    });
  }

  const user = await prisma.user.findUnique({
    where: { id: session.userId },
    select: { id: true, name: true, email: true },
  });
  if (!user) {
    return NextResponse.json(
      { error: "Session user not found." },
      { status: 401 },
    );
  }

  const conversations = await prisma.supportConversation.findMany({
    where: { userId: user.id },
    select: {
      id: true,
      category: true,
      status: true,
      lastMessage: true,
      lastMessageAt: true,
      createdAt: true,
      customerLastReadAt: true,
      adminLastReadAt: true,
    },
    orderBy: { lastMessageAt: "desc" },
  });
  const unreadCounts = await getUnreadMessageCounts(conversations, "customer");

  return NextResponse.json({
    mode: "user",
    customer: { name: user.name, email: user.email ?? session.email },
    data: conversations.map((conversation) => ({
      id: conversation.id,
      category: conversation.category,
      status: conversation.status,
      lastMessage: conversation.lastMessage,
      lastMessageAt: conversation.lastMessageAt,
      createdAt: conversation.createdAt,
      unreadCount: unreadCounts.get(conversation.id) ?? 0,
      accessToken: null,
    })),
    unreadCount: [...unreadCounts.values()].reduce(
      (total, count) => total + count,
      0,
    ),
  });
}

export async function POST(request: NextRequest) {
  const invalidRequest = validateMutationRequest(request, { maxBytes: 5000 });
  if (invalidRequest) return invalidRequest;
  const limited = await enforceRateLimit(
    request,
    "support-conversation-create",
    {
      limit: 10,
      windowMs: 15 * 60 * 1000,
    },
  );
  if (limited) return limited;

  const session = await getSession();
  if (session?.role === "admin") {
    return NextResponse.json(
      { error: "Customer account required." },
      { status: 403 },
    );
  }

  let body: {
    category?: unknown;
    contactName?: unknown;
    contactEmail?: unknown;
    message?: unknown;
  };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Invalid request body." },
      { status: 400 },
    );
  }

  let contactName =
    typeof body.contactName === "string" ? body.contactName.trim() : "";
  let contactEmail =
    typeof body.contactEmail === "string"
      ? body.contactEmail.trim().toLowerCase()
      : "";
  const message = typeof body.message === "string" ? body.message.trim() : "";

  if (
    !isSupportCategory(body.category) ||
    contactName.length < 2 ||
    contactName.length > 100 ||
    !EMAIL_PATTERN.test(contactEmail) ||
    contactEmail.length > 254 ||
    !message ||
    message.length > 2000
  ) {
    return NextResponse.json(
      {
        error:
          "Enter your name, a valid email, and a message under 2,000 characters.",
      },
      { status: 400 },
    );
  }

  let userId: string | null = null;
  if (session) {
    const user = await prisma.user.findUnique({
      where: { id: session.userId },
      select: { id: true, name: true, email: true },
    });
    if (!user) {
      return NextResponse.json(
        { error: "Session user not found." },
        { status: 401 },
      );
    }
    userId = user.id;
    contactName = user.name;
    contactEmail = user.email ?? session.email;
  }

  const guestToken = session ? null : randomBytes(32).toString("hex");
  const conversation = await withTx(async (tx) => {
    const conv = await tx.supportConversation.create({
      data: {
        id: newEntityId(),
        userId,
        contactName,
        contactEmail,
        category: body.category as string,
        status: "open",
        lastMessage: message.slice(0, 240),
        lastMessageAt: new Date(),
        guestAccessTokenHash: guestToken
          ? createHash("sha256").update(guestToken).digest("hex")
          : null,
      },
    });
    await tx.supportMessage.create({
      data: {
        id: newEntityId(),
        conversationId: conv.id,
        senderId: userId,
        senderRole: "customer",
        text: message,
      },
    });
    return conv;
  });

  return NextResponse.json(
    {
      data: {
        id: conversation.id,
        accessToken: guestToken,
        status: conversation.status,
      },
    },
    { status: 201 },
  );
}
