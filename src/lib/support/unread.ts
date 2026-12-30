import { prisma } from "@/lib/db/prisma";

type SupportConversationReadState = {
  id: string;
  customerLastReadAt?: Date | null;
  adminLastReadAt?: Date | null;
};

export async function getUnreadMessageCounts(
  conversations: SupportConversationReadState[],
  reader: "customer" | "admin",
) {
  const counts = new Map<string, number>();
  if (!conversations.length) return counts;

  const incomingRole = reader === "customer" ? "admin" : "customer";
  const results = await Promise.all(
    conversations.map(async (conv) => {
      const readAt =
        reader === "customer" ? conv.customerLastReadAt : conv.adminLastReadAt;
      const count = await prisma.supportMessage.count({
        where: {
          conversationId: conv.id,
          senderRole: incomingRole,
          ...(readAt ? { createdAt: { gt: readAt } } : {}),
        },
      });
      return [conv.id, count] as const;
    }),
  );

  for (const [id, count] of results) {
    counts.set(id, count);
  }
  return counts;
}
