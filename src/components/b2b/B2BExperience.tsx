"use client";

import { useEffect, useMemo, useRef, useState } from "react";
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
  Cell,
  Pie,
  PieChart,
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
import B2BTripLogMap, { type TripLogWaypoint } from "./B2BTripLogMap";
import {
  CoverageManagement,
  FleetManagement,
  OperationsRecords,
} from "./B2BOperations";
import {
  CorporateBulkImportModal,
  CorporateLiveModulePage,
} from "./CorporateLiveModules";
import {
  ProviderLiveModulePage,
  type ProviderLiveSection,
} from "./ProviderLiveModules";
import {
  formatB2bMoney,
  type B2bLivePortalPayload,
  type B2bProviderLivePortalPayload,
} from "@/types/b2b";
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

const arabicDashboardTerms: Record<string, string> = {
  Reference: "المرجع",
  Transaction: "المعاملة",
  Amount: "المبلغ",
  State: "الحالة",
  Description: "الوصف",
  "Purchase order": "أمر الشراء",
  Provider: "مقدم الخدمة",
  Value: "القيمة",
  Approval: "الاعتماد",
  Model: "الطراز",
  Phone: "الهاتف",
  Report: "التقرير",
  Coverage: "النطاق",
  Generated: "تاريخ الإنشاء",
  Format: "التنسيق",
  Term: "المدة",
  "Per km": "لكل كيلومتر",
  "Base fare": "الأجرة الأساسية",
  Tariff: "التعرفة",
  Category: "الفئة",
  "Passenger / trip": "الراكب / الرحلة",
  "Assigned to": "المسؤول عن المعالجة",
  "Point / area": "النقطة / المنطقة",
  "Vehicle category": "فئة المركبة",
  "Service window": "ساعات الخدمة",
  Ticket: "التذكرة",
  Subject: "الموضوع",
  Owner: "المسؤول",
  Resolution: "المعالجة",
  User: "المستخدم",
  Role: "الدور",
  "Last access": "آخر دخول",
  Access: "الصلاحية",
  Policy: "السياسة",
  Scope: "النطاق",
  "Last updated": "آخر تحديث",
  Registration: "رقم التسجيل",
  Vehicle: "المركبة",
  Capacity: "السعة",
  Availability: "التوفر",
  "Assigned driver": "السائق المعيّن",
  Driver: "السائق",
  Mobile: "رقم الجوال",
  Shift: "الوردية",
  Rating: "التقييم",
  Window: "الفترة",
  Drivers: "السائقون",
  "Meeting point": "نقطة تجمع",
  Type: "النوع",
  "Daily demand": "الطلب اليومي",
  "Monthly allocation": "تخصيص شهري",
  "Authority allocation · June": "تخصيص الهيئة · يونيو",
  "Trip service claim": "مطالبة خدمة رحلة",
  "Completed trip claim": "مطالبة رحلة مكتملة",
  "Reserved trips": "رحلات محجوزة",
  "Reserved scheduled trips": "رحلات مجدولة محجوزة",
  "Riyadh Mobility Services": "خدمات الرياض للتنقل",
  "Executive transport": "النقل التنفيذي",
  "Executive Transport Co.": "شركة النقل التنفيذي",
  "Airport transfers": "النقل من وإلى المطار",
  "Airport Transfer Network": "شبكة النقل من وإلى المطار",
  "Monthly mobility": "التنقل الشهري",
  "Department spend": "إنفاق الإدارات",
  "Service quality": "جودة الخدمة",
  XLSX: "إكسل",
  "May 2026": "مايو 2026",
  "Q2 2026": "الربع الثاني 2026",
  "Today, 08:30": "اليوم، 08:30",
  "12 Jun, 10:15": "12 يونيو، 10:15",
  "01 Jun 2026": "01 يونيو 2026",
  "Late pickup · Al Olaya": "تأخر الالتقاط · العليا",
  "Driver conduct": "سلوك السائق",
  "Route deviation": "انحراف عن المسار",
  "Authority administrator": "مسؤول الهيئة",
  "Finance approver": "معتمد الشؤون المالية",
  "Department manager": "مدير الإدارة",
  "Yesterday, 15:42": "أمس، 15:42",
  "Monthly employee cap": "الحد الشهري للموظف",
  "All departments": "جميع الإدارات",
  "Airport travel exception": "استثناء رحلات المطار",
  Leadership: "القيادات",
  "Shared route policy": "سياسة المسارات المشتركة",
  "Digital Services": "الخدمات الرقمية",
  "Morning core": "الوردية الصباحية الأساسية",
  "Midday flex": "الوردية المرنة منتصف اليوم",
  "Evening core": "الوردية المسائية الأساسية",
  "Standard business": "أعمال اعتيادية",
  "Shared route": "مسار مشترك",
  Executive: "تنفيذي",
  Sedan: "سيدان",
  Van: "فان",
  "Premium SUV": "مركبة رياضية فاخرة",
  "KAFD Metro Station": "محطة مترو كافد",
  "Al Olaya business district": "حي الأعمال في العليا",
  "King Khalid Airport T5": "مطار الملك خالد - الصالة 5",
  "Pickup delay": "تأخر الالتقاط",
  "No-show review": "مراجعة عدم الحضور",
  "Driver rating": "تقييم السائق",
  "Huda Al-Qahtani": "هدى القحطاني",
  "Mazen Al-Salem": "مازن السالم",
  "Noura Al-Qahtani": "نورة القحطاني",
  "Faisal Al-Harbi": "فيصل الحربي",
  "Sara Al-Mutairi": "سارة المطيري",
  "Fahad Al-Rashid": "فهد الراشد",
  "Mohammed Al-Zahrani": "محمد الزهراني",
  "Ahmed Al-Ghamdi": "أحمد الغامدي",
  "Yousef Al-Anazi": "يوسف العنزي",
  "Sultan Al-Mutairi": "سلطان المطيري",
  "Toyota Camry": "تويوتا كامري",
  "Hyundai Staria": "هيونداي ستاريا",
  "Hyundai H1": "هيونداي H1",
  "GMC Yukon": "جي إم سي يوكن",
  "4 seats": "4 مقاعد",
  "7 seats": "7 مقاعد",
  "10 seats": "10 مقاعد",
  "On trip": "في رحلة",
  Available: "متاح",
  Maintenance: "صيانة",
  Online: "متصل",
  Offline: "غير متصل",
  Active: "نشط",
  Inactive: "غير نشط",
  Approved: "معتمد",
  Paid: "مدفوع",
  Pending: "قيد الانتظار",
  Completed: "مكتمل",
  Resolved: "تم الحل",
  Live: "مباشر",
  Draft: "مسودة",
  "In review": "قيد المراجعة",
  Investigating: "قيد التحقيق",
  Open: "مفتوح",
  Suspended: "معلّق",
  Planned: "مجدول",
  Renewal: "تجديد",
  Review: "مراجعة",
  "North Riyadh": "شمال الرياض",
  "Central Riyadh": "وسط الرياض",
  "All zones": "جميع المناطق",
  "24 hours": "24 ساعة",
  "SAR": "ر.س",
  SLA: "مستوى الخدمة",
  "days": "أيام",
  "requests": "طلبات",
  "drivers": "سائقون",
  "trips": "رحلات",
  "min": "دقيقة",
};

function dashboardText(value: string, lang: B2BLang, identifier = false) {
  if (lang === "en") return value;
  if (identifier) return value;

  const identifiers: string[] = [];
  const protectedValue = value.replace(
    /\b(?:TXN|PO|CTR|SUP|CMP|TRP|EMP)-\d+(?:-\d+)?\b/g,
    (match) => {
      identifiers.push(match);
      return `@@REF_${String.fromCharCode(65 + identifiers.length - 1)}@@`;
    },
  );
  const translated =
    arabicDashboardTerms[protectedValue] ??
    Object.entries(arabicDashboardTerms)
      .filter(([term]) => term.length > 2)
      .sort(([a], [b]) => b.length - a.length)
      .reduce(
        (text, [term, translation]) =>
          text.replace(new RegExp(term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "g"), translation),
        protectedValue,
      );
  const localized = translated
    .replace(/\bSAR\b/g, "ر.س")
    .replace(/\bSLA\b/g, "مستوى الخدمة")
    .replace(/\b(today|Today)\b/g, "اليوم")
    .replace(/\b(yesterday|Yesterday)\b/g, "أمس")
    .replace(/\b(Jan|January)\b/g, "يناير")
    .replace(/\b(Feb|February)\b/g, "فبراير")
    .replace(/\b(Mar|March)\b/g, "مارس")
    .replace(/\b(Apr|April)\b/g, "أبريل")
    .replace(/\b(May)\b/g, "مايو")
    .replace(/\b(Jun|June)\b/g, "يونيو")
    .replace(/\b(Jul|July)\b/g, "يوليو")
    .replace(/\b(Aug|August)\b/g, "أغسطس")
    .replace(/\b(Sep|September)\b/g, "سبتمبر")
    .replace(/\b(Oct|October)\b/g, "أكتوبر")
    .replace(/\b(Nov|November)\b/g, "نوفمبر")
    .replace(/\b(Dec|December)\b/g, "ديسمبر")
    .replace(/[0-9]/g, (digit) => "٠١٢٣٤٥٦٧٨٩"[Number(digit)])
    .replace(/([٠-٩]+(?:[.,][٠-٩]+)?)M\b/g, "$1 مليون")
    .replace(/([٠-٩]+(?:[.,][٠-٩]+)?)K\b/g, "$1 ألف")
    .replace(/([٠-٩])h\b/g, "$1 س");

  return localized.replace(/@@REF_([A-Z])@@/g, (_match, token: string) => {
    const index = token.charCodeAt(0) - 65;
    return identifiers[index] ?? "";
  });
}

function isReferenceColumn(header: string) {
  return [
    "Reference",
    "ID",
    "Purchase order",
    "Contract",
    "Ticket",
    "المرجع",
    "المعرف",
    "أمر الشراء",
    "العقد",
    "التذكرة",
  ].includes(header);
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
  liveEmployees,
  liveTrips,
  livePortal,
  liveProvider,
  liveProviderTrips,
}: {
  liveEmployees?: Employee[];
  liveTrips?: Trip[];
  livePortal?: B2bLivePortalPayload;
  liveProvider?: B2bProviderLivePortalPayload;
  liveProviderTrips?: Trip[];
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
  const [employees, setEmployees] = useState<Employee[]>(
    liveEmployees ?? initialEmployees,
  );
  const [trips, setTrips] = useState<Trip[]>(
    role === "operations"
      ? (liveProviderTrips ?? liveTrips ?? initialTrips)
      : (liveTrips ?? initialTrips),
  );
  const [portalState, setPortalState] = useState<
    B2bLivePortalPayload | undefined
  >(livePortal);
  const [providerState, setProviderState] = useState<
    B2bProviderLivePortalPayload | undefined
  >(liveProvider);
  const isLive = Boolean(liveEmployees || livePortal || liveProvider);
  const syncedRef = useRef<Map<string, string>>(
    new Map((liveEmployees ?? []).map((e) => [e.id, JSON.stringify(e)])),
  );
  const [dialog, setDialog] = useState<
    "employee" | "dispatch" | "import" | null
  >(null);
  const [toast, setToast] = useState("");
  const t = (key: string) => copy[lang][key] ?? key;
  const rtl = lang === "ar";
  useEffect(() => {
    if (!isLive) return;
    for (const emp of employees) {
      const snap = JSON.stringify(emp);
      const prev = syncedRef.current.get(emp.id);
      if (prev === snap) continue;
      const isNew = prev === undefined;
      syncedRef.current.set(emp.id, snap);
      void fetch(
        isNew
          ? "/api/b2b/employees"
          : `/api/b2b/employees/${encodeURIComponent(emp.id)}`,
        {
          method: isNew ? "POST" : "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            employeeCode: emp.id,
            name: emp.name,
            nameAr: emp.nameAr,
            phone: emp.phone,
            department: emp.department,
            departmentAr: emp.departmentAr,
            eligible: emp.eligible,
            eligibilityStartDate: emp.eligibilityStartDate ?? null,
            budget: emp.budget,
          }),
        },
      ).catch(() => syncedRef.current.delete(emp.id));
    }
  }, [employees, isLive]);
  useEffect(() => {
    if (isLive) return;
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
    if (isLive) return;
    localStorage.setItem(
      "commuter-b2b-demo",
      JSON.stringify({ employees, trips }),
    );
  }, [employees, trips, isLive]);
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
                  {role === "operations" && providerState
                    ? lang === "ar"
                      ? "مزوّد أسطول مباشر"
                      : "LIVE FLEET PROVIDER"
                    : portalState
                      ? lang === "ar"
                        ? "بيانات مؤسسية مباشرة"
                        : "LIVE ORGANIZATION"
                      : t("demo")}
                </p>
                <p className="mt-1 text-sm font-bold text-[#0B1E3D]">
                  {role === "operations" && providerState
                    ? lang === "ar"
                      ? providerState.provider.nameAr ||
                        providerState.provider.name
                      : providerState.provider.name
                    : portalState
                      ? lang === "ar"
                        ? portalState.organization.nameAr ||
                          portalState.organization.name
                        : portalState.organization.name
                      : "الهيئة العامة للخدمات"}
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  {role === "operations" && providerState
                    ? `${providerState.provider.cityCode.toUpperCase()} · ${providerState.provider.regionCode} (${providerState.provider.currencyCode})`
                    : portalState
                      ? `${portalState.organization.cityCode.toUpperCase()} · ${portalState.organization.regionCode} (${portalState.organization.currencyCode})`
                      : "Riyadh · KSA"}
                </p>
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
                {role === "operations" && providerState
                  ? lang === "ar"
                    ? "مزوّد أسطول مباشر"
                    : "LIVE FLEET PROVIDER"
                  : portalState
                    ? lang === "ar"
                      ? "بيانات مؤسسية مباشرة"
                      : "LIVE ORGANIZATION"
                    : t("demo")}
              </p>
              <p className="mt-1 text-sm font-bold text-[#0B1E3D]">
                {role === "operations" && providerState
                  ? lang === "ar"
                    ? providerState.provider.nameAr ||
                      providerState.provider.name
                    : providerState.provider.name
                  : portalState
                    ? lang === "ar"
                      ? portalState.organization.nameAr ||
                        portalState.organization.name
                      : portalState.organization.name
                    : "الهيئة العامة للخدمات"}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                {role === "operations" && providerState
                  ? `${providerState.provider.cityCode.toUpperCase()} · ${providerState.provider.regionCode} (${providerState.provider.currencyCode})`
                  : portalState
                    ? `${portalState.organization.cityCode.toUpperCase()} · ${portalState.organization.regionCode} (${portalState.organization.currencyCode})`
                    : "Riyadh · KSA"}
              </p>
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
                  className={`flex w-full items-center gap-3 rounded-[7px] px-3 py-2.5 text-sm font-semibold transition ${active ? "bg-[#087d70] text-white shadow-md shadow-[#087d70]/20" : "text-[#28415f] hover:bg-[#e7f5f3] hover:text-[#087d70]"}`}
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
                  {role === "operations" && providerState
                    ? `${lang === "ar" ? providerState.provider.nameAr || providerState.provider.name : providerState.provider.name} · ${providerState.provider.cityCode.toUpperCase()} (${providerState.provider.currencyCode})`
                    : portalState
                      ? `${lang === "ar" ? portalState.organization.nameAr || portalState.organization.name : portalState.organization.name} · ${portalState.organization.cityCode.toUpperCase()} (${portalState.organization.currencyCode})`
                      : section === "overview"
                        ? t("subtitle")
                        : "Commuter Mobility-as-a-Service · Riyadh"}
                </p>
              </div>
              <div className="flex gap-2">
                <button className="rounded-4xl bg-white/75 px-5 py-4 text-xs font-bold shadow-sm hover:bg-white">
                  <CalendarDays className="mx-1 inline" size={15} />
                  {t("date")}
                </button>
                {section === "employees" &&
                  (!portalState || portalState.capabilities.canManageEmployees) && (
                    <Button
                      onClick={() => setDialog("employee")}
                      className="h-10 rounded-2xl bg-[#087d70] px-3 text-xs font-bold text-white shadow-lg shadow-[#087d70]/20 hover:bg-[#06685f]"
                    >
                      <Plus className="mx-1 inline" size={15} />
                      {t("addEmployee")}
                    </Button>
                  )}
                {(["reports", "wallet"].includes(section) ||
                  (role === "operations" &&
                    providerState?.capabilities.canExportReports &&
                    ["fleet", "drivers", "shifts", "contracts", "pricing", "settings"].includes(
                      section,
                    ))) && (
                  <Button
                    onClick={() => {
                      if (role === "operations" && providerState) {
                        const providerType =
                          section === "drivers"
                            ? "driver_compliance"
                            : section === "shifts"
                              ? "shifts"
                              : section === "contracts" || section === "pricing"
                                ? "payout_ledger"
                                : "fleet_inventory";
                        window.location.href = `/api/provider/reports/export?provider=${encodeURIComponent(providerState.provider.slug)}&type=${providerType}&format=xlsx`;
                      } else if (portalState) {
                        const reportType =
                          section === "wallet" ? "wallet_ledger" : "mobility";
                        window.location.href = `/api/b2b/reports/export?org=${encodeURIComponent(portalState.organization.slug)}&type=${reportType}&format=xlsx`;
                      } else {
                        downloadReport(lang);
                      }
                    }}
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
                livePortal={portalState}
                liveProvider={providerState}
                onNavigate={sectionKey}
              />
            ) : section === "live" ? (
              <LiveDispatch
                lang={lang}
                t={t}
                trips={trips}
                liveProvider={providerState}
                onDispatch={() => setDialog("dispatch")}
              />
            ) : section === "employees" ? (
              <Employees
                lang={lang}
                t={t}
                data={employees}
                trips={trips}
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
                setData={setTrips}
                search={search}
                kind={section as "trips" | "bookings" | "sharedTrips"}
                operations={role === "operations"}
                onDispatch={() => setDialog("dispatch")}
                onToast={setDemo}
              />
            ) : section === "drivers" ? (
              <FleetManagement
                lang={lang}
                onToast={setDemo}
                showVehicles={false}
                liveProvider={providerState}
                onProviderChange={setProviderState}
              />
            ) : section === "fleet" ? (
              <FleetManagement
                lang={lang}
                onToast={setDemo}
                liveProvider={providerState}
                onProviderChange={setProviderState}
              />
            ) : section === "coverage" ? (
              <CoverageManagement lang={lang} onToast={setDemo} />
            ) : providerState &&
              role === "operations" &&
              ["shifts", "contracts", "pricing", "settings"].includes(
                section,
              ) ? (
              <ProviderLiveModulePage
                section={section as ProviderLiveSection}
                lang={lang}
                providerPortal={providerState}
                onProviderChange={setProviderState}
                onToast={setDemo}
              />
            ) : role === "operations" &&
              ["shifts", "support", "contracts", "pricing", "settings"].includes(section) ? (
              <OperationsRecords
                key={section}
                section={section as "shifts" | "support" | "contracts" | "pricing" | "settings"}
                lang={lang}
                onToast={setDemo}
              />
            ) : portalState &&
              role === "corporate" &&
              [
                "wallet",
                "purchaseOrders",
                "reports",
                "complaints",
                "permissions",
                "settings",
              ].includes(section) ? (
              <CorporateLiveModulePage
                section={
                  section as
                    | "wallet"
                    | "purchaseOrders"
                    | "reports"
                    | "complaints"
                    | "permissions"
                    | "settings"
                }
                lang={lang}
                portal={portalState}
                onPortalChange={setPortalState}
                onToast={setDemo}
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
      {dialog === "import" && portalState ? (
        <CorporateBulkImportModal
          lang={lang}
          orgSlug={portalState.organization.slug}
          onClose={() => setDialog(null)}
          onImported={(nextEmployees) => {
            syncedRef.current = new Map(
              nextEmployees.map((e) => [e.id, JSON.stringify(e)]),
            );
            setEmployees(nextEmployees);
          }}
          onToast={setDemo}
        />
      ) : (
        dialog && (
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
        )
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
  livePortal,
  liveProvider,
  onNavigate,
}: {
  role: B2BRole;
  lang: B2BLang;
  t: (x: string) => string;
  trips: Trip[];
  employees: Employee[];
  livePortal?: B2bLivePortalPayload;
  liveProvider?: B2bProviderLivePortalPayload;
  onNavigate: (x: Key) => void;
}) {
  const operational = role === "operations";
  const currency = operational
    ? (liveProvider?.provider.currencyCode ?? "EGP")
    : (livePortal?.organization.currencyCode ?? "SAR");
  const completedCount = trips.filter((tr) => tr.status === "completed").length;
  const cancelledCount = trips.filter((tr) => tr.status === "cancelled").length;
  const eligibleCount = employees.filter((e) => e.eligible).length;
  const totalSpent = employees.reduce((acc, e) => acc + e.spent, 0);
  const totalReserved = livePortal?.wallet
    ? livePortal.wallet.reserved
    : employees.reduce((acc, e) => acc + (e.reserved ?? 0), 0);
  const remainingWallet = livePortal?.wallet
    ? livePortal.wallet.available
    : 661530;

  const activeFleetCount = liveProvider
    ? liveProvider.vehicles.filter(
        (v) => v.status === "Available" || v.status === "On trip",
      ).length
    : 0;
  const compliantDriversCount = liveProvider
    ? liveProvider.drivers.filter((d) => d.compliant).length
    : 0;
  const onlineDriversCount = liveProvider
    ? liveProvider.drivers.filter((d) => d.status !== "Offline").length
    : 0;
  const withdrawableEarnings = liveProvider?.wallet?.withdrawable ?? 0;

  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Metric
          icon={operational ? Car : Route}
          label={operational ? t("liveVehicles") : t("totalTrips")}
          value={
            operational
              ? liveProvider
                ? `${activeFleetCount} / ${liveProvider.vehicles.length}`
                : "42"
              : livePortal
                ? String(trips.length)
                : "2,842"
          }
          note={
            operational && liveProvider
              ? liveProvider.provider.currencyCode
              : livePortal
                ? currency
                : "+12.8%"
          }
        />
        <Metric
          icon={Check}
          label={
            operational && liveProvider
              ? lang === "ar"
                ? "سائقون مطابقون"
                : "Compliant drivers"
              : t("completed")
          }
          value={
            operational
              ? liveProvider
                ? `${compliantDriversCount} / ${liveProvider.drivers.length}`
                : "186"
              : livePortal
                ? String(completedCount)
                : "2,605"
          }
          note={liveProvider || livePortal ? "Live" : "+8.4%"}
          color="#24a36c"
        />
        <Metric
          icon={Activity}
          label={
            operational && liveProvider
              ? lang === "ar"
                ? "سائقون متصلون الآن"
                : "Active shift drivers"
              : operational
                ? t("ongoing")
                : t("eligible")
          }
          value={
            operational
              ? liveProvider
                ? String(onlineDriversCount)
                : "18"
              : livePortal
                ? `${eligibleCount} / ${employees.length}`
                : String(eligibleCount * 106)
          }
          note="Live"
          color="#2d6cdf"
        />
        <Metric
          icon={CircleDollarSign}
          label={
            operational && liveProvider
              ? lang === "ar"
                ? "أرباح قابلة للسحب"
                : "Withdrawable earnings"
              : operational
                ? t("arrival")
                : t("budget")
          }
          value={
            operational
              ? liveProvider
                ? formatB2bMoney(withdrawableEarnings, lang, currency)
                : "6.4 min"
              : livePortal
                ? formatB2bMoney(totalSpent, lang, currency)
                : sar(284650, lang)
          }
          note={liveProvider || livePortal ? "Live" : "-1.2%"}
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
              {livePortal ? (
                String(cancelledCount)
              ) : (
                <>
                  84{" "}
                  <span className="text-xs font-medium text-rose-600">
                    2.9%
                  </span>
                </>
              )}
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-500">
              {lang === "ar" ? "الرصيد المحجوز" : "Reserved balance"}
            </p>
            <p className="mt-1 text-lg font-extrabold">
              {livePortal
                ? formatB2bMoney(totalReserved, lang, currency)
                : sar(38920, lang)}
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-500">
              {lang === "ar" ? "المتبقي من الميزانية" : "Remaining budget"}
            </p>
            <p className="mt-1 text-lg font-extrabold">
              {livePortal
                ? formatB2bMoney(remainingWallet, lang, currency)
                : sar(661530, lang)}
            </p>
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
  onShowTripLog,
  onEditTrip,
  onArchiveTrip,
}: {
  trips: Trip[];
  lang: B2BLang;
  t: (x: string) => string;
  showHeaders?: boolean;
  onShowDetails?: (trip: Trip) => void;
  onShowTripLog?: (trip: Trip) => void;
  onEditTrip?: (trip: Trip) => void;
  onArchiveTrip?: (trip: Trip) => void;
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
            {(onShowDetails || onEditTrip || onArchiveTrip) && (
              <TableHead className="p-4 text-right">
                {lang === "ar" ? "الإجراءات" : "Actions"}
              </TableHead>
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
            {(onShowDetails || onEditTrip || onArchiveTrip) && (
              <TableCell className="p-4">
                <div className="flex items-center gap-3">
                  {onShowDetails && (
                    <Button
                      type="button"
                      variant="link"
                      onClick={() => onShowDetails(trip)}
                      className="h-auto p-0 text-xs font-bold text-[#087d70] underline decoration-[#087d70]/40 underline-offset-4 hover:bg-transparent hover:text-[#06685f]"
                    >
                      {t("details")}
                    </Button>
                  )}
                  {onShowTripLog && (
                    <Button
                      type="button"
                      variant="link"
                      onClick={() => onShowTripLog(trip)}
                      className="h-auto p-0 text-xs font-bold text-[#087d70] underline decoration-[#087d70]/40 underline-offset-4 hover:bg-transparent hover:text-[#06685f]"
                    >
                      {lang === "ar" ? "سجل الرحلة" : "Trip log"}
                    </Button>
                  )}
                  {onEditTrip && (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => onEditTrip(trip)}
                      className="h-8 rounded-lg border-[#cde9e4] px-2.5 text-xs text-[#087d70]"
                    >
                      {lang === "ar" ? "تعديل" : "Edit"}
                    </Button>
                  )}
                  {onArchiveTrip && (
                    <Button
                      type="button"
                      variant="link"
                      onClick={() => onArchiveTrip(trip)}
                      className="h-auto p-0 text-xs font-bold text-rose-600"
                    >
                      {lang === "ar" ? "أرشفة" : "Archive"}
                    </Button>
                  )}
                </div>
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
  trips,
  search,
  setData,
  onImport,
}: {
  lang: B2BLang;
  t: (x: string) => string;
  data: Employee[];
  trips: Trip[];
  search: string;
  setData: React.Dispatch<React.SetStateAction<Employee[]>>;
  onImport: () => void;
}) {
  const [selected, setSelected] = useState<Employee | null>(null);
  const [dialogMode, setDialogMode] = useState<"details" | "edit" | null>(null);
  const [draft, setDraft] = useState<Employee | null>(null);
  const list = data.filter((e) =>
    `${e.id} ${e.name} ${e.nameAr} ${e.department} ${e.departmentAr}`
      .toLowerCase()
      .includes(search.toLowerCase()),
  );
  const categories = ["Standard", "Premium", "Shared"] as const;
  const selectedTrips = selected
    ? trips
        .filter(
          (trip) =>
            trip.employee === selected.name ||
            trip.employeeAr === selected.nameAr,
        )
        .slice(0, 3)
    : [];
  const consumed = selected ? Math.max(0, selected.spent) : 0;
  const reserved = selected
    ? Math.min(
        Math.max(0, selected.reserved ?? 0),
        Math.max(0, selected.budget - consumed),
      )
    : 0;
  const available = selected
    ? Math.max(0, selected.budget - consumed - reserved)
    : 0;
  const balanceLegend = [
    {
      label: lang === "ar" ? "المستهلك" : "Consumed",
      amount: consumed,
      color: "#087d70",
    },
    {
      label: lang === "ar" ? "المتاح" : "Available",
      amount: available,
      color: "#00C2A8",
    },
    {
      label: lang === "ar" ? "المحجوز" : "Reserved",
      amount: reserved,
      color: "#F5A623",
    },
  ];
  const balanceParts = balanceLegend.filter((part) => part.amount > 0);

  const openDetails = (employee: Employee) => {
    setSelected(employee);
    setDialogMode("details");
  };
  const openEdit = (employee: Employee) => {
    setSelected(employee);
    setDraft({
      ...employee,
      dailyTripLimit: employee.dailyTripLimit ?? 4,
      eligibilityStartDate: employee.eligibilityStartDate ?? "2025-01-01",
      reserved: employee.reserved ?? 0,
      allowedCategories: employee.allowedCategories ?? [employee.category],
      allowScheduledBookings: employee.allowScheduledBookings ?? true,
      allowAirportTrips: employee.allowAirportTrips ?? false,
    });
    setDialogMode("edit");
  };
  const closeDialog = () => setDialogMode(null);
  const updateDraft = (values: Partial<Employee>) =>
    setDraft((current) => (current ? { ...current, ...values } : current));
  const saveProfile = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!draft) return;
    setData((items) =>
      items.map((employee) => (employee.id === draft.id ? draft : employee)),
    );
    setSelected(draft);
    setDialogMode(null);
  };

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
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="link"
                    onClick={() => openDetails(e)}
                    className="h-auto p-0 text-xs font-bold text-[#087d70] underline underline-offset-4"
                  >
                    {lang === "ar" ? "التفاصيل" : "Details"}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => openEdit(e)}
                    className="h-8 rounded-lg border-[#cde9e4] px-2.5 text-xs text-[#087d70]"
                  >
                    {lang === "ar" ? "تعديل" : "Edit"}
                  </Button>
                </div>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <UiDialog
        open={dialogMode === "details"}
        onOpenChange={(open) => {
          if (!open) closeDialog();
        }}
      >
        {selected && dialogMode === "details" && (
          <DialogContent className="max-h-[90vh] max-w-[calc(100%-1rem)] overflow-y-auto p-0 sm:max-w-4xl">
            <DialogHeader className="border-b border-slate-100 p-5 pe-14">
              <DialogTitle className="text-lg font-extrabold">
                {lang === "ar" ? "ملف الموظف" : "Employee profile"}
              </DialogTitle>
              <DialogDescription>
                {lang === "ar" ? selected.nameAr : selected.name} ·{" "}
                {selected.id}
              </DialogDescription>
            </DialogHeader>
            <div className="grid gap-5 p-5 lg:grid-cols-2">
              <section className="rounded-xl border border-slate-100 p-4 lg:col-start-1 lg:row-start-1">
                <h3 className="text-sm font-extrabold">
                  {lang === "ar" ? "بيانات الموظف" : "Employee information"}
                </h3>
                <dl className="mt-4 grid gap-3 sm:grid-cols-2">
                  {[
                    [
                      lang === "ar" ? "الاسم الكامل" : "Full name",
                      lang === "ar" ? selected.nameAr : selected.name,
                    ],
                    [lang === "ar" ? "رقم الموظف" : "Employee ID", selected.id],
                    [
                      lang === "ar" ? "رقم الهاتف" : "Phone number",
                      selected.phone,
                    ],
                    [
                      lang === "ar"
                        ? "الإدارة / القطاع"
                        : "Department / Sector",
                      lang === "ar"
                        ? selected.departmentAr
                        : selected.department,
                    ],
                    [
                      lang === "ar"
                        ? "حد الاستخدام الشهري"
                        : "Monthly usage limit",
                      sar(selected.budget, lang),
                    ],
                    [
                      lang === "ar" ? "حد الرحلات اليومي" : "Daily trip limit",
                      `${selected.dailyTripLimit ?? 4} ${
                        lang === "ar" ? "رحلات" : "trips"
                      }`,
                    ],
                    [
                      lang === "ar"
                        ? "بداية الأهلية"
                        : "Eligibility start date",
                      selected.eligibilityStartDate ?? "2025-01-01",
                    ],
                    [
                      lang === "ar" ? "حالة الحساب" : "Account status",
                      selected.eligible
                        ? lang === "ar"
                          ? "نشط"
                          : "Active"
                        : lang === "ar"
                          ? "غير نشط"
                          : "Inactive",
                    ],
                  ].map(([label, value]) => (
                    <div key={label} className="rounded-lg bg-[#f6fffd] p-3">
                      <dt className="text-xs text-slate-500">{label}</dt>
                      <dd className="mt-1 break-words text-sm font-bold">
                        {value}
                      </dd>
                    </div>
                  ))}
                </dl>
              </section>
              <section className="rounded-xl border border-slate-100 p-4 lg:col-start-1 lg:row-start-2">
                <h3 className="text-sm font-extrabold">
                  {lang === "ar" ? "استهلاك الرصيد" : "Balance consumption"}
                </h3>
                <div className="mt-4 rounded-xl bg-[#f6fffd] p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="mt-1 text-xs text-slate-500">
                        {lang === "ar"
                          ? `من حد ${sar(selected.budget, lang)}`
                          : `Of ${sar(selected.budget, lang)} limit`}
                      </p>
                    </div>
                    <span className="rounded-full bg-white px-2.5 py-1 text-xs font-bold text-[#087d70]">
                      {lang === "ar" ? "للقراءة فقط" : "Read only"}
                    </span>
                  </div>
                  <div
                    role="img"
                    aria-label={
                      lang === "ar"
                        ? "توزيع الرصيد بين المستهلك والمتاح والمحجوز"
                        : "Balance split between consumed, available, and reserved"
                    }
                    className="relative mx-auto mt-2 h-48 max-w-[260px]"
                  >
                    <ResponsiveContainer width="100%" height="100%">
                      <PieChart>
                        <Pie
                          data={balanceParts}
                          dataKey="amount"
                          nameKey="label"
                          innerRadius={58}
                          outerRadius={82}
                          paddingAngle={3}
                          stroke="none"
                        >
                          {balanceParts.map((part) => (
                            <Cell key={part.label} fill={part.color} />
                          ))}
                        </Pie>
                        <Tooltip
                          formatter={(value) => sar(Number(value ?? 0), lang)}
                        />
                      </PieChart>
                    </ResponsiveContainer>
                    <div className="pointer-events-none absolute inset-0 grid place-items-center text-center">
                      <div>
                        <p className="text-xs text-slate-500">
                          {lang === "ar" ? "حد الشهر" : "Monthly limit"}
                        </p>
                        <p className="mt-1 text-sm font-extrabold">
                          {sar(selected.budget, lang)}
                        </p>
                      </div>
                    </div>
                  </div>
                  <ul className="mt-2 grid gap-2 sm:grid-cols-3">
                    {balanceLegend.map((part) => (
                      <li
                        key={part.label}
                        className="flex items-center gap-2 text-xs"
                      >
                        <i
                          className="size-2.5 shrink-0 rounded-full"
                          style={{ backgroundColor: part.color }}
                        />
                        <span className="min-w-0 flex-1 text-slate-600">
                          {part.label}
                        </span>
                        <b className="whitespace-nowrap">
                          {sar(part.amount, lang)}
                        </b>
                      </li>
                    ))}
                  </ul>
                </div>
              </section>
              <section className="rounded-xl border border-slate-100 p-4 lg:col-start-2 lg:row-span-2 lg:row-start-1">
                <h3 className="text-sm font-extrabold">
                  {lang === "ar"
                    ? "أحدث الاستهلاك والرحلات"
                    : "Recent trips & consumption"}
                </h3>
                <div className="mt-4 space-y-3">
                  {selectedTrips.length ? (
                    selectedTrips.map((trip) => (
                      <article
                        key={trip.id}
                        className="rounded-lg bg-[#f6fffd] p-3"
                      >
                        <div className="flex items-center justify-between gap-3">
                          <span className="text-xs font-bold text-[#087d70]">
                            {trip.id}
                          </span>
                          <Badge value={trip.status} lang={lang} t={t} />
                        </div>
                        <p className="mt-2 text-sm font-semibold">
                          {lang === "ar" ? trip.pickupAr : trip.pickup}
                          <span className="mx-1 text-slate-400">→</span>
                          {lang === "ar" ? trip.dropoffAr : trip.dropoff}
                        </p>
                        <div className="mt-2 flex items-center justify-between gap-3 text-xs text-slate-500">
                          <span>
                            {trip.time} · {trip.distance}
                          </span>
                          <b className="text-[#0B1E3D]">
                            {sar(trip.fare, lang)}
                          </b>
                        </div>
                      </article>
                    ))
                  ) : (
                    <p className="rounded-lg bg-[#f6fffd] p-4 text-sm text-slate-500">
                      {lang === "ar"
                        ? "لا توجد رحلات حديثة لهذا الموظف."
                        : "No recent trips for this employee."}
                    </p>
                  )}
                </div>
              </section>
            </div>
          </DialogContent>
        )}
      </UiDialog>
      <UiDialog
        open={dialogMode === "edit"}
        onOpenChange={(open) => {
          if (!open) closeDialog();
        }}
      >
        {draft && dialogMode === "edit" && (
          <DialogContent className="max-h-[90vh] max-w-[calc(100%-1rem)] overflow-y-auto p-0 sm:max-w-3xl">
            <DialogHeader className="border-b border-slate-100 p-5 pe-14">
              <DialogTitle className="text-lg font-extrabold">
                {lang === "ar" ? "تعديل ملف الموظف" : "Edit employee profile"}
              </DialogTitle>
              <DialogDescription>
                {lang === "ar"
                  ? `${draft.nameAr} · ${draft.id}`
                  : `${draft.name} · ${draft.id}`}
              </DialogDescription>
            </DialogHeader>
            <form onSubmit={saveProfile} className="space-y-5 p-5">
              <section>
                <h3 className="text-sm font-extrabold">
                  {lang === "ar" ? "ملف الموظف" : "Employee profile"}
                </h3>
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  <label className="grid gap-1.5 text-xs font-bold text-slate-600">
                    <span>
                      {lang === "ar" ? "الاسم الكامل (إنجليزي)" : "Full name"}
                    </span>
                    <input
                      required
                      value={draft.name}
                      onChange={(event) =>
                        updateDraft({ name: event.target.value })
                      }
                      className="min-h-11 rounded-xl border border-slate-200 px-3 text-sm font-normal text-[#0B1E3D] outline-[#00C2A8]"
                    />
                  </label>
                  <label className="grid gap-1.5 text-xs font-bold text-slate-600">
                    <span>
                      {lang === "ar"
                        ? "الاسم الكامل (عربي)"
                        : "Arabic display name"}
                    </span>
                    <input
                      required
                      dir="rtl"
                      value={draft.nameAr}
                      onChange={(event) =>
                        updateDraft({ nameAr: event.target.value })
                      }
                      className="min-h-11 rounded-xl border border-slate-200 px-3 text-sm font-normal text-[#0B1E3D] outline-[#00C2A8]"
                    />
                  </label>
                  <label className="grid gap-1.5 text-xs font-bold text-slate-600">
                    <span>{lang === "ar" ? "رقم الموظف" : "Employee ID"}</span>
                    <input
                      value={draft.id}
                      readOnly
                      className="min-h-11 rounded-xl bg-slate-100 px-3 text-sm font-normal text-slate-500"
                    />
                  </label>
                  <label className="grid gap-1.5 text-xs font-bold text-slate-600">
                    <span>{lang === "ar" ? "رقم الهاتف" : "Phone number"}</span>
                    <input
                      required
                      type="tel"
                      value={draft.phone}
                      onChange={(event) =>
                        updateDraft({ phone: event.target.value })
                      }
                      className="min-h-11 rounded-xl border border-slate-200 px-3 text-sm font-normal text-[#0B1E3D] outline-[#00C2A8]"
                    />
                  </label>
                  <label className="grid gap-1.5 text-xs font-bold text-slate-600">
                    <span>
                      {lang === "ar"
                        ? "الإدارة / القطاع"
                        : "Department / Sector"}
                    </span>
                    <input
                      required
                      value={draft.department}
                      onChange={(event) =>
                        updateDraft({ department: event.target.value })
                      }
                      className="min-h-11 rounded-xl border border-slate-200 px-3 text-sm font-normal text-[#0B1E3D] outline-[#00C2A8]"
                    />
                  </label>
                  <label className="grid gap-1.5 text-xs font-bold text-slate-600">
                    <span>
                      {lang === "ar"
                        ? "اسم الإدارة بالعربية"
                        : "Arabic department name"}
                    </span>
                    <input
                      dir="rtl"
                      value={draft.departmentAr}
                      onChange={(event) =>
                        updateDraft({ departmentAr: event.target.value })
                      }
                      className="min-h-11 rounded-xl border border-slate-200 px-3 text-sm font-normal text-[#0B1E3D] outline-[#00C2A8]"
                    />
                  </label>
                  <label className="grid gap-1.5 text-xs font-bold text-slate-600">
                    <span>
                      {lang === "ar"
                        ? "حد الاستخدام الشهري"
                        : "Monthly usage limit"}
                    </span>
                    <input
                      required
                      type="number"
                      min="0"
                      value={draft.budget}
                      onChange={(event) =>
                        updateDraft({ budget: Number(event.target.value) })
                      }
                      className="min-h-11 rounded-xl border border-slate-200 px-3 text-sm font-normal text-[#0B1E3D] outline-[#00C2A8]"
                    />
                  </label>
                  <label className="grid gap-1.5 text-xs font-bold text-slate-600">
                    <span>
                      {lang === "ar" ? "حد الرحلات اليومي" : "Daily trip limit"}
                    </span>
                    <input
                      required
                      type="number"
                      min="0"
                      value={draft.dailyTripLimit ?? 4}
                      onChange={(event) =>
                        updateDraft({
                          dailyTripLimit: Number(event.target.value),
                        })
                      }
                      className="min-h-11 rounded-xl border border-slate-200 px-3 text-sm font-normal text-[#0B1E3D] outline-[#00C2A8]"
                    />
                  </label>
                  <label className="grid gap-1.5 text-xs font-bold text-slate-600">
                    <span>
                      {lang === "ar"
                        ? "بداية الأهلية"
                        : "Eligibility start date"}
                    </span>
                    <input
                      required
                      type="date"
                      value={draft.eligibilityStartDate ?? ""}
                      onChange={(event) =>
                        updateDraft({
                          eligibilityStartDate: event.target.value,
                        })
                      }
                      className="min-h-11 rounded-xl border border-slate-200 px-3 text-sm font-normal text-[#0B1E3D] outline-[#00C2A8]"
                    />
                  </label>
                  <label className="grid gap-1.5 text-xs font-bold text-slate-600">
                    <span>
                      {lang === "ar" ? "حالة الحساب" : "Account status"}
                    </span>
                    <select
                      value={draft.eligible ? "active" : "inactive"}
                      onChange={(event) =>
                        updateDraft({
                          eligible: event.target.value === "active",
                        })
                      }
                      className="min-h-11 rounded-xl border border-slate-200 bg-white px-3 text-sm font-normal text-[#0B1E3D] outline-[#00C2A8]"
                    >
                      <option value="active">
                        {lang === "ar" ? "نشط" : "Active"}
                      </option>
                      <option value="inactive">
                        {lang === "ar" ? "غير نشط" : "Inactive"}
                      </option>
                    </select>
                  </label>
                </div>
              </section>
              <section className="border-t border-slate-100 pt-5">
                <h3 className="text-sm font-extrabold">
                  {lang === "ar"
                    ? "الفئات وخيارات الحجز"
                    : "Categories and booking options"}
                </h3>
                <p className="mt-1 text-xs text-slate-500">
                  {lang === "ar"
                    ? "اختر فئات المركبات المتاحة لهذا الموظف."
                    : "Choose which ride categories this employee can book."}
                </p>
                <div className="mt-4 grid gap-3 sm:grid-cols-3">
                  {categories.map((category) => {
                    const checked = (
                      draft.allowedCategories ?? [draft.category]
                    ).includes(category);
                    return (
                      <label
                        key={category}
                        className="flex min-h-11 cursor-pointer items-center gap-3 rounded-xl border border-slate-200 px-3 text-sm font-semibold"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => {
                            const current = draft.allowedCategories ?? [
                              draft.category,
                            ];
                            const next = checked
                              ? current.filter((value) => value !== category)
                              : [...current, category];
                            updateDraft({
                              allowedCategories: next,
                              category: next.includes(draft.category)
                                ? draft.category
                                : (next[0] ?? ""),
                            });
                          }}
                          className="size-4 accent-[#087d70]"
                        />
                        {category}
                      </label>
                    );
                  })}
                </div>
                <div className="mt-4 grid gap-3 sm:grid-cols-2">
                  {[
                    {
                      key: "allowScheduledBookings" as const,
                      label:
                        lang === "ar"
                          ? "السماح بالحجوزات المجدولة"
                          : "Allow scheduled bookings",
                      checked: draft.allowScheduledBookings ?? true,
                    },
                    {
                      key: "allowAirportTrips" as const,
                      label:
                        lang === "ar"
                          ? "السماح برحلات المطار"
                          : "Allow airport trips",
                      checked: draft.allowAirportTrips ?? false,
                    },
                  ].map((option) => (
                    <label
                      key={option.key}
                      className="flex min-h-11 cursor-pointer items-center gap-3 rounded-xl border border-slate-200 px-3 text-sm font-semibold"
                    >
                      <input
                        type="checkbox"
                        checked={option.checked}
                        onChange={(event) =>
                          updateDraft({
                            [option.key]: event.target.checked,
                          })
                        }
                        className="size-4 accent-[#087d70]"
                      />
                      {option.label}
                    </label>
                  ))}
                </div>
              </section>
              <div className="flex flex-wrap justify-end gap-2 border-t border-slate-100 pt-4">
                <Button
                  type="button"
                  variant="outline"
                  onClick={closeDialog}
                  className="min-h-11 rounded-xl px-5"
                >
                  {lang === "ar" ? "إلغاء" : "Cancel"}
                </Button>
                <Button
                  type="submit"
                  className="min-h-11 rounded-xl bg-[#087d70] px-5 text-white hover:bg-[#06685f]"
                >
                  {lang === "ar" ? "حفظ الملف" : "Save profile"}
                </Button>
              </div>
            </form>
          </DialogContent>
        )}
      </UiDialog>
    </section>
  );
}
function Trips({
  lang,
  t,
  data,
  setData,
  search,
  kind,
  operations,
  onDispatch,
  onToast,
}: {
  lang: B2BLang;
  t: (x: string) => string;
  data: Trip[];
  setData: React.Dispatch<React.SetStateAction<Trip[]>>;
  search: string;
  kind: "trips" | "bookings" | "sharedTrips";
  operations: boolean;
  onDispatch: () => void;
  onToast: (message: string) => void;
}) {
  const [status, setStatus] = useState("all");
  const [selected, setSelected] = useState<Trip | null>(null);
  const [selectedLog, setSelectedLog] = useState<Trip | null>(null);
  const [editing, setEditing] = useState<Trip | null>(null);
  const [page, setPage] = useState(1);
  const list = data.filter(
    (x) =>
      (status === "all" || x.status === status) &&
      `${x.employee} ${x.employeeAr} ${x.id} ${x.driver} ${x.vehicle} ${x.pickup} ${x.pickupAr} ${x.dropoff} ${x.dropoffAr} ${x.status}`
        .toLowerCase()
        .includes(search.toLowerCase()),
  );
  const pageSize = 5;
  const pageCount = Math.max(1, Math.ceil(list.length / pageSize));
  const currentPage = Math.min(page, pageCount);
  const formatPageNumber = (value: number) =>
    value.toLocaleString(lang === "ar" ? "ar-SA" : "en-SA");
  const visibleTrips = list.slice(
    (currentPage - 1) * pageSize,
    currentPage * pageSize,
  );
  const updateEditing = <K extends keyof Trip>(key: K, value: Trip[K]) => {
    setEditing((current) => (current ? { ...current, [key]: value } : current));
  };
  const saveTrip = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!editing) return;
    setData((current) =>
      current.map((trip) => (trip.id === editing.id ? editing : trip)),
    );
    setEditing(null);
    onToast(lang === "ar" ? "تم حفظ تعديلات الرحلة" : "Trip changes saved");
  };
  const archiveTrip = (trip: Trip) => {
    const confirmed = window.confirm(
      lang === "ar"
        ? `هل تريد أرشفة الرحلة ${trip.id}؟`
        : `Archive trip ${trip.id}?`,
    );
    if (!confirmed) return;
    setData((current) => current.filter((item) => item.id !== trip.id));
    if (selected?.id === trip.id) setSelected(null);
    if (selectedLog?.id === trip.id) setSelectedLog(null);
    onToast(lang === "ar" ? "تمت أرشفة الرحلة" : "Trip archived");
  };
  const selectedPoints = selected ? getTripPoints(selected) : null;
  const logPoints = selectedLog ? getTripPoints(selectedLog) : null;
  const tripLog = useMemo<TripLogWaypoint[]>(() => {
    if (!selectedLog) return [];
    const timeAtOffset = (minutes: number) => {
      const [hours, mins] = selectedLog.time.split(":").map(Number);
      const total = (hours * 60 + mins + minutes + 1440) % 1440;
      return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(
        total % 60,
      ).padStart(2, "0")}`;
    };
    const now = new Date().toLocaleTimeString(
      lang === "ar" ? "ar-SA" : "en-GB",
      { hour: "2-digit", minute: "2-digit" },
    );
    if (selectedLog.status === "ongoing") {
      return [
        {
          label: lang === "ar" ? "تم الاستلام" : "Pickup",
          time: timeAtOffset(0),
          progress: 0,
        },
        {
          label: lang === "ar" ? "بدأت الرحلة" : "Trip started",
          time: timeAtOffset(3),
          progress: 0.12,
        },
        {
          label: lang === "ar" ? "تحديث الموقع" : "Location update",
          time: timeAtOffset(11),
          progress: 0.48,
        },
        {
          label: lang === "ar" ? "الموقع المباشر" : "Live location",
          time: now,
          progress: 0.72,
        },
      ];
    }
    if (selectedLog.status === "completed") {
      return [
        {
          label: lang === "ar" ? "تم الاستلام" : "Pickup",
          time: timeAtOffset(0),
          progress: 0,
        },
        {
          label: lang === "ar" ? "بدأت الرحلة" : "Trip started",
          time: timeAtOffset(3),
          progress: 0.12,
        },
        {
          label: lang === "ar" ? "تحديث المسار" : "Route update",
          time: timeAtOffset(12),
          progress: 0.56,
        },
        {
          label: lang === "ar" ? "تم الوصول" : "Arrived",
          time: timeAtOffset(24),
          progress: 1,
        },
      ];
    }
    if (selectedLog.status === "delayed") {
      return [
        {
          label: lang === "ar" ? "تم الاستلام" : "Pickup",
          time: timeAtOffset(0),
          progress: 0,
        },
        {
          label: lang === "ar" ? "بدأت الرحلة" : "Trip started",
          time: timeAtOffset(3),
          progress: 0.12,
        },
        {
          label: lang === "ar" ? "تم تسجيل تأخير" : "Delay reported",
          time: timeAtOffset(16),
          progress: 0.62,
        },
      ];
    }
    if (selectedLog.status === "cancelled") {
      return [
        {
          label: lang === "ar" ? "تم إنشاء الطلب" : "Request created",
          time: timeAtOffset(-30),
          progress: 0,
        },
        {
          label: lang === "ar" ? "تم إلغاء الرحلة" : "Trip cancelled",
          time: timeAtOffset(0),
          progress: 0,
        },
      ];
    }
    return [
      {
        label: lang === "ar" ? "تم إنشاء الحجز" : "Booking created",
        time: timeAtOffset(-30),
        progress: 0,
      },
      {
        label: lang === "ar" ? "موعد الاستلام" : "Scheduled pickup",
        time: selectedLog.time,
        progress: 0,
      },
    ];
  }, [lang, selectedLog]);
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
        {["all", "ongoing", "scheduled", "completed", "delayed", "cancelled"].map((s) => (
          <button
            key={s}
            type="button"
            onClick={() => {
              setStatus(s);
              setPage(1);
            }}
            className={`cursor-pointer rounded-lg px-3 py-2 text-xs font-bold ${status === s ? "bg-[#087d70] text-white" : "bg-slate-50 text-slate-600"}`}
          >
            {labelFor(s)}
          </button>
        ))}
      </div>
      <TripRows
        trips={visibleTrips}
        lang={lang}
        t={t}
        showHeaders={kind === "trips" || operations}
        onShowDetails={
          kind === "trips" || operations
            ? (trip) => {
                setSelectedLog(null);
                setSelected(trip);
              }
            : undefined
        }
        onShowTripLog={
          kind === "trips" || operations
            ? (trip) => {
                setSelected(null);
                setSelectedLog(trip);
              }
            : undefined
        }
        onEditTrip={operations ? (trip) => setEditing({ ...trip }) : undefined}
        onArchiveTrip={operations ? archiveTrip : undefined}
      />
      {list.length === 0 && (
        <p className="p-10 text-center text-sm text-slate-400">
          {t("noResults")}
        </p>
      )}
      {list.length > 0 && (
        <div className="flex items-center justify-between gap-3 border-t border-slate-100 px-5 py-3 text-xs text-slate-500">
          <span>
            {lang === "ar"
              ? `صفحة ${formatPageNumber(currentPage)} من ${formatPageNumber(pageCount)} · ${formatPageNumber(list.length)} سجل`
              : `Page ${currentPage} of ${pageCount} · ${list.length} records`}
          </span>
          <div className="flex gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={currentPage <= 1}
              onClick={() => setPage(currentPage - 1)}
              className="h-9 rounded-lg px-3"
            >
              {lang === "ar" ? "السابق" : "Previous"}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={currentPage >= pageCount}
              onClick={() => setPage(currentPage + 1)}
              className="h-9 rounded-lg px-3"
            >
              {lang === "ar" ? "التالي" : "Next"}
            </Button>
          </div>
        </div>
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
              <div className="relative h-[320px] overflow-hidden rounded-xl border border-slate-200 sm:h-[390px]">
                <RouteMapOsm
                  pickup={selectedPoints.pickup}
                  dropoff={selectedPoints.dropoff}
                  height={390}
                  rounded={12}
                  interactive
                  simulateDriver={selected.status === "ongoing"}
                  simulationLabel={
                    lang === "ar"
                      ? "السائق النشط · محاكاة مباشرة"
                      : "Active driver · live simulation"
                  }
                />
                {selected.status === "ongoing" && (
                  <span className="absolute start-3 top-3 z-[1000] inline-flex items-center gap-2 rounded-full bg-white/95 px-3 py-1.5 text-xs font-bold text-[#087d70] shadow">
                    <i className="size-2 animate-pulse rounded-full bg-[#00C2A8]" />
                    {lang === "ar"
                      ? "محاكاة تتبع مباشر"
                      : "Live tracking simulation"}
                  </span>
                )}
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
      <UiDialog
        open={selectedLog !== null}
        onOpenChange={(open) => {
          if (!open) setSelectedLog(null);
        }}
      >
        {selectedLog && logPoints && (
          <DialogContent className="max-h-[90vh] max-w-[calc(100%-1rem)] overflow-y-auto p-0 sm:max-w-5xl">
            <DialogHeader className="border-b border-slate-100 p-5 pe-14">
              <DialogTitle className="text-lg font-extrabold">
                {lang === "ar" ? "سجل الرحلة" : "Trip log"} · {selectedLog.id}
              </DialogTitle>
              <DialogDescription>
                {lang === "ar"
                  ? "خط زمني تجريبي لمسار الرحلة مع التوقيتات"
                  : "Demo route history with timestamped trip events"}
              </DialogDescription>
            </DialogHeader>
            <div className="grid gap-5 p-5 lg:grid-cols-[1.2fr_.8fr]">
              <div className="relative h-[320px] overflow-hidden rounded-xl border border-slate-200 sm:h-[420px]">
                <B2BTripLogMap
                  pickup={logPoints.pickup}
                  dropoff={logPoints.dropoff}
                  waypoints={tripLog}
                  lang={lang}
                />
              </div>
              <section>
                <div className="flex items-center justify-between gap-3">
                  <h3 className="text-sm font-extrabold">
                    {lang === "ar"
                      ? "الأحداث والتوقيتات"
                      : "Events & timestamps"}
                  </h3>
                  <Badge value={selectedLog.status} lang={lang} t={t} />
                </div>
                <ol className="mt-4 space-y-0">
                  {tripLog.map((event, index) => (
                    <li
                      key={`${event.label}-${event.time}`}
                      className="relative flex gap-3 pb-5 last:pb-0"
                    >
                      {index < tripLog.length - 1 && (
                        <span className="absolute start-[7px] top-4 h-[calc(100%-8px)] w-px bg-slate-200" />
                      )}
                      <span className="relative mt-1.5 size-4 shrink-0 rounded-full border-[3px] border-white bg-[#087d70] ring-1 ring-[#087d70]/20" />
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-bold">{event.label}</p>
                        <p className="mt-1 text-xs text-slate-500">
                          {lang === "ar" ? "توقيت الحدث" : "Event time"}
                        </p>
                      </div>
                      <time className="shrink-0 rounded-md bg-[#f6fffd] px-2 py-1 text-xs font-bold tabular-nums text-[#087d70]">
                        {event.time}
                      </time>
                    </li>
                  ))}
                </ol>
                <p className="mt-5 rounded-xl bg-[#fff8e9] p-3 text-xs leading-5 text-slate-600">
                  {lang === "ar"
                    ? "هذه بيانات تجريبية للعرض وليست سجل تتبع حقيقياً."
                    : "Demo history for display only; this is not a real tracking log."}
                </p>
              </section>
            </div>
          </DialogContent>
        )}
      </UiDialog>
      <UiDialog
        open={editing !== null}
        onOpenChange={(open) => {
          if (!open) setEditing(null);
        }}
      >
        {editing && (
          <DialogContent className="max-h-[90vh] max-w-[calc(100%-1rem)] overflow-y-auto sm:max-w-2xl">
            <DialogHeader>
              <DialogTitle>
                {lang === "ar" ? "تعديل سجل الرحلة" : "Edit trip record"} · {editing.id}
              </DialogTitle>
              <DialogDescription>
                {lang === "ar"
                  ? "تحديث بيانات التشغيل التجريبية لهذه الرحلة."
                  : "Update the demo operational fields for this trip."}
              </DialogDescription>
            </DialogHeader>
            <form onSubmit={saveTrip} className="grid gap-4 sm:grid-cols-2">
              {([
                ["driver", lang === "ar" ? "السائق" : "Driver", "text"],
                ["vehicle", lang === "ar" ? "المركبة" : "Vehicle", "text"],
                ["pickup", lang === "ar" ? "نقطة الالتقاط" : "Pickup", "text"],
                ["dropoff", lang === "ar" ? "الوجهة" : "Drop-off", "text"],
                ["time", lang === "ar" ? "الوقت" : "Time", "time"],
                ["distance", lang === "ar" ? "المسافة" : "Distance", "text"],
                ["fare", lang === "ar" ? "الأجرة (SAR)" : "Fare (SAR)", "number"],
              ] as const).map(([field, label, type]) => (
                <label key={field} className="grid gap-1.5 text-xs font-bold text-slate-600">
                  {label}
                  <input
                    required
                    type={type}
                    min={type === "number" ? "0" : undefined}
                    step={type === "number" ? "0.01" : undefined}
                    value={editing[field]}
                    onChange={(event) => {
                      if (field === "fare") {
                        updateEditing("fare", Number(event.target.value));
                      } else if (field === "pickup") {
                        setEditing((current) => current ? { ...current, pickup: event.target.value, pickupAr: event.target.value } : current);
                      } else if (field === "dropoff") {
                        setEditing((current) => current ? { ...current, dropoff: event.target.value, dropoffAr: event.target.value } : current);
                      } else {
                        updateEditing(field, event.target.value);
                      }
                    }}
                    className="min-h-11 rounded-xl border border-slate-200 px-3 text-sm font-normal text-[#0B1E3D] outline-[#00C2A8]"
                  />
                </label>
              ))}
              <label className="grid gap-1.5 text-xs font-bold text-slate-600">
                {lang === "ar" ? "الحالة" : "Status"}
                <select
                  value={editing.status}
                  onChange={(event) =>
                    updateEditing("status", event.target.value as Trip["status"])
                  }
                  className="min-h-11 rounded-xl border border-slate-200 bg-white px-3 text-sm font-normal text-[#0B1E3D] outline-[#00C2A8]"
                >
                  {["ongoing", "scheduled", "completed", "delayed", "cancelled"].map((value) => (
                    <option key={value} value={value}>{t(value)}</option>
                  ))}
                </select>
              </label>
              <footer className="col-span-full mt-2 flex justify-end gap-2 border-t border-slate-100 pt-4">
                <Button type="button" variant="outline" onClick={() => setEditing(null)}>
                  {lang === "ar" ? "إلغاء" : "Cancel"}
                </Button>
                <Button type="submit" className="bg-[#087d70] text-white hover:bg-[#06685f]">
                  {lang === "ar" ? "حفظ التعديلات" : "Save changes"}
                </Button>
              </footer>
            </form>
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
  liveProvider,
  onDispatch,
}: {
  lang: B2BLang;
  t: (x: string) => string;
  trips: Trip[];
  liveProvider?: B2bProviderLivePortalPayload;
  onDispatch: () => void;
}) {
  const liveDriverRows: string[][] = liveProvider
    ? liveProvider.drivers.map((d) => {
        const linked = liveProvider.vehicles.find((v) => v.driverId === d.id);
        return [
          d.name,
          d.phone,
          linked?.plate ?? (lang === "ar" ? "غير معيّن" : "Unassigned"),
          d.status,
          d.rating.toFixed(1),
        ];
      })
    : drivers;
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
          {liveProvider
            ? lang === "ar"
              ? `أسطول مباشر · ${liveProvider.provider.nameAr || liveProvider.provider.name}`
              : `Live fleet · ${liveProvider.provider.name}`
            : "Realistic demo dispatch view"}
        </p>
        <div className="mt-5 space-y-4">
          {liveDriverRows.map((d) => (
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
  let labels: string[] = [
    lang === "ar" ? "المرجع" : "Reference",
    lang === "ar" ? "الوصف" : "Description",
    t("amount"),
    t("status"),
  ];
  if (section === "fleet")
    labels = [
      t("vehicle"),
      lang === "ar" ? "الطراز" : "Model",
      t("status"),
      t("driver"),
    ];
  if (section === "drivers")
    labels = [
      t("driver"),
      lang === "ar" ? "الهاتف" : "Phone",
      t("vehicle"),
      t("status"),
    ];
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
          value={
            section === "wallet"
              ? sar(284650, lang)
              : dashboardText("128", lang)
          }
          note={dashboardText("+9.4%", lang)}
        />
        <Metric
          icon={Check}
          label={t("completed")}
          value={dashboardText("94", lang)}
          note={dashboardText("+6.2%", lang)}
          color="#24a36c"
        />
        <Metric
          icon={Activity}
          label={t("ongoing")}
          value={dashboardText("18", lang)}
          note={dashboardText("Live", lang)}
          color="#2d6cdf"
        />
        <Metric
          icon={Star}
          label={t("arrival")}
          value={dashboardText("4.8 / 5", lang)}
          note={dashboardText("+0.3", lang)}
          color="#F5A623"
        />
      </div>
      <section className="mt-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 p-5">
          <div>
            <h2 className="font-extrabold">{t(section)}</h2>
            <p className="mt-1 text-xs text-slate-500">
              {lang === "ar"
                ? "سجلات تجريبية للمملكة العربية السعودية"
                : "Saudi Arabia demonstration records"}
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
                <TableCell className="p-4 font-bold">
                  {dashboardText(r[0], lang, isReferenceColumn(labels[0]))}
                </TableCell>
                {r.slice(1).map((v) => (
                  <TableCell key={v} className="p-4 text-slate-600">
                    {dashboardText(v, lang)}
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
          value={
            section === "wallet"
              ? sar(284650, lang)
              : dashboardText("128", lang)
          }
          note={dashboardText("+9.4%", lang)}
        />
        <Metric
          icon={Check}
          label={t("completed")}
          value={dashboardText("94", lang)}
          note={dashboardText("+6.2%", lang)}
          color="#24a36c"
        />
        <Metric
          icon={Activity}
          label={t("ongoing")}
          value={dashboardText("18", lang)}
          note={dashboardText("Live", lang)}
          color="#2d6cdf"
        />
        <Metric
          icon={Star}
          label={t("arrival")}
          value={dashboardText("4.8 / 5", lang)}
          note={dashboardText("+0.3", lang)}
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
              {lang === "ar"
                ? "سجلات تجريبية للمملكة العربية السعودية"
                : "Saudi Arabia demonstration records"}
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
                  {dashboardText(header, lang)}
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
                        {dashboardText(value, lang)}
                      </UiBadge>
                    ) : (
                      dashboardText(
                        value,
                        lang,
                        isReferenceColumn(config.headers[index] ?? ""),
                      )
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
            <p className="mt-1 text-lg font-extrabold">
              {dashboardText(value, lang)}
            </p>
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
                <dt className="text-xs text-slate-500">
                  {dashboardText(header, lang)}
                </dt>
                <dd className="mt-1 font-bold">
                  {dashboardText(
                    row[index] ?? "",
                    lang,
                    isReferenceColumn(header),
                  )}
                </dd>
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
                <span>{dashboardText(header, lang)}</span>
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
  const [newEmployee, setNewEmployee] = useState<Employee>(() => {
    let number = 1100;
    while (employees.some((employee) => employee.id === `EMP-${number}`)) {
      number += 1;
    }
    return {
      id: `EMP-${number}`,
      name: "",
      nameAr: "",
      department: "",
      departmentAr: "",
      phone: "",
      budget: 1500,
      spent: 0,
      eligible: true,
      category: "Standard",
      dailyTripLimit: 4,
      eligibilityStartDate: new Date().toISOString().slice(0, 10),
      reserved: 0,
      allowedCategories: ["Standard"],
      allowScheduledBookings: true,
      allowAirportTrips: false,
    };
  });
  const submit = () => {
    if (type === "employee") {
      setEmployees((current) => [...current, newEmployee]);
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
      <section
        className={`max-h-[90vh] w-full ${
          type === "employee" ? "max-w-3xl" : "max-w-md"
        } overflow-hidden rounded-2xl bg-white p-6 shadow-2xl`}
      >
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
                : type === "employee"
                  ? lang === "ar"
                    ? "أدخل بيانات الملف وحدود وخيارات الحجز"
                    : "Enter employee details, limits, and booking options"
                  : "Commuter B2B demonstration"}
            </p>
          </div>
          <button onClick={close} className="rounded-lg p-2 hover:bg-slate-100">
            <X size={18} />
          </button>
        </div>
        {type === "employee" && (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              submit();
            }}
            className="mt-5 max-h-[calc(90vh-150px)] space-y-5 overflow-y-auto pe-1"
          >
            <section>
              <h3 className="text-sm font-extrabold">
                {lang === "ar" ? "ملف الموظف" : "Employee profile"}
              </h3>
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                <label className="grid gap-1.5 text-xs font-bold text-slate-600">
                  <span>{lang === "ar" ? "الاسم الكامل (إنجليزي)" : "Full name"}</span>
                  <input
                    required
                    value={newEmployee.name}
                    onChange={(event) =>
                      setNewEmployee((current) => ({
                        ...current,
                        name: event.target.value,
                      }))
                    }
                    className="min-h-11 rounded-xl border border-slate-200 px-3 text-sm font-normal text-[#0B1E3D] outline-[#00C2A8]"
                  />
                </label>
                <label className="grid gap-1.5 text-xs font-bold text-slate-600">
                  <span>{lang === "ar" ? "الاسم الكامل (عربي)" : "Arabic display name"}</span>
                  <input
                    required
                    dir="rtl"
                    value={newEmployee.nameAr}
                    onChange={(event) =>
                      setNewEmployee((current) => ({
                        ...current,
                        nameAr: event.target.value,
                      }))
                    }
                    className="min-h-11 rounded-xl border border-slate-200 px-3 text-sm font-normal text-[#0B1E3D] outline-[#00C2A8]"
                  />
                </label>
                <label className="grid gap-1.5 text-xs font-bold text-slate-600">
                  <span>{lang === "ar" ? "رقم الموظف" : "Employee ID"}</span>
                  <input
                    value={newEmployee.id}
                    readOnly
                    className="min-h-11 rounded-xl bg-slate-100 px-3 text-sm font-normal text-slate-500"
                  />
                </label>
                <label className="grid gap-1.5 text-xs font-bold text-slate-600">
                  <span>{lang === "ar" ? "رقم الهاتف" : "Phone number"}</span>
                  <input
                    required
                    type="tel"
                    value={newEmployee.phone}
                    onChange={(event) =>
                      setNewEmployee((current) => ({
                        ...current,
                        phone: event.target.value,
                      }))
                    }
                    className="min-h-11 rounded-xl border border-slate-200 px-3 text-sm font-normal text-[#0B1E3D] outline-[#00C2A8]"
                  />
                </label>
                <label className="grid gap-1.5 text-xs font-bold text-slate-600">
                  <span>{lang === "ar" ? "الإدارة / القطاع" : "Department / Sector"}</span>
                  <input
                    required
                    value={newEmployee.department}
                    onChange={(event) =>
                      setNewEmployee((current) => ({
                        ...current,
                        department: event.target.value,
                      }))
                    }
                    className="min-h-11 rounded-xl border border-slate-200 px-3 text-sm font-normal text-[#0B1E3D] outline-[#00C2A8]"
                  />
                </label>
                <label className="grid gap-1.5 text-xs font-bold text-slate-600">
                  <span>{lang === "ar" ? "الإدارة / القطاع بالعربية" : "Arabic department / sector"}</span>
                  <input
                    dir="rtl"
                    value={newEmployee.departmentAr}
                    onChange={(event) =>
                      setNewEmployee((current) => ({
                        ...current,
                        departmentAr: event.target.value,
                      }))
                    }
                    className="min-h-11 rounded-xl border border-slate-200 px-3 text-sm font-normal text-[#0B1E3D] outline-[#00C2A8]"
                  />
                </label>
                <label className="grid gap-1.5 text-xs font-bold text-slate-600">
                  <span>{lang === "ar" ? "حد الاستخدام الشهري" : "Monthly usage limit"}</span>
                  <input
                    required
                    type="number"
                    min="0"
                    value={newEmployee.budget}
                    onChange={(event) =>
                      setNewEmployee((current) => ({
                        ...current,
                        budget: Number(event.target.value),
                      }))
                    }
                    className="min-h-11 rounded-xl border border-slate-200 px-3 text-sm font-normal text-[#0B1E3D] outline-[#00C2A8]"
                  />
                </label>
                <label className="grid gap-1.5 text-xs font-bold text-slate-600">
                  <span>{lang === "ar" ? "حد الرحلات اليومي" : "Daily trip limit"}</span>
                  <input
                    required
                    type="number"
                    min="0"
                    value={newEmployee.dailyTripLimit}
                    onChange={(event) =>
                      setNewEmployee((current) => ({
                        ...current,
                        dailyTripLimit: Number(event.target.value),
                      }))
                    }
                    className="min-h-11 rounded-xl border border-slate-200 px-3 text-sm font-normal text-[#0B1E3D] outline-[#00C2A8]"
                  />
                </label>
                <label className="grid gap-1.5 text-xs font-bold text-slate-600">
                  <span>{lang === "ar" ? "بداية الأهلية" : "Eligibility start date"}</span>
                  <input
                    required
                    type="date"
                    value={newEmployee.eligibilityStartDate}
                    onChange={(event) =>
                      setNewEmployee((current) => ({
                        ...current,
                        eligibilityStartDate: event.target.value,
                      }))
                    }
                    className="min-h-11 rounded-xl border border-slate-200 px-3 text-sm font-normal text-[#0B1E3D] outline-[#00C2A8]"
                  />
                </label>
                <label className="grid gap-1.5 text-xs font-bold text-slate-600">
                  <span>{lang === "ar" ? "حالة الحساب" : "Account status"}</span>
                  <select
                    value={newEmployee.eligible ? "active" : "inactive"}
                    onChange={(event) =>
                      setNewEmployee((current) => ({
                        ...current,
                        eligible: event.target.value === "active",
                      }))
                    }
                    className="min-h-11 rounded-xl border border-slate-200 bg-white px-3 text-sm font-normal text-[#0B1E3D] outline-[#00C2A8]"
                  >
                    <option value="active">
                      {lang === "ar" ? "نشط" : "Active"}
                    </option>
                    <option value="inactive">
                      {lang === "ar" ? "غير نشط" : "Inactive"}
                    </option>
                  </select>
                </label>
              </div>
            </section>
            <section className="border-t border-slate-100 pt-4">
              <h3 className="text-sm font-extrabold">
                {lang === "ar"
                  ? "الفئات وخيارات الحجز"
                  : "Categories and booking options"}
              </h3>
              <div className="mt-3 grid gap-2 sm:grid-cols-3">
                {(["Standard", "Premium", "Shared"] as const).map(
                  (category) => {
                    const checked =
                      newEmployee.allowedCategories?.includes(category) ??
                      false;
                    return (
                      <label
                        key={category}
                        className="flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border border-slate-200 px-3 text-xs font-semibold"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setNewEmployee((current) => {
                              const categories =
                                current.allowedCategories ?? [];
                              const next = checked
                                ? categories.filter(
                                    (value) => value !== category,
                                  )
                                : [...categories, category];
                              return {
                                ...current,
                                allowedCategories: next,
                                category: next.includes(current.category)
                                  ? current.category
                                  : (next[0] ?? ""),
                              };
                            })
                          }
                          className="size-4 accent-[#087d70]"
                        />
                        {category}
                      </label>
                    );
                  },
                )}
              </div>
              <div className="mt-3 grid gap-2 sm:grid-cols-2">
                {[
                  {
                    key: "allowScheduledBookings" as const,
                    label:
                      lang === "ar"
                        ? "السماح بالحجوزات المجدولة"
                        : "Allow scheduled bookings",
                  },
                  {
                    key: "allowAirportTrips" as const,
                    label:
                      lang === "ar"
                        ? "السماح برحلات المطار"
                        : "Allow airport trips",
                  },
                ].map((option) => (
                  <label
                    key={option.key}
                    className="flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border border-slate-200 px-3 text-xs font-semibold"
                  >
                    <input
                      type="checkbox"
                      checked={newEmployee[option.key] ?? false}
                      onChange={(event) =>
                        setNewEmployee((current) => ({
                          ...current,
                          [option.key]: event.target.checked,
                        }))
                      }
                      className="size-4 accent-[#087d70]"
                    />
                    {option.label}
                  </label>
                ))}
              </div>
            </section>
            <div className="flex justify-end gap-2 border-t border-slate-100 pt-4">
              <Button
                type="button"
                onClick={close}
                variant="ghost"
                className="h-10 rounded-xl px-4 text-sm font-bold text-slate-500"
              >
                {lang === "ar" ? "إلغاء" : "Cancel"}
              </Button>
              <Button
                type="submit"
                className="h-10 rounded-xl bg-[#087d70] px-4 text-sm font-extrabold text-white hover:bg-[#06685f]"
              >
                {lang === "ar" ? "إضافة موظف" : "Add employee"}
              </Button>
            </div>
          </form>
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
        {type !== "employee" && <div className="mt-6 flex justify-end gap-2">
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
        </div>}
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
