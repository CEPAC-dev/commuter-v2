"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Image from "next/image";
import {
  Activity,
  ArrowDownToLine,
  Bell,
  Building2,
  CalendarDays,
  Car,
  Check,
  CircleDollarSign,
  ClipboardCheck,
  FileBarChart,
  FileText,
  Globe2,
  Headphones,
  LayoutDashboard,
  MapPinned,
  Menu,
  MoreHorizontal,
  PackageCheck,
  PanelLeftClose,
  Plus,
  Route,
  Search,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Star,
  TicketCheck,
  Users,
  X,
} from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  employees as initialEmployees,
  trips as initialTrips,
  vehicles,
  drivers,
  moduleTables,
  nav,
  getTripPoints,
  type B2BLang,
  type B2BRole,
  type Employee,
  type Trip,
} from "./mockData";
import RouteMapOsm from "@/components/shared/RouteMapOsmLoader";
import LiveFleetMap from "./B2BMaps";
import { Badge as UiBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Dialog as UiDialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

export type B2BSection =
  | (typeof nav.corporate)[number]
  | (typeof nav.operations)[number];
type Key = B2BSection;

const copy: Record<B2BLang, Record<string, string>> = {
  ar: {
    corporate: "بوابة الهيئة",
    operations: "بوابة التشغيل",
    demo: "بيانات تجريبية",
    overview: "نظرة عامة",
    employees: "الموظفون",
    trips: "الرحلات",
    wallet: "المحفظة والمالية",
    purchaseOrders: "أوامر الشراء",
    reports: "التقارير والتحليلات",
    complaints: "الشكاوى والتقييمات",
    permissions: "المستخدمون والصلاحيات",
    settings: "إعدادات الشركة",
    live: "المتابعة والتوزيع المباشر",
    fleet: "إدارة الأسطول",
    drivers: "السائقون",
    shifts: "الورديات",
    bookings: "الحجوزات المجدولة",
    sharedTrips: "الرحلات المشتركة",
    support: "دعم العملاء",
    contracts: "العقود وأوامر الشراء",
    pricing: "الأسعار والتعريفات",
    coverage: "نقاط الالتقاط والتغطية",
    hello: "صباح الخير، فهد",
    subtitle: "نظرة فورية على أداء خدمة النقل المؤسسي اليوم.",
    search: "بحث في المنصة",
    addEmployee: "إضافة موظف",
    export: "تصدير التقرير",
    date: "آخر 30 يوماً",
    totalTrips: "إجمالي الرحلات",
    completed: "رحلات مكتملة",
    ongoing: "رحلات جارية",
    budget: "الميزانية المتاحة",
    eligible: "موظفون مؤهلون",
    arrival: "متوسط وقت الوصول",
    tripsVolume: "حجم الرحلات الشهري",
    expenditure: "الإنفاق الشهري",
    recentTrips: "أحدث الرحلات",
    alerts: "تنبيهات تشغيلية",
    noResults: "لا توجد نتائج مطابقة",
    active: "نشط",
    inactive: "غير نشط",
    available: "متاح",
    delayed: "متأخر",
    scheduled: "مجدول",
    cancelled: "ملغي",
    completedStatus: "مكتمل",
    ongoingStatus: "جارية",
    filter: "تصفية",
    all: "الكل",
    import: "استيراد Excel",
    liveVehicles: "مركبات مباشرة",
    requests: "طلبات جديدة",
    dispatch: "توزيع",
    reassign: "إعادة تعيين",
    details: "التفاصيل",
    close: "إغلاق",
    save: "حفظ التغييرات",
    amount: "المبلغ",
    status: "الحالة",
    action: "إجراء",
    id: "المعرف",
    route: "المسار",
    time: "الوقت",
    distance: "المسافة",
    department: "الإدارة",
    employee: "الموظف",
    driver: "السائق",
    vehicle: "المركبة",
    pickup: "الالتقاط",
    dropoff: "الوجهة",
    amountSar: "ر.س",
    language: "English",
  },
  en: {
    corporate: "Authority portal",
    operations: "Operations portal",
    demo: "DEMO DATA",
    overview: "Overview",
    employees: "Employees",
    trips: "Trips",
    wallet: "Wallet & finance",
    purchaseOrders: "Purchase orders",
    reports: "Reports & analytics",
    complaints: "Complaints & ratings",
    permissions: "Users & permissions",
    settings: "Corporate settings",
    live: "Live tracking & dispatch",
    fleet: "Fleet management",
    drivers: "Drivers",
    shifts: "Shifts",
    bookings: "Scheduled bookings",
    sharedTrips: "Shared trips",
    support: "Customer support",
    contracts: "Contracts & POs",
    pricing: "Pricing & tariffs",
    coverage: "Pickup points & coverage",
    hello: "Good morning, Fahad",
    subtitle: "A clear view of today’s corporate transport service.",
    search: "Search workspace",
    addEmployee: "Add employee",
    export: "Export report",
    date: "Last 30 days",
    totalTrips: "Total trips",
    completed: "Completed trips",
    ongoing: "Ongoing trips",
    budget: "Available budget",
    eligible: "Eligible employees",
    arrival: "Avg. arrival time",
    tripsVolume: "Monthly trip volume",
    expenditure: "Monthly expenditure",
    recentTrips: "Recent trips",
    alerts: "Operational alerts",
    noResults: "No matching results",
    active: "Active",
    inactive: "Inactive",
    available: "Available",
    delayed: "Delayed",
    scheduled: "Scheduled",
    cancelled: "Cancelled",
    completedStatus: "Completed",
    ongoingStatus: "Ongoing",
    filter: "Filter",
    all: "All",
    import: "Import Excel",
    liveVehicles: "Live vehicles",
    requests: "New requests",
    dispatch: "Dispatch",
    reassign: "Reassign",
    details: "Details",
    close: "Close",
    save: "Save changes",
    amount: "Amount",
    status: "Status",
    action: "Action",
    id: "ID",
    route: "Route",
    time: "Time",
    distance: "Distance",
    department: "Department",
    employee: "Employee",
    driver: "Driver",
    vehicle: "Vehicle",
    pickup: "Pickup",
    dropoff: "Drop-off",
    amountSar: "SAR",
    language: "العربية",
  },
};

const iconFor: Record<string, typeof LayoutDashboard> = {
  overview: LayoutDashboard,
  employees: Users,
  trips: Route,
  wallet: CircleDollarSign,
  purchaseOrders: FileText,
  reports: FileBarChart,
  complaints: TicketCheck,
  permissions: ShieldCheck,
  settings: Settings,
  live: MapPinned,
  fleet: Car,
  drivers: Users,
  shifts: CalendarDays,
  bookings: ClipboardCheck,
  sharedTrips: Route,
  support: Headphones,
  contracts: FileText,
  pricing: SlidersHorizontal,
  coverage: MapPinned,
};
const monthly = [
  { m: "Jan", trips: 380, spent: 28 },
  { m: "Feb", trips: 470, spent: 34 },
  { m: "Mar", trips: 520, spent: 39 },
  { m: "Apr", trips: 610, spent: 46 },
  { m: "May", trips: 570, spent: 43 },
  { m: "Jun", trips: 720, spent: 55 },
];

function b2bUrl(role: B2BRole, section: Key, lang: B2BLang) {
  const portal = role === "operations" ? "operations" : "authority";
  return `/b2b/${portal}/${section}?lang=${lang}`;
}

function sar(value: number, lang: B2BLang) {
  return lang === "ar"
    ? `${value.toLocaleString("ar-SA")} ر.س`
    : `SAR ${value.toLocaleString("en-SA")}`;
}
function statusTone(status: string) {
  return status === "completed" ||
    status === "available" ||
    status === "Online" ||
    status === "Active"
    ? "bg-emerald-50 text-emerald-700"
    : status === "delayed" ||
        status === "Maintenance" ||
        status === "cancelled" ||
        status === "Offline"
      ? "bg-rose-50 text-rose-600"
      : "bg-amber-50 text-amber-700";
}

export default function B2BExperience({
  initialSection = "overview",
  initialRole = "corporate",
  initialLang = "ar",
}: {
  initialSection?: Key;
  initialRole?: B2BRole;
  initialLang?: B2BLang;
}) {
  const router = useRouter();
  const lang = initialLang;
  const role = initialRole;
  const section = initialSection;
  const [collapsed, setCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [employees, setEmployees] = useState<Employee[]>(initialEmployees);
  const [trips, setTrips] = useState<Trip[]>(initialTrips);
  const [dialog, setDialog] = useState<
    "employee" | "dispatch" | "import" | null
  >(null);
  const [toast, setToast] = useState("");
  const t = (key: string) => copy[lang][key] ?? key;
  const rtl = lang === "ar";
  useEffect(() => {
    const stored = localStorage.getItem("commuter-b2b-demo");
    if (stored) {
      try {
        const v = JSON.parse(stored);
        window.setTimeout(() => {
          if (v.employees) setEmployees(v.employees);
          if (v.trips) setTrips(v.trips);
        }, 0);
      } catch {}
    }
  }, []);
  useEffect(() => {
    localStorage.setItem(
      "commuter-b2b-demo",
      JSON.stringify({ employees, trips }),
    );
  }, [employees, trips]);
  useEffect(() => {
    if (!toast) return;
    const id = window.setTimeout(() => setToast(""), 2600);
    return () => window.clearTimeout(id);
  }, [toast]);
  const setDemo = (message: string) => setToast(message);
  const navItems = nav[role];
  const title = t(section);
  const sectionKey = (key: Key) => {
    setSearch("");
    setMobileMenuOpen(false);
    router.push(b2bUrl(role, key, lang), { scroll: false });
  };
  const switchPortal = () => {
    const nextRole = role === "corporate" ? "operations" : "corporate";
    setSearch("");
    setMobileMenuOpen(false);
    router.push(b2bUrl(nextRole, "overview", lang), { scroll: false });
  };
  const switchLanguage = () => {
    const nextLang = lang === "ar" ? "en" : "ar";
    router.replace(b2bUrl(role, section, nextLang), { scroll: false });
  };
  return (
    <div
      dir={rtl ? "rtl" : "ltr"}
      style={{ fontFamily: "Cairo, Arial, sans-serif" }}
      className="min-h-screen bg-[#dfe8ea] p-0 text-[#0B1E3D] [&_button:not(:disabled)]:cursor-pointer"
      onKeyDownCapture={(event) => {
        if (mobileMenuOpen && event.key === "Escape") {
          setMobileMenuOpen(false);
        }
      }}
    >
      <div className="flex min-h-screen bg-[#f5f6f2] lg:min-h-[calc(100vh-3rem)] lg:rounded-[32px] lg:shadow-[0_24px_70px_rgba(11,30,61,.14)]">
        {mobileMenuOpen && (
          <div className="fixed inset-0 z-40 lg:hidden">
            <button
              type="button"
              aria-label={lang === "ar" ? "إغلاق القائمة" : "Close navigation"}
              onClick={() => setMobileMenuOpen(false)}
              className="absolute inset-0 bg-slate-950/45"
            />
            <aside
              id="mobile-navigation"
              role="dialog"
              aria-modal="true"
              aria-label={lang === "ar" ? "التنقل" : "Navigation"}
              className={`absolute inset-y-0 flex w-[min(84vw,300px)] flex-col overflow-y-auto bg-[#f8fcfc] px-3 py-5 text-[#0B1E3D] shadow-2xl ${
                rtl ? "right-0" : "left-0"
              }`}
            >
              <div className="flex h-11 items-center justify-between px-2">
                <div className="flex items-center gap-3">
                  <Image
                    src="/assets/images/commuterLogo.png"
                    alt="Commuter"
                    width={44}
                    height={37}
                    className="h-9 w-10 object-contain"
                  />
                  <span className="text-xl font-black tracking-tight">
                    commuter
                  </span>
                </div>
                <button
                  type="button"
                  aria-label={lang === "ar" ? "إغلاق القائمة" : "Close menu"}
                  onClick={() => setMobileMenuOpen(false)}
                  className="rounded-lg p-2 text-slate-500 hover:bg-[#e7f5f3]"
                >
                  <X size={18} />
                </button>
              </div>
              <div className="mt-7 rounded-2xl border border-[#cde9e4] bg-[#eaf8f6] p-3">
                <p className="text-[11px] font-bold text-[#087d70]">
                  {t("demo")}
                </p>
                <p className="mt-1 text-sm font-bold text-[#0B1E3D]">
                  الهيئة العامة للخدمات
                </p>
                <p className="mt-1 text-xs text-slate-500">Riyadh · KSA</p>
              </div>
              <nav className="mt-6 flex-1 space-y-1">
                {navItems.map((item) => {
                  const Icon = iconFor[item];
                  const active = section === item;
                  return (
                    <button
                      key={item}
                      type="button"
                      aria-current={active ? "page" : undefined}
                      onClick={() => sectionKey(item)}
                      className={`flex min-h-11 w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold transition ${
                        active
                          ? "bg-[#087d70] text-white shadow-md shadow-[#087d70]/20"
                          : "text-[#28415f] hover:bg-[#e7f5f3] hover:text-[#087d70]"
                      }`}
                    >
                      <Icon size={18} className="shrink-0" />
                      <span>{t(item)}</span>
                    </button>
                  );
                })}
              </nav>
              <button
                type="button"
                onClick={switchPortal}
                className="flex min-h-11 items-center gap-3 rounded-xl border border-[#cde9e4] bg-white px-3 py-3 text-sm font-bold text-[#087d70] hover:bg-[#e7f5f3]"
              >
                <Building2 size={18} />
                <span>
                  {role === "corporate" ? t("operations") : t("corporate")}
                </span>
              </button>
            </aside>
          </div>
        )}
        <aside
          className={`${collapsed ? "w-[76px]" : "w-[264px]"} sticky top-0 hidden h-[100vh] shrink-0 self-start flex-col border-e border-[#dce7ee] bg-[#f8fcfc] px-3 py-5 text-[#0B1E3D] transition-[width] duration-300 lg:flex`}
        >
          <div className="flex h-11 items-center justify-between px-2">
            <div className="flex items-center gap-3 overflow-hidden">
              <Image
                src="/assets/images/commuterLogo.png"
                alt="Commuter"
                width={44}
                height={37}
                priority
                className="h-9 w-10 shrink-0 object-contain"
              />
              {!collapsed && (
                <span className="text-xl font-black tracking-tight">
                  commuter
                </span>
              )}
            </div>
            <button
              type="button"
              aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
              onClick={() => setCollapsed(!collapsed)}
              className="rounded-lg p-2 text-slate-500 hover:bg-[#e7f5f3]"
            >
              <PanelLeftClose size={18} />
            </button>
          </div>
          {!collapsed && (
            <div className="mt-7 rounded-2xl border border-[#cde9e4] bg-[#eaf8f6] p-3">
              <p className="text-[11px] font-bold text-[#087d70]">
                {t("demo")}
              </p>
              <p className="mt-1 text-sm font-bold text-[#0B1E3D]">
                الهيئة العامة للخدمات
              </p>
              <p className="mt-1 text-xs text-slate-500">Riyadh · KSA</p>
            </div>
          )}
          <nav className="mt-6 flex-1 space-y-1">
            {navItems.map((item) => {
              const Icon = iconFor[item];
              const active = section === item;
              return (
                <button
                  key={item}
                  onClick={() => sectionKey(item)}
                  title={t(item)}
                  className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold transition ${active ? "bg-[#087d70] text-white shadow-md shadow-[#087d70]/20" : "text-[#28415f] hover:bg-[#e7f5f3] hover:text-[#087d70]"}`}
                >
                  <Icon size={18} className="shrink-0" />
                  {!collapsed && <span>{t(item)}</span>}
                </button>
              );
            })}
          </nav>
          <button
            onClick={switchPortal}
            className="flex items-center gap-3 rounded-xl border border-[#cde9e4] bg-white px-3 py-3 text-sm font-bold text-[#087d70] hover:bg-[#e7f5f3]"
          >
            <Building2 size={18} />
            {!collapsed && (
              <span>
                {role === "corporate" ? t("operations") : t("corporate")}
              </span>
            )}
          </button>
        </aside>
        <main
          className={`min-w-0 flex-1 ${
            rtl
              ? "bg-[radial-gradient(circle_at_12%_0%,#d1ffee_0,transparent_28%),linear-gradient(135deg,#ffffff_0%,#f0f7f6_100%)]"
              : "bg-[radial-gradient(circle_at_88%_0%,#d1ffee_0,transparent_28%),linear-gradient(135deg,#ffffff_0%,#f0f7f6_100%)]"
          }`}
        >
          <header className="sticky top-0 z-20 flex h-[76px] items-center justify-between bg-transparent px-5 md:px-8">
            <div className="flex items-center gap-3">
              <button
                type="button"
                aria-label={lang === "ar" ? "فتح القائمة" : "Open navigation"}
                aria-expanded={mobileMenuOpen}
                aria-controls={mobileMenuOpen ? "mobile-navigation" : undefined}
                onClick={() => setMobileMenuOpen((open) => !open)}
                className="rounded-2xl bg-white/70 p-2 lg:hidden"
              >
                {mobileMenuOpen ? <X size={20} /> : <Menu size={20} />}
              </button>
              <div className="hidden items-center gap-2 rounded-2xl bg-white/70 px-3 py-2 shadow-sm md:flex">
                <Search size={17} className="text-slate-400" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={t("search")}
                  className="w-48 bg-transparent text-sm outline-none placeholder:text-slate-400"
                />
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={switchLanguage}
                className="inline-flex items-center gap-2 rounded-2xl bg-white/75 px-3 py-2 text-xs font-bold shadow-sm hover:bg-white"
              >
                <Globe2 size={16} />
                {t("language")}
              </button>
              <button
                type="button"
                aria-label="Notifications"
                className="relative rounded-2xl bg-white/75 p-2 text-slate-600 shadow-sm hover:bg-white"
              >
                <Bell size={19} />
                <i className="absolute right-2 top-2 h-2 w-2 rounded-full bg-[#F5A623]" />
              </button>
              <div className="grid h-9 w-9 place-items-center rounded-2xl bg-[#0B1E3D] text-xs font-black text-white">
                فـ
              </div>
            </div>
          </header>
          <div className="mx-auto max-w-[1580px] p-5 pt-2 md:p-8 md:pt-3">
            <div className="mb-7 flex flex-wrap items-end justify-between gap-4">
              <div>
                <div className="mb-2 inline-flex items-center gap-2 rounded-full bg-[#dff3ee] px-3 py-1 text-[11px] font-extrabold text-[#087d70]">
                  <span className="h-1.5 w-1.5 rounded-full bg-[#00C2A8]" />
                  {t(role)}
                </div>
                <h1 className="text-2xl font-extrabold tracking-tight md:text-3xl">
                  {title}
                </h1>
                <p className="mt-1 text-sm text-slate-500">
                  {section === "overview"
                    ? t("subtitle")
                    : "Commuter Mobility-as-a-Service · Riyadh"}
                </p>
              </div>
              <div className="flex gap-2">
                <button className="rounded-4xl bg-white/75 px-5 py-4 text-xs font-bold shadow-sm hover:bg-white">
                  <CalendarDays className="mx-1 inline" size={15} />
                  {t("date")}
                </button>
                {section === "employees" && (
                  <Button
                    onClick={() => setDialog("employee")}
                    className="h-10 rounded-2xl bg-[#087d70] px-3 text-xs font-bold text-white shadow-lg shadow-[#087d70]/20 hover:bg-[#06685f]"
                  >
                    <Plus className="mx-1 inline" size={15} />
                    {t("addEmployee")}
                  </Button>
                )}
                {["reports", "wallet"].includes(section) && (
                  <Button
                    onClick={() => downloadReport(lang)}
                    className="h-10 rounded-2xl bg-[#00C2A8] px-3 text-xs font-bold text-[#0B1E3D] hover:bg-[#18d3bb]"
                  >
                    <ArrowDownToLine className="mx-1 inline" size={15} />
                    {t("export")}
                  </Button>
                )}
              </div>
            </div>
            {section === "overview" ? (
              <Overview
                role={role}
                lang={lang}
                t={t}
                trips={trips}
                employees={employees}
                onNavigate={sectionKey}
              />
            ) : section === "live" ? (
              <LiveDispatch
                lang={lang}
                t={t}
                trips={trips}
                onDispatch={() => setDialog("dispatch")}
              />
            ) : section === "employees" ? (
              <Employees
                lang={lang}
                t={t}
                data={employees}
                search={search}
                setData={setEmployees}
                onImport={() => setDialog("import")}
              />
            ) : section === "trips" ||
              section === "bookings" ||
              section === "sharedTrips" ? (
              <Trips
                lang={lang}
                t={t}
                data={trips}
                search={search}
                kind={section as "trips" | "bookings" | "sharedTrips"}
                onDispatch={() => setDialog("dispatch")}
              />
            ) : (
              <ModuleManagementPage
                section={section}
                lang={lang}
                t={t}
                onToast={setDemo}
              />
            )}
          </div>
        </main>
      </div>
      {dialog && (
        <Dialog
          type={dialog}
          lang={lang}
          t={t}
          close={() => setDialog(null)}
          employees={employees}
          setEmployees={setEmployees}
          trips={trips}
          setTrips={setTrips}
          toast={setDemo}
        />
      )}{" "}
      {toast && (
        <div className="fixed bottom-6 left-1/2 z-50 -translate-x-1/2 rounded-xl bg-[#087d70] px-5 py-3 text-sm font-bold text-white shadow-2xl">
          {toast}
        </div>
      )}
    </div>
  );
}

function Metric({
  icon: Icon,
  label,
  value,
  note,
  color = "#00C2A8",
}: {
  icon: typeof Route;
  label: string;
  value: string;
  note: string;
  color?: string;
}) {
  return (
    <div className="rounded-[22px] bg-white/80 p-5 shadow-[0_10px_30px_rgba(15,23,42,.045)] transition hover:-translate-y-0.5 hover:bg-white hover:shadow-lg">
      <div className="flex items-start justify-between">
        <span
          className="grid h-10 w-10 place-items-center rounded-2xl"
          style={{ background: `${color}18`, color }}
        >
          <Icon size={20} />
        </span>
        <span className="text-xs font-bold text-emerald-600">{note}</span>
      </div>
      <p className="mt-5 text-xs font-bold text-slate-500">{label}</p>
      <p className="mt-1 text-2xl font-extrabold tracking-tight">{value}</p>
    </div>
  );
}
function Overview({
  role,
  lang,
  t,
  trips,
  employees,
  onNavigate,
}: {
  role: B2BRole;
  lang: B2BLang;
  t: (x: string) => string;
  trips: Trip[];
  employees: Employee[];
  onNavigate: (x: Key) => void;
}) {
  const operational = role === "operations";
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Metric
          icon={operational ? Car : Route}
          label={operational ? t("liveVehicles") : t("totalTrips")}
          value={operational ? "42" : "2,842"}
          note="+12.8%"
        />
        <Metric
          icon={Check}
          label={operational ? t("completed") : t("completed")}
          value={operational ? "186" : "2,605"}
          note="+8.4%"
          color="#24a36c"
        />
        <Metric
          icon={Activity}
          label={operational ? t("ongoing") : t("eligible")}
          value={
            operational
              ? "18"
              : String(employees.filter((e) => e.eligible).length * 106)
          }
          note="Live"
          color="#2d6cdf"
        />
        <Metric
          icon={CircleDollarSign}
          label={operational ? t("arrival") : t("budget")}
          value={operational ? "6.4 min" : sar(284650, lang)}
          note="-1.2%"
          color="#F5A623"
        />
      </div>
      {!operational && (
        <div className="mt-4 grid gap-3 rounded-2xl bg-white/65 p-4 sm:grid-cols-2 xl:grid-cols-4">
          <div>
            <p className="text-xs text-slate-500">
              {lang === "ar" ? "الرحلات الملغاة" : "Cancelled trips"}
            </p>
            <p className="mt-1 text-lg font-extrabold">
              84 <span className="text-xs font-medium text-rose-600">2.9%</span>
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-500">
              {lang === "ar" ? "الرصيد المحجوز" : "Reserved balance"}
            </p>
            <p className="mt-1 text-lg font-extrabold">{sar(38920, lang)}</p>
          </div>
          <div>
            <p className="text-xs text-slate-500">
              {lang === "ar" ? "المتبقي من الميزانية" : "Remaining budget"}
            </p>
            <p className="mt-1 text-lg font-extrabold">{sar(661530, lang)}</p>
          </div>
          <div>
            <p className="text-xs text-slate-500">
              {lang === "ar" ? "متوسط تقييم السائقين" : "Average driver rating"}
            </p>
            <p className="mt-1 text-lg font-extrabold">
              4.8 <span className="text-xs font-medium text-[#F5A623]">★</span>
            </p>
          </div>
        </div>
      )}
      <div className="mt-5 grid gap-5 xl:grid-cols-[1.35fr_.85fr]">
        <Chart title={t("tripsVolume")}>
          <ResponsiveContainer width="100%" height={250}>
            <BarChart data={monthly}>
              <CartesianGrid vertical={false} stroke="#edf1f6" />
              <XAxis dataKey="m" axisLine={false} tickLine={false} />
              <YAxis axisLine={false} tickLine={false} />
              <Tooltip />
              <Bar dataKey="trips" fill="#00C2A8" radius={[7, 7, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </Chart>
        <Chart title={t("expenditure")}>
          <ResponsiveContainer width="100%" height={250}>
            <LineChart data={monthly}>
              <CartesianGrid vertical={false} stroke="#edf1f6" />
              <XAxis dataKey="m" axisLine={false} tickLine={false} />
              <YAxis axisLine={false} tickLine={false} />
              <Tooltip />
              <Line
                dataKey="spent"
                stroke="#0B1E3D"
                strokeWidth={3}
                dot={{ fill: "#F5A623", r: 4 }}
              />
            </LineChart>
          </ResponsiveContainer>
        </Chart>
      </div>
      <div className="mt-5 grid gap-5 xl:grid-cols-[1.35fr_.85fr]">
        <div className="rounded-2xl overflow-x-scroll">
          <div className="flex items-center justify-between p-5">
            <h2 className="font-extrabold">{t("recentTrips")}</h2>
            <button
              onClick={() => onNavigate("trips")}
              className="text-xs font-bold text-[#087d70]"
            >
              {t("details")}
            </button>
          </div>
          <TripRows trips={trips.slice(0, 4)} lang={lang} t={t} />
        </div>
        <div className="rounded-2xl border border-slate-100 bg-white p-5 shadow-[0_10px_30px_rgba(15,23,42,.04)]">
          <h2 className="font-extrabold">{t("alerts")}</h2>
          {[
            ["RYD 6619", "Maintenance inspection due", "amber"],
            ["TRP-58277", "Pickup delayed by 8 minutes", "rose"],
            ["PO-2026-048", "Awaiting financial approval", "blue"],
          ].map(([a, b, c]) => (
            <div
              key={a}
              className="mt-4 flex gap-3 border-b border-slate-100 pb-4 last:border-0"
            >
              <span className={`mt-1 h-2 w-2 rounded-full bg-${c}-400`} />
              <div>
                <p className="text-sm font-bold">{b}</p>
                <p className="mt-1 text-xs text-slate-400">
                  {a} · {lang === "ar" ? "منذ 12 دقيقة" : "12 min ago"}
                </p>
              </div>
            </div>
          ))}
        </div>
      </div>
    </>
  );
}
function Chart({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <Card className="gap-0 rounded-[24px] bg-white/80 py-0 shadow-[0_10px_30px_rgba(15,23,42,.04)] ring-0">
      <CardHeader className="mb-4 flex justify-between px-5 pt-5">
        <CardTitle className="font-extrabold">{title}</CardTitle>
        <MoreHorizontal size={20} className="text-slate-400" />
      </CardHeader>
      <CardContent className="px-5 pb-5">{children}</CardContent>
    </Card>
  );
}
function Badge({
  value,
  lang,
  t,
}: {
  value: string;
  lang: B2BLang;
  t: (x: string) => string;
}) {
  void lang;
  const label =
    value === "completed"
      ? t("completedStatus")
      : value === "ongoing"
        ? t("ongoingStatus")
        : value === "scheduled"
          ? t("scheduled")
          : value === "delayed"
            ? t("delayed")
            : value === "cancelled"
              ? t("cancelled")
              : value;
  return (
    <UiBadge
      className={`h-auto rounded-full px-2.5 py-1 text-[11px] font-extrabold ${statusTone(value)}`}
    >
      {label}
    </UiBadge>
  );
}
function TripRows({
  trips,
  lang,
  t,
  showHeaders = false,
  onShowDetails,
}: {
  trips: Trip[];
  lang: B2BLang;
  t: (x: string) => string;
  showHeaders?: boolean;
  onShowDetails?: (trip: Trip) => void;
}) {
  return (
    <Table
      className={`${showHeaders ? "min-w-[980px]" : "min-w-[760px]"} text-right`}
    >
      {showHeaders && (
        <TableHeader className="text-xs text-slate-500">
          <TableRow>
            <TableHead className="p-4 text-right">{t("id")}</TableHead>
            <TableHead className="p-4 text-right">{t("employee")}</TableHead>
            <TableHead className="p-4 text-right">{t("route")}</TableHead>
            <TableHead className="p-4 text-right">{t("time")}</TableHead>
            <TableHead className="p-4 text-right">{t("distance")}</TableHead>
            <TableHead className="p-4 text-right">{t("status")}</TableHead>
            <TableHead className="p-4 text-right">{t("amount")}</TableHead>
            {onShowDetails && (
              <TableHead className="p-4 text-right">{t("details")}</TableHead>
            )}
          </TableRow>
        </TableHeader>
      )}
      <TableBody>
        {trips.map((trip) => (
          <TableRow
            key={trip.id}
            className="border-t border-b-0 border-slate-100"
          >
            <TableCell className="p-4 font-mono text-xs font-bold text-slate-500">
              {trip.id}
            </TableCell>
            <TableCell className="p-4">
              <p className="font-bold">
                {lang === "ar" ? trip.employeeAr : trip.employee}
              </p>
            </TableCell>
            <TableCell className="p-4">
              <p className="font-semibold">
                {lang === "ar" ? trip.pickupAr : trip.pickup}
              </p>
              <p className="mt-1 text-xs text-slate-400">
                {lang === "ar" ? trip.dropoffAr : trip.dropoff}
              </p>
            </TableCell>
            <TableCell className="p-4 text-xs text-slate-500">
              {trip.time}
            </TableCell>
            <TableCell className="p-4 text-xs text-slate-500">
              {trip.distance}
            </TableCell>
            <TableCell className="p-4">
              <Badge value={trip.status} lang={lang} t={t} />
            </TableCell>
            <TableCell className="p-4 font-bold">
              {sar(trip.fare, lang)}
            </TableCell>
            {onShowDetails && (
              <TableCell className="p-4">
                <Button
                  type="button"
                  variant="link"
                  onClick={() => onShowDetails(trip)}
                  className="h-auto p-0 text-xs font-bold text-[#087d70] underline decoration-[#087d70]/40 underline-offset-4 hover:bg-transparent hover:text-[#06685f]"
                >
                  {t("details")}
                </Button>
              </TableCell>
            )}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
function Employees({
  lang,
  t,
  data,
  search,
  setData,
  onImport,
}: {
  lang: B2BLang;
  t: (x: string) => string;
  data: Employee[];
  search: string;
  setData: React.Dispatch<React.SetStateAction<Employee[]>>;
  onImport: () => void;
}) {
  const [selected, setSelected] = useState<Employee | null>(null);
  const list = data.filter((e) =>
    `${e.name} ${e.nameAr} ${e.department}`
      .toLowerCase()
      .includes(search.toLowerCase()),
  );
  return (
    <section className="rounded-2xl">
      <div className="flex flex-wrap gap-3 border-b border-slate-100 p-5">
        <div className="flex min-w-[220px] flex-1 items-center gap-2 rounded-xl bg-slate-50 px-3">
          <Search size={16} className="text-slate-400" />
          <input
            className="h-10 w-full bg-transparent text-sm outline-none"
            placeholder={t("search")}
          />
        </div>
        <Button
          onClick={onImport}
          variant="outline"
          className="h-10 rounded-xl border-slate-200 px-3 text-xs font-bold"
        >
          <ArrowDownToLine className="mx-1 inline" size={15} />
          {t("import")}
        </Button>
        <Button
          variant="outline"
          className="h-10 rounded-xl border-slate-200 px-3 text-xs font-bold"
        >
          <SlidersHorizontal className="mx-1 inline" size={15} />
          {t("filter")}
        </Button>
      </div>
      <Table className="min-w-[850px] text-right">
        <TableHeader className="text-xs text-slate-500">
          <TableRow>
            {[
              t("employee"),
              t("department"),
              t("amount"),
              t("status"),
              t("action"),
            ].map((x) => (
              <TableHead key={x} className="p-4 text-right font-bold">
                {x}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {list.map((e) => (
            <TableRow
              key={e.id}
              className="border-t border-b-0 border-slate-100 hover:bg-[#e7f5f3]/50"
            >
              <TableCell className="p-4">
                <div className="flex items-center gap-3">
                  <span className="grid h-9 w-9 place-items-center rounded-full bg-[#e5faf7] font-black text-[#087d70]">
                    {(lang === "ar" ? e.nameAr : e.name).slice(0, 1)}
                  </span>
                  <div>
                    <p className="font-bold">
                      {lang === "ar" ? e.nameAr : e.name}
                    </p>
                    <p className="mt-1 text-xs text-slate-400">
                      {e.id} · {e.phone}
                    </p>
                  </div>
                </div>
              </TableCell>
              <TableCell className="p-4 font-medium">
                {lang === "ar" ? e.departmentAr : e.department}
              </TableCell>
              <TableCell className="p-4">
                <p className="font-bold">
                  {sar(e.spent, lang)}{" "}
                  <span className="font-normal text-slate-400">
                    / {sar(e.budget, lang)}
                  </span>
                </p>
                <div className="mt-2 h-1.5 w-32 overflow-hidden rounded bg-slate-100">
                  <i
                    className="block h-full bg-[#00C2A8]"
                    style={{
                      width: `${Math.min(100, (e.spent / e.budget) * 100)}%`,
                    }}
                  />
                </div>
              </TableCell>
              <TableCell className="p-4">
                <button
                  type="button"
                  aria-label={`Toggle status for ${lang === "ar" ? e.nameAr : e.name}`}
                  onClick={() =>
                    setData((items) =>
                      items.map((x) =>
                        x.id === e.id ? { ...x, eligible: !x.eligible } : x,
                      ),
                    )
                  }
                >
                  <Badge
                    value={e.eligible ? "Active" : "Inactive"}
                    lang={lang}
                    t={t}
                  />
                </button>
              </TableCell>
              <TableCell className="p-4">
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`More actions for ${e.name}`}
                  onClick={() => setSelected(e)}
                  className="size-10 rounded-lg hover:bg-slate-100"
                >
                  <MoreHorizontal size={18} />
                </Button>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {selected && (
        <section className="mt-5 grid gap-4 rounded-2xl bg-[#f6fffd] p-5 sm:grid-cols-[1.1fr_.9fr]">
          <div>
            <div className="flex items-start justify-between">
              <div>
                <p className="text-xs font-bold text-[#087d70]">
                  {lang === "ar" ? "ملف الموظف" : "Employee profile"}
                </p>
                <h3 className="mt-1 text-lg font-extrabold">
                  {lang === "ar" ? selected.nameAr : selected.name}
                </h3>
                <p className="mt-1 text-xs text-slate-500">
                  {selected.id} · {selected.phone}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelected(null)}
                className="rounded-lg p-2 text-slate-500 hover:bg-white"
              >
                <X size={18} />
              </button>
            </div>
            <div className="mt-5 grid grid-cols-3 gap-3">
              <div className="rounded-xl bg-white p-3">
                <p className="text-xs text-slate-500">
                  {lang === "ar" ? "الرصيد الشهري" : "Monthly budget"}
                </p>
                <p className="mt-1 font-bold">{sar(selected.budget, lang)}</p>
              </div>
              <div className="rounded-xl bg-white p-3">
                <p className="text-xs text-slate-500">
                  {lang === "ar" ? "المستخدم" : "Consumed"}
                </p>
                <p className="mt-1 font-bold">{sar(selected.spent, lang)}</p>
              </div>
              <div className="rounded-xl bg-white p-3">
                <p className="text-xs text-slate-500">
                  {lang === "ar" ? "الفئة المسموح بها" : "Authorized"}
                </p>
                <p className="mt-1 font-bold">{selected.category}</p>
              </div>
            </div>
            <div className="mt-4 flex flex-wrap gap-2">
              <Button
                onClick={() => {
                  const next = { ...selected, budget: selected.budget + 250 };
                  setData((items) =>
                    items.map((item) =>
                      item.id === selected.id ? next : item,
                    ),
                  );
                  setSelected(next);
                }}
                className="h-9 rounded-xl bg-[#087d70] text-xs text-white hover:bg-[#06685f]"
              >
                {lang === "ar" ? "زيادة الرصيد 250 ر.س" : "Add SAR 250 budget"}
              </Button>
              <Button
                onClick={() => {
                  const next = {
                    ...selected,
                    category:
                      selected.category === "Premium" ? "Standard" : "Premium",
                  };
                  setData((items) =>
                    items.map((item) =>
                      item.id === selected.id ? next : item,
                    ),
                  );
                  setSelected(next);
                }}
                variant="outline"
                className="h-9 rounded-xl border-[#bcded7] text-xs text-[#087d70]"
              >
                {lang === "ar"
                  ? "تغيير فئة السيارة"
                  : "Change vehicle category"}
              </Button>
            </div>
          </div>
          <div className="rounded-xl bg-white p-4">
            <p className="text-sm font-bold">
              {lang === "ar"
                ? "أحدث الاستهلاك والرحلات"
                : "Recent trips & consumption"}
            </p>
            <div className="mt-3 space-y-3">
              {[
                "TRP-58291 · KAFD → Al Olaya",
                "TRP-58190 · Al Malqa → KAFD",
                "TRP-58021 · Al Olaya → Airport",
              ].map((trip, index) => (
                <div
                  key={trip}
                  className="flex items-center justify-between text-xs"
                >
                  <span>{trip}</span>
                  <b>{sar([42.5, 38, 86][index], lang)}</b>
                </div>
              ))}
            </div>
          </div>
        </section>
      )}
    </section>
  );
}
function Trips({
  lang,
  t,
  data,
  search,
  kind,
  onDispatch,
}: {
  lang: B2BLang;
  t: (x: string) => string;
  data: Trip[];
  search: string;
  kind: "trips" | "bookings" | "sharedTrips";
  onDispatch: () => void;
}) {
  const [status, setStatus] = useState("all");
  const [selected, setSelected] = useState<Trip | null>(null);
  const list = data.filter(
    (x) =>
      (status === "all" || x.status === status) &&
      `${x.employee} ${x.employeeAr} ${x.id}`
        .toLowerCase()
        .includes(search.toLowerCase()),
  );
  const selectedPoints = selected ? getTripPoints(selected) : null;
  const labelFor = (value: string) =>
    value === "all"
      ? t("all")
      : value === "completed"
        ? t("completedStatus")
        : value === "ongoing"
          ? t("ongoingStatus")
          : t(value);
  return (
    <section className="rounded-2xl">
      {kind !== "trips" && (
        <div className="mx-5 mt-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-[#edf8f6] p-4">
          <div>
            <p className="text-sm font-extrabold">
              {kind === "bookings"
                ? lang === "ar"
                  ? "الحجوزات المستقبلية والمتكررة"
                  : "Future & recurring bookings"
                : lang === "ar"
                  ? "إدارة الرحلات المشتركة"
                  : "Shared-trip management"}
            </p>
            <p className="mt-1 text-xs text-slate-500">
              {kind === "bookings"
                ? lang === "ar"
                  ? "34 حجزاً قادماً · 9 رحلات متكررة أسبوعياً"
                  : "34 upcoming bookings · 9 weekly recurring rides"
                : lang === "ar"
                  ? "6 مسارات محسنة · 18 راكباً بانتظار التأكيد"
                  : "6 optimized routes · 18 riders awaiting confirmation"}
            </p>
          </div>
          <Button
            onClick={() => onDispatch()}
            className="rounded-xl bg-[#087d70] text-xs text-white hover:bg-[#06685f]"
          >
            {kind === "bookings"
              ? lang === "ar"
                ? "إنشاء حجز"
                : "Create booking"
              : lang === "ar"
                ? "تحسين نقاط التوقف"
                : "Optimize stops"}
          </Button>
        </div>
      )}
      <div className="flex flex-wrap gap-2 border-b border-slate-100 p-5">
        {["all", "ongoing", "scheduled", "completed", "delayed"].map((s) => (
          <button
            key={s}
            onClick={() => setStatus(s)}
            className={`rounded-lg px-3 py-2 text-xs font-bold ${status === s ? "bg-[#087d70] text-white" : "bg-slate-50 text-slate-600"}`}
          >
            {labelFor(s)}
          </button>
        ))}
      </div>
      <TripRows
        trips={list}
        lang={lang}
        t={t}
        showHeaders={kind === "trips"}
        onShowDetails={kind === "trips" ? setSelected : undefined}
      />
      {list.length === 0 && (
        <p className="p-10 text-center text-sm text-slate-400">
          {t("noResults")}
        </p>
      )}
      <div className="flex justify-end gap-2 border-t border-slate-100 p-4">
        <button
          onClick={onDispatch}
          className="rounded-4xl bg-[#00C2A8] px-6 py-3.5 text-xs font-extrabold text-[#0B1E3D]"
        >
          {t("dispatch")}
        </button>
      </div>
      <UiDialog
        open={selected !== null}
        onOpenChange={(open) => {
          if (!open) setSelected(null);
        }}
      >
        {selected && selectedPoints && (
          <DialogContent className="max-h-[90vh] max-w-[calc(100%-1rem)] overflow-y-auto p-0 sm:max-w-5xl">
            <DialogHeader className="border-b border-slate-100 p-5 pe-14">
              <DialogTitle className="text-lg font-extrabold">
                {lang === "ar" ? "تفاصيل الرحلة" : "Trip details"} ·{" "}
                {selected.id}
              </DialogTitle>
              <DialogDescription>
                {lang === "ar"
                  ? `${selected.pickupAr} إلى ${selected.dropoffAr}`
                  : `${selected.pickup} to ${selected.dropoff}`}
              </DialogDescription>
            </DialogHeader>
            <div className="grid gap-5 p-5 lg:grid-cols-[1.25fr_.75fr]">
              <div className="h-[320px] overflow-hidden rounded-xl border border-slate-200 sm:h-[390px]">
                <RouteMapOsm
                  pickup={selectedPoints.pickup}
                  dropoff={selectedPoints.dropoff}
                  height={390}
                  rounded={12}
                  interactive
                />
              </div>
              <div className="space-y-4">
                <div className="flex items-center justify-between gap-3">
                  <p className="text-sm font-extrabold">
                    {lang === "ar" ? "بيانات الرحلة" : "Ride information"}
                  </p>
                  <Badge value={selected.status} lang={lang} t={t} />
                </div>
                <div className="space-y-3 rounded-xl bg-[#f6fffd] p-4 text-sm">
                  <div>
                    <p className="text-xs text-slate-500">{t("employee")}</p>
                    <p className="mt-1 font-bold">
                      {lang === "ar" ? selected.employeeAr : selected.employee}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-500">{t("driver")}</p>
                    <p className="mt-1 font-bold">{selected.driver}</p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-500">{t("vehicle")}</p>
                    <p className="mt-1 font-bold">{selected.vehicle}</p>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <p className="text-xs text-slate-500">{t("time")}</p>
                      <p className="mt-1 font-bold">{selected.time}</p>
                    </div>
                    <div>
                      <p className="text-xs text-slate-500">{t("distance")}</p>
                      <p className="mt-1 font-bold">{selected.distance}</p>
                    </div>
                  </div>
                  <div>
                    <p className="text-xs text-slate-500">{t("amount")}</p>
                    <p className="mt-1 font-bold">{sar(selected.fare, lang)}</p>
                  </div>
                </div>
              </div>
            </div>
          </DialogContent>
        )}
      </UiDialog>
    </section>
  );
}
function LiveDispatch({
  lang,
  t,
  trips,
  onDispatch,
}: {
  lang: B2BLang;
  t: (x: string) => string;
  trips: Trip[];
  onDispatch: () => void;
}) {
  return (
    <div className="grid gap-5 xl:grid-cols-[330px_minmax(0,1fr)_310px]">
      <section className="order-2 rounded-2xl border border-slate-100 bg-white p-4 shadow-sm xl:order-1">
        <div className="flex items-center justify-between">
          <h2 className="font-extrabold">{t("requests")}</h2>
          <span className="rounded-full bg-rose-50 px-2 py-1 text-xs font-bold text-rose-600">
            4
          </span>
        </div>
        <div className="mt-4 space-y-3">
          {trips.slice(0, 4).map((trip, i) => (
            <article
              key={trip.id}
              className={`rounded-xl border p-3 ${i === 0 ? "border-[#00C2A8] bg-[#f0fdfa]" : "border-slate-100"}`}
            >
              <div className="flex justify-between">
                <b className="text-sm">{trip.id}</b>
                <Badge value={trip.status} lang={lang} t={t} />
              </div>
              <p className="mt-3 text-sm font-bold">
                {lang === "ar" ? trip.pickupAr : trip.pickup}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                → {lang === "ar" ? trip.dropoffAr : trip.dropoff}
              </p>
              <div className="mt-3 flex items-center justify-between text-xs text-slate-500">
                <span>{trip.time}</span>
                <button
                  onClick={onDispatch}
                  className="font-extrabold text-[#087d70]"
                >
                  {t("dispatch")}
                </button>
              </div>
            </article>
          ))}
        </div>
        <div className="mt-4 rounded-xl bg-[#fff3d9] p-3">
          <p className="text-xs font-extrabold text-[#8a5a00]">
            {lang === "ar" ? "اقتراح التوزيع" : "Dispatch suggestion"}
          </p>
          <p className="mt-1 text-xs text-slate-600">
            {lang === "ar"
              ? "انقل RYD 1704 إلى منطقة العليا؛ الطلب المتوقع +22% خلال 30 دقيقة."
              : "Move RYD 1704 to Al Olaya; expected demand +22% in the next 30 min."}
          </p>
          <Button
            onClick={onDispatch}
            size="sm"
            className="mt-3 rounded-lg bg-[#087d70] text-xs text-white hover:bg-[#06685f]"
          >
            {lang === "ar" ? "تطبيق الاقتراح" : "Apply suggestion"}
          </Button>
        </div>
      </section>
      <LiveFleetMap trips={trips} lang={lang} />
      <section className="order-3 rounded-2xl border border-slate-100 bg-white p-5 shadow-sm">
        <h2 className="font-extrabold">{t("liveVehicles")}</h2>
        <p className="mt-1 text-xs text-slate-500">
          Realistic demo dispatch view
        </p>
        <div className="mt-5 space-y-4">
          {drivers.map((d) => (
            <div
              key={d[0]}
              className="flex gap-3 border-b border-slate-100 pb-4"
            >
              <span className="grid h-9 w-9 place-items-center rounded-full bg-slate-100 text-xs font-black">
                {d[0].slice(0, 1)}
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-bold">{d[0]}</p>
                <p className="mt-1 text-xs text-slate-500">
                  {d[2]} · ★ {d[4]}
                </p>
              </div>
              <Badge value={d[3]} lang={lang} t={t} />
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
function ManagementPage({
  section,
  lang,
  t,
  onToast,
}: {
  section: Key;
  lang: B2BLang;
  t: (x: string) => string;
  onToast: (x: string) => void;
}) {
  const isFleet = section === "fleet" || section === "drivers";
  const rows = isFleet
    ? section === "fleet"
      ? vehicles
      : drivers
    : section === "wallet"
      ? [
          ["TXN-9938", "Monthly allocation", "+ 350,000 SAR", "Approved"],
          ["TXN-9927", "Trip service claim", "- 28,460 SAR", "Paid"],
          ["TXN-9912", "Reserved trips", "- 8,920 SAR", "Pending"],
        ]
      : [
          ["PO-2026-048", "Riyadh Mobility Services", "125,000 SAR", "Pending"],
          ["PO-2026-042", "Executive transport", "84,500 SAR", "Approved"],
          ["PO-2026-037", "Airport transfers", "46,200 SAR", "Completed"],
        ];
  let labels: string[] = ["Reference", "Description", t("amount"), t("status")];
  if (section === "fleet")
    labels = [t("vehicle"), "Model", t("status"), t("driver")];
  if (section === "drivers")
    labels = [t("driver"), "Phone", t("vehicle"), t("status")];
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Metric
          icon={
            section === "wallet"
              ? CircleDollarSign
              : section === "complaints"
                ? TicketCheck
                : PackageCheck
          }
          label={t("totalTrips")}
          value={section === "wallet" ? sar(284650, lang) : "128"}
          note="+9.4%"
        />
        <Metric
          icon={Check}
          label={t("completed")}
          value="94"
          note="+6.2%"
          color="#24a36c"
        />
        <Metric
          icon={Activity}
          label={t("ongoing")}
          value="18"
          note="Live"
          color="#2d6cdf"
        />
        <Metric
          icon={Star}
          label={t("arrival")}
          value="4.8 / 5"
          note="+0.3"
          color="#F5A623"
        />
      </div>
      <section className="mt-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 p-5">
          <div>
            <h2 className="font-extrabold">{t(section)}</h2>
            <p className="mt-1 text-xs text-slate-500">
              Saudi Arabia demonstration records
            </p>
          </div>
          <Button
            onClick={() =>
              onToast(
                lang === "ar"
                  ? "تم تحديث السجل التجريبي"
                  : "Demo record updated",
              )
            }
            className="bg-[#087d70] px-4 text-xs font-bold text-white hover:bg-[#06685f]"
          >
            <Plus className="mx-1 inline" size={14} />
            {lang === "ar" ? "إضافة سجل" : "Add record"}
          </Button>
        </div>
        <Table className="min-w-[700px] text-right">
          <TableHeader className="text-xs text-slate-500">
            <TableRow>
              {labels.map((l) => (
                <TableHead key={l} className="p-4 text-right">
                  {l}
                </TableHead>
              ))}
              <TableHead className="p-4 text-right">{t("action")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => (
              <TableRow
                key={r[0]}
                className="border-t border-b-0 border-slate-100"
              >
                <TableCell className="p-4 font-bold">{r[0]}</TableCell>
                {r.slice(1).map((v) => (
                  <TableCell key={v} className="p-4 text-slate-600">
                    {v}
                  </TableCell>
                ))}
                <TableCell className="p-4">
                  <button
                    type="button"
                    onClick={() =>
                      onToast(
                        lang === "ar" ? "تم فتح التفاصيل" : "Details opened",
                      )
                    }
                    className="text-xs font-bold text-[#087d70]"
                  >
                    {t("details")}
                  </button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </section>
    </>
  );
}
export { ManagementPage };

function ModuleManagementPage({
  section,
  lang,
  t,
  onToast,
}: {
  section: Key;
  lang: B2BLang;
  t: (x: string) => string;
  onToast: (message: string) => void;
}) {
  const config = moduleTables[section] ?? moduleTables.reports;
  const [rows, setRows] = useState(config.rows);
  const [dialog, setDialog] = useState<{
    mode: "add" | "details" | "assign";
    row?: string[];
  } | null>(null);
  const addRecord = (values?: string[]) => {
    const reference = `${section.slice(0, 3).toUpperCase()}-${String(rows.length + 219).padStart(3, "0")}`;
    setRows((current) => [
      ...current,
      [
        reference,
        values?.[0] ||
          (lang === "ar" ? "سجل تجريبي جديد" : "New demonstration record"),
        ...config.headers
          .slice(2)
          .map((header, index) =>
            values?.[index + 1] || index === config.headers.length - 3
              ? "Draft"
              : header.includes("Value") || header.includes("Amount")
                ? "SAR 0"
                : "—",
          ),
      ],
    ]);
    onToast(lang === "ar" ? "تمت إضافة سجل جديد" : "New record added");
  };
  const removeRecord = (reference: string) => {
    setRows((current) => current.filter((row) => row[0] !== reference));
    onToast(lang === "ar" ? "تمت أرشفة السجل" : "Record archived");
  };
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Metric
          icon={
            section === "wallet"
              ? CircleDollarSign
              : section === "complaints"
                ? TicketCheck
                : PackageCheck
          }
          label={t("totalTrips")}
          value={section === "wallet" ? sar(284650, lang) : "128"}
          note="+9.4%"
        />
        <Metric
          icon={Check}
          label={t("completed")}
          value="94"
          note="+6.2%"
          color="#24a36c"
        />
        <Metric
          icon={Activity}
          label={t("ongoing")}
          value="18"
          note="Live"
          color="#2d6cdf"
        />
        <Metric
          icon={Star}
          label={t("arrival")}
          value="4.8 / 5"
          note="+0.3"
          color="#F5A623"
        />
      </div>
      <ModuleContext
        section={section}
        lang={lang}
        onAction={() => setDialog({ mode: "assign" })}
      />
      <section className="mt-5 overflow-hidden rounded-[24px]">
        <div className="flex flex-wrap items-center justify-between gap-3 p-5">
          <div>
            <h2 className="font-extrabold">{t(section)}</h2>
            <p className="mt-1 text-xs text-slate-500">
              Saudi Arabia demonstration records
            </p>
          </div>
          <Button
            onClick={() => setDialog({ mode: "add" })}
            className="bg-[#087d70] px-4 text-xs font-bold text-white shadow-md shadow-[#087d70]/20 hover:bg-[#06685f]"
          >
            <Plus className="mx-1 inline" size={14} />
            {lang === "ar" ? "إضافة سجل" : "Add record"}
          </Button>
        </div>
        <Table className="min-w-[760px] text-right">
          <TableHeader className="text-xs text-[#51677c]">
            <TableRow>
              {config.headers.map((header) => (
                <TableHead key={header} className="p-4 text-right font-bold">
                  {header}
                </TableHead>
              ))}
              <TableHead className="p-4 text-right font-bold">
                {t("action")}
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow
                key={row[0]}
                className="border-t border-b-0 border-slate-200 hover:bg-[#e7f5f3]/50"
              >
                {row.map((value, index) => (
                  <TableCell
                    key={`${row[0]}-${index}`}
                    className={`p-4 ${index === 0 ? "font-bold text-[#0B1E3D]" : "text-slate-600"}`}
                  >
                    {index === row.length - 1 &&
                    /Active|Approved|Paid|Completed|Available|Online|Resolved|Live/.test(
                      value,
                    ) ? (
                      <UiBadge className="rounded-full bg-emerald-50 px-2.5 py-1 text-[11px] font-extrabold text-emerald-700">
                        {value}
                      </UiBadge>
                    ) : (
                      value
                    )}
                  </TableCell>
                ))}
                <TableCell className="p-4 whitespace-nowrap">
                  <button
                    type="button"
                    onClick={() => setDialog({ mode: "details", row })}
                    className="me-3 rounded-lg bg-[#dff3ee] px-2.5 py-1.5 text-xs font-bold text-[#087d70]"
                  >
                    {t("details")}
                  </button>
                  <button
                    type="button"
                    onClick={() => removeRecord(row[0])}
                    className="text-xs font-bold text-rose-600"
                  >
                    {lang === "ar" ? "أرشفة" : "Archive"}
                  </button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </section>
      {dialog && (
        <ModuleRecordDialog
          section={section}
          mode={dialog.mode}
          row={dialog.row}
          headers={config.headers}
          lang={lang}
          onClose={() => setDialog(null)}
          onCreate={addRecord}
          onConfirm={() => {
            onToast(
              lang === "ar" ? "تم حفظ الإجراء التجريبي" : "Demo action saved",
            );
            setDialog(null);
          }}
        />
      )}
    </>
  );
}

function ModuleContext({
  section,
  lang,
  onAction,
}: {
  section: Key;
  lang: B2BLang;
  onAction: () => void;
}) {
  const content: Partial<
    Record<
      Key,
      {
        title: string;
        description: string;
        primary: string;
        secondary: string;
        stats: [string, string][];
      }
    >
  > = {
    wallet: {
      title: lang === "ar" ? "محفظة الهيئة" : "Authority wallet",
      description:
        lang === "ar"
          ? "الرصيد مرتبط بميزانيات الموظفين ولا يمثل مصدراً مستقلاً."
          : "Employee allowances remain governed by the authority allocation.",
      primary: lang === "ar" ? "اعتماد مطالبة يونيو" : "Approve June claim",
      secondary: lang === "ar" ? "عرض كشف الحساب" : "View statement",
      stats: [
        [lang === "ar" ? "الإجمالي" : "Allocated", "SAR 985,100"],
        [lang === "ar" ? "المحجوز" : "Reserved", "SAR 38,920"],
        [lang === "ar" ? "المستهلك" : "Consumed", "SAR 284,650"],
      ],
    },
    purchaseOrders: {
      title: lang === "ar" ? "مراجعة أوامر الشراء" : "Purchase order approval",
      description:
        lang === "ar"
          ? "PO-2026-048 بانتظار الاعتماد المالي قبل تفعيل الرصيد."
          : "PO-2026-048 awaits finance approval before wallet allocation.",
      primary: lang === "ar" ? "اعتماد PO-2026-048" : "Approve PO-2026-048",
      secondary: lang === "ar" ? "إعادة للمراجعة" : "Return for review",
      stats: [
        [
          lang === "ar" ? "بانتظار الاعتماد" : "Pending approval",
          "SAR 125,000",
        ],
        [
          lang === "ar" ? "المعتمدة هذا الشهر" : "Approved this month",
          "SAR 209,500",
        ],
        [lang === "ar" ? "أيام المراجعة" : "Review SLA", "1.6 days"],
      ],
    },
    reports: {
      title:
        lang === "ar"
          ? "تقارير قابلة للتصفية والتصدير"
          : "Filterable, exportable reporting",
      description:
        lang === "ar"
          ? "التقارير تغطي الموظف والإدارة والفترة ومستوى الخدمة."
          : "Reports are segmented by employee, department, date range and service level.",
      primary: lang === "ar" ? "تصدير Excel" : "Export Excel",
      secondary: lang === "ar" ? "تصدير PDF" : "Export PDF",
      stats: [
        [lang === "ar" ? "التشغيل" : "Operational", "98.1% SLA"],
        [lang === "ar" ? "التكلفة / رحلة" : "Cost / trip", "SAR 44.80"],
        [
          lang === "ar" ? "أفضل إدارة" : "Top department",
          lang === "ar" ? "الرقمية" : "Digital",
        ],
      ],
    },
    complaints: {
      title:
        lang === "ar" ? "جودة الخدمة والشكاوى" : "Service quality & complaints",
      description:
        lang === "ar"
          ? "كل شكوى تربط بالرحلة والمسار وتقييم السائق والراكب."
          : "Every case links the trip, route and rider/driver ratings.",
      primary: lang === "ar" ? "تعيين CMP-218" : "Assign CMP-218",
      secondary: lang === "ar" ? "حل CMP-214" : "Resolve CMP-214",
      stats: [
        [lang === "ar" ? "مفتوحة" : "Open", "4"],
        [lang === "ar" ? "وقت الحل" : "Resolution time", "3.2h"],
        [lang === "ar" ? "رضا الراكب" : "Passenger CSAT", "4.6 / 5"],
      ],
    },
    fleet: {
      title: lang === "ar" ? "جاهزية الأسطول" : "Fleet readiness",
      description:
        lang === "ar"
          ? "تحديث الحالة، السعة، الوثائق، وربط السائق بالمركبة."
          : "Manage availability, capacity, documents and driver assignment.",
      primary: lang === "ar" ? "إضافة مركبة" : "Add vehicle",
      secondary:
        lang === "ar" ? "فتح صيانة RYD 6619" : "Open RYD 6619 maintenance",
      stats: [
        [lang === "ar" ? "متاحة" : "Available", "42"],
        [lang === "ar" ? "مشغولة" : "Occupied", "18"],
        [lang === "ar" ? "خارج الخدمة" : "Out of service", "3"],
      ],
    },
    drivers: {
      title:
        lang === "ar"
          ? "أداء السائقين والورديات"
          : "Driver performance & shifts",
      description:
        lang === "ar"
          ? "ملفات السائقين تشمل الوثائق، الوردية، التقييم، والرحلات."
          : "Profiles hold documentation, shift, ratings and trip history.",
      primary: lang === "ar" ? "إسناد وردية" : "Assign shift",
      secondary: lang === "ar" ? "فتح ملف السائق" : "Open driver profile",
      stats: [
        [lang === "ar" ? "متصلون" : "Online", "31"],
        [lang === "ar" ? "متوسط التقييم" : "Average rating", "4.8"],
        [lang === "ar" ? "مكتملة اليوم" : "Completed today", "186"],
      ],
    },
    pricing: {
      title:
        lang === "ar"
          ? "التسعير وفئات المركبات"
          : "Tariffs & vehicle categories",
      description:
        lang === "ar"
          ? "الأسعار محددة لكل كيلومتر والفئة ويمكن مراجعتها قبل النشر."
          : "Rates per kilometre and class are reviewed before publishing.",
      primary:
        lang === "ar" ? "نشر تعرفة التنفيذية" : "Publish executive tariff",
      secondary: lang === "ar" ? "إضافة فئة" : "Add category",
      stats: [
        [lang === "ar" ? "تعرفات نشطة" : "Active tariffs", "2"],
        [lang === "ar" ? "قيد المراجعة" : "In review", "1"],
        [lang === "ar" ? "ترقية مقترحة" : "Upgrade suggestions", "7"],
      ],
    },
    coverage: {
      title:
        lang === "ar" ? "نقاط التجمع والتغطية" : "Meeting points & coverage",
      description:
        lang === "ar"
          ? "إدارة مناطق التغطية، نقاط التجمع، ونوافذ الخدمة."
          : "Manage coverage zones, meeting points and service windows.",
      primary: lang === "ar" ? "إضافة نقطة تجمع" : "Add meeting point",
      secondary: lang === "ar" ? "مراجعة منطقة جديدة" : "Review new zone",
      stats: [
        [lang === "ar" ? "نقاط نشطة" : "Active points", "14"],
        [lang === "ar" ? "مناطق تغطية" : "Coverage zones", "6"],
        [lang === "ar" ? "طلب مرتفع" : "High-demand zones", "2"],
      ],
    },
    support: {
      title:
        lang === "ar" ? "دعم العملاء والحالات" : "Customer support & cases",
      description:
        lang === "ar"
          ? "راجع تفاصيل الرحلة والمسار والتقييمات وحالات عدم الحضور."
          : "Review trip details, route, ratings and no-show cases.",
      primary: lang === "ar" ? "تعيين SUP-662" : "Assign SUP-662",
      secondary: lang === "ar" ? "فتح مراجعة المسار" : "Open route review",
      stats: [
        [lang === "ar" ? "طلبات جديدة" : "New tickets", "6"],
        [lang === "ar" ? "لا حضور" : "No-shows", "2"],
        [lang === "ar" ? "وقت أول رد" : "First response", "7 min"],
      ],
    },
    permissions: {
      title:
        lang === "ar" ? "إدارة المستخدمين والصلاحيات" : "Users & permissions",
      description:
        lang === "ar"
          ? "صلاحيات منفصلة للإدارة المالية والتشغيل ومديري الإدارات مع سجل تدقيق."
          : "Separate finance, operations and department permissions with audit history.",
      primary: lang === "ar" ? "إضافة مستخدم" : "Add user",
      secondary: lang === "ar" ? "عرض سجل التدقيق" : "View audit log",
      stats: [
        [lang === "ar" ? "مستخدمون نشطون" : "Active users", "12"],
        [lang === "ar" ? "أدوار" : "Roles", "5"],
        [lang === "ar" ? "تغييرات اليوم" : "Changes today", "3"],
      ],
    },
    settings: {
      title:
        lang === "ar"
          ? "ضوابط واستخدامات الخدمة"
          : "Service rules & exceptions",
      description:
        lang === "ar"
          ? "إعداد ضوابط الاستخدام، حدود الميزانية، الاستثناءات وقواعد التشغيل."
          : "Configure usage controls, budget caps, exceptions and operational rules.",
      primary: lang === "ar" ? "إضافة استثناء" : "Add exception",
      secondary: lang === "ar" ? "نشر الضوابط" : "Publish rules",
      stats: [
        [lang === "ar" ? "سياسات نشطة" : "Active policies", "8"],
        [lang === "ar" ? "استثناءات" : "Exceptions", "3"],
        [lang === "ar" ? "قواعد تشغيل" : "Operational rules", "14"],
      ],
    },
    shifts: {
      title: lang === "ar" ? "تخطيط الورديات" : "Shift planning",
      description:
        lang === "ar"
          ? "تابع تغطية السائقين، الالتزام بالوردية، وأداء التنفيذ اليومي."
          : "Track driver coverage, shift adherence and daily delivery performance.",
      primary: lang === "ar" ? "إضافة وردية" : "Add shift",
      secondary: lang === "ar" ? "إعادة موازنة" : "Rebalance coverage",
      stats: [
        [lang === "ar" ? "وردية نشطة" : "Live shifts", "3"],
        [lang === "ar" ? "تغطية" : "Coverage", "94%"],
        [lang === "ar" ? "تأخر" : "Late starts", "2"],
      ],
    },
    contracts: {
      title:
        lang === "ar" ? "العقود وأوامر الشراء" : "Contracts & purchase orders",
      description:
        lang === "ar"
          ? "إنشاء أوامر شراء وإرسالها للهيئة، ثم متابعة قيمة العقد واستهلاكه."
          : "Create POs for authority approval and track contract value and consumption.",
      primary: lang === "ar" ? "إرسال PO للهيئة" : "Send PO to authority",
      secondary: lang === "ar" ? "إنشاء عقد" : "Create contract",
      stats: [
        [lang === "ar" ? "عقود نشطة" : "Active contracts", "2"],
        [lang === "ar" ? "قيد الاعتماد" : "Awaiting approval", "1"],
        [lang === "ar" ? "استهلاك العقد" : "Contract usage", "43%"],
      ],
    },
  };
  const item = content[section];
  if (!item) return null;
  return (
    <section className="mt-5 rounded-2xl bg-[#eef8f6] p-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="font-extrabold">{item.title}</h2>
          <p className="mt-1 max-w-2xl text-sm text-slate-600">
            {item.description}
          </p>
        </div>
        <div className="flex gap-2">
          <Button
            onClick={onAction}
            className="rounded-xl bg-[#087d70] text-xs text-white hover:bg-[#06685f]"
          >
            {item.primary}
          </Button>
          <Button
            onClick={onAction}
            variant="outline"
            className="rounded-xl border-[#bcded7] bg-white text-xs text-[#087d70]"
          >
            {item.secondary}
          </Button>
        </div>
      </div>
      <div className="mt-4 grid gap-3 sm:grid-cols-3">
        {item.stats.map(([label, value]) => (
          <div key={label} className="rounded-xl bg-white/80 p-3">
            <p className="text-xs text-slate-500">{label}</p>
            <p className="mt-1 text-lg font-extrabold">{value}</p>
          </div>
        ))}
      </div>
    </section>
  );
}

function ModuleRecordDialog({
  section,
  mode,
  row,
  headers,
  lang,
  onClose,
  onCreate,
  onConfirm,
}: {
  section: Key;
  mode: "add" | "details" | "assign";
  row?: string[];
  headers: string[];
  lang: B2BLang;
  onClose: () => void;
  onCreate: (values: string[]) => void;
  onConfirm: () => void;
}) {
  const [values, setValues] = useState<string[]>(
    headers.slice(1).map(() => ""),
  );
  const nextId = `${section.slice(0, 3).toUpperCase()}-${String(220).padStart(3, "0")}`;
  const title =
    mode === "details"
      ? lang === "ar"
        ? "تفاصيل السجل"
        : "Record details"
      : mode === "assign"
        ? lang === "ar"
          ? "تأكيد الإسناد / الإجراء"
          : "Confirm assignment / action"
        : lang === "ar"
          ? "إضافة سجل جديد"
          : "Add new record";
  return (
    <div className="fixed inset-0 z-40 grid place-items-center bg-[#07172e]/45 p-4">
      <section className="max-h-[90vh] w-full max-w-xl overflow-auto rounded-2xl bg-white p-6 shadow-2xl">
        <div className="flex items-start justify-between">
          <div>
            <p className="text-xs font-bold text-[#087d70]">{section}</p>
            <h2 className="mt-1 text-lg font-extrabold">{title}</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-2 text-slate-500 hover:bg-slate-100"
          >
            <X size={18} />
          </button>
        </div>
        {mode === "details" && row ? (
          <dl className="mt-5 grid gap-3 sm:grid-cols-2">
            {headers.map((header, index) => (
              <div key={header} className="rounded-xl bg-[#f6fffd] p-3">
                <dt className="text-xs text-slate-500">{header}</dt>
                <dd className="mt-1 font-bold">{row[index]}</dd>
              </div>
            ))}
          </dl>
        ) : (
          <div className="mt-5 grid gap-3 sm:grid-cols-2">
            <label className="grid gap-1.5 text-xs font-bold text-slate-600">
              <span>{lang === "ar" ? "المعرف" : "ID"}</span>
              <input
                value={nextId}
                readOnly
                className="rounded-xl bg-slate-100 px-3 py-2.5 text-sm font-bold text-slate-500"
              />
            </label>
            {headers.slice(1).map((header, index) => (
              <label
                key={header}
                className="grid gap-1.5 text-xs font-bold text-slate-600"
              >
                <span>{header}</span>
                <input
                  value={values[index] ?? ""}
                  onChange={(event) =>
                    setValues((current) =>
                      current.map((value, valueIndex) =>
                        valueIndex === index ? event.target.value : value,
                      ),
                    )
                  }
                  placeholder={
                    mode === "assign"
                      ? lang === "ar"
                        ? "اختر أو اكتب القيمة"
                        : "Select or enter value"
                      : lang === "ar"
                        ? "أدخل القيمة"
                        : "Enter value"
                  }
                  className="rounded-xl border border-slate-200 px-3 py-2.5 text-sm font-normal outline-[#00C2A8]"
                />
              </label>
            ))}
          </div>
        )}
        <div className="mt-6 flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            {lang === "ar" ? "إلغاء" : "Cancel"}
          </Button>
          {mode !== "details" && (
            <Button
              onClick={() =>
                mode === "add" ? (onCreate(values), onClose()) : onConfirm()
              }
              className="rounded-xl bg-[#087d70] text-white hover:bg-[#06685f]"
            >
              {mode === "add"
                ? lang === "ar"
                  ? "إضافة"
                  : "Add"
                : lang === "ar"
                  ? "تأكيد"
                  : "Confirm"}
            </Button>
          )}
        </div>
      </section>
    </div>
  );
}

function Dialog({
  type,
  lang,
  t,
  close,
  employees,
  setEmployees,
  trips,
  setTrips,
  toast,
}: {
  type: "employee" | "dispatch" | "import";
  lang: B2BLang;
  t: (x: string) => string;
  close: () => void;
  employees: Employee[];
  setEmployees: React.Dispatch<React.SetStateAction<Employee[]>>;
  trips: Trip[];
  setTrips: React.Dispatch<React.SetStateAction<Trip[]>>;
  toast: (s: string) => void;
}) {
  const [name, setName] = useState("");
  const submit = () => {
    if (type === "employee") {
      setEmployees([
        ...employees,
        {
          id: `EMP-${1100 + employees.length}`,
          name: name || "New employee",
          nameAr: name || "موظف جديد",
          department: "Operations",
          departmentAr: "التشغيل",
          phone: "+966 55 000 0000",
          budget: 1500,
          spent: 0,
          eligible: true,
          category: "Standard",
        },
      ]);
      toast(lang === "ar" ? "تمت إضافة الموظف" : "Employee added");
    }
    if (type === "dispatch") {
      setTrips(
        trips.map((x, i) =>
          i === 0
            ? {
                ...x,
                status: "ongoing",
                driver: "Mohammed Al-Zahrani",
                vehicle: "Toyota Camry · RYD 4821",
              }
            : x,
        ),
      );
      toast(
        lang === "ar" ? "تم تعيين السائق للرحلة" : "Driver assigned to trip",
      );
    }
    if (type === "import")
      toast(
        lang === "ar"
          ? "تمت معاينة 3 موظفين وجاهزون للاستيراد"
          : "3 employees validated and ready to import",
      );
    close();
  };
  return (
    <div className="fixed inset-0 z-40 grid place-items-center bg-[#07172e]/45 p-4">
      <section className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl">
        <div className="flex items-start justify-between">
          <div>
            <h2 className="text-lg font-extrabold">
              {type === "employee"
                ? t("addEmployee")
                : type === "dispatch"
                  ? t("dispatch")
                  : t("import")}
            </h2>
            <p className="mt-1 text-sm text-slate-500">
              {type === "import"
                ? "employees_riyadh.xlsx · 3 valid records"
                : "Commuter B2B demonstration"}
            </p>
          </div>
          <button onClick={close} className="rounded-lg p-2 hover:bg-slate-100">
            <X size={18} />
          </button>
        </div>
        {type === "employee" && (
          <label className="mt-5 grid gap-2 text-sm font-bold">
            {t("employee")}
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="rounded-xl border border-slate-200 px-3 py-3 font-normal outline-[#00C2A8]"
              placeholder={lang === "ar" ? "الاسم الكامل" : "Full name"}
            />
          </label>
        )}
        {type === "dispatch" && (
          <div className="mt-5 rounded-xl bg-[#f0fdfa] p-4 text-sm">
            <p className="font-bold">
              TRP-58291 ·{" "}
              {lang === "ar"
                ? "محطة مترو كافد ← العليا"
                : "KAFD Metro → Al Olaya"}
            </p>
            <select className="mt-3 w-full rounded-lg border border-slate-200 bg-white p-2">
              <option>Mohammed Al-Zahrani · RYD 4821</option>
              <option>Yousef Al-Anazi · RYD 1704</option>
            </select>
          </div>
        )}
        {type === "import" && (
          <div className="mt-5 rounded-xl border border-dashed border-[#00C2A8] bg-[#f0fdfa] p-7 text-center">
            <FileText className="mx-auto text-[#087d70]" />
            <p className="mt-2 text-sm font-bold">employees_riyadh.xlsx</p>
            <p className="mt-1 text-xs text-slate-500">
              3 valid · 0 duplicates · 0 errors
            </p>
          </div>
        )}
        <div className="mt-6 flex justify-end gap-2">
          <Button
            onClick={close}
            variant="ghost"
            className="h-10 rounded-xl px-4 text-sm font-bold text-slate-500"
          >
            {t("close")}
          </Button>
          <Button
            onClick={submit}
            className="h-10 rounded-xl bg-[#00C2A8] px-4 text-sm font-extrabold text-[#0B1E3D] hover:bg-[#18d3bb]"
          >
            {type === "import" ? t("import") : t("save")}
          </Button>
        </div>
      </section>
    </div>
  );
}
function downloadReport(lang: B2BLang) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(
    new Blob(["Commuter B2B demo report\nMonth,Trips,Spend\nJune,720,55000"], {
      type: "text/csv",
    }),
  );
  a.download = lang === "ar" ? "تقرير-كوميوتر.csv" : "commuter-b2b-report.csv";
  a.click();
  URL.revokeObjectURL(a.href);
}
