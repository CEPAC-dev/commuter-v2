"use client";

import { useState } from "react";
import {
  Activity,
  ArrowDownToLine,
  CalendarDays,
  Check,
  CircleDollarSign,
  FileSpreadsheet,
  FileText,
  Plus,
  ShieldCheck,
  SlidersHorizontal,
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
import type { B2BLang } from "./mockData";
import {
  formatB2bMoney,
  type B2bProviderContractDto,
  type B2bProviderLivePortalPayload,
  type B2bProviderMemberDto,
  type B2bProviderPayoutDto,
  type B2bProviderShiftDto,
  type B2bProviderWalletSummaryDto,
  type B2bProviderWalletTxDto,
} from "@/types/b2b";

export type ProviderLiveSection =
  | "shifts"
  | "contracts"
  | "pricing"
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
    [
      "active",
      "live",
      "approved",
      "paid",
      "trip_earning_credit",
      "completed",
    ].includes(s)
  ) {
    return "bg-emerald-50 text-emerald-700";
  }
  if (["rejected", "cancelled", "terminated", "expired", "suspended"].includes(s)) {
    return "bg-rose-50 text-rose-600";
  }
  return "bg-amber-50 text-amber-700";
}

export function ProviderLiveModulePage({
  section,
  lang,
  providerPortal,
  onProviderChange,
  onToast,
}: {
  section: ProviderLiveSection;
  lang: B2BLang;
  providerPortal: B2bProviderLivePortalPayload;
  onProviderChange: (next: B2bProviderLivePortalPayload) => void;
  onToast: (msg: string) => void;
}) {
  const currency = providerPortal.provider.currencyCode;
  const providerQuery = `?provider=${encodeURIComponent(providerPortal.provider.slug)}`;
  const caps = providerPortal.capabilities;
  const [busy, setBusy] = useState(false);

  // Shift form state
  const [showShiftForm, setShowShiftForm] = useState(false);
  const [shiftName, setShiftName] = useState("Morning core");
  const [shiftNameAr, setShiftNameAr] = useState("الوردية الصباحية الأساسية");
  const [shiftStart, setShiftStart] = useState("06:00");
  const [shiftEnd, setShiftEnd] = useState("14:00");
  const [shiftZone, setShiftZone] = useState("All zones");
  const [shiftTarget, setShiftTarget] = useState("12");
  const [shiftStatus, setShiftStatus] =
    useState<B2bProviderShiftDto["status"]>("live");

  // Contract form state
  const [showContractForm, setShowContractForm] = useState(false);
  const [contractNumber, setContractNumber] = useState(
    () =>
      `CTR-${new Date().getFullYear()}-${String(providerPortal.contracts.length + 2).padStart(3, "0")}`,
  );
  const [contractStart, setContractStart] = useState(() =>
    new Date().toISOString().slice(0, 10),
  );
  const [contractEnd, setContractEnd] = useState(
    () => `${new Date().getFullYear() + 1}-12-31`,
  );
  const [contractValue, setContractValue] = useState("500000");
  const [commissionPct, setCommissionPct] = useState("15");
  const [perKmRate, setPerKmRate] = useState("12");
  const [baseFare, setBaseFare] = useState("35");

  // Payout form state
  const [showPayoutForm, setShowPayoutForm] = useState(false);
  const [payoutNumber, setPayoutNumber] = useState(
    () =>
      `PAY-${new Date().getFullYear()}-${String(providerPortal.payoutRequests.length + 1).padStart(3, "0")}`,
  );
  const [payoutAmount, setPayoutAmount] = useState("");
  const [payoutNote, setPayoutNote] = useState("");

  // Team member form state
  const [showMemberForm, setShowMemberForm] = useState(false);
  const [memberIdentifier, setMemberIdentifier] = useState("");
  const [memberRole, setMemberRole] = useState("operations");

  async function refreshShifts() {
    const res = await fetch(`/api/provider/shifts${providerQuery}`);
    if (!res.ok) return;
    const json = (await res.json()) as { data?: B2bProviderShiftDto[] };
    if (json.data) {
      onProviderChange({ ...providerPortal, shifts: json.data });
    }
  }

  async function refreshWalletAndPayouts() {
    const [walletRes, payoutRes, contractRes] = await Promise.all([
      fetch(`/api/provider/wallet${providerQuery}`),
      fetch(`/api/provider/payouts${providerQuery}`),
      fetch(`/api/provider/contracts${providerQuery}`),
    ]);
    const walletJson = walletRes.ok
      ? ((await walletRes.json()) as {
          wallet?: B2bProviderWalletSummaryDto | null;
          transactions?: B2bProviderWalletTxDto[];
        })
      : null;
    const payoutJson = payoutRes.ok
      ? ((await payoutRes.json()) as { data?: B2bProviderPayoutDto[] })
      : null;
    const contractJson = contractRes.ok
      ? ((await contractRes.json()) as { data?: B2bProviderContractDto[] })
      : null;

    onProviderChange({
      ...providerPortal,
      wallet: walletJson?.wallet ?? providerPortal.wallet,
      walletTransactions:
        walletJson?.transactions ?? providerPortal.walletTransactions,
      payoutRequests: payoutJson?.data ?? providerPortal.payoutRequests,
      contracts: contractJson?.data ?? providerPortal.contracts,
    });
  }

  async function handleSaveShift(e: React.FormEvent) {
    e.preventDefault();
    if (!shiftName.trim()) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/provider/shifts${providerQuery}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: shiftName.trim(),
          nameAr: shiftNameAr.trim() || shiftName.trim(),
          startTime: shiftStart,
          endTime: shiftEnd,
          coverageZone: shiftZone.trim(),
          targetDrivers: Number(shiftTarget) || 1,
          status: shiftStatus,
        }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) {
        onToast(
          json.error ??
            (lang === "ar" ? "فشل حفظ الوردية" : "Failed to save shift"),
        );
        return;
      }
      await refreshShifts();
      setShowShiftForm(false);
      onToast(
        lang === "ar"
          ? "تم حفظ الوردية التشغيلية"
          : "Operational shift saved",
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveContract(e: React.FormEvent) {
    e.preventDefault();
    const val = Number(contractValue);
    if (!contractNumber.trim() || !Number.isFinite(val) || val < 0) return;
    setBusy(true);
    try {
      const bps = Math.round(
        Math.min(100, Math.max(0, Number(commissionPct) || 0)) * 100,
      );
      const res = await fetch(`/api/provider/contracts${providerQuery}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contractNumber: contractNumber.trim(),
          status: "active",
          startDate: contractStart,
          endDate: contractEnd,
          contractValue: val,
          commissionBps: bps,
          perKmRate: Number(perKmRate) || 0,
          baseFare: Number(baseFare) || 0,
        }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) {
        onToast(
          json.error ??
            (lang === "ar" ? "فشل حفظ العقد" : "Failed to save contract"),
        );
        return;
      }
      await refreshWalletAndPayouts();
      setShowContractForm(false);
      onToast(lang === "ar" ? "تم حفظ عقد الأسطول" : "Fleet contract saved");
    } finally {
      setBusy(false);
    }
  }

  async function handleRequestPayout(e: React.FormEvent) {
    e.preventDefault();
    const amt = Number(payoutAmount);
    if (!payoutNumber.trim() || !Number.isFinite(amt) || amt <= 0) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/provider/payouts${providerQuery}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          payoutNumber: payoutNumber.trim(),
          amount: amt,
          note: payoutNote.trim(),
        }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) {
        onToast(
          json.error ??
            (lang === "ar"
              ? "فشل إرسال طلب التسوية"
              : "Failed to request payout"),
        );
        return;
      }
      await refreshWalletAndPayouts();
      setShowPayoutForm(false);
      setPayoutAmount("");
      setPayoutNote("");
      onToast(
        lang === "ar"
          ? "تم حجز المبلغ وإرسال طلب السحب"
          : "Payout requested & funds reserved",
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleReviewPayout(
    payoutId: string,
    action: "approve" | "settle" | "reject",
  ) {
    setBusy(true);
    try {
      const res = await fetch(
        `/api/provider/payouts/${encodeURIComponent(payoutId)}${providerQuery}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action,
            bankReference:
              action === "settle" ? `BNK-${Date.now()}` : undefined,
          }),
        },
      );
      const json = (await res.json()) as { error?: string };
      if (!res.ok) {
        onToast(
          json.error ??
            (lang === "ar" ? "تعذر تحديث الطلب" : "Failed to update payout"),
        );
        return;
      }
      await refreshWalletAndPayouts();
      onToast(
        action === "settle"
          ? lang === "ar"
            ? "تمت تسوية الدفعة نهائياً"
            : "Payout settled"
          : action === "approve"
            ? lang === "ar"
              ? "تم اعتماد طلب الدفع"
              : "Payout approved"
            : lang === "ar"
              ? "تم رفض الطلب وتحرير الرصيد"
              : "Payout rejected & balance released",
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleAddMember(e: React.FormEvent) {
    e.preventDefault();
    if (!memberIdentifier.trim()) return;
    setBusy(true);
    try {
      const isEmail = memberIdentifier.includes("@");
      const res = await fetch(`/api/provider/members${providerQuery}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(isEmail
            ? { email: memberIdentifier.trim() }
            : { userId: memberIdentifier.trim() }),
          role: memberRole,
          status: "active",
        }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) {
        onToast(
          json.error ??
            (lang === "ar" ? "تعذر إضافة العضو" : "Could not add member"),
        );
        return;
      }
      const listRes = await fetch(`/api/provider/members${providerQuery}`);
      if (listRes.ok) {
        const listJson = (await listRes.json()) as {
          data?: B2bProviderMemberDto[];
        };
        if (listJson.data) {
          onProviderChange({ ...providerPortal, members: listJson.data });
        }
      }
      setShowMemberForm(false);
      setMemberIdentifier("");
      onToast(
        lang === "ar" ? "تم حفظ صلاحيات العضو" : "Provider member updated",
      );
    } finally {
      setBusy(false);
    }
  }

  if (section === "shifts") {
    const liveShifts = providerPortal.shifts.filter(
      (s) => s.status === "live",
    ).length;
    const totalAssigned = providerPortal.shifts.reduce(
      (acc, s) => acc + s.assignedDriversCount,
      0,
    );
    const totalTarget = providerPortal.shifts.reduce(
      (acc, s) => acc + s.targetDrivers,
      0,
    );

    return (
      <div className="space-y-5">
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard
            icon={CalendarDays}
            label={lang === "ar" ? "إجمالي الورديات" : "Configured shifts"}
            value={String(providerPortal.shifts.length)}
            sub={providerPortal.provider.cityCode.toUpperCase()}
          />
          <StatCard
            icon={Activity}
            label={lang === "ar" ? "ورديات مباشرة الآن" : "Live shifts"}
            value={String(liveShifts)}
            color="#24a36c"
          />
          <StatCard
            icon={Check}
            label={lang === "ar" ? "السائقون المعيّنون" : "Assigned drivers"}
            value={`${totalAssigned} / ${Math.max(totalTarget, totalAssigned)}`}
            color="#2d6cdf"
          />
          <StatCard
            icon={ShieldCheck}
            label={lang === "ar" ? "سائقون مطابقون" : "Compliant drivers"}
            value={`${providerPortal.drivers.filter((d) => d.compliant).length} / ${providerPortal.drivers.length}`}
            color="#F5A623"
          />
        </div>

        <section className="overflow-hidden rounded-[24px] border border-slate-100 bg-white shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 p-5">
            <div>
              <h2 className="font-extrabold">
                {lang === "ar"
                  ? "جدول الورديات التشغيلية"
                  : "Operational shifts"}
              </h2>
              <p className="mt-1 text-xs text-slate-500">
                {lang === "ar"
                  ? "إدارة فترات عمل السائقين ونطاقات التغطية ومستهدفات التوزيع."
                  : "Manage shift windows, coverage zones, and target driver capacity."}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              {caps.canExportReports && (
                <a
                  href={`/api/provider/reports/export${providerQuery}&type=shifts&format=xlsx`}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-bold text-[#0B1E3D] hover:bg-slate-50"
                >
                  <ArrowDownToLine size={14} />
                  {lang === "ar" ? "تصدير XLSX" : "Export XLSX"}
                </a>
              )}
              {caps.canManageShifts && (
                <Button
                  type="button"
                  onClick={() => setShowShiftForm((v) => !v)}
                  className="h-9 rounded-xl bg-[#087d70] px-3.5 text-xs font-bold text-white hover:bg-[#06685f]"
                >
                  <Plus size={14} className="me-1" />
                  {lang === "ar" ? "إضافة / تحديث وردية" : "Add / update shift"}
                </Button>
              )}
            </div>
          </div>

          {showShiftForm && (
            <form
              onSubmit={handleSaveShift}
              className="grid gap-3 border-b border-slate-100 bg-[#f7fbfa] p-5 sm:grid-cols-3 lg:grid-cols-6"
            >
              <input
                required
                value={shiftName}
                onChange={(e) => setShiftName(e.target.value)}
                placeholder={lang === "ar" ? "اسم الوردية (EN)" : "Shift name"}
                className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-xs"
              />
              <input
                value={shiftNameAr}
                onChange={(e) => setShiftNameAr(e.target.value)}
                placeholder={lang === "ar" ? "الاسم بالعربية" : "Arabic name"}
                className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-xs"
              />
              <div className="grid grid-cols-2 gap-1.5">
                <input
                  required
                  type="time"
                  value={shiftStart}
                  onChange={(e) => setShiftStart(e.target.value)}
                  className="h-10 rounded-xl border border-slate-200 bg-white px-2 text-xs"
                />
                <input
                  required
                  type="time"
                  value={shiftEnd}
                  onChange={(e) => setShiftEnd(e.target.value)}
                  className="h-10 rounded-xl border border-slate-200 bg-white px-2 text-xs"
                />
              </div>
              <input
                value={shiftZone}
                onChange={(e) => setShiftZone(e.target.value)}
                placeholder={lang === "ar" ? "منطقة التغطية" : "Coverage zone"}
                className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-xs"
              />
              <div className="grid grid-cols-2 gap-1.5">
                <input
                  required
                  type="number"
                  min="1"
                  value={shiftTarget}
                  onChange={(e) => setShiftTarget(e.target.value)}
                  placeholder={lang === "ar" ? "المستهدف" : "Target"}
                  className="h-10 rounded-xl border border-slate-200 bg-white px-2.5 text-xs"
                />
                <select
                  value={shiftStatus}
                  onChange={(e) =>
                    setShiftStatus(
                      e.target.value as B2bProviderShiftDto["status"],
                    )
                  }
                  className="h-10 rounded-xl border border-slate-200 bg-white px-2 text-xs"
                >
                  <option value="live">Live</option>
                  <option value="planned">Planned</option>
                  <option value="completed">Completed</option>
                  <option value="cancelled">Cancelled</option>
                </select>
              </div>
              <Button
                type="submit"
                disabled={busy}
                className="h-10 rounded-xl bg-[#087d70] text-xs font-bold text-white hover:bg-[#06685f]"
              >
                {lang === "ar" ? "حفظ" : "Save shift"}
              </Button>
            </form>
          )}

          <Table className="min-w-[780px]">
            <TableHeader>
              <TableRow>
                <TableHead className="p-4 font-bold">
                  {lang === "ar" ? "الوردية" : "Shift"}
                </TableHead>
                <TableHead className="p-4 font-bold">
                  {lang === "ar" ? "الفترة الزمنية" : "Time window"}
                </TableHead>
                <TableHead className="p-4 font-bold">
                  {lang === "ar" ? "نطاق التغطية" : "Coverage zone"}
                </TableHead>
                <TableHead className="p-4 font-bold">
                  {lang === "ar" ? "السائقون (المعيّن / المستهدف)" : "Drivers (assigned / target)"}
                </TableHead>
                <TableHead className="p-4 font-bold">
                  {lang === "ar" ? "الحالة" : "Status"}
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {providerPortal.shifts.map((s) => (
                <TableRow key={s.id}>
                  <TableCell className="p-4 font-bold text-[#0B1E3D]">
                    {lang === "ar" ? s.nameAr || s.name : s.name}
                  </TableCell>
                  <TableCell className="p-4 font-mono text-xs text-slate-600">
                    {s.startTime} – {s.endTime}
                  </TableCell>
                  <TableCell className="p-4 text-sm text-slate-600">
                    {s.coverageZone || "All zones"}
                  </TableCell>
                  <TableCell className="p-4 font-semibold">
                    {s.assignedDriversCount} / {s.targetDrivers}
                  </TableCell>
                  <TableCell className="p-4">
                    <UiBadge
                      className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${statusBadgeClass(s.status)}`}
                    >
                      {s.status}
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

  if (section === "contracts" || section === "pricing") {
    const w = providerPortal.wallet;
    const activeContract =
      providerPortal.contracts.find((c) => c.status === "active") ??
      providerPortal.contracts[0];

    return (
      <div className="space-y-5">
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard
            icon={CircleDollarSign}
            label={
              lang === "ar"
                ? "الرصيد القابل للسحب"
                : "Withdrawable earnings"
            }
            value={formatB2bMoney(w?.withdrawable ?? 0, lang, currency)}
            sub={currency}
          />
          <StatCard
            icon={Activity}
            label={lang === "ar" ? "تسويات قيد المراجعة" : "Pending payouts"}
            value={formatB2bMoney(w?.pendingPayout ?? 0, lang, currency)}
            color="#F5A623"
          />
          <StatCard
            icon={Check}
            label={
              lang === "ar"
                ? "إجمالي صافي الأرباح"
                : "Total net earned"
            }
            value={formatB2bMoney(w?.totalEarned ?? 0, lang, currency)}
            color="#24a36c"
          />
          <StatCard
            icon={SlidersHorizontal}
            label={
              lang === "ar"
                ? "عمولة المنصة النشطة"
                : "Active platform commission"
            }
            value={
              activeContract
                ? `${activeContract.commissionPct}%`
                : "15%"
            }
            sub={
              activeContract
                ? `SLA ${activeContract.slaOnTimeTargetPct}%`
                : undefined
            }
            color="#2d6cdf"
          />
        </div>

        {/* Contracts & Tariffs Section */}
        <section className="overflow-hidden rounded-[24px] border border-slate-100 bg-white shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 p-5">
            <div>
              <h2 className="font-extrabold">
                {section === "pricing"
                  ? lang === "ar"
                    ? "تعريفات العقود ونسب العمولة"
                    : "Contract tariffs & commission rates"
                  : lang === "ar"
                    ? "عقود تشغيل الأسطول"
                    : "Fleet provider contracts"}
              </h2>
              <p className="mt-1 text-xs text-slate-500">
                {lang === "ar"
                  ? "العقود التجارية مع كوميوتر وأسعار الكيلومتر والأجرة الأساسية ومؤشر الالتزام."
                  : "Commercial terms with Commuter: contract value, commission split, base fare, per-km rate, and SLA target."}
              </p>
            </div>
            {caps.canManageContracts && (
              <Button
                type="button"
                onClick={() => setShowContractForm((v) => !v)}
                className="h-9 rounded-xl bg-[#087d70] px-3.5 text-xs font-bold text-white hover:bg-[#06685f]"
              >
                <Plus size={14} className="me-1" />
                {lang === "ar" ? "إضافة / تحديث عقد" : "Add / update contract"}
              </Button>
            )}
          </div>

          {showContractForm && (
            <form
              onSubmit={handleSaveContract}
              className="grid gap-3 border-b border-slate-100 bg-[#f7fbfa] p-5 sm:grid-cols-4 lg:grid-cols-7"
            >
              <input
                required
                value={contractNumber}
                onChange={(e) => setContractNumber(e.target.value)}
                placeholder="CTR-2026-002"
                className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-xs font-mono"
              />
              <input
                required
                type="date"
                value={contractStart}
                onChange={(e) => setContractStart(e.target.value)}
                className="h-10 rounded-xl border border-slate-200 bg-white px-2.5 text-xs"
              />
              <input
                required
                type="date"
                value={contractEnd}
                onChange={(e) => setContractEnd(e.target.value)}
                className="h-10 rounded-xl border border-slate-200 bg-white px-2.5 text-xs"
              />
              <input
                required
                type="number"
                min="0"
                step="0.01"
                value={contractValue}
                onChange={(e) => setContractValue(e.target.value)}
                placeholder={`Value (${currency})`}
                className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-xs"
              />
              <input
                required
                type="number"
                min="0"
                max="100"
                step="0.1"
                value={commissionPct}
                onChange={(e) => setCommissionPct(e.target.value)}
                placeholder="Commission %"
                className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-xs"
              />
              <div className="grid grid-cols-2 gap-1.5">
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={baseFare}
                  onChange={(e) => setBaseFare(e.target.value)}
                  placeholder="Base"
                  className="h-10 rounded-xl border border-slate-200 bg-white px-2 text-xs"
                />
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={perKmRate}
                  onChange={(e) => setPerKmRate(e.target.value)}
                  placeholder="/km"
                  className="h-10 rounded-xl border border-slate-200 bg-white px-2 text-xs"
                />
              </div>
              <Button
                type="submit"
                disabled={busy}
                className="h-10 rounded-xl bg-[#087d70] text-xs font-bold text-white hover:bg-[#06685f]"
              >
                {lang === "ar" ? "حفظ العقد" : "Save contract"}
              </Button>
            </form>
          )}

          <Table className="min-w-[880px]">
            <TableHeader>
              <TableRow>
                <TableHead className="p-4 font-bold">
                  {lang === "ar" ? "رقم العقد" : "Contract #"}
                </TableHead>
                <TableHead className="p-4 font-bold">
                  {lang === "ar" ? "الفترة" : "Term"}
                </TableHead>
                <TableHead className="p-4 font-bold">
                  {lang === "ar" ? "قيمة العقد" : "Contract value"}
                </TableHead>
                <TableHead className="p-4 font-bold">
                  {lang === "ar" ? "الأجرة الأساسية" : "Base fare"}
                </TableHead>
                <TableHead className="p-4 font-bold">
                  {lang === "ar" ? "سعر الكيلومتر" : "Per-km rate"}
                </TableHead>
                <TableHead className="p-4 font-bold">
                  {lang === "ar" ? "عمولة المنصة" : "Commission"}
                </TableHead>
                <TableHead className="p-4 font-bold">
                  {lang === "ar" ? "SLA" : "SLA target"}
                </TableHead>
                <TableHead className="p-4 font-bold">
                  {lang === "ar" ? "الحالة" : "Status"}
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {providerPortal.contracts.map((c) => (
                <TableRow key={c.id}>
                  <TableCell className="p-4 font-mono text-xs font-bold text-[#0B1E3D]">
                    {c.contractNumber}
                  </TableCell>
                  <TableCell className="p-4 text-xs text-slate-600">
                    {c.startDate} → {c.endDate}
                  </TableCell>
                  <TableCell className="p-4 font-bold">
                    {formatB2bMoney(c.contractValue, lang, c.currencyCode)}
                  </TableCell>
                  <TableCell className="p-4 text-sm">
                    {formatB2bMoney(c.baseFare, lang, c.currencyCode)}
                  </TableCell>
                  <TableCell className="p-4 text-sm">
                    {formatB2bMoney(c.perKmRate, lang, c.currencyCode)}
                  </TableCell>
                  <TableCell className="p-4 font-semibold text-[#087d70]">
                    {c.commissionPct}% (
                    {lang === "ar"
                      ? `صافي ${(100 - c.commissionPct).toFixed(1)}%`
                      : `Net ${(100 - c.commissionPct).toFixed(1)}%`}
                    )
                  </TableCell>
                  <TableCell className="p-4 text-xs font-bold">
                    {c.slaOnTimeTargetPct}%
                  </TableCell>
                  <TableCell className="p-4">
                    <UiBadge
                      className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${statusBadgeClass(c.status)}`}
                    >
                      {c.status}
                    </UiBadge>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </section>

        {/* Provider Payout Requests & Immutable Earnings Ledger */}
        <div className="grid gap-5 xl:grid-cols-2">
          <section className="overflow-hidden rounded-[24px] border border-slate-100 bg-white shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 p-5">
              <div>
                <h3 className="font-extrabold">
                  {lang === "ar"
                    ? "طلبات السحب والتسوية المالية"
                    : "Provider payout requests"}
                </h3>
                <p className="mt-1 text-xs text-slate-500">
                  {lang === "ar"
                    ? `تمت تسوية ${formatB2bMoney(w?.totalSettled ?? 0, lang, currency)} حتى الآن.`
                    : `${formatB2bMoney(w?.totalSettled ?? 0, lang, currency)} settled to date.`}
                </p>
              </div>
              <div className="flex gap-2">
                {caps.canExportReports && (
                  <a
                    href={`/api/provider/reports/export${providerQuery}&type=payout_ledger&format=xlsx`}
                    className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-bold text-[#0B1E3D] hover:bg-slate-50"
                  >
                    <ArrowDownToLine size={14} />
                    XLSX
                  </a>
                )}
                {caps.canRequestPayout && (
                  <Button
                    type="button"
                    onClick={() => setShowPayoutForm((v) => !v)}
                    className="h-9 rounded-xl bg-[#087d70] px-3 text-xs font-bold text-white hover:bg-[#06685f]"
                  >
                    <Plus size={14} className="me-1" />
                    {lang === "ar" ? "طلب سحب رصيد" : "Request payout"}
                  </Button>
                )}
              </div>
            </div>

            {showPayoutForm && (
              <form
                onSubmit={handleRequestPayout}
                className="grid gap-2.5 border-b border-slate-100 bg-[#f7fbfa] p-4 sm:grid-cols-4"
              >
                <input
                  required
                  value={payoutNumber}
                  onChange={(e) => setPayoutNumber(e.target.value)}
                  placeholder="PAY-2026-001"
                  className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-xs font-mono"
                />
                <input
                  required
                  type="number"
                  min="1"
                  step="0.01"
                  value={payoutAmount}
                  onChange={(e) => setPayoutAmount(e.target.value)}
                  placeholder={`${lang === "ar" ? "المبلغ" : "Amount"} (${currency})`}
                  className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-xs"
                />
                <input
                  value={payoutNote}
                  onChange={(e) => setPayoutNote(e.target.value)}
                  placeholder={lang === "ar" ? "ملاحظة بنكية" : "Bank / note"}
                  className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-xs"
                />
                <Button
                  type="submit"
                  disabled={busy}
                  className="h-10 rounded-xl bg-[#087d70] text-xs font-bold text-white hover:bg-[#06685f]"
                >
                  {lang === "ar" ? "إرسال الطلب" : "Submit"}
                </Button>
              </form>
            )}

            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="p-4 font-bold">
                    {lang === "ar" ? "المرجع" : "Payout #"}
                  </TableHead>
                  <TableHead className="p-4 font-bold">
                    {lang === "ar" ? "المبلغ" : "Amount"}
                  </TableHead>
                  <TableHead className="p-4 font-bold">
                    {lang === "ar" ? "الحالة" : "Status"}
                  </TableHead>
                  {caps.canReviewPayout && (
                    <TableHead className="p-4 font-bold">
                      {lang === "ar" ? "إجراء المنصة" : "Platform action"}
                    </TableHead>
                  )}
                </TableRow>
              </TableHeader>
              <TableBody>
                {providerPortal.payoutRequests.map((p) => (
                  <TableRow key={p.id}>
                    <TableCell className="p-4 font-mono text-xs font-bold">
                      {p.payoutNumber}
                      {p.bankReference && (
                        <span className="block text-[11px] font-normal text-slate-400">
                          {p.bankReference}
                        </span>
                      )}
                    </TableCell>
                    <TableCell className="p-4 font-bold">
                      {formatB2bMoney(p.amount, lang, p.currencyCode)}
                    </TableCell>
                    <TableCell className="p-4">
                      <UiBadge
                        className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${statusBadgeClass(p.status)}`}
                      >
                        {p.status}
                      </UiBadge>
                    </TableCell>
                    {caps.canReviewPayout && (
                      <TableCell className="p-4">
                        <div className="flex flex-wrap gap-1.5">
                          {p.status === "pending" && (
                            <Button
                              type="button"
                              size="sm"
                              disabled={busy}
                              onClick={() => handleReviewPayout(p.id, "approve")}
                              className="h-7 rounded-lg bg-emerald-600 px-2.5 text-[11px] text-white hover:bg-emerald-700"
                            >
                              {lang === "ar" ? "اعتماد" : "Approve"}
                            </Button>
                          )}
                          {(p.status === "pending" || p.status === "approved") && (
                            <>
                              <Button
                                type="button"
                                size="sm"
                                disabled={busy}
                                onClick={() =>
                                  handleReviewPayout(p.id, "settle")
                                }
                                className="h-7 rounded-lg bg-[#087d70] px-2.5 text-[11px] text-white hover:bg-[#06685f]"
                              >
                                {lang === "ar" ? "تسوية" : "Settle"}
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                disabled={busy}
                                onClick={() =>
                                  handleReviewPayout(p.id, "reject")
                                }
                                className="h-7 rounded-lg border-rose-200 px-2.5 text-[11px] text-rose-600"
                              >
                                {lang === "ar" ? "رفض" : "Reject"}
                              </Button>
                            </>
                          )}
                        </div>
                      </TableCell>
                    )}
                  </TableRow>
                ))}
                {!providerPortal.payoutRequests.length && (
                  <TableRow>
                    <TableCell
                      colSpan={caps.canReviewPayout ? 4 : 3}
                      className="p-6 text-center text-xs text-slate-400"
                    >
                      {lang === "ar"
                        ? "لا توجد طلبات سحب مسجلة بعد."
                        : "No payout requests submitted yet."}
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </section>

          <section className="overflow-hidden rounded-[24px] border border-slate-100 bg-white shadow-sm">
            <div className="border-b border-slate-100 p-5">
              <h3 className="font-extrabold">
                {lang === "ar"
                  ? "دفتر حركات محفظة المزوّد (غير قابل للتعديل)"
                  : "Immutable provider wallet ledger"}
              </h3>
              <p className="mt-1 text-xs text-slate-500">
                {lang === "ar"
                  ? "جميع إيداعات صافي الرحلات وحجوزات السحب والتسويات البنكية."
                  : "Append-only ledger of net trip credits, payout reservations, and bank settlements."}
              </p>
            </div>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="p-4 font-bold">
                    {lang === "ar" ? "النوع" : "Type"}
                  </TableHead>
                  <TableHead className="p-4 font-bold">
                    {lang === "ar" ? "المبلغ" : "Amount"}
                  </TableHead>
                  <TableHead className="p-4 font-bold">
                    {lang === "ar" ? "الرصيد بعد الحركة" : "Balance after"}
                  </TableHead>
                  <TableHead className="p-4 font-bold">
                    {lang === "ar" ? "البيان" : "Description"}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {providerPortal.walletTransactions.slice(0, 12).map((tx) => (
                  <TableRow key={tx.id}>
                    <TableCell className="p-4">
                      <UiBadge
                        className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${statusBadgeClass(tx.type)}`}
                      >
                        {tx.type}
                      </UiBadge>
                    </TableCell>
                    <TableCell className="p-4 font-bold">
                      {formatB2bMoney(tx.amount, lang, tx.currencyCode)}
                    </TableCell>
                    <TableCell className="p-4 text-xs text-slate-600">
                      {formatB2bMoney(tx.balanceAfter, lang, tx.currencyCode)}
                    </TableCell>
                    <TableCell className="p-4 text-xs text-slate-600">
                      {tx.description}
                    </TableCell>
                  </TableRow>
                ))}
                {!providerPortal.walletTransactions.length && (
                  <TableRow>
                    <TableCell
                      colSpan={4}
                      className="p-6 text-center text-xs text-slate-400"
                    >
                      {lang === "ar"
                        ? "لا توجد حركات مالية في المحفظة حتى الآن."
                        : "No ledger entries recorded yet."}
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </section>
        </div>
      </div>
    );
  }

  // section === "settings" (Provider RBAC Team, Compliance & Export Hub, Immutable Audit Log)
  const exportCards: Array<{
    type:
      | "fleet_inventory"
      | "driver_compliance"
      | "shifts"
      | "payout_ledger"
      | "audit_logs";
    titleEn: string;
    titleAr: string;
  }> = [
    {
      type: "fleet_inventory",
      titleEn: "Fleet vehicles inventory",
      titleAr: "سجل أسطول المركبات",
    },
    {
      type: "driver_compliance",
      titleEn: "Driver compliance & license expiry",
      titleAr: "امتثال السائقين وصلاحية الرخص",
    },
    {
      type: "shifts",
      titleEn: "Shifts & capacity roster",
      titleAr: "جدول الورديات والطاقة التشغيلية",
    },
    {
      type: "payout_ledger",
      titleEn: "Provider earnings & payout ledger",
      titleAr: "دفتر الأرباح والتسويات المالية",
    },
    {
      type: "audit_logs",
      titleEn: "Immutable provider audit trail",
      titleAr: "سجل التدقيق الرقابي غير القابل للتعديل",
    },
  ];

  return (
    <div className="space-y-5">
      {caps.canExportReports && (
        <section className="rounded-[24px] border border-slate-100 bg-white p-5 shadow-sm">
          <div className="mb-4 flex items-center gap-2">
            <FileSpreadsheet size={18} className="text-[#087d70]" />
            <h2 className="font-extrabold">
              {lang === "ar"
                ? "مركز تقارير مزوّد الأسطول والامتثال (XLSX / CSV)"
                : "Fleet provider compliance & financial exports (XLSX / CSV)"}
            </h2>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            {exportCards.map((card) => (
              <div
                key={card.type}
                className="flex flex-col justify-between rounded-2xl border border-slate-100 bg-[#f8fcfc] p-3.5"
              >
                <p className="text-xs font-extrabold text-[#0B1E3D]">
                  {lang === "ar" ? card.titleAr : card.titleEn}
                </p>
                <div className="mt-3 flex gap-2">
                  <a
                    href={`/api/provider/reports/export${providerQuery}&type=${card.type}&format=xlsx`}
                    className="inline-flex h-8 flex-1 items-center justify-center gap-1 rounded-lg bg-[#087d70] px-2 text-[11px] font-bold text-white hover:bg-[#06685f]"
                  >
                    <ArrowDownToLine size={12} />
                    XLSX
                  </a>
                  <a
                    href={`/api/provider/reports/export${providerQuery}&type=${card.type}&format=csv`}
                    className="inline-flex h-8 flex-1 items-center justify-center gap-1 rounded-lg border border-slate-200 bg-white px-2 text-[11px] font-bold text-[#0B1E3D] hover:bg-slate-50"
                  >
                    <FileText size={12} />
                    CSV
                  </a>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      <div className="grid gap-5 xl:grid-cols-2">
        <section className="overflow-hidden rounded-[24px] border border-slate-100 bg-white shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 p-5">
            <div>
              <h3 className="font-extrabold">
                {lang === "ar"
                  ? "فريق التشغيل والصلاحيات"
                  : "Provider team & RBAC roles"}
              </h3>
              <p className="mt-1 text-xs text-slate-500">
                {lang === "ar"
                  ? `دورك الحالي: ${caps.role}${caps.isPlatformOverride ? " (Platform)" : ""}`
                  : `Active role: ${caps.role}${caps.isPlatformOverride ? " (Platform override)" : ""}`}
              </p>
            </div>
            {caps.canManageMembers && (
              <Button
                type="button"
                onClick={() => setShowMemberForm((v) => !v)}
                className="h-9 rounded-xl bg-[#087d70] px-3 text-xs font-bold text-white hover:bg-[#06685f]"
              >
                <Plus size={14} className="me-1" />
                {lang === "ar" ? "إضافة عضو" : "Add member"}
              </Button>
            )}
          </div>

          {showMemberForm && (
            <form
              onSubmit={handleAddMember}
              className="grid gap-2.5 border-b border-slate-100 bg-[#f7fbfa] p-4 sm:grid-cols-3"
            >
              <input
                required
                value={memberIdentifier}
                onChange={(e) => setMemberIdentifier(e.target.value)}
                placeholder={
                  lang === "ar" ? "البريد أو معرف المستخدم" : "Email or User ID"
                }
                className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-xs"
              />
              <select
                value={memberRole}
                onChange={(e) => setMemberRole(e.target.value)}
                className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-xs"
              >
                {[
                  "provider_admin",
                  "operations",
                  "manager",
                  "hr",
                  "accountant",
                  "auditor",
                  "driver",
                ].map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
              <Button
                type="submit"
                disabled={busy}
                className="h-10 rounded-xl bg-[#087d70] text-xs font-bold text-white hover:bg-[#06685f]"
              >
                {lang === "ar" ? "حفظ العضو" : "Save member"}
              </Button>
            </form>
          )}

          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="p-4 font-bold">
                  {lang === "ar" ? "الاسم" : "Member"}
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
              {providerPortal.members.map((m) => (
                <TableRow key={m.id}>
                  <TableCell className="p-4">
                    <span className="block font-bold text-[#0B1E3D]">
                      {m.name}
                    </span>
                    <span className="text-xs text-slate-500">
                      {m.email ?? m.phone}
                    </span>
                  </TableCell>
                  <TableCell className="p-4 font-mono text-xs font-bold text-[#087d70]">
                    {m.role}
                  </TableCell>
                  <TableCell className="p-4">
                    <UiBadge
                      className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${statusBadgeClass(m.status)}`}
                    >
                      {m.status}
                    </UiBadge>
                  </TableCell>
                </TableRow>
              ))}
              {!providerPortal.members.length && (
                <TableRow>
                  <TableCell
                    colSpan={3}
                    className="p-6 text-center text-xs text-slate-400"
                  >
                    {lang === "ar"
                      ? "لا يوجد أعضاء معيّنون مباشرة بعد."
                      : "No direct provider memberships assigned yet."}
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </section>

        {caps.canReadAudit && (
          <section className="overflow-hidden rounded-[24px] border border-slate-100 bg-white shadow-sm">
            <div className="border-b border-slate-100 p-5">
              <h3 className="font-extrabold">
                {lang === "ar"
                  ? "سجل التدقيق الرقابي للمزوّد"
                  : "Immutable fleet provider audit log"}
              </h3>
              <p className="mt-1 text-xs text-slate-500">
                {lang === "ar"
                  ? "توثيق كافة التعديلات على المركبات والسائقين والورديات وطلبات السحب."
                  : "Every vehicle, driver, shift, contract, and payout mutation recorded in PostgreSQL."}
              </p>
            </div>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="p-4 font-bold">
                    {lang === "ar" ? "الحدث" : "Action"}
                  </TableHead>
                  <TableHead className="p-4 font-bold">
                    {lang === "ar" ? "الكيان" : "Entity"}
                  </TableHead>
                  <TableHead className="p-4 font-bold">
                    {lang === "ar" ? "الدور" : "Actor role"}
                  </TableHead>
                  <TableHead className="p-4 font-bold">
                    {lang === "ar" ? "التوقيت" : "Timestamp"}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {providerPortal.auditLogs.slice(0, 12).map((log) => (
                  <TableRow key={log.id}>
                    <TableCell className="p-4 font-mono text-xs font-bold text-[#0B1E3D]">
                      {log.action}
                    </TableCell>
                    <TableCell className="p-4 text-xs text-slate-600">
                      {log.entityType}
                    </TableCell>
                    <TableCell className="p-4 text-xs text-slate-600">
                      {log.actorRole ?? "system"}
                    </TableCell>
                    <TableCell className="p-4 text-xs text-slate-500">
                      {new Date(log.createdAt).toLocaleString(
                        lang === "ar" ? "ar-EG" : "en-GB",
                      )}
                    </TableCell>
                  </TableRow>
                ))}
                {!providerPortal.auditLogs.length && (
                  <TableRow>
                    <TableCell
                      colSpan={4}
                      className="p-6 text-center text-xs text-slate-400"
                    >
                      {lang === "ar"
                        ? "لا توجد سجلات تدقيق بعد."
                        : "No audit entries recorded yet."}
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </section>
        )}
      </div>
    </div>
  );
}
