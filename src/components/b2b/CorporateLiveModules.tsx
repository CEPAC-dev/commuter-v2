"use client";

import { useState } from "react";
import {
  Activity,
  ArrowDownToLine,
  Check,
  CircleDollarSign,
  FileSpreadsheet,
  FileText,
  PackageCheck,
  Plus,
  ShieldCheck,
  SlidersHorizontal,
  TicketCheck,
  Upload,
} from "lucide-react";
import { Badge as UiBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { B2BLang, Employee } from "./mockData";
import {
  formatB2bMoney,
  type B2bLivePortalPayload,
  type B2bOrgMemberDto,
  type B2bOrgPolicyConfig,
  type B2bOrgWalletSummaryDto,
  type B2bOrgWalletTxDto,
  type B2bPackageDto,
  type B2bPurchaseOrderDto,
} from "@/types/b2b";

type CorporateLiveSection =
  | "wallet"
  | "purchaseOrders"
  | "reports"
  | "complaints"
  | "permissions"
  | "settings";

function StatCard({
  icon: Icon,
  label,
  value,
  sub,
  color = "#00C2A8",
}: {
  icon: typeof Activity;
  label: string;
  value: string;
  sub?: string;
  color?: string;
}) {
  return (
    <div className="rounded-[22px] bg-white/85 p-5 shadow-[0_10px_30px_rgba(15,23,42,.045)]">
      <div className="flex items-start justify-between">
        <span
          className="grid h-10 w-10 place-items-center rounded-2xl"
          style={{ background: `${color}18`, color }}
        >
          <Icon size={20} />
        </span>
        {sub && <span className="text-xs font-bold text-emerald-600">{sub}</span>}
      </div>
      <p className="mt-5 text-xs font-bold text-slate-500">{label}</p>
      <p className="mt-1 text-2xl font-extrabold tracking-tight text-[#0B1E3D]">
        {value}
      </p>
    </div>
  );
}

function statusBadgeClass(status: string) {
  const s = status.toLowerCase();
  if (
    ["active", "approved", "funded", "allocation_credit", "resolved", "closed"].includes(
      s,
    )
  ) {
    return "bg-emerald-50 text-emerald-700";
  }
  if (["rejected", "cancelled", "suspended", "frozen"].includes(s)) {
    return "bg-rose-50 text-rose-600";
  }
  return "bg-amber-50 text-amber-700";
}

export function CorporateLiveModulePage({
  section,
  lang,
  portal,
  onPortalChange,
  onToast,
}: {
  section: CorporateLiveSection;
  lang: B2BLang;
  portal: B2bLivePortalPayload;
  onPortalChange: (next: B2bLivePortalPayload) => void;
  onToast: (msg: string) => void;
}) {
  const currency = portal.organization.currencyCode;
  const orgQuery = `?org=${encodeURIComponent(portal.organization.slug)}`;
  const caps = portal.capabilities;

  const [busy, setBusy] = useState(false);
  const [showPoForm, setShowPoForm] = useState(false);
  const [poNumber, setPoNumber] = useState(
    () => `PO-${new Date().getFullYear()}-${String(portal.purchaseOrders.length + 2).padStart(3, "0")}`,
  );
  const [poTitle, setPoTitle] = useState("");
  const [poAmount, setPoAmount] = useState("");

  const [showMemberForm, setShowMemberForm] = useState(false);
  const [memberUserId, setMemberUserId] = useState("");
  const [memberRole, setMemberRole] = useState("hr");

  const [policyDraft, setPolicyDraft] = useState<B2bOrgPolicyConfig>(
    portal.organization.policyConfig,
  );

  const [showPkgForm, setShowPkgForm] = useState(false);
  const [pkgName, setPkgName] = useState("");
  const [pkgNameAr, setPkgNameAr] = useState("");
  const [pkgBudget, setPkgBudget] = useState("3500");
  const [pkgKm, setPkgKm] = useState("450");
  const [pkgDaily, setPkgDaily] = useState("4");
  const [pkgAirport, setPkgAirport] = useState(false);

  async function refreshWalletAndPos() {
    const [wRes, poRes] = await Promise.all([
      fetch(`/api/b2b/wallet${orgQuery}`),
      fetch(`/api/b2b/purchase-orders${orgQuery}`),
    ]);
    const wJson = wRes.ok ? await wRes.json() : null;
    const poJson = poRes.ok ? await poRes.json() : null;
    onPortalChange({
      ...portal,
      wallet: (wJson?.wallet as B2bOrgWalletSummaryDto) ?? portal.wallet,
      walletTransactions:
        (wJson?.transactions as B2bOrgWalletTxDto[]) ??
        portal.walletTransactions,
      purchaseOrders:
        (poJson?.data as B2bPurchaseOrderDto[]) ?? portal.purchaseOrders,
    });
  }

  async function handleCreatePo(e: React.FormEvent) {
    e.preventDefault();
    if (!caps.canCreatePo || busy) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/b2b/purchase-orders${orgQuery}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          poNumber,
          title: poTitle,
          amount: Number(poAmount),
          submitForApproval: true,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to create PO");
      await refreshWalletAndPos();
      setShowPoForm(false);
      setPoTitle("");
      setPoAmount("");
      onToast(
        lang === "ar"
          ? "تم إرسال أمر الشراء للاعتماد"
          : "Purchase order submitted for approval",
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Error");
    } finally {
      setBusy(false);
    }
  }

  async function handlePoAction(poId: string, action: "approve" | "fund") {
    if (busy) return;
    setBusy(true);
    try {
      const res = await fetch(
        `/api/b2b/purchase-orders/${encodeURIComponent(poId)}${orgQuery}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action }),
        },
      );
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Action failed");
      await refreshWalletAndPos();
      onToast(
        action === "approve"
          ? lang === "ar"
            ? "تم اعتماد أمر الشراء"
            : "Purchase order approved"
          : lang === "ar"
            ? "تم تمويل محفظة المؤسسة بنجاح"
            : "Corporate wallet funded",
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Error");
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveMember(e: React.FormEvent) {
    e.preventDefault();
    if (!caps.canManageMembers || busy) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/b2b/members${orgQuery}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          userId: memberUserId.trim(),
          role: memberRole,
          status: "active",
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to save member");
      const listRes = await fetch(`/api/b2b/members${orgQuery}`);
      const listJson = listRes.ok ? await listRes.json() : null;
      onPortalChange({
        ...portal,
        members: (listJson?.data as B2bOrgMemberDto[]) ?? portal.members,
      });
      setShowMemberForm(false);
      setMemberUserId("");
      onToast(
        lang === "ar" ? "تم تحديث صلاحيات العضو" : "Member role saved",
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Error");
    } finally {
      setBusy(false);
    }
  }

  async function handleSavePolicy() {
    if (!caps.canManageSettings || busy) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/b2b/settings${orgQuery}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(policyDraft),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to update settings");
      onPortalChange({
        ...portal,
        organization: {
          ...portal.organization,
          policyConfig: json.policyConfig as B2bOrgPolicyConfig,
        },
      });
      onToast(
        lang === "ar" ? "تم حفظ سياسات المؤسسة" : "Organization policies saved",
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Error");
    } finally {
      setBusy(false);
    }
  }

  async function handleSavePackage(e: React.FormEvent) {
    e.preventDefault();
    if (!caps.canManagePackages || busy) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/b2b/packages${orgQuery}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: pkgName,
          nameAr: pkgNameAr,
          monthlyBudget: Number(pkgBudget),
          monthlyKmLimit: Number(pkgKm),
          dailyTripLimit: Number(pkgDaily) || null,
          allowScheduled: true,
          allowAirport: pkgAirport,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to save package");
      const listRes = await fetch(`/api/b2b/packages${orgQuery}`);
      const listJson = listRes.ok ? await listRes.json() : null;
      onPortalChange({
        ...portal,
        packages: (listJson?.data as B2bPackageDto[]) ?? portal.packages,
      });
      setShowPkgForm(false);
      setPkgName("");
      setPkgNameAr("");
      onToast(lang === "ar" ? "تم حفظ الباقة" : "Package saved");
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Error");
    } finally {
      setBusy(false);
    }
  }

  if (section === "wallet") {
    const w = portal.wallet;
    return (
      <div className="space-y-5">
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard
            icon={CircleDollarSign}
            label={lang === "ar" ? "الرصيد المتاح" : "Available balance"}
            value={formatB2bMoney(w?.available ?? 0, lang, currency)}
            sub={w?.status === "active" ? "Active" : "Frozen"}
          />
          <StatCard
            icon={PackageCheck}
            label={lang === "ar" ? "الرصيد الإجمالي" : "Total balance"}
            value={formatB2bMoney(w?.balance ?? 0, lang, currency)}
            color="#24a36c"
          />
          <StatCard
            icon={Activity}
            label={lang === "ar" ? "المحجوز للرحلات" : "Reserved for trips"}
            value={formatB2bMoney(w?.reserved ?? 0, lang, currency)}
            color="#2d6cdf"
          />
          <StatCard
            icon={Check}
            label={lang === "ar" ? "إجمالي التمويل" : "Total credited"}
            value={formatB2bMoney(w?.totalCredited ?? 0, lang, currency)}
            color="#F5A623"
          />
        </div>

        <section className="overflow-hidden rounded-[24px] bg-white/85 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3 p-5">
            <div>
              <h2 className="font-extrabold text-[#0B1E3D]">
                {lang === "ar"
                  ? "دفتر الأستاذ غير القابل للتعديل"
                  : "Immutable corporate wallet ledger"}
              </h2>
              <p className="mt-1 text-xs text-slate-500">
                {portal.organization.name} · {currency}
              </p>
            </div>
            {caps.canExportReports && (
              <a
                href={`/api/b2b/reports/export${orgQuery}&type=wallet_ledger&format=xlsx`}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#dff3ee] px-3.5 text-xs font-bold text-[#087d70]"
              >
                <ArrowDownToLine size={14} />
                {lang === "ar" ? "تصدير كشف المحفظة (XLSX)" : "Export Ledger (XLSX)"}
              </a>
            )}
          </div>
          <Table className="min-w-[720px]">
            <TableHeader className="text-xs text-[#51677c]">
              <TableRow>
                <TableHead className="p-4 font-bold">
                  {lang === "ar" ? "المرجع" : "Reference"}
                </TableHead>
                <TableHead className="p-4 font-bold">
                  {lang === "ar" ? "الوصف" : "Description"}
                </TableHead>
                <TableHead className="p-4 font-bold">
                  {lang === "ar" ? "النوع" : "Type"}
                </TableHead>
                <TableHead className="p-4 font-bold">
                  {lang === "ar" ? "المبلغ" : "Amount"}
                </TableHead>
                <TableHead className="p-4 font-bold">
                  {lang === "ar" ? "الرصيد بعد" : "Balance after"}
                </TableHead>
                <TableHead className="p-4 font-bold">
                  {lang === "ar" ? "التاريخ" : "Timestamp"}
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {portal.walletTransactions.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={6} className="p-6 text-center text-slate-500">
                    {lang === "ar" ? "لا توجد حركات مالية بعد" : "No wallet transactions yet"}
                  </TableCell>
                </TableRow>
              ) : (
                portal.walletTransactions.map((tx) => (
                  <TableRow key={tx.id} className="border-t border-slate-100">
                    <TableCell className="p-4 font-mono text-xs font-bold text-[#0B1E3D]">
                      {tx.id.slice(-8).toUpperCase()}
                    </TableCell>
                    <TableCell className="p-4 text-sm text-slate-700">
                      {tx.description || "—"}
                    </TableCell>
                    <TableCell className="p-4">
                      <UiBadge
                        className={`rounded-full px-2.5 py-1 text-[11px] font-extrabold ${statusBadgeClass(tx.type)}`}
                      >
                        {tx.type}
                      </UiBadge>
                    </TableCell>
                    <TableCell className="p-4 font-bold text-[#0B1E3D]">
                      {formatB2bMoney(tx.amount, lang, tx.currencyCode)}
                    </TableCell>
                    <TableCell className="p-4 text-slate-600">
                      {formatB2bMoney(tx.balanceAfter, lang, tx.currencyCode)}
                    </TableCell>
                    <TableCell className="p-4 text-xs text-slate-500">
                      {tx.createdAt.slice(0, 16).replace("T", " ")}
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </section>
      </div>
    );
  }

  if (section === "purchaseOrders") {
    const pendingTotal = portal.purchaseOrders
      .filter((p) => p.status === "pending_approval" || p.status === "draft")
      .reduce((acc, p) => acc + p.amount, 0);
    const fundedTotal = portal.purchaseOrders
      .filter((p) => p.status === "funded")
      .reduce((acc, p) => acc + p.amount, 0);

    return (
      <div className="space-y-5">
        <div className="grid gap-4 sm:grid-cols-3">
          <StatCard
            icon={FileText}
            label={lang === "ar" ? "إجمالي أوامر الشراء" : "Purchase orders"}
            value={String(portal.purchaseOrders.length)}
          />
          <StatCard
            icon={Activity}
            label={lang === "ar" ? "بانتظار الاعتماد" : "Pending approval"}
            value={formatB2bMoney(pendingTotal, lang, currency)}
            color="#F5A623"
          />
          <StatCard
            icon={Check}
            label={lang === "ar" ? "الممولة في المحفظة" : "Funded into wallet"}
            value={formatB2bMoney(fundedTotal, lang, currency)}
            color="#24a36c"
          />
        </div>

        <section className="overflow-hidden rounded-[24px] bg-white/85 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3 p-5">
            <div>
              <h2 className="font-extrabold text-[#0B1E3D]">
                {lang === "ar" ? "أوامر الشراء والتمويل" : "Purchase orders & wallet funding"}
              </h2>
              <p className="mt-1 text-xs text-slate-500">
                {lang === "ar"
                  ? "فصل المهام: المحاسب ينشئ ← المدير يعتمد ← المسؤول المالي يموّل المحفظة"
                  : "Separation of duties: Accountant creates → Manager approves → Finance/Admin funds wallet"}
              </p>
            </div>
            {caps.canCreatePo && (
              <Button
                onClick={() => setShowPoForm((v) => !v)}
                className="bg-[#087d70] px-4 text-xs font-bold text-white hover:bg-[#06685f]"
              >
                <Plus className="mx-1 inline" size={14} />
                {lang === "ar" ? "أمر شراء جديد" : "New purchase order"}
              </Button>
            )}
          </div>

          {showPoForm && (
            <form
              onSubmit={handleCreatePo}
              className="mx-5 mb-5 grid gap-3 rounded-2xl border border-slate-200 bg-slate-50/70 p-4 sm:grid-cols-4"
            >
              <input
                required
                value={poNumber}
                onChange={(e) => setPoNumber(e.target.value)}
                placeholder="PO-2026-002"
                className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-sm"
              />
              <input
                required
                value={poTitle}
                onChange={(e) => setPoTitle(e.target.value)}
                placeholder={lang === "ar" ? "عنوان التخصيص" : "Allocation title"}
                className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-sm"
              />
              <input
                required
                type="number"
                min="1"
                step="any"
                value={poAmount}
                onChange={(e) => setPoAmount(e.target.value)}
                placeholder={`${lang === "ar" ? "المبلغ" : "Amount"} (${currency})`}
                className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-sm"
              />
              <Button
                type="submit"
                disabled={busy}
                className="h-10 rounded-xl bg-[#00C2A8] text-xs font-extrabold text-[#0B1E3D]"
              >
                {lang === "ar" ? "إرسال للاعتماد" : "Submit PO"}
              </Button>
            </form>
          )}

          <Table className="min-w-[720px]">
            <TableHeader className="text-xs text-[#51677c]">
              <TableRow>
                <TableHead className="p-4 font-bold">
                  {lang === "ar" ? "رقم الأمر" : "PO Number"}
                </TableHead>
                <TableHead className="p-4 font-bold">
                  {lang === "ar" ? "العنوان" : "Title"}
                </TableHead>
                <TableHead className="p-4 font-bold">
                  {lang === "ar" ? "القيمة" : "Amount"}
                </TableHead>
                <TableHead className="p-4 font-bold">
                  {lang === "ar" ? "الحالة" : "Status"}
                </TableHead>
                <TableHead className="p-4 font-bold">
                  {lang === "ar" ? "التاريخ" : "Created"}
                </TableHead>
                <TableHead className="p-4 font-bold">
                  {lang === "ar" ? "إجراء" : "Action"}
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {portal.purchaseOrders.map((po) => (
                <TableRow key={po.id} className="border-t border-slate-100">
                  <TableCell className="p-4 font-bold text-[#0B1E3D]">
                    {po.poNumber}
                  </TableCell>
                  <TableCell className="p-4 text-slate-700">{po.title}</TableCell>
                  <TableCell className="p-4 font-bold">
                    {formatB2bMoney(po.amount, lang, po.currencyCode)}
                  </TableCell>
                  <TableCell className="p-4">
                    <UiBadge
                      className={`rounded-full px-2.5 py-1 text-[11px] font-extrabold ${statusBadgeClass(po.status)}`}
                    >
                      {po.status}
                    </UiBadge>
                  </TableCell>
                  <TableCell className="p-4 text-xs text-slate-500">
                    {po.createdAt.slice(0, 10)}
                  </TableCell>
                  <TableCell className="p-4 space-x-2">
                    {(po.status === "pending_approval" || po.status === "draft") &&
                      caps.canApprovePo && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handlePoAction(po.id, "approve")}
                          className="rounded-lg bg-amber-100 px-3 py-1.5 text-xs font-bold text-amber-800"
                        >
                          {lang === "ar" ? "اعتماد" : "Approve"}
                        </button>
                      )}
                    {po.status === "approved" && caps.canFundPo && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handlePoAction(po.id, "fund")}
                        className="rounded-lg bg-[#dff3ee] px-3 py-1.5 text-xs font-bold text-[#087d70]"
                      >
                        {lang === "ar" ? "تمويل المحفظة" : "Fund wallet"}
                      </button>
                    )}
                    {po.status === "funded" && (
                      <span className="text-xs font-semibold text-emerald-700">
                        {lang === "ar" ? "مكتمل" : "Funded"}
                      </span>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </section>
      </div>
    );
  }

  if (section === "permissions") {
    return (
      <div className="space-y-5">
        <div className="grid gap-4 sm:grid-cols-3">
          <StatCard
            icon={ShieldCheck}
            label={lang === "ar" ? "دورك الحالي" : "Your active role"}
            value={caps.role}
            sub={caps.isPlatformOverride ? "Platform" : "Tenant"}
          />
          <StatCard
            icon={Check}
            label={lang === "ar" ? "أعضاء المؤسسة" : "Organization members"}
            value={String(portal.members.length)}
            color="#24a36c"
          />
          <StatCard
            icon={FileText}
            label={lang === "ar" ? "سجلات التدقيق" : "Immutable audit entries"}
            value={String(portal.auditLogs.length)}
            color="#2d6cdf"
          />
        </div>

        <section className="overflow-hidden rounded-[24px] bg-white/85 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3 p-5">
            <div>
              <h2 className="font-extrabold text-[#0B1E3D]">
                {lang === "ar"
                  ? "أعضاء المؤسسة والأدوار"
                  : "Corporate roles & permissions"}
              </h2>
              <p className="mt-1 text-xs text-slate-500">
                org_admin · hr · accountant · auditor · operations · manager · employee
              </p>
            </div>
            {caps.canManageMembers && (
              <Button
                onClick={() => setShowMemberForm((v) => !v)}
                className="bg-[#087d70] px-4 text-xs font-bold text-white hover:bg-[#06685f]"
              >
                <Plus className="mx-1 inline" size={14} />
                {lang === "ar" ? "إسناد دور لمستخدم" : "Assign member role"}
              </Button>
            )}
          </div>

          {showMemberForm && (
            <form
              onSubmit={handleSaveMember}
              className="mx-5 mb-5 grid gap-3 rounded-2xl border border-slate-200 bg-slate-50/70 p-4 sm:grid-cols-3"
            >
              <input
                required
                value={memberUserId}
                onChange={(e) => setMemberUserId(e.target.value)}
                placeholder="User ID (24-hex or UUID)"
                className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-sm"
              />
              <select
                value={memberRole}
                onChange={(e) => setMemberRole(e.target.value)}
                className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-sm"
              >
                <option value="org_admin">org_admin</option>
                <option value="hr">hr</option>
                <option value="accountant">accountant</option>
                <option value="auditor">auditor (read/export only)</option>
                <option value="operations">operations</option>
                <option value="manager">manager</option>
                <option value="employee">employee</option>
              </select>
              <Button
                type="submit"
                disabled={busy}
                className="h-10 rounded-xl bg-[#00C2A8] text-xs font-extrabold text-[#0B1E3D]"
              >
                {lang === "ar" ? "حفظ الدور" : "Save membership"}
              </Button>
            </form>
          )}

          <Table className="min-w-[680px]">
            <TableHeader className="text-xs text-[#51677c]">
              <TableRow>
                <TableHead className="p-4 font-bold">
                  {lang === "ar" ? "الاسم" : "Name"}
                </TableHead>
                <TableHead className="p-4 font-bold">
                  {lang === "ar" ? "الهاتف / البريد" : "Contact"}
                </TableHead>
                <TableHead className="p-4 font-bold">
                  {lang === "ar" ? "الدور" : "Role"}
                </TableHead>
                <TableHead className="p-4 font-bold">
                  {lang === "ar" ? "الحالة" : "Status"}
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {portal.members.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={4} className="p-6 text-center text-slate-500">
                    {lang === "ar"
                      ? "لا يوجد أعضاء معينون بعد (أنت تدير المؤسسة بصلاحية المنصة)"
                      : "No explicit tenant members yet (accessing via Commuter platform role)"}
                  </TableCell>
                </TableRow>
              ) : (
                portal.members.map((m) => (
                  <TableRow key={m.id} className="border-t border-slate-100">
                    <TableCell className="p-4 font-bold text-[#0B1E3D]">
                      {m.name}
                    </TableCell>
                    <TableCell className="p-4 text-sm text-slate-600">
                      {m.email || m.phone}
                    </TableCell>
                    <TableCell className="p-4 font-mono text-xs font-bold">
                      {m.role}
                    </TableCell>
                    <TableCell className="p-4">
                      <UiBadge
                        className={`rounded-full px-2.5 py-1 text-[11px] font-extrabold ${statusBadgeClass(m.status)}`}
                      >
                        {m.status}
                      </UiBadge>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </section>

        {caps.canReadAudit && (
          <section className="overflow-hidden rounded-[24px] bg-white/85 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-3 p-5">
              <div>
                <h3 className="font-extrabold text-[#0B1E3D]">
                  {lang === "ar"
                    ? "سجل التدقيق غير القابل للتعديل"
                    : "Immutable governance audit log"}
                </h3>
                <p className="mt-1 text-xs text-slate-500">
                  {lang === "ar"
                    ? "محمي على مستوى PostgreSQL ضد التعديل أو الحذف"
                    : "Protected at PostgreSQL trigger level against UPDATE or DELETE"}
                </p>
              </div>
              <a
                href={`/api/b2b/reports/export${orgQuery}&type=audit_logs&format=xlsx`}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#dff3ee] px-3.5 text-xs font-bold text-[#087d70]"
              >
                <ArrowDownToLine size={14} />
                {lang === "ar" ? "تصدير السجل" : "Export Audit XLSX"}
              </a>
            </div>
            <Table className="min-w-[680px]">
              <TableHeader className="text-xs text-[#51677c]">
                <TableRow>
                  <TableHead className="p-4 font-bold">Action</TableHead>
                  <TableHead className="p-4 font-bold">Entity</TableHead>
                  <TableHead className="p-4 font-bold">Actor Role</TableHead>
                  <TableHead className="p-4 font-bold">Timestamp</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {portal.auditLogs.map((log) => (
                  <TableRow key={log.id} className="border-t border-slate-100">
                    <TableCell className="p-4 font-mono text-xs font-bold text-[#0B1E3D]">
                      {log.action}
                    </TableCell>
                    <TableCell className="p-4 text-xs text-slate-600">
                      {log.entityType}
                      {log.entityId ? ` · ${log.entityId.slice(-6)}` : ""}
                    </TableCell>
                    <TableCell className="p-4 text-xs font-semibold">
                      {log.actorRole ?? "system"}
                    </TableCell>
                    <TableCell className="p-4 text-xs text-slate-500">
                      {log.createdAt.slice(0, 19).replace("T", " ")}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </section>
        )}
      </div>
    );
  }

  if (section === "settings") {
    return (
      <div className="space-y-5">
        <section className="rounded-[24px] bg-white/85 p-5 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-extrabold text-[#0B1E3D]">
                {lang === "ar"
                  ? "سياسات وضوابط المؤسسة"
                  : "Corporate governance & booking policies"}
              </h2>
              <p className="mt-1 text-xs text-slate-500">
                {portal.organization.name} ({portal.organization.regionCode} ·{" "}
                {portal.organization.cityCode} · {currency})
              </p>
            </div>
            {caps.canManageSettings && (
              <Button
                onClick={handleSavePolicy}
                disabled={busy}
                className="bg-[#087d70] px-4 text-xs font-bold text-white hover:bg-[#06685f]"
              >
                <SlidersHorizontal className="mx-1 inline" size={14} />
                {lang === "ar" ? "حفظ السياسات" : "Save policies"}
              </Button>
            )}
          </div>

          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <label className="flex items-center justify-between rounded-2xl border border-slate-200 bg-white p-4 text-sm font-semibold">
              <span>
                {lang === "ar"
                  ? "اعتماد المدير إلزامي لأوامر الشراء"
                  : "Require manager approval on purchase orders"}
              </span>
              <input
                type="checkbox"
                disabled={!caps.canManageSettings}
                checked={policyDraft.requireManagerPoApproval}
                onChange={(e) =>
                  setPolicyDraft((d) => ({
                    ...d,
                    requireManagerPoApproval: e.target.checked,
                  }))
                }
                className="size-4 accent-[#087d70]"
              />
            </label>

            <label className="flex items-center justify-between rounded-2xl border border-slate-200 bg-white p-4 text-sm font-semibold">
              <span>
                {lang === "ar"
                  ? "ترحيل الرصيد الشهري غير المستخدم"
                  : "Roll over unused monthly employee allowance"}
              </span>
              <input
                type="checkbox"
                disabled={!caps.canManageSettings}
                checked={policyDraft.unusedAllowanceRollover}
                onChange={(e) =>
                  setPolicyDraft((d) => ({
                    ...d,
                    unusedAllowanceRollover: e.target.checked,
                  }))
                }
                className="size-4 accent-[#087d70]"
              />
            </label>

            <label className="flex items-center justify-between rounded-2xl border border-slate-200 bg-white p-4 text-sm font-semibold">
              <span>
                {lang === "ar"
                  ? "استثناء رحلات المطار للإدارة التنفيذية"
                  : "Allow airport transfer override for executive roles"}
              </span>
              <input
                type="checkbox"
                disabled={!caps.canManageSettings}
                checked={policyDraft.allowAirportOverrideForLeadership}
                onChange={(e) =>
                  setPolicyDraft((d) => ({
                    ...d,
                    allowAirportOverrideForLeadership: e.target.checked,
                  }))
                }
                className="size-4 accent-[#087d70]"
              />
            </label>

            <label className="flex items-center justify-between rounded-2xl border border-slate-200 bg-white p-4 text-sm font-semibold">
              <span>
                {lang === "ar"
                  ? "مهلة تعديل الجدول قبل الرحلة (دقيقة)"
                  : "Schedule edit cutoff before pickup (minutes)"}
              </span>
              <input
                type="number"
                min="0"
                disabled={!caps.canManageSettings}
                value={policyDraft.allowScheduleEditMinutesBeforePickup}
                onChange={(e) =>
                  setPolicyDraft((d) => ({
                    ...d,
                    allowScheduleEditMinutesBeforePickup: Number(e.target.value),
                  }))
                }
                className="h-9 w-24 rounded-xl border border-slate-200 px-3 text-center text-sm"
              />
            </label>
          </div>
        </section>

        <section className="overflow-hidden rounded-[24px] bg-white/85 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3 p-5">
            <div>
              <h3 className="font-extrabold text-[#0B1E3D]">
                {lang === "ar"
                  ? "باقات الموظفين الشهرية (ميزانية + كيلومترات)"
                  : "Monthly employee packages (budget + KM allowance)"}
              </h3>
              <p className="mt-1 text-xs text-slate-500">
                {lang === "ar"
                  ? "تُطبق على الأدوار افتراضياً ويمكن تخصيصها لكل موظف"
                  : "Assigned to organization roles by default, with per-employee overrides"}
              </p>
            </div>
            {caps.canManagePackages && (
              <Button
                onClick={() => setShowPkgForm((v) => !v)}
                className="bg-[#087d70] px-4 text-xs font-bold text-white hover:bg-[#06685f]"
              >
                <Plus className="mx-1 inline" size={14} />
                {lang === "ar" ? "باقة جديدة / تحديث" : "Add / update package"}
              </Button>
            )}
          </div>

          {showPkgForm && (
            <form
              onSubmit={handleSavePackage}
              className="mx-5 mb-5 grid gap-3 rounded-2xl border border-slate-200 bg-slate-50/70 p-4 sm:grid-cols-6"
            >
              <input
                required
                value={pkgName}
                onChange={(e) => setPkgName(e.target.value)}
                placeholder="Name (e.g. Executive)"
                className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-sm"
              />
              <input
                value={pkgNameAr}
                onChange={(e) => setPkgNameAr(e.target.value)}
                placeholder="الاسم بالعربية"
                className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-sm"
              />
              <input
                required
                type="number"
                min="0"
                value={pkgBudget}
                onChange={(e) => setPkgBudget(e.target.value)}
                placeholder={`Budget (${currency})`}
                className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-sm"
              />
              <input
                required
                type="number"
                min="0"
                value={pkgKm}
                onChange={(e) => setPkgKm(e.target.value)}
                placeholder="Monthly KM"
                className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-sm"
              />
              <label className="flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold">
                <input
                  type="checkbox"
                  checked={pkgAirport}
                  onChange={(e) => setPkgAirport(e.target.checked)}
                  className="size-4 accent-[#087d70]"
                />
                {lang === "ar" ? "مطار" : "Airport"}
              </label>
              <Button
                type="submit"
                disabled={busy}
                className="h-10 rounded-xl bg-[#00C2A8] text-xs font-extrabold text-[#0B1E3D]"
              >
                {lang === "ar" ? "حفظ" : "Save"}
              </Button>
            </form>
          )}

          <Table className="min-w-[680px]">
            <TableHeader className="text-xs text-[#51677c]">
              <TableRow>
                <TableHead className="p-4 font-bold">
                  {lang === "ar" ? "الباقة" : "Package"}
                </TableHead>
                <TableHead className="p-4 font-bold">
                  {lang === "ar" ? "الميزانية الشهرية" : "Monthly budget"}
                </TableHead>
                <TableHead className="p-4 font-bold">
                  {lang === "ar" ? "الحد الكيلومتري" : "Monthly KM"}
                </TableHead>
                <TableHead className="p-4 font-bold">
                  {lang === "ar" ? "رحلات / يوم" : "Daily limit"}
                </TableHead>
                <TableHead className="p-4 font-bold">
                  {lang === "ar" ? "المطار" : "Airport"}
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {portal.packages.map((p) => (
                <TableRow key={p.id} className="border-t border-slate-100">
                  <TableCell className="p-4 font-bold text-[#0B1E3D]">
                    {lang === "ar" ? p.nameAr || p.name : p.name}
                  </TableCell>
                  <TableCell className="p-4 font-semibold">
                    {formatB2bMoney(p.monthlyBudget, lang, currency)}
                  </TableCell>
                  <TableCell className="p-4 text-slate-600">
                    {p.monthlyKmLimit} km
                  </TableCell>
                  <TableCell className="p-4 text-slate-600">
                    {p.dailyTripLimit ?? "∞"}
                  </TableCell>
                  <TableCell className="p-4">
                    <UiBadge
                      className={`rounded-full px-2.5 py-1 text-[11px] font-extrabold ${p.allowAirport ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-600"}`}
                    >
                      {p.allowAirport
                        ? lang === "ar"
                          ? "مسموح"
                          : "Allowed"
                        : lang === "ar"
                          ? "غير مشمول"
                          : "No"}
                    </UiBadge>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </section>
      </div>
    );
  }

  if (section === "complaints") {
    return (
      <div className="space-y-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <StatCard
            icon={TicketCheck}
            label={lang === "ar" ? "إجمالي البلاغات" : "Total corporate tickets"}
            value={String(portal.complaints.length)}
          />
          <StatCard
            icon={Activity}
            label={lang === "ar" ? "قيد المراجعة" : "Open / investigating"}
            value={String(
              portal.complaints.filter(
                (c) => c.status !== "resolved" && c.status !== "closed",
              ).length,
            )}
            color="#F5A623"
          />
        </div>

        <section className="overflow-hidden rounded-[24px] bg-white/85 shadow-sm">
          <div className="p-5">
            <h2 className="font-extrabold text-[#0B1E3D]">
              {lang === "ar"
                ? "بلاغات وحوادث رحلات المؤسسة"
                : "Organization trip reports & incidents"}
            </h2>
          </div>
          <Table className="min-w-[680px]">
            <TableHeader className="text-xs text-[#51677c]">
              <TableRow>
                <TableHead className="p-4 font-bold">Ticket</TableHead>
                <TableHead className="p-4 font-bold">Subject</TableHead>
                <TableHead className="p-4 font-bold">Employee</TableHead>
                <TableHead className="p-4 font-bold">Status</TableHead>
                <TableHead className="p-4 font-bold">Created</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {portal.complaints.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={5} className="p-6 text-center text-slate-500">
                    {lang === "ar"
                      ? "لا توجد شكاوى أو حوادث مسجلة على رحلات المؤسسة"
                      : "No trip complaints or ride incidents recorded for this organization"}
                  </TableCell>
                </TableRow>
              ) : (
                portal.complaints.map((c) => (
                  <TableRow key={c.id} className="border-t border-slate-100">
                    <TableCell className="p-4 font-bold text-[#0B1E3D]">
                      {c.ticketNumber}
                      {c.tripNumber ? ` · TRP-${c.tripNumber}` : ""}
                    </TableCell>
                    <TableCell className="p-4 text-sm text-slate-700">
                      {c.subject}
                    </TableCell>
                    <TableCell className="p-4 text-sm text-slate-600">
                      {c.employeeName}
                    </TableCell>
                    <TableCell className="p-4">
                      <UiBadge
                        className={`rounded-full px-2.5 py-1 text-[11px] font-extrabold ${statusBadgeClass(c.status)}`}
                      >
                        {c.status}
                      </UiBadge>
                    </TableCell>
                    <TableCell className="p-4 text-xs text-slate-500">
                      {c.createdAt.slice(0, 10)}
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </section>
      </div>
    );
  }

  // section === "reports"
  const reportCards = [
    {
      key: "department_spend",
      title:
        lang === "ar"
          ? "تقرير إنفاق الإدارات والميزانيات"
          : "Department spend & allowance utilization",
      desc:
        lang === "ar"
          ? "تفصيل الموظفين والميزانية الشهرية والمستهلك والمحجوز لكل إدارة"
          : "Employee counts, monthly caps, spent, reserved, and remaining balance per department",
    },
    {
      key: "mobility",
      title:
        lang === "ar"
          ? "تقرير حركة الرحلات المؤسسية"
          : "Corporate mobility & trips log",
      desc:
        lang === "ar"
          ? "جميع رحلات المؤسسة مع الموظف والسائق والمسار والتكلفة والحالة"
          : "Full trip history with employee, driver, route, distance, fare, and status",
    },
    {
      key: "wallet_ledger",
      title:
        lang === "ar"
          ? "كشف حساب محفظة المؤسسة"
          : "Corporate wallet financial statement",
      desc:
        lang === "ar"
          ? "جميع حركات التمويل والحجز والتسوية غير القابلة للتعديل"
          : "Every immutable allocation credit, trip reservation, capture, and release",
    },
    {
      key: "audit_logs",
      title:
        lang === "ar"
          ? "سجل الحوكمة والتدقيق الأمني"
          : "Governance & security audit trail",
      desc:
        lang === "ar"
          ? "سجل كامل لجميع الإجراءات والتغييرات الإدارية والمالية للمراجعين"
          : "Complete append-only audit trail of administrative, roster, and financial actions",
    },
  ];

  return (
    <div className="grid gap-4 md:grid-cols-2">
      {reportCards.map((rep) => (
        <div
          key={rep.key}
          className="flex flex-col justify-between rounded-[24px] bg-white/85 p-6 shadow-sm"
        >
          <div>
            <span className="inline-grid h-10 w-10 place-items-center rounded-2xl bg-[#dff3ee] text-[#087d70]">
              <FileSpreadsheet size={20} />
            </span>
            <h3 className="mt-4 text-base font-extrabold text-[#0B1E3D]">
              {rep.title}
            </h3>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-500">
              {rep.desc}
            </p>
          </div>
          <div className="mt-5 flex flex-wrap gap-2">
            <a
              href={`/api/b2b/reports/export${orgQuery}&type=${rep.key}&format=xlsx`}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#087d70] px-4 text-xs font-bold text-white hover:bg-[#06685f]"
            >
              <ArrowDownToLine size={14} />
              XLSX
            </a>
            <a
              href={`/api/b2b/reports/export${orgQuery}&type=${rep.key}&format=csv`}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 text-xs font-bold text-[#0B1E3D] hover:bg-slate-50"
            >
              <ArrowDownToLine size={14} />
              CSV
            </a>
          </div>
        </div>
      ))}
    </div>
  );
}

export function CorporateBulkImportModal({
  lang,
  orgSlug,
  onClose,
  onImported,
  onToast,
}: {
  lang: B2BLang;
  orgSlug: string;
  onClose: () => void;
  onImported: (employees: Employee[]) => void;
  onToast: (msg: string) => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [summary, setSummary] = useState<{
    imported: number;
    updated: number;
    duplicates: number;
    errorCount: number;
  } | null>(null);

  function downloadTemplate() {
    const csv =
      "\uFEFFemployeeCode,name,nameAr,phone,department,departmentAr,packageName,budget,eligible\r\n" +
      "EMP-2001,Ahmed Samir,أحمد سمير,+201012345678,Digital Services,الخدمات الرقمية,Standard,4000,true\r\n";
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "commuter-b2b-employees-template.csv";
    a.click();
    URL.revokeObjectURL(url);
  }

  async function handleUpload() {
    if (!file || uploading) return;
    setUploading(true);
    try {
      const form = new FormData();
      form.append("file", file);
      const res = await fetch(
        `/api/b2b/employees/import?org=${encodeURIComponent(orgSlug)}`,
        {
          method: "POST",
          body: form,
        },
      );
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Import failed");
      setSummary({
        imported: json.imported ?? 0,
        updated: json.updated ?? 0,
        duplicates: json.duplicates ?? 0,
        errorCount: Array.isArray(json.errors) ? json.errors.length : 0,
      });
      if (Array.isArray(json.employees)) {
        onImported(json.employees as Employee[]);
      }
      onToast(
        lang === "ar"
          ? `تم استيراد ${json.imported} وتحديث ${json.updated} موظف`
          : `Imported ${json.imported} and updated ${json.updated} employees`,
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Import error");
    } finally {
      setUploading(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-[#0B1E3D]/45 p-4 backdrop-blur-xs">
      <section className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-extrabold text-[#0B1E3D]">
            {lang === "ar"
              ? "استيراد قائمة الموظفين (XLSX / CSV)"
              : "Bulk import employees (XLSX / CSV)"}
          </h2>
          <button
            type="button"
            onClick={downloadTemplate}
            className="text-xs font-bold text-[#087d70] underline"
          >
            {lang === "ar" ? "تحميل قالب CSV" : "Download CSV template"}
          </button>
        </div>

        <label className="mt-5 block cursor-pointer rounded-xl border border-dashed border-[#00C2A8] bg-[#f0fdfa] p-7 text-center">
          <Upload className="mx-auto text-[#087d70]" size={24} />
          <p className="mt-2 text-sm font-bold text-[#0B1E3D]">
            {file
              ? file.name
              : lang === "ar"
                ? "اختر ملف .xlsx أو .csv"
                : "Choose an .xlsx or .csv roster file"}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            employeeCode, name, nameAr, phone, department, packageName, budget, eligible
          </p>
          <input
            type="file"
            accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            className="hidden"
          />
        </label>

        {summary && (
          <div className="mt-4 rounded-xl bg-emerald-50 p-3 text-xs font-bold text-emerald-800">
            {lang === "ar"
              ? `جديد: ${summary.imported} · محدث: ${summary.updated} · مكرر: ${summary.duplicates} · أخطاء: ${summary.errorCount}`
              : `Imported: ${summary.imported} · Updated: ${summary.updated} · Duplicates: ${summary.duplicates} · Errors: ${summary.errorCount}`}
          </div>
        )}

        <div className="mt-6 flex justify-end gap-2">
          <Button
            type="button"
            variant="ghost"
            onClick={onClose}
            className="h-10 rounded-xl px-4 text-sm font-bold text-slate-500"
          >
            {lang === "ar" ? "إغلاق" : "Close"}
          </Button>
          <Button
            type="button"
            disabled={!file || uploading}
            onClick={handleUpload}
            className="h-10 rounded-xl bg-[#00C2A8] px-4 text-sm font-extrabold text-[#0B1E3D] hover:bg-[#18d3bb]"
          >
            {uploading
              ? lang === "ar"
                ? "جاري الاستيراد..."
                : "Importing..."
              : lang === "ar"
                ? "استيراد الآن"
                : "Import roster"}
          </Button>
        </div>
      </section>
    </div>
  );
}
