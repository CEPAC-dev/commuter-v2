import { NextRequest, NextResponse } from "next/server";
import { adminAuth } from "@/lib/middleware/adminAuth";
import { prisma, withTx } from "@/lib/db/prisma";
import { isValidEntityId, newEntityId } from "@/lib/db/ids";
import { validateMutationRequest } from "@/lib/security/request";
import { enforceRateLimit } from "@/lib/security/rateLimit";
import { isSupportCategory } from "@/lib/support/decisionTree";
import { getUnreadMessageCounts } from "@/lib/support/unread";

const STATUSES = new Set(["all", "open", "waiting", "resolved"]);

export async function GET(request: Request) {
  const auth = await adminAuth();
  if (!auth.authorized) return auth.response;

  const requestedStatus =
    new URL(request.url).searchParams.get("status") ?? "all";
  if (!STATUSES.has(requestedStatus)) {
    return NextResponse.json(
      { error: "Invalid conversation status." },
      { status: 400 },
    );
  }

  const conversations = await prisma.supportConversation.findMany({
    where: requestedStatus === "all" ? {} : { status: requestedStatus },
    select: {
      id: true,
      contactName: true,
      contactEmail: true,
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
  const unreadCounts = await getUnreadMessageCounts(conversations, "admin");

  return NextResponse.json({
    data: conversations.map((conversation) => ({
      id: conversation.id,
      contactName: conversation.contactName,
      contactEmail: conversation.contactEmail,
      category: conversation.category,
      status: conversation.status,
      lastMessage: conversation.lastMessage,
      lastMessageAt: conversation.lastMessageAt,
      createdAt: conversation.createdAt,
      unreadCount: unreadCounts.get(conversation.id) ?? 0,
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
  const auth = await adminAuth();
  if (!auth.authorized) return auth.response;

  const limited = await enforceRateLimit(
    request,
    "admin-support-conversation-create",
    { limit: 20, windowMs: 15 * 60 * 1000 },
  );
  if (limited) return limited;

  let body: { userId?: unknown; category?: unknown; message?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Invalid request body." },
      { status: 400 },
    );
  }
  const message = typeof body.message === "string" ? body.message.trim() : "";
  if (
    typeof body.userId !== "string" ||
    !isValidEntityId(body.userId) ||
    !isSupportCategory(body.category) ||
    !message ||
    message.length > 2000
  ) {
    return NextResponse.json(
      { error: "Choose a user, category, and message under 2,000 characters." },
      { status: 400 },
    );
  }

  const user = await prisma.user.findFirst({
    where: {
      id: body.userId,
      role: { in: ["passenger", "driver"] },
    },
    select: { id: true, name: true, email: true },
  });
  if (!user)
    return NextResponse.json({ error: "User not found." }, { status: 404 });

  const conversation = await withTx(async (tx) => {
    const conv = await tx.supportConversation.create({
      data: {
        id: newEntityId(),
        userId: user.id,
        contactName: user.name,
        contactEmail: user.email ?? "",
        category: body.category as string,
        status: "waiting",
        lastMessage: message.slice(0, 240),
        lastMessageAt: new Date(),
      },
    });
    await tx.supportMessage.create({
      data: {
        id: newEntityId(),
        conversationId: conv.id,
        senderId: auth.userId,
        senderRole: "admin",
        text: message,
      },
    });
    return conv;
  });

  return NextResponse.json(
    {
      data: {
        id: conversation.id,
        contactName: conversation.contactName,
        category: conversation.category,
        status: conversation.status,
      },
    },
    { status: 201 },
  );
}
