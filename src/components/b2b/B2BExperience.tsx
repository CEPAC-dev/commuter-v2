"use client";

import { useEffect, useState } from "react";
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
  type B2BLang,
  type B2BRole,
  type Employee,
  type Trip,
} from "./mockData";

type Key = (typeof nav.corporate)[number] | (typeof nav.operations)[number];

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

export default function B2BExperience() {
  const [lang, setLang] = useState<B2BLang>("ar");
  const [role, setRole] = useState<B2BRole>("corporate");
  const [section, setSection] = useState<Key>("overview");
  const [collapsed, setCollapsed] = useState(false);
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
    setSection(key);
    setSearch("");
  };
  return (
    <div
      dir={rtl ? "rtl" : "ltr"}
      style={{ fontFamily: "Cairo, Arial, sans-serif" }}
      className=""
    >
      <div className="flex min-h-screen bg-[#f3f2ef] lg:rounded-[32px] lg:shadow-[0_24px_70px_rgba(11,30,61,.08)]">
        <aside
          className={`${collapsed ? "w-[76px]" : "w-[264px]"} sticky hidden shrink-0 self-start flex-col overflow-y-auto h-[100vh] bg-[#0B1E3D] px-3 py-5 text-white transition-[width] duration-300 lg:flex`}
        >
          <div className="flex h-11 items-center justify-between px-2">
            <div className="flex items-center gap-3 overflow-hidden">
              <Image
                src="/assets/images/commuterLogo.png"
                alt="Commuter logo"
                width={36}
                height={36}
                className="h-9 w-9 shrink-0 object-contain"
              />
              {!collapsed && (
                <span className="text-xl font-black tracking-tight">
                  commuter
                </span>
              )}
            </div>
            <button
              onClick={() => setCollapsed(!collapsed)}
              className="rounded-lg p-2 text-white/70 hover:bg-white/10 hover:text-white"
            >
              <PanelLeftClose size={18} />
            </button>
          </div>
          {!collapsed && (
            <div className="mt-7 rounded-2xl border border-white/10 bg-white/5 p-3">
              <p className="text-[11px] font-bold text-[#00C2A8]">
                {t("demo")}
              </p>
              <p className="mt-1 text-sm font-bold text-white">
                الهيئة العامة للخدمات
              </p>
              <p className="mt-1 text-xs text-white/55">Riyadh · KSA</p>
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
                  className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold transition ${active ? "bg-[#00C2A8] text-[#0B1E3D]" : "text-white/75 hover:bg-white/10 hover:text-white"}`}
                >
                  <Icon size={18} className="shrink-0" />
                  {!collapsed && <span>{t(item)}</span>}
                </button>
              );
            })}
          </nav>
          <button
            onClick={() =>
              setRole(role === "corporate" ? "operations" : "corporate")
            }
            className="flex items-center gap-3 rounded-xl border border-white/15 bg-white/5 px-3 py-3 text-sm font-bold text-[#00C2A8] hover:bg-white/10"
          >
            <Building2 size={18} />
            {!collapsed && (
              <span>
                {role === "corporate" ? t("operations") : t("corporate")}
              </span>
            )}
          </button>
        </aside>
        <main className="min-w-0 flex-1 h-[100vh] overflow-y-scroll bg-[#f3f2ef]">
          <header className="sticky top-0 z-20 flex h-[76px] items-center justify-between bg-transparent px-5 md:px-8">
            <div className="flex items-center gap-3">
              <button className="rounded-2xl bg-white/70 p-2 lg:hidden">
                <Menu />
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
                onClick={() => setLang(lang === "ar" ? "en" : "ar")}
                className="inline-flex items-center gap-2 rounded-2xl bg-white/75 px-3 py-2 text-xs font-bold shadow-sm hover:bg-white"
              >
                <Globe2 size={16} />
                {t("language")}
              </button>
              <button className="relative rounded-2xl bg-white/75 p-2 text-slate-600 shadow-sm hover:bg-white">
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
                  <button
                    onClick={() => setDialog("employee")}
                    className="rounded-2xl bg-[#00C2A8] px-3 py-2 text-xs font-bold text-[#0B1E3D] hover:bg-[#18d3bb]"
                  >
                    <Plus className="mx-1 inline" size={15} />
                    {t("addEmployee")}
                  </button>
                )}
                {["reports", "wallet"].includes(section) && (
                  <button
                    onClick={() => downloadReport(lang)}
                    className="rounded-2xl bg-[#00C2A8] px-3 py-2 text-xs font-bold text-[#0B1E3D] hover:bg-[#18d3bb]"
                  >
                    <ArrowDownToLine className="mx-1 inline" size={15} />
                    {t("export")}
                  </button>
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
        <div className="fixed bottom-6 left-1/2 z-50 -translate-x-1/2 rounded-xl bg-[#0B1E3D] px-5 py-3 text-sm font-bold text-white shadow-2xl">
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
    <div className="rounded-2xl border border-[#e7e5df] bg-white p-5 transition-colors hover:border-[#00C2A8]/50">
      <div className="flex items-start justify-between">
        <span
          className="grid h-9 w-9 place-items-center rounded-xl"
          style={{ background: `${color}18`, color }}
        >
          <Icon size={20} />
        </span>
        <span className="rounded-full bg-[#e8f7f3] px-2.5 py-1 text-[11px] font-bold text-[#087d70]">
          {note}
        </span>
      </div>
      <p className="mt-5 text-xs font-semibold text-slate-500">{label}</p>
      <p className="mt-1 text-2xl font-bold tracking-tight">{value}</p>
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
        <div className="border-y border-slate-200/80">
          <div className="flex items-center justify-between py-5">
            <h2 className="font-extrabold">{t("recentTrips")}</h2>
            <button
              onClick={() => onNavigate("trips")}
              className="rounded-lg px-3 py-2 text-xs font-bold text-[#087d70] hover:bg-[#e8f7f3]"
            >
              {t("details")}
            </button>
          </div>
          <TripRows trips={trips.slice(0, 4)} lang={lang} t={t} />
        </div>
        <div className="rounded-2xl border border-[#e7e5df] bg-white p-5">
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
    <section className="rounded-2xl border border-[#e7e5df] bg-white p-5">
      <div className="mb-4 flex justify-between">
        <h2 className="font-extrabold">{title}</h2>
        <MoreHorizontal size={20} className="text-slate-400" />
      </div>
      {children}
    </section>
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
    <span
      className={`inline-flex whitespace-nowrap rounded-full px-2.5 py-1 text-[11px] font-extrabold ${statusTone(value)}`}
    >
      {label}
    </span>
  );
}
function TripRows({
  trips,
  lang,
  t,
}: {
  trips: Trip[];
  lang: B2BLang;
  t: (x: string) => string;
}) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[620px] text-right text-sm">
        <tbody>
          {trips.map((trip) => (
            <tr key={trip.id} className="border-t border-slate-100">
              <td className="p-4">
                <p className="font-bold">
                  {lang === "ar" ? trip.employeeAr : trip.employee}
                </p>
                <p className="mt-1 text-xs text-slate-400">{trip.id}</p>
              </td>
              <td className="p-4">
                <p className="font-semibold">
                  {lang === "ar" ? trip.pickupAr : trip.pickup}
                </p>
                <p className="mt-1 text-xs text-slate-400">
                  {lang === "ar" ? trip.dropoffAr : trip.dropoff}
                </p>
              </td>
              <td className="p-4 text-xs text-slate-500">
                {trip.time}
                <br />
                {trip.distance}
              </td>
              <td className="p-4">
                <Badge value={trip.status} lang={lang} t={t} />
              </td>
              <td className="p-4 font-bold">{sar(trip.fare, lang)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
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
  const [status, setStatus] = useState("all");
  const list = data.filter(
    (e) =>
      (status === "all" || (status === "active" ? e.eligible : !e.eligible)) &&
      `${e.name} ${e.nameAr} ${e.department}`
        .toLowerCase()
        .includes(search.toLowerCase()),
  );
  return (
    <section className="border-y border-slate-200/80">
      <div className="flex flex-wrap items-center gap-3 border-b border-slate-200/80 py-4">
        <div className="flex min-w-[220px] flex-1 items-center gap-2 rounded-xl bg-slate-50 px-3">
          <Search size={16} className="text-slate-400" />
          <input
            className="h-10 w-full bg-transparent text-sm outline-none"
            placeholder={t("search")}
          />
        </div>
        <button
          onClick={onImport}
          className="rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold hover:bg-white"
        >
          <ArrowDownToLine className="mx-1 inline" size={15} />
          {t("import")}
        </button>
        <div className="flex items-center gap-3 border-b border-slate-200">
          {["all", "active", "inactive"].map((filter) => (
            <button
              key={filter}
              onClick={() => setStatus(filter)}
              aria-pressed={status === filter}
              className={`border-b-2 px-2 py-3 text-xs font-bold transition-colors ${
                status === filter
                  ? "border-[#00C2A8] text-[#0B1E3D]"
                  : "border-transparent text-slate-500 hover:text-[#0B1E3D]"
              }`}
            >
              {t(filter)}
            </button>
          ))}
        </div>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[850px] text-right text-sm">
          <thead className="text-xs text-slate-500">
            <tr>
              {[
                t("employee"),
                t("department"),
                t("amount"),
                t("status"),
                t("action"),
              ].map((x) => (
                <th key={x} className="p-4 font-bold">
                  {x}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {list.map((e) => (
              <tr
                key={e.id}
                className="border-t border-slate-100 hover:bg-slate-50/70"
              >
                <td className="p-4">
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
                </td>
                <td className="p-4 font-medium">
                  {lang === "ar" ? e.departmentAr : e.department}
                </td>
                <td className="p-4">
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
                </td>
                <td className="p-4">
                  <button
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
                </td>
                <td className="p-4">
                  <button className="rounded-lg p-2 hover:bg-slate-100">
                    <MoreHorizontal size={18} />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
function Trips({
  lang,
  t,
  data,
  search,
  onDispatch,
}: {
  lang: B2BLang;
  t: (x: string) => string;
  data: Trip[];
  search: string;
  onDispatch: () => void;
}) {
  const [status, setStatus] = useState("all");
  const list = data.filter(
    (x) =>
      (status === "all" || x.status === status) &&
      `${x.employee} ${x.employeeAr} ${x.id}`
        .toLowerCase()
        .includes(search.toLowerCase()),
  );
  const labelFor = (value: string) =>
    value === "all"
      ? t("all")
      : value === "completed"
        ? t("completedStatus")
        : value === "ongoing"
          ? t("ongoingStatus")
          : t(value);
  return (
    <section className="border-y border-slate-200/80">
      <div className="flex flex-wrap gap-5 border-b border-slate-200/80">
        {["all", "ongoing", "scheduled", "completed", "delayed"].map((s) => (
          <button
            key={s}
            onClick={() => setStatus(s)}
            aria-pressed={status === s}
            className={`border-b-2 px-1 py-4 text-xs font-bold transition-colors ${
              status === s
                ? "border-[#00C2A8] text-[#0B1E3D]"
                : "border-transparent text-slate-500 hover:text-[#0B1E3D]"
            }`}
          >
            {labelFor(s)}
          </button>
        ))}
      </div>
      <TripRows trips={list} lang={lang} t={t} />
      {list.length === 0 && (
        <p className="p-10 text-center text-sm text-slate-400">
          {t("noResults")}
        </p>
      )}
      <div className="flex justify-end gap-2 border-t border-slate-100 p-4">
        <button
          onClick={onDispatch}
          className="rounded-4xl bg-[#00C2A8] px-6 py-3.5 text-xs font-extrabold text-[#0B1E3D] hover:bg-[#18d3bb]"
        >
          {t("dispatch")}
        </button>
      </div>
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
      </section>
      <section className="relative min-h-[580px] overflow-hidden rounded-2xl bg-[#dae5e8] shadow-inner">
        <div className="absolute inset-0 opacity-60 [background-image:linear-gradient(30deg,transparent_49%,#fff_50%,transparent_51%),linear-gradient(115deg,transparent_49%,#fff_50%,transparent_51%),linear-gradient(0deg,transparent_49%,#fff_50%,transparent_51%)] [background-size:180px_150px,210px_180px,140px_115px]" />
        <div className="absolute left-[15%] top-[12%] h-[68%] w-[68%] rounded-[40%] border-[5px] border-[#00a986] border-dashed opacity-80" />
        <div className="absolute left-[28%] top-[32%] h-[4px] w-[50%] rotate-[22deg] bg-[#0B1E3D]" />
        <div className="absolute left-[34%] top-[34%] rounded-full bg-[#00C2A8] px-2 py-1 text-[10px] font-black text-white">
          KAFD
        </div>
        <div className="absolute left-[68%] top-[49%] rounded-full bg-[#f5a623] px-2 py-1 text-[10px] font-black text-white">
          العليا
        </div>
        {[
          ["20%", "56%", "#00C2A8", "RYD 4821"],
          ["52%", "24%", "#2d6cdf", "RYD 9284"],
          ["65%", "68%", "#f5a623", "RYD 1704"],
          ["37%", "74%", "#ec4964", "RYD 6619"],
        ].map(([left, top, color, label]) => (
          <div
            key={label}
            style={{ left, top, background: color }}
            className="absolute grid h-10 w-10 place-items-center rounded-full border-4 border-white text-[9px] font-black text-white shadow-lg"
          >
            <Car size={16} />
            <span className="absolute top-11 whitespace-nowrap rounded bg-white px-2 py-1 text-[9px] text-[#0B1E3D] shadow">
              {label}
            </span>
          </div>
        ))}
        <div className="absolute bottom-5 right-5 rounded-xl bg-white/95 p-3 shadow">
          <p className="text-xs font-black">Riyadh live network</p>
          <p className="mt-1 text-[11px] text-slate-500">
            42 vehicles · updated now
          </p>
        </div>
      </section>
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
      <section className="mt-5 border-y border-slate-200/80">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 p-5">
          <div>
            <h2 className="font-extrabold">{t(section)}</h2>
            <p className="mt-1 text-xs text-slate-500">
              Saudi Arabia demonstration records
            </p>
          </div>
          <button
            onClick={() =>
              onToast(
                lang === "ar"
                  ? "تم تحديث السجل التجريبي"
                  : "Demo record updated",
              )
            }
            className="rounded-xl bg-[#00C2A8] px-4 py-2 text-xs font-bold text-[#0B1E3D] hover:bg-[#18d3bb]"
          >
            <Plus className="mx-1 inline" size={14} />
            {lang === "ar" ? "إضافة سجل" : "Add record"}
          </button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[700px] text-right text-sm">
            <thead className="bg-slate-50 text-xs text-slate-500">
              <tr>
                {labels.map((l) => (
                  <th key={l} className="p-4">
                    {l}
                  </th>
                ))}
                <th className="p-4">{t("action")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r[0]} className="border-t border-slate-100">
                  <td className="p-4 font-bold">{r[0]}</td>
                  {r.slice(1).map((v) => (
                    <td key={v} className="p-4 text-slate-600">
                      {v}
                    </td>
                  ))}
                  <td className="p-4">
                    <button
                      onClick={() =>
                        onToast(
                          lang === "ar" ? "تم فتح التفاصيل" : "Details opened",
                        )
                      }
                      className="text-xs font-bold text-[#087d70]"
                    >
                      {t("details")}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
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
  const [selected, setSelected] = useState<string[] | null>(null);
  const addRecord = () => {
    const reference = `${section.slice(0, 3).toUpperCase()}-${String(rows.length + 219).padStart(3, "0")}`;
    setRows((current) => [
      ...current,
      [
        reference,
        lang === "ar" ? "سجل تجريبي جديد" : "New demonstration record",
        ...config.headers
          .slice(2)
          .map((header, index) =>
            index === config.headers.length - 3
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
      <section className="mt-5 overflow-hidden border-y border-slate-200/80">
        <div className="flex flex-wrap items-center justify-between gap-3 p-5">
          <div>
            <h2 className="font-extrabold">{t(section)}</h2>
            <p className="mt-1 text-xs text-slate-500">
              Saudi Arabia demonstration records
            </p>
          </div>
          <button
            onClick={addRecord}
            className="rounded-2xl bg-[#00C2A8] px-4 py-2 text-xs font-bold text-[#0B1E3D] hover:bg-[#18d3bb]"
          >
            <Plus className="mx-1 inline" size={14} />
            {lang === "ar" ? "إضافة سجل" : "Add record"}
          </button>
        </div>
        <div className="overflow-x-auto px-3 pb-3">
          <table className="w-full min-w-[760px] text-right text-sm">
            <thead className="bg-slate-100/70 text-xs text-[#51677c]">
              <tr>
                {config.headers.map((header) => (
                  <th key={header} className="p-4 font-bold">
                    {header}
                  </th>
                ))}
                <th className="p-4 font-bold">{t("action")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr
                  key={row[0]}
                  className="border-t border-slate-200/80 hover:bg-white/60"
                >
                  {row.map((value, index) => (
                    <td
                      key={`${row[0]}-${index}`}
                      className={`p-4 ${index === 0 ? "font-bold text-[#0B1E3D]" : "text-slate-600"}`}
                    >
                      {index === row.length - 1 &&
                      /Active|Approved|Paid|Completed|Available|Online|Resolved|Live/.test(
                        value,
                      ) ? (
                        <span className="rounded-full bg-emerald-50 px-2.5 py-1 text-[11px] font-extrabold text-emerald-700">
                          {value}
                        </span>
                      ) : (
                        value
                      )}
                    </td>
                  ))}
                  <td className="p-4 whitespace-nowrap">
                    <button
                      onClick={() => setSelected(row)}
                      className="me-3 rounded-lg bg-[#dff3ee] px-2.5 py-1.5 text-xs font-bold text-[#087d70]"
                    >
                      {t("details")}
                    </button>
                    <button
                      onClick={() => removeRecord(row[0])}
                      className="text-xs font-bold text-rose-600"
                    >
                      {lang === "ar" ? "أرشفة" : "Archive"}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      {selected && (
        <section className="mt-5 rounded-2xl border border-[#cde9e4] bg-[#f6fffd] p-5 shadow-sm">
          <div className="flex items-start justify-between gap-4">
            <div>
              <p className="text-xs font-bold text-[#087d70]">
                {lang === "ar" ? "تفاصيل السجل" : "Record details"}
              </p>
              <h3 className="mt-1 text-lg font-extrabold">{selected[0]}</h3>
            </div>
            <button
              onClick={() => setSelected(null)}
              className="rounded-lg p-2 text-slate-500 hover:bg-white"
            >
              <X size={18} />
            </button>
          </div>
          <dl className="mt-5 grid gap-4 sm:grid-cols-2">
            {config.headers.map((header, index) => (
              <div key={header} className="rounded-xl bg-white p-3">
                <dt className="text-xs text-slate-500">{header}</dt>
                <dd className="mt-1 font-bold">{selected[index]}</dd>
              </div>
            ))}
          </dl>
        </section>
      )}
    </>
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
          <button
            onClick={close}
            className="rounded-xl px-4 py-2 text-sm font-bold text-slate-500"
          >
            {t("close")}
          </button>
          <button
            onClick={submit}
            className="rounded-xl bg-[#00C2A8] px-4 py-2 text-sm font-extrabold text-[#0B1E3D]"
          >
            {type === "import" ? t("import") : t("save")}
          </button>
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
