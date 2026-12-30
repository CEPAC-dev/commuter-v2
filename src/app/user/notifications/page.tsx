import { redirect } from "next/navigation";
import Link from "next/link";
import { Bell, CheckCheck } from "lucide-react";
import { getSession } from "@/lib/auth/session";
import { prisma } from "@/lib/db/prisma";
import AppHeader from "@/components/layout/AppHeader";
import EmptyState from "@/components/shared/EmptyState";
import { getServerLocale } from "@/lib/i18n/server";
import {
  intlLocale,
  localeDirection,
  translate,
  type Locale,
} from "@/lib/i18n";

export const metadata = { title: "Notifications — Commuter" };
export const dynamic = "force-dynamic";

function formatTime(value: string, locale: Locale) {
  return new Date(value).toLocaleString(intlLocale(locale), {
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  });
}

export default async function NotificationsPage() {
  const session = await getSession();
  if (!session) redirect("/login?redirect=/user/notifications");
  if (session.role === "admin") redirect("/admin/dashboard");
  const locale = await getServerLocale();

  const notifications = await prisma.notification.findMany({
    where: { userId: session.userId },
    orderBy: { createdAt: "desc" },
    take: 30,
  });

  return (
    <div
      dir="ltr"
      style={{ minHeight: "100dvh", background: "#f8f9fa", direction: "ltr" }}
    >
      <AppHeader
        authed
        email={session.email}
        role={session.role === "driver" ? "driver" : "passenger"}
        variant="app"
        backHref={session.role === "driver" ? "/my-trips" : "/"}
      />
      <main
        style={{ maxWidth: 640, margin: "0 auto", padding: "28px 20px 56px" }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            marginBottom: 20,
          }}
        >
          <div
            dir={localeDirection(locale)}
            style={{ textAlign: locale === "ar" ? "right" : "left" }}
          >
            <h1
              style={{
                margin: 0,
                fontSize: 22,
                fontWeight: 800,
                color: "#0B1E3D",
              }}
            >
              {translate(locale, "notifications.title")}
            </h1>
            <p style={{ margin: "4px 0 0", fontSize: 14, color: "#5A6A7A" }}>
              {translate(locale, "notifications.description")}
            </p>
          </div>
          {notifications.length > 0 ? (
            <form
              action={async () => {
                "use server";
                const session = await getSession();
                if (!session) return;
                await prisma.notification.updateMany({
                  where: { userId: session.userId, isRead: false },
                  data: { isRead: true, readAt: new Date() },
                });
              }}
            >
              <button
                type="submit"
                style={{
                  border: "1px solid #E2E8F0",
                  background: "#fff",
                  borderRadius: 999,
                  padding: "8px 12px",
                  fontWeight: 700,
                  color: "#0B1E3D",
                  cursor: "pointer",
                }}
              >
                <span
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 6,
                  }}
                >
                  <CheckCheck size={16} />
                  {translate(locale, "notifications.mark_all_read")}
                </span>
              </button>
            </form>
          ) : null}
        </div>

        {notifications.length === 0 ? (
          <EmptyState
            icon="🔔"
            title={translate(locale, "notifications.empty_title")}
            description={translate(locale, "notifications.empty_description")}
            action={
              <Link
                href="/my-trips"
                style={{
                  display: "inline-block",
                  padding: "12px 24px",
                  background: "#0B1E3D",
                  color: "#fff",
                  borderRadius: 10,
                  fontWeight: 700,
                  textDecoration: "none",
                }}
              >
                {translate(locale, "my_trips.title")}
              </Link>
            }
          />
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {notifications.map((item) => {
              const data =
                item.data && typeof item.data === "object" && !Array.isArray(item.data)
                  ? (item.data as Record<string, unknown>)
                  : {};
              return (
                <div
                  key={item.id}
                  style={{
                    background: "#fff",
                    borderRadius: 14,
                    border: item.isRead
                      ? "1px solid #eef0f3"
                      : "1px solid #00C2A8",
                    padding: 16,
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      alignItems: "flex-start",
                      justifyContent: "space-between",
                      gap: 10,
                    }}
                  >
                    <div
                      style={{
                        display: "flex",
                        gap: 10,
                        alignItems: "flex-start",
                      }}
                    >
                      <div
                        style={{
                          width: 36,
                          height: 36,
                          borderRadius: 999,
                          background: item.isRead ? "#F3F6F8" : "#E7FAF5",
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "center",
                        }}
                      >
                        <Bell
                          size={16}
                          color={item.isRead ? "#5A6A7A" : "#00C2A8"}
                        />
                      </div>
                      <div
                        dir={localeDirection(locale)}
                        style={{ textAlign: locale === "ar" ? "right" : "left" }}
                      >
                        <div
                          style={{
                            fontSize: 15,
                            fontWeight: 800,
                            color: "#0B1E3D",
                          }}
                        >
                          {locale === "ar" && item.titleAr
                            ? item.titleAr
                            : item.title}
                        </div>
                        <div
                          style={{
                            fontSize: 13,
                            color: "#5A6A7A",
                            marginTop: 4,
                          }}
                        >
                          {locale === "ar" && item.bodyAr
                            ? item.bodyAr
                            : item.body}
                        </div>
                        <div
                          style={{
                            fontSize: 12,
                            color: "#9aa7b4",
                            marginTop: 8,
                          }}
                        >
                          {formatTime(item.createdAt.toISOString(), locale)}
                        </div>
                        {typeof data.linkUrl === "string" &&
                          typeof data.linkLabel === "string" && (
                            <a
                              href={data.linkUrl}
                              style={{
                                display: "inline-flex",
                                alignItems: "center",
                                marginTop: 10,
                                color: "#00806E",
                                fontSize: 12,
                                fontWeight: 800,
                                textDecoration: "none",
                              }}
                            >
                              {locale === "ar" &&
                              typeof data.linkLabelAr === "string" &&
                              data.linkLabelAr
                                ? data.linkLabelAr
                                : data.linkLabel}
                            </a>
                          )}
                      </div>
                    </div>
                    {!item.isRead ? (
                      <span
                        style={{
                          background: "#FFF8E1",
                          color: "#E65100",
                          borderRadius: 999,
                          padding: "4px 8px",
                          fontSize: 11,
                          fontWeight: 700,
                        }}
                      >
                        {translate(locale, "notifications.new")}
                      </span>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </main>
    </div>
  );
}
