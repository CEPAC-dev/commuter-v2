import { redirect } from "next/navigation";
import { Bell } from "lucide-react";
import { getSession } from "@/lib/auth/session";
import { prisma } from "@/lib/db/prisma";
import { ensureDefaultNotificationTemplates } from "@/lib/notifications/ensureDefaultTemplates";
import NotificationCenter from "@/components/admin/NotificationCenter";
import LanguageToggle from "@/components/layout/LanguageToggle";
import { AdminPageContainer, AdminPageHeader } from "@/components/admin/layout";
import { AdminTopbarActions } from "@/components/admin/layout/AdminShell";

export const dynamic = "force-dynamic";

export default async function AdminNotificationsPage() {
  const session = await getSession();
  if (!session || session.role !== "admin") redirect("/admin/signup");

  await ensureDefaultNotificationTemplates(session.userId);
  const [recipients, templates, broadcasts] = await Promise.all([
    prisma.user.findMany({
      where: { role: { in: ["passenger", "driver"] } },
      select: {
        id: true,
        name: true,
        email: true,
        phone: true,
        role: true,
        createdAt: true,
      },
      orderBy: { name: "asc" },
    }),
    prisma.notificationTemplate.findMany({
      where: { createdById: session.userId },
      orderBy: { createdAt: "asc" },
    }),
    prisma.notification.findMany({
      where: { type: "admin_broadcast" },
      orderBy: [{ sentAt: "desc" }, { createdAt: "desc" }],
      take: 12,
    }),
  ]);

  const userById = new Map(recipients.map((u) => [u.id, u]));

  return (
    <AdminPageContainer maxWidth={1180}>
      <AdminPageHeader
        title="Notification center"
        description="Create reusable messages and send targeted in-app notifications."
        icon={Bell}
      />
      <AdminTopbarActions>
        <LanguageToggle />
      </AdminTopbarActions>
      <NotificationCenter
        recipients={recipients.map((user) => ({
          id: user.id,
          name: user.name,
          email: user.email ?? undefined,
          phone: user.phone,
          role: user.role as "passenger" | "driver",
          createdAt: user.createdAt.toISOString(),
        }))}
        initialTemplates={templates.map((template) => ({
          id: template.id,
          name: template.name,
          title: template.title,
          message: template.message,
          titleAr: template.titleAr ?? "",
          messageAr: template.messageAr ?? "",
          icon: template.icon,
          style: template.style,
          linkUrl: template.linkUrl ?? "",
          linkLabel: template.linkLabel ?? "",
          linkLabelAr: template.linkLabelAr ?? "",
        }))}
        initialBroadcasts={broadcasts.map((notification) => {
          const user = userById.get(notification.userId);
          const recipient: {
            id: string;
            name: string;
            email?: string;
            phone?: string;
            role: "passenger" | "driver";
          } = user
            ? {
                id: user.id,
                name: user.name ?? "Unknown user",
                email: user.email ?? undefined,
                phone: user.phone,
                role:
                  user.role === "passenger" || user.role === "driver"
                    ? user.role
                    : "passenger",
              }
            : {
                id: notification.userId || "unknown",
                name: "Unknown user",
                role: "passenger",
              };
          return {
            id: notification.id,
            title: notification.title,
            body: notification.body,
            source: "broadcast" as const,
            createdAt: (
              notification.sentAt ??
              notification.createdAt ??
              new Date()
            ).toISOString(),
            recipient,
            status: (notification.isRead
              ? "read"
              : notification.seenAt
                ? "seen"
                : notification.deliveredAt
                  ? "delivered"
                  : "pending") as "pending" | "delivered" | "seen" | "read",
            deliveredAt: notification.deliveredAt?.toISOString() ?? null,
            seenAt: notification.seenAt?.toISOString() ?? null,
            readAt: notification.readAt?.toISOString() ?? null,
          };
        })}
      />
    </AdminPageContainer>
  );
}
