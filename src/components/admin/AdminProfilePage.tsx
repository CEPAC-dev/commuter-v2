import { redirect } from "next/navigation";
import AdminProfileForm from "@/components/admin/profile/AdminProfileForm";
import {
  AdminPageContainer,
  AdminPageHeader,
} from "@/components/admin/layout";
import { getSession } from "@/lib/auth/session";
import { prisma } from "@/lib/db/prisma";
import { isValidEntityId } from "@/lib/db/ids";
import { getActiveVerificationMethod } from "@/lib/auth/securityQuestion";
import { getSecurityQuestion } from "@/lib/config/verification";

export default async function AdminProfilePage() {
  const session = await getSession();
  if (!session || session.role !== "admin" || !isValidEntityId(session.userId))
    redirect("/admin/login");

  const [admin, verificationMethod] = await Promise.all([
    prisma.user.findFirst({
      where: { id: session.userId, role: "admin" },
      select: {
        name: true,
        email: true,
        phone: true,
        securityQuestionId: true,
        securityAnswerHash: true,
      },
    }),
    getActiveVerificationMethod(),
  ]);
  if (!admin) redirect("/admin/login");

  const securityQuestion = admin.securityQuestionId
    ? getSecurityQuestion(admin.securityQuestionId)
    : null;
  const hasSecurityQuestion = Boolean(
    securityQuestion && admin.securityAnswerHash,
  );

  return (
    <AdminPageContainer>
      <AdminPageHeader
        title="Profile"
        description="View and manage your admin account information."
      />
      <AdminProfileForm
        initialProfile={{
          name: admin.name ?? "",
          email: admin.email ?? "",
          phone: admin.phone ?? "",
        }}
        verificationMethod={verificationMethod}
        securityQuestion={
          hasSecurityQuestion ? (securityQuestion?.question ?? null) : null
        }
        hasSecurityQuestion={hasSecurityQuestion}
      />
    </AdminPageContainer>
  );
}
