import { NextResponse } from "next/server";
import { adminAuth } from "@/lib/middleware/adminAuth";
import { prisma } from "@/lib/db/prisma";
import { getUnreadMessageCounts } from "@/lib/support/unread";

export async function GET() {
  const auth = await adminAuth();
  if (!auth.authorized) return auth.response;

  const conversations = await prisma.supportConversation.findMany({
    select: { id: true, adminLastReadAt: true },
  });
  const unreadCounts = await getUnreadMessageCounts(conversations, "admin");
  return NextResponse.json({
    unreadCount: [...unreadCounts.values()].reduce(
      (total, count) => total + count,
      0,
    ),
  });
}
