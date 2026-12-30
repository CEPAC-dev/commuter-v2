import { NextRequest, NextResponse } from "next/server";
import { adminAuth } from "@/lib/middleware/adminAuth";
import { prisma } from "@/lib/db/prisma";
import { isValidEntityId, newEntityId } from "@/lib/db/ids";
import { validateMutationRequest } from "@/lib/security/request";

interface RouteContext {
  params: Promise<{ id: string }>;
}

const STATUSES = new Set(["open", "waiting", "resolved"]);

export async function GET(_request: Request, { params }: RouteContext) {
  const auth = await adminAuth();
  if (!auth.authorized) return auth.response;
  const { id } = await params;
  if (!isValidEntityId(id)) {
    return NextResponse.json(
      { error: "Invalid conversation id." },
      { status: 400 },
    );
  }

  const conversation = await prisma.supportConversation.findUnique({
    where: { id },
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
  });
  if (!conversation) {
    return NextResponse.json(
      { error: "Conversation not found." },
      { status: 404 },
    );
  }

  const messages = await prisma.supportMessage.findMany({
    where: { conversationId: conversation.id },
    orderBy: { createdAt: "desc" },
  });
  const latestCustomerMessage = messages.find(
    (message) => message.senderRole === "customer",
  );
  if (
    latestCustomerMessage &&
    (!conversation.adminLastReadAt ||
      latestCustomerMessage.createdAt > conversation.adminLastReadAt)
  ) {
    await prisma.supportConversation.update({
      where: { id: conversation.id },
      data: { adminLastReadAt: latestCustomerMessage.createdAt },
    });
  }
  const customerLastReadAt = conversation.customerLastReadAt?.getTime() ?? 0;

  return NextResponse.json({
    data: {
      conversation: {
        id: conversation.id,
        contactName: conversation.contactName,
        contactEmail: conversation.contactEmail,
        category: conversation.category,
        status: conversation.status,
        createdAt: conversation.createdAt,
      },
      messages: messages.reverse().map((message) => ({
        id: message.id,
        senderRole: message.senderRole,
        eventType: message.eventType,
        status: message.status,
        text: message.text,
        createdAt: message.createdAt,
        isRead:
          message.senderRole === "admin" &&
          message.createdAt.getTime() <= customerLastReadAt,
      })),
    },
  });
}

export async function PATCH(request: NextRequest, { params }: RouteContext) {
  const invalidRequest = validateMutationRequest(request);
  if (invalidRequest) return invalidRequest;
  const auth = await adminAuth();
  if (!auth.authorized) return auth.response;
  const { id } = await params;
  if (!isValidEntityId(id)) {
    return NextResponse.json(
      { error: "Invalid conversation id." },
      { status: 400 },
    );
  }

  let body: { status?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Invalid request body." },
      { status: 400 },
    );
  }
  if (typeof body.status !== "string" || !STATUSES.has(body.status)) {
    return NextResponse.json(
      { error: "Invalid conversation status." },
      { status: 400 },
    );
  }

  const current = await prisma.supportConversation.findUnique({
    where: { id },
    select: { id: true, status: true },
  });
  if (!current) {
    return NextResponse.json(
      { error: "Conversation not found." },
      { status: 404 },
    );
  }

  if (current.status !== body.status) {
    const status = body.status as "open" | "waiting" | "resolved";
    const statusLabel = {
      open: "Needs reply",
      waiting: "Waiting for customer",
      resolved: "Resolved",
    }[status];
    const notice = await prisma.supportMessage.create({
      data: {
        id: newEntityId(),
        conversationId: current.id,
        senderId: auth.userId,
        senderRole: "admin",
        eventType: "status_change",
        status,
        text: `Support status changed: ${statusLabel}.`,
      },
    });
    await prisma.supportConversation.update({
      where: { id: current.id },
      data: {
        status,
        lastMessage: notice.text,
        lastMessageAt: notice.createdAt,
      },
    });
  }

  const conversation = await prisma.supportConversation.findUnique({
    where: { id },
    select: { id: true, status: true },
  });
  if (!conversation) {
    return NextResponse.json(
      { error: "Conversation not found." },
      { status: 404 },
    );
  }

  return NextResponse.json({
    data: { id: conversation.id, status: conversation.status },
  });
}
