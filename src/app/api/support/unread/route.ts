import { createHash, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { prisma } from "@/lib/db/prisma";
import { isValidEntityId } from "@/lib/db/ids";
import { getUnreadMessageCounts } from "@/lib/support/unread";

export async function GET(request: Request) {
  const session = await getSession();
  if (session?.role === "admin") {
    return NextResponse.json(
      { error: "Customer account required." },
      { status: 403 },
    );
  }

  if (session) {
    const conversations = await prisma.supportConversation.findMany({
      where: { userId: session.userId },
      select: { id: true, customerLastReadAt: true },
    });
    const unreadCounts = await getUnreadMessageCounts(
      conversations,
      "customer",
    );
    return NextResponse.json({
      unreadCount: [...unreadCounts.values()].reduce(
        (total, count) => total + count,
        0,
      ),
    });
  }

  const url = new URL(request.url);
  const conversationId = url.searchParams.get("conversationId");
  const token = request.headers.get("x-support-access-token");
  if (!conversationId && !token) return NextResponse.json({ unreadCount: 0 });
  if (!conversationId || !isValidEntityId(conversationId) || !token) {
    return NextResponse.json(
      { error: "Conversation not found." },
      { status: 404 },
    );
  }

  const conversation = await prisma.supportConversation.findUnique({
    where: { id: conversationId },
    select: {
      id: true,
      userId: true,
      guestAccessTokenHash: true,
      customerLastReadAt: true,
    },
  });
  if (
    !conversation ||
    conversation.userId ||
    !conversation.guestAccessTokenHash
  ) {
    return NextResponse.json(
      { error: "Conversation not found." },
      { status: 404 },
    );
  }
  const actual = createHash("sha256").update(token).digest();
  const expected = Buffer.from(conversation.guestAccessTokenHash, "hex");
  if (expected.length !== actual.length || !timingSafeEqual(actual, expected)) {
    return NextResponse.json(
      { error: "Conversation not found." },
      { status: 404 },
    );
  }

  const unreadCounts = await getUnreadMessageCounts([conversation], "customer");
  return NextResponse.json({
    unreadCount: unreadCounts.get(conversation.id) ?? 0,
  });
}
