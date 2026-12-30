"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";
import type { Map as LeafletMap } from "leaflet";
import {
  Activity,
  ArrowDownToLine,
  CarFront,
  ChevronLeft,
  ChevronRight,
  CirclePlus,
  MapPin,
  Pencil,
  Search,
  ShieldAlert,
  ShieldCheck,
  Users,
  X,
} from "lucide-react";
import type {
  B2bFleetDriverDto,
  B2bFleetVehicleDto,
  B2bProviderLivePortalPayload,
} from "@/types/b2b";
import OsmMapCanvas, { type OsmPoint } from "@/components/map/OsmMapCanvas";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type {
  B2BLang,
  CoverageItem,
  FleetDriver,
  FleetVehicle,
} from "./mockData";
import {
  coverageItems as seededCoverage,
  fleetDrivers as seededDrivers,
  fleetVehicles as seededVehicles,
  moduleTables,
} from "./mockData";

const STORAGE_KEY = "commuter-b2b-operations-v1";
const RIYADH = { lat: 24.7136, lng: 46.6753 };
const CATEGORIES: FleetVehicle["category"][] = ["Sedan", "SUV", "Van", "Shared"];
const STATUSES: FleetVehicle["status"][] = [
  "Available",
  "On trip",
  "Maintenance",
  "Inactive",
];
const SHIFTS: FleetDriver["shift"][] = [
  "Morning core",
  "Midday flex",
  "Evening core",
];
const VEHICLE_MODELS: Record<string, string[]> = {
  Toyota: ["Camry", "Corolla", "RAV4", "Land Cruiser"],
  Hyundai: ["Staria", "H1", "Sonata", "Tucson"],
  GMC: ["Yukon", "Terrain"],
  Kia: ["Carnival", "K5", "Sportage"],
  Nissan: ["Altima", "Patrol", "X-Trail"],
};

const copy = {
  en: {
    fleet: "Fleet management",
    coverage: "Pickup points & coverage",
    vehicle: "Vehicle",
    vehicles: "Vehicles",
    driver: "Driver",
    drivers: "Drivers",
    addVehicle: "Add vehicle",
    addDriver: "Add driver",
    edit: "Edit",
    details: "Details",
    actions: "Actions",
    search: "Search by name, plate, model, or ID",
    allCategories: "All categories",
    allStatuses: "All statuses",
    allShifts: "All shifts",
    status: "Status",
    category: "Category",
    manufacturer: "Manufacturer",
    model: "Model",
    color: "Color",
    year: "Year",
    capacity: "Passenger capacity",
    fuel: "Fuel type",
    transmission: "Transmission",
    plate: "Registration / plate",
    registrationExpiry: "Registration expiry",
    insuranceExpiry: "Insurance expiry",
    assignDriver: "Assigned driver",
    unassigned: "Unassigned",
    phone: "Phone",
    email: "Email",
    license: "License number",
    licenseExpiry: "License expiry",
    shift: "Shift",
    rating: "Rating",
    completedTrips: "Completed trips",
    save: "Save",
    cancel: "Cancel",
    close: "Close",
    page: "Page",
    of: "of",
    rows: "Rows",
    noResults: "No records match these filters.",
    vehicleInformation: "Vehicle information",
    driverInformation: "Driver information",
    performance: "Shift & performance",
    activeShift: "Assigned shift",
    newPoint: "Add meeting point",
    newZone: "Draw coverage zone",
    point: "Meeting point",
    zone: "Coverage zone",
    mapHelp: "Select a map action, then click the map to set a point or add zone vertices.",
    pointHelp: "Click the map to place the meeting point.",
    zoneHelp: "Click at least 3 map locations, then finish the zone.",
    finishZone: "Finish zone",
    undoVertex: "Undo last point",
    clear: "Clear",
    name: "Name",
    dailyDemand: "Daily demand",
    serviceStart: "Service starts",
    serviceEnd: "Service ends",
    coordinates: "Coordinates",
    active: "Active",
    review: "Review",
    inactive: "Inactive",
    editCoverage: "Edit coverage",
    detailsCoverage: "Coverage details",
    pointType: "Coverage type",
    map: "OpenStreetMap",
    points: "Points",
    zones: "Zones",
    coverageSummary: "Coverage overview",
    activePoints: "Active meeting points",
    activeZones: "Active zones",
    dailyRequests: "Daily requests covered",
    people: "people",
    seats: "seats",
    choose: "Choose",
    driverAvatar: "Driver avatar",
    all: "All",
  },
  ar: {
    fleet: "إدارة الأسطول",
    coverage: "نقاط الالتقاط والتغطية",
    vehicle: "المركبة",
    vehicles: "المركبات",
    driver: "السائق",
    drivers: "السائقون",
    addVehicle: "إضافة مركبة",
    addDriver: "إضافة سائق",
    edit: "تعديل",
    details: "التفاصيل",
    actions: "الإجراءات",
    search: "ابحث بالاسم أو اللوحة أو الطراز أو المعرف",
    allCategories: "جميع الفئات",
    allStatuses: "جميع الحالات",
    allShifts: "جميع الورديات",
    status: "الحالة",
    category: "الفئة",
    manufacturer: "الشركة المصنعة",
    model: "الطراز",
    color: "اللون",
    year: "سنة الصنع",
    capacity: "سعة الركاب",
    fuel: "نوع الوقود",
    transmission: "ناقل الحركة",
    plate: "رقم التسجيل / اللوحة",
    registrationExpiry: "انتهاء التسجيل",
    insuranceExpiry: "انتهاء التأمين",
    assignDriver: "السائق المعيّن",
    unassigned: "غير معيّن",
    phone: "الهاتف",
    email: "البريد الإلكتروني",
    license: "رقم الرخصة",
    licenseExpiry: "انتهاء الرخصة",
    shift: "الوردية",
    rating: "التقييم",
    completedTrips: "الرحلات المكتملة",
    save: "حفظ",
    cancel: "إلغاء",
    close: "إغلاق",
    page: "صفحة",
    of: "من",
    rows: "سجلات",
    noResults: "لا توجد سجلات تطابق عوامل التصفية.",
    vehicleInformation: "معلومات المركبة",
    driverInformation: "معلومات السائق",
    performance: "الوردية والأداء",
    activeShift: "الوردية المعيّنة",
    newPoint: "إضافة نقطة تجمع",
    newZone: "رسم منطقة تغطية",
    point: "نقطة تجمع",
    zone: "منطقة تغطية",
    mapHelp: "اختر إجراءً على الخريطة، ثم انقر لتحديد نقطة أو إضافة رؤوس المنطقة.",
    pointHelp: "انقر على الخريطة لتحديد موقع نقطة التجمع.",
    zoneHelp: "انقر على الخريطة لإضافة ٣ مواقع على الأقل، ثم أنهِ رسم المنطقة.",
    finishZone: "إنهاء المنطقة",
    undoVertex: "حذف آخر نقطة",
    clear: "مسح",
    name: "الاسم",
    dailyDemand: "الطلب اليومي",
    serviceStart: "بداية الخدمة",
    serviceEnd: "نهاية الخدمة",
    coordinates: "الإحداثيات",
    active: "نشط",
    review: "مراجعة",
    inactive: "غير نشط",
    editCoverage: "تعديل التغطية",
    detailsCoverage: "تفاصيل التغطية",
    pointType: "نوع التغطية",
    map: "أوبن ستريت ماب",
    points: "النقاط",
    zones: "المناطق",
    coverageSummary: "نظرة عامة على التغطية",
    activePoints: "نقاط التجمع النشطة",
    activeZones: "مناطق التغطية النشطة",
    dailyRequests: "الطلبات اليومية المغطاة",
    people: "أشخاص",
    seats: "مقاعد",
    choose: "اختر",
    driverAvatar: "صورة السائق",
    all: "الكل",
  },
} as const;

type Translations = (typeof copy)[B2BLang];

function useMessages(lang: B2BLang): Translations {
  return copy[lang];
}

function localizedNumber(value: number, lang: B2BLang) {
  return value.toLocaleString(lang === "ar" ? "ar-SA" : "en-SA");
}

function localizedStatus(status: string, lang: B2BLang) {
  if (lang === "en") return status;
  const statuses: Record<string, string> = {
    Available: "متاح",
    "On trip": "في رحلة",
    Maintenance: "صيانة",
    Inactive: "غير نشط",
    Online: "متصل",
    Offline: "غير متصل",
    Active: "نشط",
    Review: "مراجعة",
    Live: "مباشر",
    Planned: "مجدول",
    Paused: "متوقف",
    Pending: "قيد الانتظار",
    Renewal: "تجديد",
    Expired: "منتهي",
    Draft: "مسودة",
    "In review": "قيد المراجعة",
    Open: "مفتوح",
    Investigating: "قيد التحقيق",
    Resolved: "تم الحل",
    Closed: "مغلق",
  };
  return statuses[status] ?? status;
}

function localizedCategory(value: FleetVehicle["category"], lang: B2BLang) {
  if (lang === "en") return value;
  const categories: Record<FleetVehicle["category"], string> = {
    Sedan: "سيدان",
    SUV: "دفع رباعي",
    Van: "فان",
    Shared: "مشترك",
  };
  return categories[value];
}

function localizedVehicleName(value: string, lang: B2BLang) {
  if (lang === "en") return value;
  const names: Record<string, string> = {
    Toyota: "تويوتا",
    Hyundai: "هيونداي",
    GMC: "جي إم سي",
    Kia: "كيا",
    Nissan: "نيسان",
    Camry: "كامري",
    Corolla: "كورولا",
    RAV4: "راف ٤",
    "Land Cruiser": "لاند كروزر",
    Staria: "ستاريا",
    H1: "إتش ١",
    Sonata: "سوناتا",
    Tucson: "توسان",
    Yukon: "يوكن",
    Terrain: "تيرين",
    Carnival: "كارنفال",
    K5: "كي ٥",
    Sportage: "سبورتاج",
    Altima: "ألتيما",
    Patrol: "باترول",
    "X-Trail": "إكس تريل",
  };
  return names[value] ?? value;
}

function StatusBadge({ value, lang }: { value: string; lang: B2BLang }) {
  const isPositive = ["Available", "Online", "Active"].includes(value);
  const isDanger = ["Maintenance", "Inactive", "Offline"].includes(value);
  return (
    <Badge
      className={`h-auto rounded-full px-2.5 py-1 text-[11px] font-bold ${
        isPositive
          ? "bg-emerald-50 text-emerald-700"
          : isDanger
            ? "bg-rose-50 text-rose-700"
            : "bg-amber-50 text-amber-700"
      }`}
    >
      {localizedStatus(value, lang)}
    </Badge>
  );
}

function getStored<T>(key: "vehicles" | "drivers" | "coverage", fallback: T): T {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (!stored) return fallback;
    const parsed: Partial<Record<typeof key, T>> = JSON.parse(stored);
    return parsed[key] ?? fallback;
  } catch (error) {
    console.warn("Could not read B2B operations demo data", error);
    return fallback;
  }
}

function usePersistedOperations() {
  const [vehicles, setVehicles] = useState<FleetVehicle[]>(seededVehicles);
  const [drivers, setDrivers] = useState<FleetDriver[]>(seededDrivers);
  const [coverage, setCoverage] = useState<CoverageItem[]>(seededCoverage);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      setVehicles(getStored("vehicles", seededVehicles));
      setDrivers(getStored("drivers", seededDrivers));
      setCoverage(getStored("coverage", seededCoverage));
      setLoaded(true);
    });
    return () => window.cancelAnimationFrame(frame);
  }, []);

  useEffect(() => {
    if (!loaded) return;
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ vehicles, drivers, coverage }),
      );
    } catch (error) {
      console.error("Could not save B2B operations demo data", error);
    }
  }, [coverage, drivers, loaded, vehicles]);

  return {
    vehicles,
    setVehicles,
    drivers,
    setDrivers,
    coverage,
    setCoverage,
  };
}

function Avatar({ name, label }: { name: string; label: string }) {
  return (
    <span
      role="img"
      aria-label={`${label}: ${name}`}
      className="grid size-9 shrink-0 place-items-center rounded-full bg-[#e5faf7] text-xs font-extrabold text-[#087d70]"
    >
      {name
        .split(/\s+/)
        .slice(0, 2)
        .map((part) => part.charAt(0))
        .join("")}
    </span>
  );
}

export function TableControls({
  query,
  setQuery,
  filter,
  setFilter,
  options,
  filterLabel,
  lang,
  page,
  pageCount,
  setPage,
  pageSize,
  setPageSize,
  count,
}: {
  query: string;
  setQuery: (value: string) => void;
  filter: string;
  setFilter: (value: string) => void;
  options: { value: string; label: string }[];
  filterLabel: string;
  lang: B2BLang;
  page: number;
  pageCount: number;
  setPage: (value: number) => void;
  pageSize: number;
  setPageSize: (value: number) => void;
  count: number;
}) {
  const t = useMessages(lang);
  return (
    <div className="flex flex-wrap items-center gap-3 p-4">
      <label className="flex min-h-11 min-w-[220px] flex-1 items-center gap-2 rounded-xl border border-slate-200 bg-white px-3">
        <Search size={16} className="shrink-0 text-slate-400" />
        <input
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setPage(1);
          }}
          placeholder={t.search}
          className="w-full bg-transparent text-sm outline-none"
        />
      </label>
      <label className="sr-only" htmlFor={`filter-${filterLabel}`}>
        {filterLabel}
      </label>
      <select
        id={`filter-${filterLabel}`}
        value={filter}
        onChange={(event) => {
          setFilter(event.target.value);
          setPage(1);
        }}
        className="min-h-11 rounded-xl border border-slate-200 bg-white px-3 text-sm"
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      <div className="ms-auto flex items-center gap-2 text-xs text-slate-500">
        <label htmlFor={`page-size-${filterLabel}`}>{t.rows}</label>
        <select
          id={`page-size-${filterLabel}`}
          value={pageSize}
          onChange={(event) => {
            setPageSize(Number(event.target.value));
            setPage(1);
          }}
          className="h-10 rounded-lg border border-slate-200 bg-white px-2"
        >
          {[5, 10, 20].map((size) => (
            <option key={size} value={size}>
              {localizedNumber(size, lang)}
            </option>
          ))}
        </select>
        <span>
          {localizedNumber(count, lang)} · {t.page} {localizedNumber(page, lang)}{" "}
          {t.of} {localizedNumber(pageCount, lang)}
        </span>
        <Button
          type="button"
          variant="outline"
          size="icon"
          aria-label={lang === "ar" ? "الصفحة السابقة" : "Previous page"}
          disabled={page <= 1}
          onClick={() => setPage(Math.max(1, page - 1))}
          className="size-10"
        >
          {lang === "ar" ? <ChevronRight size={17} /> : <ChevronLeft size={17} />}
        </Button>
        <Button
          type="button"
          variant="outline"
          size="icon"
          aria-label={lang === "ar" ? "الصفحة التالية" : "Next page"}
          disabled={page >= pageCount}
          onClick={() => setPage(Math.min(pageCount, page + 1))}
          className="size-10"
        >
          {lang === "ar" ? <ChevronLeft size={17} /> : <ChevronRight size={17} />}
        </Button>
      </div>
    </div>
  );
}

function paginate<T>(items: T[], page: number, pageSize: number) {
  const pageCount = Math.max(1, Math.ceil(items.length / pageSize));
  const safePage = Math.min(page, pageCount);
  return {
    pageCount,
    page: safePage,
    items: items.slice((safePage - 1) * pageSize, safePage * pageSize),
  };
}

type FleetEditor =
  | { kind: "vehicle"; mode: "add" | "edit" | "details"; item: FleetVehicle }
  | { kind: "driver"; mode: "add" | "edit" | "details"; item: FleetDriver };

function initialVehicle(id: string): FleetVehicle {
  return {
    id,
    plate: "",
    category: "Sedan",
    manufacturer: "Toyota",
    model: "Camry",
    color: "White",
    year: new Date().getFullYear(),
    capacity: 4,
    fuel: "Petrol",
    transmission: "Automatic",
    status: "Available",
    driverId: "",
    registrationExpiry: "",
    insuranceExpiry: "",
  };
}

function initialDriver(id: string): FleetDriver {
  return {
    id,
    name: "",
    phone: "",
    email: "",
    licenseNumber: "",
    licenseExpiry: "",
    status: "Offline",
    shift: "Morning core",
    rating: 5,
    completedTrips: 0,
  };
}

export function FleetManagement({
  lang,
  onToast,
  showVehicles = true,
  liveProvider,
  onProviderChange,
}: {
  lang: B2BLang;
  onToast: (message: string) => void;
  showVehicles?: boolean;
  liveProvider?: B2bProviderLivePortalPayload;
  onProviderChange?: (next: B2bProviderLivePortalPayload) => void;
}) {
  const t = useMessages(lang);
  const demoOps = usePersistedOperations();
  const isLive = Boolean(liveProvider);
  const vehicles: FleetVehicle[] = liveProvider
    ? liveProvider.vehicles
    : demoOps.vehicles;
  const drivers: Array<FleetDriver & { compliant?: boolean }> = liveProvider
    ? liveProvider.drivers
    : demoOps.drivers;
  const canManageFleet = !liveProvider || liveProvider.capabilities.canManageFleet;
  const canManageDrivers =
    !liveProvider || liveProvider.capabilities.canManageDrivers;
  const canExport = Boolean(liveProvider?.capabilities.canExportReports);
  const providerQuery = liveProvider
    ? `?provider=${encodeURIComponent(liveProvider.provider.slug)}`
    : "";
  const [vehicleQuery, setVehicleQuery] = useState("");
  const [vehicleCategory, setVehicleCategory] = useState("all");
  const [vehicleStatus, setVehicleStatus] = useState("all");
  const [driverQuery, setDriverQuery] = useState("");
  const [driverStatus, setDriverStatus] = useState("all");
  const [driverShift, setDriverShift] = useState("all");
  const [vehiclePage, setVehiclePage] = useState(1);
  const [driverPage, setDriverPage] = useState(1);
  const [vehiclePageSize, setVehiclePageSize] = useState(5);
  const [driverPageSize, setDriverPageSize] = useState(5);
  const [editor, setEditor] = useState<FleetEditor | null>(null);

  const visibleVehicles = useMemo(
    () =>
      vehicles.filter((vehicle) => {
        const driver = drivers.find((item) => item.id === vehicle.driverId);
        return (
          (vehicleCategory === "all" ||
            vehicle.category === vehicleCategory) &&
          (vehicleStatus === "all" || vehicle.status === vehicleStatus) &&
          `${vehicle.id} ${vehicle.plate} ${vehicle.manufacturer} ${vehicle.model} ${driver?.name ?? ""}`
            .toLowerCase()
            .includes(vehicleQuery.toLowerCase())
        );
      }),
    [drivers, vehicleCategory, vehicleQuery, vehicleStatus, vehicles],
  );
  const visibleDrivers = useMemo(
    () =>
      drivers.filter((driver) => {
        const vehicle = vehicles.find((item) => item.driverId === driver.id);
        return (
          (driverStatus === "all" || driver.status === driverStatus) &&
          (driverShift === "all" || driver.shift === driverShift) &&
          `${driver.id} ${driver.name} ${driver.phone} ${vehicle?.plate ?? ""}`
            .toLowerCase()
            .includes(driverQuery.toLowerCase())
        );
      }),
    [driverQuery, driverShift, driverStatus, drivers, vehicles],
  );
  const vehicleRows = paginate(visibleVehicles, vehiclePage, vehiclePageSize);
  const driverRows = paginate(visibleDrivers, driverPage, driverPageSize);
  const driverLabel = (id: string) =>
    drivers.find((driver) => driver.id === id)?.name ?? t.unassigned;

  const openAddVehicle = () => {
    const next = vehicles.reduce((max, vehicle) => {
      const number = Number(vehicle.id.replace(/\D/g, ""));
      return Number.isFinite(number) ? Math.max(max, number) : max;
    }, 300) + 1;
    setEditor({
      kind: "vehicle",
      mode: "add",
      item: initialVehicle(`VEH-${next}`),
    });
  };
  const openAddDriver = () => {
    const next = drivers.reduce((max, driver) => {
      const number = Number(driver.id.replace(/\D/g, ""));
      return Number.isFinite(number) ? Math.max(max, number) : max;
    }, 200) + 1;
    setEditor({
      kind: "driver",
      mode: "add",
      item: initialDriver(`DRV-${next}`),
    });
  };
  const saveEditor = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!editor || editor.mode === "details") return;

    if (isLive && liveProvider) {
      if (editor.kind === "vehicle") {
        const vehicle = editor.item;
        const res = await fetch(`/api/provider/vehicles${providerQuery}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            vehicleCode: vehicle.id,
            plate: vehicle.plate,
            category: vehicle.category,
            manufacturer: vehicle.manufacturer,
            model: vehicle.model,
            color: vehicle.color,
            year: vehicle.year,
            capacity: vehicle.capacity,
            fuel: vehicle.fuel,
            transmission: vehicle.transmission,
            status: vehicle.status,
            driverId: vehicle.driverId || null,
            registrationExpiry: vehicle.registrationExpiry || null,
            insuranceExpiry: vehicle.insuranceExpiry || null,
          }),
        });
        const json = (await res.json().catch(() => ({}))) as { error?: string };
        if (!res.ok) {
          onToast(
            json.error ??
              (lang === "ar"
                ? "تعذر حفظ بيانات المركبة"
                : "Failed to save vehicle"),
          );
          return;
        }
        const listRes = await fetch(`/api/provider/vehicles${providerQuery}`);
        if (listRes.ok && onProviderChange) {
          const listJson = (await listRes.json()) as {
            data?: B2bFleetVehicleDto[];
          };
          if (listJson.data) {
            onProviderChange({ ...liveProvider, vehicles: listJson.data });
          }
        }
      } else {
        const driver = editor.item;
        const res = await fetch(`/api/provider/drivers${providerQuery}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            driverCode: driver.id,
            name: driver.name,
            phone: driver.phone,
            email: driver.email || null,
            licenseNumber: driver.licenseNumber,
            licenseExpiry: driver.licenseExpiry || null,
            status: driver.status,
            shift: driver.shift,
            rating: driver.rating,
          }),
        });
        const json = (await res.json().catch(() => ({}))) as { error?: string };
        if (!res.ok) {
          onToast(
            json.error ??
              (lang === "ar"
                ? "تعذر حفظ بيانات السائق"
                : "Failed to save driver"),
          );
          return;
        }
        const listRes = await fetch(`/api/provider/drivers${providerQuery}`);
        if (listRes.ok && onProviderChange) {
          const listJson = (await listRes.json()) as {
            data?: B2bFleetDriverDto[];
          };
          if (listJson.data) {
            onProviderChange({ ...liveProvider, drivers: listJson.data });
          }
        }
      }
      onToast(lang === "ar" ? "تم حفظ بيانات الأسطول" : "Fleet changes saved");
      setEditor(null);
      return;
    }

    if (editor.kind === "vehicle") {
      const vehicle = editor.item;
      demoOps.setVehicles((current) => {
        const updated = current.map((item) => {
          if (item.id === vehicle.id) return vehicle;
          if (vehicle.driverId && item.driverId === vehicle.driverId) {
            return { ...item, driverId: "" };
          }
          return item;
        });
        return updated.some((item) => item.id === vehicle.id)
          ? updated
          : [...updated, vehicle];
      });
    } else {
      const driver = editor.item;
      demoOps.setDrivers((current) => [
        ...current.filter((item) => item.id !== driver.id),
        driver,
      ]);
    }
    onToast(lang === "ar" ? "تم حفظ بيانات الأسطول" : "Fleet changes saved");
    setEditor(null);
  };

  return (
    <div className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <SummaryCard
          icon={<CarFront size={18} />}
          label={t.vehicles}
          value={vehicles.length}
          lang={lang}
        />
        <SummaryCard
          icon={<Users size={18} />}
          label={t.drivers}
          value={drivers.length}
          lang={lang}
        />
        <SummaryCard
          icon={<Activity size={18} />}
          label={t.activeShift}
          value={drivers.filter((driver) => driver.status !== "Offline").length}
          lang={lang}
        />
        <SummaryCard
          icon={<Activity size={18} />}
          label={t.performance}
          value={`${(
            drivers.reduce((sum, driver) => sum + driver.rating, 0) /
            Math.max(drivers.length, 1)
          ).toFixed(1)} / 5`}
          lang={lang}
        />
      </div>

      <section className={`${showVehicles ? "" : "hidden"} overflow-hidden rounded-2xl border border-slate-100 bg-white`}>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 p-5">
          <div>
            <h2 className="font-extrabold">{t.vehicles}</h2>
            <p className="mt-1 text-xs text-slate-500">
              {lang === "ar"
                ? "الفئة والطراز والسعة والحالة وربط السائق."
                : "Manage vehicle type, model, capacity, status and driver assignment."}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {canExport && (
              <a
                href={`/api/provider/reports/export${providerQuery}&type=fleet_inventory&format=xlsx`}
                className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-bold text-[#0B1E3D] hover:bg-slate-50"
              >
                <ArrowDownToLine size={15} />
                XLSX
              </a>
            )}
            {canManageFleet && (
              <Button
                type="button"
                onClick={openAddVehicle}
                className="h-10 rounded-xl bg-[#087d70] text-white hover:bg-[#06685f]"
              >
                <CirclePlus size={16} />
                {t.addVehicle}
              </Button>
            )}
          </div>
        </div>
        <TableControls
          query={vehicleQuery}
          setQuery={setVehicleQuery}
          filter={vehicleCategory}
          setFilter={setVehicleCategory}
          options={[
            { value: "all", label: t.allCategories },
            ...CATEGORIES.map((category) => ({
              value: category,
              label: category,
            })),
          ]}
          filterLabel="vehicle-category"
          lang={lang}
          page={vehicleRows.page}
          pageCount={vehicleRows.pageCount}
          setPage={setVehiclePage}
          pageSize={vehiclePageSize}
          setPageSize={setVehiclePageSize}
          count={visibleVehicles.length}
        />
        <div className="flex flex-wrap gap-2 px-4 pb-4">
          <span className="self-center text-xs text-slate-500">{t.status}:</span>
          {["all", ...STATUSES].map((status) => (
            <button
              key={status}
              type="button"
              onClick={() => {
                setVehicleStatus(status);
                setVehiclePage(1);
              }}
              className={`rounded-full px-3 py-1.5 text-xs font-bold ${
                vehicleStatus === status
                  ? "bg-[#087d70] text-white"
                  : "bg-slate-100 text-slate-600"
              }`}
            >
              {status === "all" ? t.allStatuses : localizedStatus(status, lang)}
            </button>
          ))}
        </div>
        <Table className="min-w-[1080px]">
          <TableHeader>
            <TableRow>
              {[t.plate, t.vehicle, t.category, t.capacity, t.status, t.assignDriver, t.actions].map((label) => (
                <TableHead key={label} className="p-4 font-bold">{label}</TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {vehicleRows.items.map((vehicle) => (
              <TableRow key={vehicle.id}>
                <TableCell className="p-4 font-mono text-xs font-bold">{vehicle.plate}</TableCell>
                <TableCell className="p-4">
                  <p className="font-semibold">{localizedVehicleName(vehicle.manufacturer, lang)} {localizedVehicleName(vehicle.model, lang)}</p>
                  <p className="text-xs text-slate-500">{lang === "ar" ? colorLabel(vehicle.color) : vehicle.color} · {localizedNumber(vehicle.year, lang)}</p>
                </TableCell>
                <TableCell className="p-4">{localizedCategory(vehicle.category, lang)}</TableCell>
                <TableCell className="p-4">{localizedNumber(vehicle.capacity, lang)} {t.seats}</TableCell>
                <TableCell className="p-4"><StatusBadge value={vehicle.status} lang={lang} /></TableCell>
                <TableCell className="p-4">
                  {vehicle.driverId ? (
                    <span className="inline-flex items-center gap-2">
                      <Avatar name={driverLabel(vehicle.driverId)} label={t.driverAvatar} />
                      <span className="text-sm font-semibold">{driverLabel(vehicle.driverId)}</span>
                    </span>
                  ) : <span className="text-xs text-slate-400">{t.unassigned}</span>}
                </TableCell>
                <TableCell className="p-4 whitespace-nowrap">
                  <RowActions
                    lang={lang}
                    canEdit={canManageFleet}
                    onDetails={() => setEditor({ kind: "vehicle", mode: "details", item: vehicle })}
                    onEdit={() => setEditor({ kind: "vehicle", mode: "edit", item: vehicle })}
                  />
                </TableCell>
              </TableRow>
            ))}
            {!vehicleRows.items.length && <EmptyRow colSpan={7} message={t.noResults} />}
          </TableBody>
        </Table>
      </section>

      <section className="overflow-hidden rounded-2xl border border-slate-100 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 p-5">
          <div>
            <h2 className="font-extrabold">{t.drivers}</h2>
            <p className="mt-1 text-xs text-slate-500">
              {lang === "ar"
                ? "الورديات، الحالة، المركبة المعيّنة، والتقييم التشغيلي."
                : "Track driver shifts, availability, linked vehicle and service performance."}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {canExport && (
              <a
                href={`/api/provider/reports/export${providerQuery}&type=driver_compliance&format=xlsx`}
                className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-bold text-[#0B1E3D] hover:bg-slate-50"
              >
                <ArrowDownToLine size={15} />
                {lang === "ar" ? "تقرير الامتثال" : "Compliance XLSX"}
              </a>
            )}
            {canManageDrivers && (
              <Button
                type="button"
                variant="outline"
                onClick={openAddDriver}
                className="h-10 rounded-xl border-[#cde9e4] text-[#087d70]"
              >
                <CirclePlus size={16} />
                {t.addDriver}
              </Button>
            )}
          </div>
        </div>
        <TableControls
          query={driverQuery}
          setQuery={setDriverQuery}
          filter={driverShift}
          setFilter={setDriverShift}
          options={[
            { value: "all", label: t.allShifts },
            ...SHIFTS.map((shift) => ({
              value: shift,
              label: shiftLabel(shift, lang),
            })),
          ]}
          filterLabel="driver-shift"
          lang={lang}
          page={driverRows.page}
          pageCount={driverRows.pageCount}
          setPage={setDriverPage}
          pageSize={driverPageSize}
          setPageSize={setDriverPageSize}
          count={visibleDrivers.length}
        />
        <div className="flex flex-wrap gap-2 px-4 pb-4">
          <span className="self-center text-xs text-slate-500">{t.status}:</span>
          {["all", "Online", "On trip", "Offline"].map((status) => (
            <button
              key={status}
              type="button"
              onClick={() => {
                setDriverStatus(status);
                setDriverPage(1);
              }}
              className={`rounded-full px-3 py-1.5 text-xs font-bold ${
                driverStatus === status
                  ? "bg-[#087d70] text-white"
                  : "bg-slate-100 text-slate-600"
              }`}
            >
              {status === "all" ? t.allStatuses : localizedStatus(status, lang)}
            </button>
          ))}
        </div>
        <Table className="min-w-[1050px]">
          <TableHeader>
            <TableRow>
              {[t.driver, t.phone, t.vehicle, t.shift, t.status, t.rating, t.completedTrips, t.actions].map((label) => (
                <TableHead key={label} className="p-4 font-bold">{label}</TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {driverRows.items.map((driver) => {
              const linkedVehicle = vehicles.find((vehicle) => vehicle.driverId === driver.id);
              return (
                <TableRow key={driver.id}>
                  <TableCell className="p-4">
                    <span className="inline-flex items-center gap-2">
                      <Avatar name={driver.name} label={t.driverAvatar} />
                      <span>
                        <span className="flex items-center gap-1.5 font-semibold">
                          {driver.name}
                          {driver.compliant !== undefined &&
                            (driver.compliant ? (
                              <ShieldCheck
                                size={14}
                                className="text-emerald-600"
                                aria-label="Compliant"
                              />
                            ) : (
                              <ShieldAlert
                                size={14}
                                className="text-rose-600"
                                aria-label="Expired documents"
                              />
                            ))}
                        </span>
                        <span className="text-xs text-slate-500">{driver.id}</span>
                      </span>
                    </span>
                  </TableCell>
                  <TableCell className="p-4 text-sm">{driver.phone}</TableCell>
                  <TableCell className="p-4">{linkedVehicle?.plate ?? t.unassigned}</TableCell>
                  <TableCell className="p-4 text-sm">{shiftLabel(driver.shift, lang)}</TableCell>
                  <TableCell className="p-4"><StatusBadge value={driver.status} lang={lang} /></TableCell>
                  <TableCell className="p-4 font-bold tabular-nums">★ {localizedNumber(driver.rating, lang)}</TableCell>
                  <TableCell className="p-4 tabular-nums">{localizedNumber(driver.completedTrips, lang)}</TableCell>
                  <TableCell className="p-4 whitespace-nowrap">
                    <RowActions
                      lang={lang}
                      canEdit={canManageDrivers}
                      onDetails={() => setEditor({ kind: "driver", mode: "details", item: driver })}
                      onEdit={() => setEditor({ kind: "driver", mode: "edit", item: driver })}
                    />
                  </TableCell>
                </TableRow>
              );
            })}
            {!driverRows.items.length && <EmptyRow colSpan={8} message={t.noResults} />}
          </TableBody>
        </Table>
      </section>

      {editor && (
        <FleetDialog
          editor={editor}
          drivers={drivers}
          vehicles={vehicles}
          lang={lang}
          onClose={() => setEditor(null)}
          onSubmit={saveEditor}
          onChange={setEditor}
        />
      )}
    </div>
  );
}

function SummaryCard({
  icon,
  label,
  value,
  lang,
}: {
  icon: React.ReactNode;
  label: string;
  value: number | string;
  lang: B2BLang;
}) {
  return (
    <div className="flex items-center gap-3 rounded-2xl border border-slate-100 bg-white p-4">
      <span className="grid size-10 place-items-center rounded-xl bg-[#e5faf7] text-[#087d70]">{icon}</span>
      <div><p className="text-xs text-slate-500">{label}</p><p className="mt-1 font-extrabold">{typeof value === "number" ? localizedNumber(value, lang) : value}</p></div>
    </div>
  );
}

function RowActions({
  lang,
  onDetails,
  onEdit,
  canEdit = true,
}: {
  lang: B2BLang;
  onDetails: () => void;
  onEdit: () => void;
  canEdit?: boolean;
}) {
  const t = useMessages(lang);
  return (
    <div className="flex gap-2">
      <Button type="button" variant="link" onClick={onDetails} className="h-auto p-0 text-xs font-bold text-[#087d70] underline underline-offset-4">{t.details}</Button>
      {canEdit && <Button type="button" variant="outline" onClick={onEdit} className="h-8 rounded-lg border-[#cde9e4] px-2.5 text-xs text-[#087d70]">{t.edit}</Button>}
    </div>
  );
}

function DriverAssignmentPicker({
  drivers,
  vehicles,
  currentVehicleId,
  driverId,
  disabled,
  lang,
  onSelect,
}: {
  drivers: FleetDriver[];
  vehicles: FleetVehicle[];
  currentVehicleId: string;
  driverId: string;
  disabled: boolean;
  lang: B2BLang;
  onSelect: (driverId: string) => void;
}) {
  const t = useMessages(lang);
  const selected = drivers.find((driver) => driver.id === driverId);
  if (disabled) {
    return selected ? (
      <span className="inline-flex items-center gap-2 rounded-xl border border-slate-200 px-3 py-2">
        <Avatar name={selected.name} label={t.driverAvatar} />
        <span className="text-sm font-semibold">{selected.name}</span>
      </span>
    ) : (
      <span className="text-sm text-slate-500">{t.unassigned}</span>
    );
  }

  const optionButton =
    "flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-start hover:bg-[#f1faf8]";
  return (
    <details className="group relative">
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 [&::-webkit-details-marker]:hidden">
        {selected ? (
          <>
            <Avatar name={selected.name} label={t.driverAvatar} />
            <span className="flex-1 text-start text-sm font-semibold">
              {selected.name}
            </span>
            <StatusBadge value={selected.status} lang={lang} />
          </>
        ) : (
          <span className="flex-1 text-start text-sm text-slate-500">
            {t.unassigned}
          </span>
        )}
        <ChevronRight className="size-4 rotate-90 text-slate-400" />
      </summary>
      <div
        role="listbox"
        aria-label={t.assignDriver}
        className="absolute inset-x-0 top-full z-20 mt-1 max-h-64 overflow-auto rounded-xl border border-slate-200 bg-white p-1.5 shadow-xl"
      >
        <button
          type="button"
          role="option"
          aria-selected={!driverId}
          onClick={(event) => {
            onSelect("");
            event.currentTarget.closest("details")?.removeAttribute("open");
          }}
          className={`${optionButton} text-sm text-slate-500`}
        >
          {t.unassigned}
        </button>
        {drivers.map((driver) => {
          const assigned = vehicles.find(
            (vehicle) =>
              vehicle.driverId === driver.id &&
              vehicle.id !== currentVehicleId,
          );
          return (
            <button
              key={driver.id}
              type="button"
              role="option"
              aria-selected={driver.id === driverId}
              onClick={(event) => {
                onSelect(driver.id);
                event.currentTarget.closest("details")?.removeAttribute("open");
              }}
              className={optionButton}
            >
              <Avatar name={driver.name} label={t.driverAvatar} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold">
                  {driver.name}
                </span>
                <span className="block truncate text-xs text-slate-500">
                  {localizedStatus(driver.status, lang)}
                  {assigned ? ` · ${assigned.plate}` : ""}
                </span>
              </span>
              <span className="text-xs font-bold tabular-nums text-[#087d70]">
                ★ {localizedNumber(driver.rating, lang)}
              </span>
            </button>
          );
        })}
      </div>
    </details>
  );
}

function EmptyRow({ colSpan, message }: { colSpan: number; message: string }) {
  return <TableRow><TableCell colSpan={colSpan} className="p-8 text-center text-sm text-slate-500">{message}</TableCell></TableRow>;
}

function shiftLabel(shift: FleetDriver["shift"], lang: B2BLang) {
  if (lang === "en") return shift;
  const translations: Record<FleetDriver["shift"], string> = {
    "Morning core": "الوردية الصباحية الأساسية",
    "Midday flex": "الوردية المرنة منتصف اليوم",
    "Evening core": "الوردية المسائية الأساسية",
  };
  return translations[shift];
}

function FleetDialog({
  editor,
  drivers,
  vehicles,
  lang,
  onClose,
  onSubmit,
  onChange,
}: {
  editor: FleetEditor;
  drivers: FleetDriver[];
  vehicles: FleetVehicle[];
  lang: B2BLang;
  onClose: () => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  onChange: (editor: FleetEditor) => void;
}) {
  const t = useMessages(lang);
  const readOnly = editor.mode === "details";
  const title =
    editor.mode === "details"
      ? t.details
      : editor.mode === "add"
        ? editor.kind === "vehicle" ? t.addVehicle : t.addDriver
        : editor.kind === "vehicle" ? t.vehicleInformation : t.driverInformation;
  const setVehicle = (patch: Partial<FleetVehicle>) => {
    if (editor.kind === "vehicle") onChange({ ...editor, item: { ...editor.item, ...patch } });
  };
  const setDriver = (patch: Partial<FleetDriver>) => {
    if (editor.kind === "driver") onChange({ ...editor, item: { ...editor.item, ...patch } });
  };
  const inputClass = "min-h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm font-normal text-[#0B1E3D] outline-[#00C2A8] disabled:bg-slate-50 disabled:text-slate-500";
  const labelClass = "grid gap-1.5 text-xs font-bold text-slate-600";
  const manufacturers = Object.keys(VEHICLE_MODELS);
  return (
    <div className="fixed inset-0 z-[60] grid place-items-center bg-[#07172e]/50 p-3 sm:p-5" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section role="dialog" aria-modal="true" aria-label={title} className="max-h-[94vh] w-full max-w-3xl overflow-y-auto rounded-2xl bg-white p-5 shadow-2xl sm:p-6">
        <header className="mb-5 flex items-start justify-between gap-4 border-b border-slate-100 pb-4">
          <div><p className="text-xs font-bold text-[#087d70]">{editor.item.id}</p><h2 className="mt-1 text-lg font-extrabold">{title}</h2></div>
          <Button type="button" variant="ghost" size="icon" aria-label={t.close} onClick={onClose}><X size={18} /></Button>
        </header>
        <form onSubmit={onSubmit} className="space-y-5">
          {editor.kind === "vehicle" ? (
            <>
              <section>
                <h3 className="mb-3 text-sm font-extrabold">{t.vehicleInformation}</h3>
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  <Field label={t.category} className={labelClass}><select disabled={readOnly} value={editor.item.category} onChange={(event) => setVehicle({ category: event.target.value as FleetVehicle["category"] })} className={inputClass}>{CATEGORIES.map((value) => <option key={value} value={value}>{localizedCategory(value, lang)}</option>)}</select></Field>
                  <Field label={t.manufacturer} className={labelClass}><select disabled={readOnly} value={editor.item.manufacturer} onChange={(event) => { const manufacturer = event.target.value; setVehicle({ manufacturer, model: VEHICLE_MODELS[manufacturer]?.[0] ?? "" }); }} className={inputClass}>{manufacturers.map((value) => <option key={value}>{value}</option>)}</select></Field>
                  <Field label={t.model} className={labelClass}><select disabled={readOnly} value={editor.item.model} onChange={(event) => setVehicle({ model: event.target.value })} className={inputClass}>{(VEHICLE_MODELS[editor.item.manufacturer] ?? []).map((value) => <option key={value}>{value}</option>)}</select></Field>
                  <Field label={t.color} className={labelClass}><select disabled={readOnly} value={editor.item.color} onChange={(event) => setVehicle({ color: event.target.value })} className={inputClass}>{["White", "Pearl white", "Black", "Silver", "Gray", "Navy", "Red"].map((value) => <option key={value}>{lang === "ar" ? colorLabel(value) : value}</option>)}</select></Field>
                  <Field label={t.plate} className={labelClass}><input required disabled={readOnly} value={editor.item.plate} onChange={(event) => setVehicle({ plate: event.target.value })} className={inputClass} /></Field>
                  <Field label={t.year} className={labelClass}><select disabled={readOnly} value={editor.item.year} onChange={(event) => setVehicle({ year: Number(event.target.value) })} className={inputClass}>{Array.from({ length: 12 }, (_, index) => new Date().getFullYear() + 1 - index).map((value) => <option key={value} value={value}>{localizedNumber(value, lang)}</option>)}</select></Field>
                  <Field label={t.capacity} className={labelClass}><input required disabled={readOnly} type="number" min="1" max="30" value={editor.item.capacity} onChange={(event) => setVehicle({ capacity: Number(event.target.value) })} className={inputClass} /></Field>
                  <Field label={t.fuel} className={labelClass}><select disabled={readOnly} value={editor.item.fuel} onChange={(event) => setVehicle({ fuel: event.target.value as FleetVehicle["fuel"] })} className={inputClass}>{["Petrol", "Hybrid", "Electric", "Diesel"].map((value) => <option key={value}>{lang === "ar" ? fuelLabel(value) : value}</option>)}</select></Field>
                  <Field label={t.transmission} className={labelClass}><select disabled={readOnly} value={editor.item.transmission} onChange={(event) => setVehicle({ transmission: event.target.value as FleetVehicle["transmission"] })} className={inputClass}>{["Automatic", "Manual"].map((value) => <option key={value}>{lang === "ar" ? transmissionLabel(value) : value}</option>)}</select></Field>
                  <Field label={t.status} className={labelClass}><select disabled={readOnly} value={editor.item.status} onChange={(event) => setVehicle({ status: event.target.value as FleetVehicle["status"] })} className={inputClass}>{STATUSES.map((value) => <option key={value} value={value}>{localizedStatus(value, lang)}</option>)}</select></Field>
                  <Field label={t.registrationExpiry} className={labelClass}><input disabled={readOnly} required type="date" value={editor.item.registrationExpiry} onChange={(event) => setVehicle({ registrationExpiry: event.target.value })} className={inputClass} /></Field>
                  <Field label={t.insuranceExpiry} className={labelClass}><input disabled={readOnly} required type="date" value={editor.item.insuranceExpiry} onChange={(event) => setVehicle({ insuranceExpiry: event.target.value })} className={inputClass} /></Field>
                </div>
              </section>
              <section className="border-t border-slate-100 pt-4">
                <h3 className="mb-3 text-sm font-extrabold">{t.assignDriver}</h3>
                <DriverAssignmentPicker
                  drivers={drivers.filter(
                    (driver) =>
                      driver.status !== "Offline" ||
                      driver.id === editor.item.driverId,
                  )}
                  vehicles={vehicles}
                  currentVehicleId={editor.item.id}
                  driverId={editor.item.driverId}
                  disabled={readOnly}
                  lang={lang}
                  onSelect={(driverId) => setVehicle({ driverId })}
                />
              </section>
            </>
          ) : (
            <>
              <section>
                <h3 className="mb-3 text-sm font-extrabold">{t.driverInformation}</h3>
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label={t.name} className={labelClass}><input required disabled={readOnly} value={editor.item.name} onChange={(event) => setDriver({ name: event.target.value })} className={inputClass} /></Field>
                  <Field label={t.phone} className={labelClass}><input required disabled={readOnly} type="tel" value={editor.item.phone} onChange={(event) => setDriver({ phone: event.target.value })} className={inputClass} /></Field>
                  <Field label={t.email} className={labelClass}><input required disabled={readOnly} type="email" value={editor.item.email} onChange={(event) => setDriver({ email: event.target.value })} className={inputClass} /></Field>
                  <Field label={t.license} className={labelClass}><input required disabled={readOnly} value={editor.item.licenseNumber} onChange={(event) => setDriver({ licenseNumber: event.target.value })} className={inputClass} /></Field>
                  <Field label={t.licenseExpiry} className={labelClass}><input required disabled={readOnly} type="date" value={editor.item.licenseExpiry} onChange={(event) => setDriver({ licenseExpiry: event.target.value })} className={inputClass} /></Field>
                  <Field label={t.status} className={labelClass}><select disabled={readOnly} value={editor.item.status} onChange={(event) => setDriver({ status: event.target.value as FleetDriver["status"] })} className={inputClass}>{(["Online", "On trip", "Offline"] as const).map((value) => <option key={value} value={value}>{localizedStatus(value, lang)}</option>)}</select></Field>
                </div>
              </section>
              <section className="border-t border-slate-100 pt-4">
                <h3 className="mb-3 text-sm font-extrabold">{t.performance}</h3>
                <div className="grid gap-3 sm:grid-cols-3">
                  <Field label={t.activeShift} className={labelClass}><select disabled={readOnly} value={editor.item.shift} onChange={(event) => setDriver({ shift: event.target.value as FleetDriver["shift"] })} className={inputClass}>{SHIFTS.map((value) => <option key={value} value={value}>{shiftLabel(value, lang)}</option>)}</select></Field>
                  <Field label={t.rating} className={labelClass}><input disabled={readOnly} type="number" min="0" max="5" step="0.1" value={editor.item.rating} onChange={(event) => setDriver({ rating: Number(event.target.value) })} className={inputClass} /></Field>
                  <Field label={t.completedTrips} className={labelClass}><input disabled={readOnly} type="number" min="0" value={editor.item.completedTrips} onChange={(event) => setDriver({ completedTrips: Number(event.target.value) })} className={inputClass} /></Field>
                </div>
              </section>
            </>
          )}
          <footer className="flex justify-end gap-2 border-t border-slate-100 pt-4">
            <Button type="button" variant="outline" onClick={onClose} className="min-h-11 rounded-xl px-5">{readOnly ? t.close : t.cancel}</Button>
            {!readOnly && <Button type="submit" className="min-h-11 rounded-xl bg-[#087d70] px-5 text-white hover:bg-[#06685f]">{t.save}</Button>}
          </footer>
        </form>
      </section>
    </div>
  );
}

function Field({
  label,
  className,
  children,
}: {
  label: string;
  className: string;
  children: React.ReactNode;
}) {
  return <label className={className}><span>{label}</span>{children}</label>;
}

function colorLabel(value: string) {
  const colors: Record<string, string> = {
    White: "أبيض",
    "Pearl white": "أبيض لؤلؤي",
    Black: "أسود",
    Silver: "فضي",
    Gray: "رمادي",
    Navy: "كحلي",
    Red: "أحمر",
  };
  return colors[value] ?? value;
}

function fuelLabel(value: string) {
  const fuels: Record<string, string> = {
    Petrol: "بنزين",
    Hybrid: "هجين",
    Electric: "كهربائي",
    Diesel: "ديزل",
  };
  return fuels[value] ?? value;
}

function transmissionLabel(value: string) {
  return value === "Automatic" ? "أوتوماتيكي" : "يدوي";
}

type CoverageDraft = Omit<CoverageItem, "coordinates"> & {
  coordinates: OsmPoint[];
};

function makeCoverageDraft(
  kind: CoverageItem["kind"],
  number: number,
  coordinates: OsmPoint[] = [],
): CoverageDraft {
  return {
    id: `COV-${number}`,
    name: "",
    kind,
    dailyDemand: 0,
    serviceStart: "06:00",
    serviceEnd: "22:00",
    status: "Active",
    coordinates,
  };
}

export function CoverageManagement({
  lang,
  onToast,
}: {
  lang: B2BLang;
  onToast: (message: string) => void;
}) {
  const t = useMessages(lang);
  const { coverage, setCoverage } = usePersistedOperations();
  const [query, setQuery] = useState("");
  const [kindFilter, setKindFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(5);
  const [drawingMode, setDrawingMode] = useState<"point" | "zone" | null>(
    null,
  );
  const [draft, setDraft] = useState<CoverageDraft | null>(null);
  const [details, setDetails] = useState<CoverageItem | null>(null);
  const [map, setMap] = useState<LeafletMap | null>(null);
  const [editing, setEditing] = useState(false);
  const onMapReady = useCallback((nextMap: LeafletMap | null) => {
    setMap(nextMap);
  }, []);

  const filtered = useMemo(
    () =>
      coverage.filter(
        (item) =>
          (kindFilter === "all" || item.kind === kindFilter) &&
          (statusFilter === "all" || item.status === statusFilter) &&
          `${item.id} ${item.name}`.toLowerCase().includes(query.toLowerCase()),
      ),
    [coverage, kindFilter, query, statusFilter],
  );
  const pages = paginate(filtered, page, pageSize);
  const activePoints = coverage.filter(
    (item) => item.kind === "Meeting point" && item.status === "Active",
  ).length;
  const activeZones = coverage.filter(
    (item) => item.kind === "Coverage zone" && item.status === "Active",
  ).length;
  const dailyDemand = coverage.reduce(
    (sum, item) => sum + (item.status === "Active" ? item.dailyDemand : 0),
    0,
  );

  useEffect(() => {
    if (!map) return;
    let cancelled = false;
    let layer: import("leaflet").LayerGroup | null = null;
    void import("leaflet").then((leafletModule) => {
      if (cancelled) return;
      const L = leafletModule.default ?? leafletModule;
      const rendered = L.layerGroup().addTo(map);
      layer = rendered;
      coverage.forEach((item) => {
        const points = item.coordinates.map(
          (point) => [point.lat, point.lng] as [number, number],
        );
        if (item.kind === "Meeting point") {
          const point = item.coordinates[0];
          if (!point) return;
          L.circle([point.lat, point.lng], {
            radius: 300,
            color: item.status === "Active" ? "#00a98a" : "#f5a623",
            weight: 1,
            fillColor: item.status === "Active" ? "#00c2a8" : "#f5a623",
            fillOpacity: 0.12,
          }).addTo(rendered);
          L.circleMarker([point.lat, point.lng], {
            radius: 8,
            color: "#fff",
            weight: 3,
            fillColor: item.status === "Active" ? "#087d70" : "#f5a623",
            fillOpacity: 1,
          })
            .bindTooltip(escapeHtml(item.name))
            .bindPopup(
              `<strong>${escapeHtml(item.name)}</strong><br>${localizedStatus(item.status, lang)} · ${localizedNumber(item.dailyDemand, lang)} ${lang === "ar" ? "طلب يومي" : "daily requests"}`,
            )
            .addTo(rendered);
          return;
        }
        if (points.length < 3) return;
        L.polygon(points, {
          color: item.status === "Active" ? "#087d70" : "#f5a623",
          weight: 2,
          dashArray: "7 5",
          fillColor: item.status === "Active" ? "#00c2a8" : "#f5a623",
          fillOpacity: 0.15,
        })
          .bindTooltip(escapeHtml(item.name))
          .bindPopup(
            `<strong>${escapeHtml(item.name)}</strong><br>${localizedStatus(item.status, lang)} · ${localizedNumber(item.dailyDemand, lang)} ${lang === "ar" ? "طلب يومي" : "daily requests"}`,
          )
          .addTo(rendered);
      });

      if (draft?.coordinates.length) {
        const temporaryPoints = draft.coordinates.map(
          (point) => [point.lat, point.lng] as [number, number],
        );
        temporaryPoints.forEach((point, index) => {
          L.circleMarker(point, {
            radius: 7,
            color: "#fff",
            weight: 2,
            fillColor: "#f5a623",
            fillOpacity: 1,
          })
            .bindTooltip(`${index + 1}`)
            .addTo(rendered);
        });
        if (temporaryPoints.length > 1) {
          if (draft.kind === "Coverage zone" && temporaryPoints.length > 2) {
            L.polygon(temporaryPoints, {
              color: "#f5a623",
              weight: 2,
              dashArray: "6 5",
              fillColor: "#f5a623",
              fillOpacity: 0.12,
            }).addTo(rendered);
          } else {
            L.polyline(temporaryPoints, {
              color: "#f5a623",
              weight: 3,
              dashArray: "6 5",
            }).addTo(rendered);
          }
        }
      }

      layer = rendered;
    });
    return () => {
      cancelled = true;
      layer?.remove();
    };
  }, [coverage, draft, lang, map]);

  const startNew = (kind: CoverageItem["kind"]) => {
    const next = coverage.reduce((max, item) => {
      const number = Number(item.id.replace(/\D/g, ""));
      return Number.isFinite(number) ? Math.max(max, number) : max;
    }, 100) + 1;
    setDraft(makeCoverageDraft(kind, next));
    setDrawingMode(kind === "Meeting point" ? "point" : "zone");
    setEditing(false);
    setDetails(null);
  };
  const beginRedraw = () => {
    if (!draft) return;
    setDraft({ ...draft, coordinates: [] });
    setDrawingMode(draft.kind === "Meeting point" ? "point" : "zone");
  };
  const handleMapPick = (point: OsmPoint) => {
    if (!drawingMode || !draft) return;
    setDraft((current) => {
      if (!current) return current;
      if (drawingMode === "point") {
        return { ...current, coordinates: [point] };
      }
      return { ...current, coordinates: [...current.coordinates, point] };
    });
    if (drawingMode === "point") setDrawingMode(null);
  };
  const saveCoverage = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!draft) return;
    if (!draft.coordinates.length ||
      (draft.kind === "Coverage zone" && draft.coordinates.length < 3)) {
      onToast(
        lang === "ar"
          ? "حدد نقطة أو أضف ٣ نقاط على الأقل للمنطقة."
          : "Set a point or add at least 3 vertices for a coverage zone.",
      );
      return;
    }
    const item: CoverageItem = draft;
    setCoverage((current) =>
      editing
        ? current.map((entry) => (entry.id === item.id ? item : entry))
        : [...current, item],
    );
    setDraft(null);
    setDrawingMode(null);
    setEditing(false);
    onToast(lang === "ar" ? "تم حفظ التغطية" : "Coverage saved");
  };
  const editCoverage = (item: CoverageItem) => {
    setDraft({ ...item, coordinates: item.coordinates.map((point) => ({ ...point })) });
    setEditing(true);
    setDrawingMode(null);
    setDetails(null);
  };
  const centerMap = (item: CoverageItem) => {
    const first = item.coordinates[0];
    if (first) map?.setView([first.lat, first.lng], item.kind === "Coverage zone" ? 13 : 15);
  };

  return (
    <div className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-3">
        <SummaryCard icon={<MapPin size={18} />} label={t.activePoints} value={activePoints} lang={lang} />
        <SummaryCard icon={<MapPin size={18} />} label={t.activeZones} value={activeZones} lang={lang} />
        <SummaryCard icon={<Activity size={18} />} label={t.dailyRequests} value={dailyDemand} lang={lang} />
      </div>
      <section className="overflow-hidden rounded-2xl border border-slate-100 bg-white">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 p-5">
          <div>
            <h2 className="font-extrabold">{t.coverageSummary}</h2>
            <p className="mt-1 max-w-2xl text-sm text-slate-500">{t.mapHelp}</p>
            {drawingMode && <p className="mt-2 text-sm font-bold text-[#087d70]">{drawingMode === "point" ? t.pointHelp : t.zoneHelp}</p>}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="button" onClick={() => startNew("Meeting point")} className="h-10 rounded-xl bg-[#087d70] text-white hover:bg-[#06685f]"><MapPin size={15} />{t.newPoint}</Button>
            <Button type="button" variant="outline" onClick={() => startNew("Coverage zone")} className="h-10 rounded-xl border-[#cde9e4] text-[#087d70]"><CirclePlus size={15} />{t.newZone}</Button>
          </div>
        </div>
        <div className="grid lg:grid-cols-[minmax(0,1.3fr)_minmax(280px,.7fr)]">
          <div className="relative h-[430px] border-b border-slate-100 bg-[#e8f0ed] lg:border-b-0 lg:border-e">
            <OsmMapCanvas
              center={RIYADH}
              zoom={11}
              className="absolute inset-0"
              onReady={onMapReady}
              onClick={handleMapPick}
              cursor={drawingMode ? "crosshair" : undefined}
            />
            <div className="pointer-events-none absolute start-3 top-3 z-[1000] rounded-xl bg-white/95 px-3 py-2 text-xs font-bold shadow">
              {t.map} · Riyadh
            </div>
            {drawingMode === "zone" && (
              <div className="absolute bottom-3 start-3 z-[1000] flex items-center gap-2 rounded-xl bg-white/95 p-2 shadow">
                <span className="px-2 text-xs text-slate-600">{localizedNumber(draft?.coordinates.length ?? 0, lang)} / 3</span>
                <Button type="button" variant="outline" size="sm" onClick={() => setDraft((current) => current ? { ...current, coordinates: current.coordinates.slice(0, -1) } : current)} disabled={!draft?.coordinates.length}>{t.undoVertex}</Button>
                <Button type="button" size="sm" onClick={() => setDrawingMode(null)} disabled={(draft?.coordinates.length ?? 0) < 3} className="bg-[#087d70] text-white hover:bg-[#06685f]">{t.finishZone}</Button>
              </div>
            )}
            {drawingMode === "point" && (
              <Button type="button" variant="outline" onClick={() => { setDrawingMode(null); if (!draft?.coordinates.length) setDraft(null); }} className="absolute bottom-3 start-3 z-[1000] bg-white shadow">{t.cancel}</Button>
            )}
          </div>
          <div className="space-y-4 p-4">
            <div className="flex items-center justify-between gap-3">
              <h3 className="text-sm font-extrabold">{t.points} & {t.zones}</h3>
              <span className="text-xs text-slate-500">{localizedNumber(coverage.length, lang)} {t.rows}</span>
            </div>
            <div className="space-y-2">
              {coverage.slice(0, 5).map((item) => (
                <button key={item.id} type="button" onClick={() => centerMap(item)} className="flex w-full items-start gap-3 rounded-xl border border-slate-100 p-3 text-start hover:bg-[#f6fffd]">
                  <span className={`mt-1 size-2.5 shrink-0 rounded-full ${item.kind === "Meeting point" ? "bg-[#087d70]" : "bg-[#00C2A8]"}`} />
                  <span className="min-w-0 flex-1"><span className="block truncate text-sm font-bold">{item.name}</span><span className="mt-1 block text-xs text-slate-500">{localizedStatus(item.kind, lang)} · {localizedNumber(item.dailyDemand, lang)} {t.people}</span></span>
                  <StatusBadge value={item.status} lang={lang} />
                </button>
              ))}
            </div>
            <div className="flex flex-wrap gap-4 border-t border-slate-100 pt-4 text-xs text-slate-600">
              <span className="inline-flex items-center gap-2"><i className="size-2.5 rounded-full bg-[#087d70]" />{t.point}</span>
              <span className="inline-flex items-center gap-2"><i className="size-2.5 rounded-full bg-[#00C2A8]" />{t.zone}</span>
            </div>
          </div>
        </div>
      </section>

      {draft && (
        <section className="rounded-2xl border border-[#cde9e4] bg-white p-5">
          <div className="mb-4 flex items-start justify-between gap-3">
            <div><p className="text-xs font-bold text-[#087d70]">{editing ? t.editCoverage : draft.kind === "Meeting point" ? t.newPoint : t.newZone}</p><h3 className="mt-1 font-extrabold">{draft.kind === "Meeting point" ? t.point : t.zone} · {draft.id}</h3></div>
            <Button type="button" variant="ghost" size="icon" aria-label={t.close} onClick={() => { setDraft(null); setDrawingMode(null); }}><X size={18} /></Button>
          </div>
          <form onSubmit={saveCoverage} className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
            <Field label={t.name} className="grid gap-1.5 text-xs font-bold text-slate-600"><input required value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} className="min-h-11 rounded-xl border border-slate-200 px-3 text-sm font-normal text-[#0B1E3D]" /></Field>
            <Field label={t.pointType} className="grid gap-1.5 text-xs font-bold text-slate-600"><select disabled className="min-h-11 rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm font-normal text-slate-500"><option>{draft.kind === "Meeting point" ? t.point : t.zone}</option></select></Field>
            <Field label={t.dailyDemand} className="grid gap-1.5 text-xs font-bold text-slate-600"><input required min="0" type="number" value={draft.dailyDemand} onChange={(event) => setDraft({ ...draft, dailyDemand: Number(event.target.value) })} className="min-h-11 rounded-xl border border-slate-200 px-3 text-sm font-normal text-[#0B1E3D]" /></Field>
            <Field label={t.status} className="grid gap-1.5 text-xs font-bold text-slate-600"><select value={draft.status} onChange={(event) => setDraft({ ...draft, status: event.target.value as CoverageItem["status"] })} className="min-h-11 rounded-xl border border-slate-200 bg-white px-3 text-sm font-normal"><option value="Active">{localizedStatus("Active", lang)}</option><option value="Review">{localizedStatus("Review", lang)}</option><option value="Inactive">{localizedStatus("Inactive", lang)}</option></select></Field>
            <Field label={t.serviceStart} className="grid gap-1.5 text-xs font-bold text-slate-600"><input required type="time" value={draft.serviceStart} onChange={(event) => setDraft({ ...draft, serviceStart: event.target.value })} className="min-h-11 rounded-xl border border-slate-200 px-3 text-sm font-normal" /></Field>
            <Field label={t.serviceEnd} className="grid gap-1.5 text-xs font-bold text-slate-600"><input required type="time" value={draft.serviceEnd} onChange={(event) => setDraft({ ...draft, serviceEnd: event.target.value })} className="min-h-11 rounded-xl border border-slate-200 px-3 text-sm font-normal" /></Field>
            <div className="flex items-end gap-2 xl:col-span-2">
              <div className="min-w-0 flex-1 text-xs text-slate-500">{draft.coordinates.length ? `${t.coordinates}: ${draft.coordinates.map((point) => `${point.lat.toFixed(4)}, ${point.lng.toFixed(4)}`).join(" · ")}` : drawingMode ? draft.kind === "Meeting point" ? t.pointHelp : t.zoneHelp : lang === "ar" ? "الموقع غير محدد" : "Location not set"}</div>
              {drawingMode === null && <Button type="button" variant="outline" onClick={beginRedraw} className="min-h-11">{draft.kind === "Meeting point" ? t.newPoint : t.newZone}</Button>}
            </div>
            <div className="flex flex-wrap justify-end gap-2 md:col-span-2 xl:col-span-4">
              <Button type="button" variant="outline" onClick={() => { setDraft(null); setDrawingMode(null); }}>{t.cancel}</Button>
              <Button type="submit" disabled={!draft.coordinates.length || (draft.kind === "Coverage zone" && draft.coordinates.length < 3)} className="bg-[#087d70] text-white hover:bg-[#06685f]">{t.save}</Button>
            </div>
          </form>
        </section>
      )}

      <section className="overflow-hidden rounded-2xl border border-slate-100 bg-white">
        <div className="border-b border-slate-100 p-5"><h2 className="font-extrabold">{t.coverage}</h2><p className="mt-1 text-xs text-slate-500">{lang === "ar" ? "ابحث وصفّ حسب نوع النقطة أو حالة التغطية." : "Search and filter registered meeting points and coverage zones."}</p></div>
        <TableControls
          query={query}
          setQuery={setQuery}
          filter={kindFilter}
          setFilter={setKindFilter}
          options={[
            { value: "all", label: lang === "ar" ? "كل الأنواع" : "All types" },
            { value: "Meeting point", label: t.point },
            { value: "Coverage zone", label: t.zone },
          ]}
          filterLabel="coverage-type"
          lang={lang}
          page={pages.page}
          pageCount={pages.pageCount}
          setPage={setPage}
          pageSize={pageSize}
          setPageSize={setPageSize}
          count={filtered.length}
        />
        <div className="flex flex-wrap gap-2 px-4 pb-4">
          {["all", "Active", "Review", "Inactive"].map((status) => (
            <button key={status} type="button" onClick={() => { setStatusFilter(status); setPage(1); }} className={`rounded-full px-3 py-1.5 text-xs font-bold ${statusFilter === status ? "bg-[#087d70] text-white" : "bg-slate-100 text-slate-600"}`}>{status === "all" ? t.allStatuses : localizedStatus(status, lang)}</button>
          ))}
        </div>
        <Table className="min-w-[900px]">
          <TableHeader><TableRow>{[t.name, t.pointType, t.dailyDemand, t.serviceStart, t.serviceEnd, t.status, t.actions].map((label) => <TableHead key={label} className="p-4 font-bold">{label}</TableHead>)}</TableRow></TableHeader>
          <TableBody>
            {pages.items.map((item) => (
              <TableRow key={item.id}>
                <TableCell className="p-4"><span className="block font-bold">{item.name}</span><span className="text-xs text-slate-500">{item.id}</span></TableCell>
                <TableCell className="p-4">{item.kind === "Meeting point" ? t.point : t.zone}</TableCell>
                <TableCell className="p-4 tabular-nums">{localizedNumber(item.dailyDemand, lang)}</TableCell>
                <TableCell className="p-4 tabular-nums">{localizedTime(item.serviceStart, lang)}</TableCell>
                <TableCell className="p-4 tabular-nums">{localizedTime(item.serviceEnd, lang)}</TableCell>
                <TableCell className="p-4"><StatusBadge value={item.status} lang={lang} /></TableCell>
                <TableCell className="p-4"><RowActions lang={lang} onDetails={() => setDetails(item)} onEdit={() => editCoverage(item)} /></TableCell>
              </TableRow>
            ))}
            {!pages.items.length && <EmptyRow colSpan={7} message={t.noResults} />}
          </TableBody>
        </Table>
      </section>

      {details && (
        <div className="fixed inset-0 z-[60] grid place-items-center bg-[#07172e]/50 p-4" onMouseDown={(event) => { if (event.target === event.currentTarget) setDetails(null); }}>
          <section role="dialog" aria-modal="true" className="w-full max-w-xl rounded-2xl bg-white p-5 shadow-2xl sm:p-6">
            <header className="flex items-start justify-between gap-3"><div><p className="text-xs font-bold text-[#087d70]">{details.id}</p><h2 className="mt-1 text-lg font-extrabold">{details.name}</h2></div><Button type="button" variant="ghost" size="icon" aria-label={t.close} onClick={() => setDetails(null)}><X size={18} /></Button></header>
            <dl className="mt-5 grid gap-3 sm:grid-cols-2">
              {[
                [t.pointType, details.kind === "Meeting point" ? t.point : t.zone],
                [t.status, localizedStatus(details.status, lang)],
                [t.dailyDemand, `${localizedNumber(details.dailyDemand, lang)} ${lang === "ar" ? "طلب يومي" : "daily requests"}`],
                [t.serviceStart, localizedTime(details.serviceStart, lang)],
                [t.serviceEnd, localizedTime(details.serviceEnd, lang)],
                [t.coordinates, details.coordinates.map((point) => `${localizedNumber(point.lat, lang)}, ${localizedNumber(point.lng, lang)}`).join(" · ")],
              ].map(([label, value]) => <div key={label} className="rounded-xl bg-[#f6fffd] p-3"><dt className="text-xs text-slate-500">{label}</dt><dd className="mt-1 break-words text-sm font-bold">{value}</dd></div>)}
            </dl>
            <div className="mt-5 flex justify-end gap-2"><Button type="button" variant="outline" onClick={() => setDetails(null)}>{t.close}</Button><Button type="button" onClick={() => editCoverage(details)} className="bg-[#087d70] text-white hover:bg-[#06685f]"><Pencil size={14} />{t.edit}</Button></div>
          </section>
        </div>
      )}
    </div>
  );
}

function localizedTime(value: string, lang: B2BLang) {
  if (lang === "en") return value;
  return value.replace(/[0-9]/g, (digit) => "٠١٢٣٤٥٦٧٨٩"[Number(digit)]);
}

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#039;",
  })[character] ?? character);
}

type OperationsRecordSection =
  | "shifts"
  | "support"
  | "contracts"
  | "pricing"
  | "settings";

type RecordField = {
  label: string;
  type:
    | "text"
    | "select"
    | "number"
    | "currency"
    | "date"
    | "dateRange"
    | "timeRange";
  options?: string[];
  suffix?: string;
};

const RECORD_FIELDS: Record<OperationsRecordSection, RecordField[]> = {
  shifts: [
    { label: "Shift", type: "select", options: SHIFTS },
    { label: "Window", type: "timeRange" },
    { label: "Drivers", type: "number", suffix: "drivers" },
    {
      label: "Coverage",
      type: "select",
      options: ["North Riyadh", "Central Riyadh", "All zones", "South Riyadh"],
    },
    { label: "State", type: "select", options: ["Live", "Planned", "Paused"] },
  ],
  support: [
    { label: "Passenger / trip", type: "text" },
    {
      label: "Category",
      type: "select",
      options: ["Pickup delay", "No-show review", "Driver rating", "Route issue"],
    },
    {
      label: "Assigned to",
      type: "select",
      options: [
        "Huda Al-Qahtani",
        "Mazen Al-Salem",
        ...seededDrivers.map((driver) => driver.name),
      ],
    },
    {
      label: "Resolution",
      type: "select",
      options: ["Open", "Investigating", "Resolved", "Closed"],
    },
  ],
  contracts: [
    {
      label: "Provider",
      type: "select",
      options: [
        "Riyadh Mobility Services",
        "Executive Transport Co.",
        "Airport Transfer Network",
        "Commuter Mobility",
      ],
    },
    { label: "Term", type: "dateRange" },
    { label: "Value", type: "currency" },
    {
      label: "State",
      type: "select",
      options: ["Active", "Pending", "Renewal", "Expired"],
    },
  ],
  pricing: [
    { label: "Tariff", type: "text" },
    {
      label: "Vehicle category",
      type: "select",
      options: ["Sedan", "Van", "Premium SUV", "Shared"],
    },
    { label: "Per km", type: "currency" },
    { label: "Base fare", type: "currency" },
    {
      label: "State",
      type: "select",
      options: ["Active", "Draft", "In review"],
    },
  ],
  settings: [
    { label: "Policy", type: "text" },
    {
      label: "Scope",
      type: "select",
      options: ["All departments", "Leadership", "Digital Services", "Operations"],
    },
    { label: "Last updated", type: "date" },
    {
      label: "State",
      type: "select",
      options: ["Active", "Draft", "In review"],
    },
  ],
};

const recordArabic: Record<string, string> = {
  "Morning core": "الوردية الصباحية الأساسية",
  "Midday flex": "الوردية المرنة منتصف اليوم",
  "Evening core": "الوردية المسائية الأساسية",
  Live: "مباشر",
  Planned: "مجدول",
  Paused: "متوقف",
  "North Riyadh": "شمال الرياض",
  "Central Riyadh": "وسط الرياض",
  "All zones": "جميع المناطق",
  "South Riyadh": "جنوب الرياض",
  "Riyadh Mobility Services": "خدمات الرياض للتنقل",
  "Executive Transport Co.": "شركة النقل التنفيذي",
  "Airport Transfer Network": "شبكة النقل من وإلى المطار",
  "Commuter Mobility": "كوميوتر للتنقل",
  Sedan: "سيدان",
  Van: "فان",
  "Premium SUV": "مركبة رياضية فاخرة",
  Shared: "مشترك",
  Active: "نشط",
  Pending: "قيد الانتظار",
  Renewal: "تجديد",
  Expired: "منتهي",
  Draft: "مسودة",
  "In review": "قيد المراجعة",
  "All departments": "جميع الإدارات",
  Leadership: "القيادات",
  "Digital Services": "الخدمات الرقمية",
  Operations: "التشغيل",
  "Pickup delay": "تأخر الالتقاط",
  "No-show review": "مراجعة عدم الحضور",
  "Driver rating": "تقييم السائق",
  "Route issue": "مشكلة في المسار",
  Open: "مفتوح",
  Investigating: "قيد التحقيق",
  Resolved: "تم الحل",
  Closed: "مغلق",
  "Huda Al-Qahtani": "هدى القحطاني",
  "Mazen Al-Salem": "مازن السالم",
  "Mohammed Al-Zahrani": "محمد الزهراني",
  "Ahmed Al-Ghamdi": "أحمد الغامدي",
  "Yousef Al-Anazi": "يوسف العنزي",
  "Sultan Al-Mutairi": "سلطان المطيري",
  "Hassan Al-Harbi": "حسن الحربي",
  Today: "اليوم",
  Yesterday: "بالأمس",
};

function recordLabel(value: string, lang: B2BLang) {
  if (lang === "en") return value;
  return recordArabic[value] ?? value.replace(/[0-9]/g, (digit) =>
    "٠١٢٣٤٥٦٧٨٩"[Number(digit)],
  );
}

function recordDate(value: string, lang: B2BLang) {
  if (lang === "en") return value;
  const date = new Date(`${value}T12:00:00`);
  return Number.isNaN(date.valueOf())
    ? recordLabel(value, lang)
    : new Intl.DateTimeFormat("ar-SA", {
        year: "numeric",
        month: "short",
        day: "numeric",
      }).format(date);
}

function termDates(value: string) {
  const isoDates = value.match(/\d{4}-\d{2}-\d{2}/g);
  if (isoDates?.length === 2) {
    return { start: isoDates[0], end: isoDates[1] };
  }
  const months: Record<string, string> = {
    Jan: "01",
    Feb: "02",
    Mar: "03",
    Apr: "04",
    May: "05",
    Jun: "06",
    Jul: "07",
    Aug: "08",
    Sep: "09",
    Oct: "10",
    Nov: "11",
    Dec: "12",
  };
  const match = value.match(/^([A-Za-z]{3})–([A-Za-z]{3})\s+(\d{4})$/);
  if (!match) return { start: "", end: "" };
  return {
    start: `${match[3]}-${months[match[1]] ?? "01"}-01`,
    end: `${match[3]}-${months[match[2]] ?? "12"}-28`,
  };
}

function initialOperationRow(
  section: OperationsRecordSection,
  reference: string,
) {
  const defaults: Record<OperationsRecordSection, string[]> = {
    shifts: ["Morning core", "06:00–14:00", "0 drivers", "All zones", "Planned"],
    support: ["", "Pickup delay", "Huda Al-Qahtani", "Open"],
    contracts: [
      "Riyadh Mobility Services",
      `${new Date().getFullYear()}-01-01 – ${new Date().getFullYear()}-12-31`,
      "SAR 0",
      "Pending",
    ],
    pricing: ["", "Sedan", "SAR 0", "SAR 0", "Draft"],
    settings: [
      "",
      "All departments",
      new Date().toISOString().slice(0, 10),
      "Draft",
    ],
  };
  const isReference = section === "support" || section === "contracts";
  const row = isReference ? [reference, ...defaults[section]] : defaults[section];
  return row;
}

export function OperationsRecords({
  section,
  lang,
  onToast,
}: {
  section: OperationsRecordSection;
  lang: B2BLang;
  onToast: (message: string) => void;
}) {
  const t = useMessages(lang);
  const config = moduleTables[section];
  const isReference = section === "support" || section === "contracts";
  const fieldOffset = isReference ? 1 : 0;
  const fields = RECORD_FIELDS[section];
  const sectionTitle =
    section === "shifts"
      ? t.shift
      : section === "support"
        ? lang === "ar" ? "دعم العملاء" : "Customer support"
        : section === "contracts"
          ? lang === "ar" ? "العقود" : "Contracts"
          : section === "pricing"
            ? lang === "ar" ? "التسعير" : "Pricing"
            : lang === "ar" ? "الإعدادات" : "Settings";
  const storageKey = `${STORAGE_KEY}-records-${section}`;
  const [rows, setRows] = useState<string[][]>(config.rows);
  const [loaded, setLoaded] = useState(false);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(5);
  const [dialog, setDialog] = useState<{
    mode: "add" | "edit" | "details";
    row: string[];
    originalRow?: string[];
  } | null>(null);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      try {
        const saved = localStorage.getItem(storageKey);
        if (saved) {
          const parsed: unknown = JSON.parse(saved);
          if (
            Array.isArray(parsed) &&
            parsed.every(
              (row) => Array.isArray(row) && row.every((cell) => typeof cell === "string"),
            )
          ) {
            setRows(parsed);
          } else {
            console.warn(`Ignoring invalid ${section} demo rows in local storage`);
          }
        }
      } catch (error) {
        console.warn(`Could not load ${section} demo rows`, error);
      }
      setLoaded(true);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [section, storageKey]);

  useEffect(() => {
    if (!loaded) return;
    try {
      localStorage.setItem(storageKey, JSON.stringify(rows));
    } catch (error) {
      console.error(`Could not save ${section} demo rows`, error);
    }
  }, [loaded, rows, section, storageKey]);

  const statusOptions = useMemo(
    () => Array.from(new Set(rows.map((row) => row[row.length - 1]).filter(Boolean))),
    [rows],
  );
  const filtered = useMemo(
    () =>
      rows.filter(
        (row) =>
          (filter === "all" || row[row.length - 1] === filter) &&
          row.join(" ").toLowerCase().includes(query.toLowerCase()),
      ),
    [filter, query, rows],
  );
  const paged = paginate(filtered, page, pageSize);
  const referencePrefix = section.slice(0, 3).toUpperCase();
  const createReference = () => {
    const highest = rows.reduce((max, row) => {
      const suffix = row[0]?.match(/-(\d+)$/)?.[1];
      const number = Number(suffix);
      return Number.isFinite(number) ? Math.max(max, number) : max;
    }, 0);
    return section === "contracts"
      ? `${referencePrefix}-${new Date().getFullYear()}-${String(highest + 1).padStart(2, "0")}`
      : `${referencePrefix}-${String(Math.max(highest, 200) + 1).padStart(3, "0")}`;
  };
  const beginAdd = () => {
    setDialog({
      mode: "add",
      row: initialOperationRow(section, createReference()),
    });
  };
  const save = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!dialog || dialog.mode === "details") return;
    setRows((current) =>
      dialog.mode === "add"
        ? [...current, dialog.row]
        : current.map((row) =>
            row === dialog.originalRow ? dialog.row : row,
          ),
    );
    setDialog(null);
    onToast(
      lang === "ar"
        ? dialog.mode === "add"
          ? "تمت إضافة السجل"
          : "تم حفظ التعديلات"
        : dialog.mode === "add"
          ? "Record added"
          : "Changes saved",
    );
  };
  const archive = (rowToArchive: string[]) => {
    setRows((current) => current.filter((row) => row !== rowToArchive));
    setDialog(null);
    onToast(lang === "ar" ? "تمت أرشفة السجل" : "Record archived");
  };
  const headerLabel = (header: string) =>
    lang === "ar"
      ? {
          Shift: "الوردية",
          Window: "الفترة",
          Drivers: "السائقون",
          Coverage: "التغطية",
          State: "الحالة",
          Ticket: "التذكرة",
          "Passenger / trip": "الراكب / الرحلة",
          Category: "الفئة",
          "Assigned to": "المسؤول",
          Resolution: "المعالجة",
          Contract: "العقد",
          Provider: "مقدم الخدمة",
          Term: "المدة",
          Value: "القيمة",
          Tariff: "التعرفة",
          "Vehicle category": "فئة المركبة",
          "Per km": "لكل كيلومتر",
          "Base fare": "الأجرة الأساسية",
          Policy: "السياسة",
          Scope: "النطاق",
          "Last updated": "آخر تحديث",
        }[header] ?? header
      : header;
  const displayRecordValue = (value: string, index: number) => {
    const field = fields[index - fieldOffset];
    if (field?.type === "date") return recordDate(value, lang);
    if (field?.type === "dateRange") {
        const range = termDates(value);
        if (range.start && range.end) {
          return `${recordDate(range.start, lang)} – ${recordDate(range.end, lang)}`;
        }
    }
    return recordLabel(value, lang);
  };

  const updateDraftCell = (index: number, value: string) => {
    setDialog((current) =>
      current ? { ...current, row: current.row.map((cell, cellIndex) => cellIndex === index ? value : cell) } : current,
    );
  };
  const renderRecordField = (
    field: RecordField,
    absoluteIndex: number,
    row: string[],
    readOnly: boolean,
  ) => {
    const value = row[absoluteIndex] ?? "";
    const baseClass =
      "min-h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm font-normal text-[#0B1E3D] outline-[#00C2A8] disabled:bg-slate-50 disabled:text-slate-500";
    if (field.type === "select") {
      return (
        <select
          disabled={readOnly}
          value={value}
          onChange={(event) => updateDraftCell(absoluteIndex, event.target.value)}
          className={baseClass}
        >
          {(field.options ?? []).map((option) => (
            <option key={option} value={option}>
              {recordLabel(option, lang)}
            </option>
          ))}
        </select>
      );
    }
    if (field.type === "timeRange") {
      const [start = "", end = ""] = value.split(/[–-]/);
      return (
        <div className="grid grid-cols-2 gap-2">
          {[start.trim(), end.trim()].map((time, index) => (
            <input
              key={index}
              disabled={readOnly}
              type="time"
              value={time}
              onChange={(event) =>
                updateDraftCell(
                  absoluteIndex,
                  index === 0
                    ? `${event.target.value}–${end.trim()}`
                    : `${start.trim()}–${event.target.value}`,
                )
              }
              className={baseClass}
            />
          ))}
        </div>
      );
    }
    if (field.type === "dateRange") {
      const range = termDates(value);
      return (
        <div className="grid grid-cols-2 gap-2">
          {[range.start, range.end].map((date, index) => (
            <input
              key={index}
              disabled={readOnly}
              type="date"
              value={date}
              onChange={(event) => {
                const next = [...range.start, range.end];
                next[index] = event.target.value;
                updateDraftCell(absoluteIndex, `${next[0]} – ${next[1]}`);
              }}
              className={baseClass}
            />
          ))}
        </div>
      );
    }
    if (field.type === "currency") {
      const amount = value.match(/([\d.]+)\s*([MK])?$/i);
      const numericValue = amount
        ? Number(amount[1]) * (amount[2]?.toUpperCase() === "M" ? 1_000_000 : amount[2]?.toUpperCase() === "K" ? 1_000 : 1)
        : "";
      return (
        <div className="flex items-center rounded-xl border border-slate-200 bg-white px-3">
          <span className="text-xs font-bold text-slate-400">SAR</span>
          <input
            disabled={readOnly}
            type="number"
            min="0"
            step="0.01"
            value={numericValue}
            onChange={(event) =>
              updateDraftCell(absoluteIndex, `SAR ${event.target.value}`)
            }
            className="min-h-11 w-full bg-transparent px-2 text-sm font-normal text-[#0B1E3D] outline-none disabled:text-slate-500"
          />
        </div>
      );
    }
    if (field.type === "number") {
      return (
        <div className="flex items-center rounded-xl border border-slate-200 bg-white px-3">
          <input
            disabled={readOnly}
            type="number"
            min="0"
            value={value.replace(/[^\d.-]/g, "")}
            onChange={(event) =>
              updateDraftCell(
                absoluteIndex,
                `${event.target.value} ${field.suffix ?? ""}`.trim(),
              )
            }
            className="min-h-11 w-full bg-transparent text-sm outline-none disabled:text-slate-500"
          />
          {field.suffix && (
            <span className="text-xs text-slate-400">
              {lang === "ar" && field.suffix === "drivers"
                ? "سائقون"
                : field.suffix}
            </span>
          )}
        </div>
      );
    }
    if (field.type === "date") {
      const dateValue = value.match(/^\d{4}-\d{2}-\d{2}$/) ? value : "";
      return (
        <input
          disabled={readOnly}
          type="date"
          value={dateValue}
          onChange={(event) => updateDraftCell(absoluteIndex, event.target.value)}
          className={baseClass}
        />
      );
    }
    return (
      <input
        disabled={readOnly}
        required={!readOnly}
        value={value}
        onChange={(event) => updateDraftCell(absoluteIndex, event.target.value)}
        className={baseClass}
      />
    );
  };

  return (
    <>
      <section className="overflow-hidden rounded-2xl border border-slate-100 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 p-5">
          <div>
            <h2 className="font-extrabold">{sectionTitle}</h2>
            <p className="mt-1 text-xs text-slate-500">
              {lang === "ar"
                ? "سجلات تشغيلية تجريبية قابلة للبحث والتصفية والإدارة."
                : "Searchable, filterable, editable operations demo records."}
            </p>
          </div>
          <Button
            type="button"
            onClick={beginAdd}
            className="h-10 rounded-xl bg-[#087d70] text-white hover:bg-[#06685f]"
          >
            <CirclePlus size={16} />
            {lang === "ar" ? "إضافة سجل" : "Add record"}
          </Button>
        </div>
        <TableControls
          query={query}
          setQuery={(value) => {
            setQuery(value);
            setPage(1);
          }}
          filter={filter}
          setFilter={(value) => {
            setFilter(value);
            setPage(1);
          }}
          options={[
            { value: "all", label: t.allStatuses },
            ...statusOptions.map((option) => ({
              value: option,
              label: recordLabel(option, lang),
            })),
          ]}
          filterLabel={`operations-${section}`}
          lang={lang}
          page={paged.page}
          pageCount={paged.pageCount}
          setPage={setPage}
          pageSize={pageSize}
          setPageSize={setPageSize}
          count={filtered.length}
        />
        <Table className="min-w-[900px]">
          <TableHeader>
            <TableRow>
              {config.headers.map((header) => (
                <TableHead key={header} className="p-4 font-bold">
                  {headerLabel(header)}
                </TableHead>
              ))}
              <TableHead className="p-4 font-bold">{t.actions}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {paged.items.map((row) => (
              <TableRow key={`${section}-${row[0]}`}>
                {row.map((value, index) => (
                  <TableCell
                    key={`${row[0]}-${index}`}
                    className={`p-4 ${index === 0 ? "font-bold text-[#0B1E3D]" : "text-slate-600"}`}
                  >
                    {value === row[row.length - 1] ? (
                      <StatusBadge value={value} lang={lang} />
                    ) : isReference && index === 0 ? (
                      value
                    ) : (
                      displayRecordValue(value, index)
                    )}
                  </TableCell>
                ))}
                <TableCell className="p-4 whitespace-nowrap">
                  <div className="flex gap-2">
                    <Button type="button" variant="link" onClick={() => setDialog({ mode: "details", row })} className="h-auto p-0 text-xs font-bold text-[#087d70] underline underline-offset-4">{t.details}</Button>
                    <Button type="button" variant="outline" onClick={() => setDialog({ mode: "edit", row: [...row], originalRow: row })} className="h-8 rounded-lg border-[#cde9e4] px-2.5 text-xs text-[#087d70]">{t.edit}</Button>
                    <Button type="button" variant="link" onClick={() => archive(row)} className="h-auto p-0 text-xs font-bold text-rose-600">{lang === "ar" ? "أرشفة" : "Archive"}</Button>
                  </div>
                </TableCell>
              </TableRow>
            ))}
            {!paged.items.length && <EmptyRow colSpan={config.headers.length + 1} message={t.noResults} />}
          </TableBody>
        </Table>
      </section>

      {dialog && (
        <div className="fixed inset-0 z-[60] grid place-items-center bg-[#07172e]/50 p-4" onMouseDown={(event) => { if (event.target === event.currentTarget) setDialog(null); }}>
          <section role="dialog" aria-modal="true" className="max-h-[92vh] w-full max-w-3xl overflow-y-auto rounded-2xl bg-white p-5 shadow-2xl sm:p-6">
            <header className="flex items-start justify-between gap-3 border-b border-slate-100 pb-4">
              <div><p className="text-xs font-bold text-[#087d70]">{isReference ? dialog.row[0] : sectionTitle}</p><h2 className="mt-1 text-lg font-extrabold">{dialog.mode === "details" ? t.details : dialog.mode === "add" ? (lang === "ar" ? "إضافة سجل" : "Add record") : (lang === "ar" ? "تعديل السجل" : "Edit record")}</h2></div>
              <Button type="button" variant="ghost" size="icon" aria-label={t.close} onClick={() => setDialog(null)}><X size={18} /></Button>
            </header>
            {dialog.mode === "details" ? (
              <dl className="mt-5 grid gap-3 sm:grid-cols-2">
                {config.headers.map((header, index) => (
                  <div key={header} className="rounded-xl bg-[#f6fffd] p-3">
                    <dt className="text-xs text-slate-500">{headerLabel(header)}</dt>
                    <dd className="mt-1 break-words text-sm font-bold">
                      {isReference && index === 0
                        ? dialog.row[index]
                        : recordLabel(dialog.row[index] ?? "", lang)}
                    </dd>
                  </div>
                ))}
              </dl>
            ) : (
              <form onSubmit={save} className="mt-5">
                <div className="grid gap-3 sm:grid-cols-2">
                  {config.headers.map((header, index) => {
                    if (isReference && index === 0) {
                      return (
                        <Field key={header} label={headerLabel(header)} className="grid gap-1.5 text-xs font-bold text-slate-600">
                          <input readOnly value={dialog.row[index] ?? ""} className="min-h-11 rounded-xl bg-slate-100 px-3 text-sm text-slate-500" />
                        </Field>
                      );
                    }
                    const field = fields[index - fieldOffset];
                    if (!field) return null;
                    return (
                      <Field key={header} label={headerLabel(header)} className="grid gap-1.5 text-xs font-bold text-slate-600">
                        {renderRecordField(field, index, dialog.row, false)}
                      </Field>
                    );
                  })}
                </div>
                <footer className="mt-5 flex justify-end gap-2 border-t border-slate-100 pt-4">
                  <Button type="button" variant="outline" onClick={() => setDialog(null)}>{t.cancel}</Button>
                  <Button type="submit" className="bg-[#087d70] text-white hover:bg-[#06685f]">{t.save}</Button>
                </footer>
              </form>
            )}
            {dialog.mode === "details" && (
              <footer className="mt-5 flex justify-end gap-2 border-t border-slate-100 pt-4">
                <Button type="button" variant="outline" onClick={() => setDialog(null)}>{t.close}</Button>
                <Button type="button" onClick={() => setDialog({ mode: "edit", row: [...dialog.row], originalRow: dialog.row })} className="bg-[#087d70] text-white hover:bg-[#06685f]">{t.edit}</Button>
              </footer>
            )}
          </section>
        </div>
      )}
    </>
  );
}
