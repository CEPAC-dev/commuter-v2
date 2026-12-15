export type B2BRole = "corporate" | "operations";
export type B2BLang = "ar" | "en";

export type Employee = {
  id: string; name: string; nameAr: string; department: string; departmentAr: string;
  phone: string; budget: number; spent: number; eligible: boolean; category: string;
  dailyTripLimit?: number; eligibilityStartDate?: string; reserved?: number;
  allowedCategories?: string[]; allowScheduledBookings?: boolean; allowAirportTrips?: boolean;
};

export type TripPoint = { lat: number; lng: number };

export type Trip = {
  id: string; employee: string; employeeAr: string; driver: string; vehicle: string;
  pickup: string; pickupAr: string; dropoff: string; dropoffAr: string; status: "completed" | "ongoing" | "scheduled" | "delayed" | "cancelled";
  fare: number; time: string; distance: string; pickupCoordinates?: TripPoint; dropoffCoordinates?: TripPoint;
};

export const employees: Employee[] = [
  { id: "EMP-1042", name: "Faisal Al-Harbi", nameAr: "فيصل الحربي", department: "Digital Services", departmentAr: "الخدمات الرقمية", phone: "+966 50 421 8831", budget: 1800, spent: 1135, eligible: true, category: "Premium", dailyTripLimit: 5, eligibilityStartDate: "2025-01-15", reserved: 180, allowedCategories: ["Standard", "Premium"], allowScheduledBookings: true, allowAirportTrips: true },
  { id: "EMP-1048", name: "Noura Al-Qahtani", nameAr: "نورة القحطاني", department: "Human Capital", departmentAr: "رأس المال البشري", phone: "+966 55 809 4420", budget: 1600, spent: 680, eligible: true, category: "Standard", dailyTripLimit: 4, eligibilityStartDate: "2025-03-01", reserved: 240, allowedCategories: ["Standard", "Shared"], allowScheduledBookings: true, allowAirportTrips: false },
  { id: "EMP-1057", name: "Omar Al-Dosari", nameAr: "عمر الدوسري", department: "Finance", departmentAr: "المالية", phone: "+966 54 728 1690", budget: 1400, spent: 1420, eligible: false, category: "Standard", dailyTripLimit: 3, eligibilityStartDate: "2024-11-20", reserved: 0, allowedCategories: ["Standard"], allowScheduledBookings: false, allowAirportTrips: false },
  { id: "EMP-1061", name: "Sara Al-Mutairi", nameAr: "سارة المطيري", department: "Legal Affairs", departmentAr: "الشؤون القانونية", phone: "+966 56 301 4528", budget: 1800, spent: 905, eligible: true, category: "Premium", dailyTripLimit: 4, eligibilityStartDate: "2025-02-10", reserved: 150, allowedCategories: ["Standard", "Premium"], allowScheduledBookings: true, allowAirportTrips: true },
  { id: "EMP-1073", name: "Khalid Al-Otaibi", nameAr: "خالد العتيبي", department: "Operations", departmentAr: "التشغيل", phone: "+966 53 554 2884", budget: 1500, spent: 790, eligible: true, category: "Shared", dailyTripLimit: 6, eligibilityStartDate: "2025-05-05", reserved: 120, allowedCategories: ["Shared"], allowScheduledBookings: true, allowAirportTrips: false },
];

export const trips: Trip[] = [
  { id: "TRP-58291", employee: "Faisal Al-Harbi", employeeAr: "فيصل الحربي", driver: "Mohammed Al-Zahrani", vehicle: "Toyota Camry · RYD 4821", pickup: "KAFD Metro Station", pickupAr: "محطة مترو كافد", dropoff: "Al Olaya", dropoffAr: "العليا", status: "ongoing", fare: 42.5, time: "08:20", distance: "11.8 km", pickupCoordinates: { lat: 24.7673, lng: 46.6437 }, dropoffCoordinates: { lat: 24.7116, lng: 46.6743 } },
  { id: "TRP-58290", employee: "Noura Al-Qahtani", employeeAr: "نورة القحطاني", driver: "Ahmed Al-Ghamdi", vehicle: "Hyundai Staria · RYD 9284", pickup: "Al Sulaymaniyah", pickupAr: "السليمانية", dropoff: "King Khalid Airport", dropoffAr: "مطار الملك خالد", status: "scheduled", fare: 86, time: "09:00", distance: "27.1 km", pickupCoordinates: { lat: 24.7009, lng: 46.6933 }, dropoffCoordinates: { lat: 24.9578, lng: 46.6989 } },
  { id: "TRP-58286", employee: "Sara Al-Mutairi", employeeAr: "سارة المطيري", driver: "Yousef Al-Anazi", vehicle: "Toyota Camry · RYD 1704", pickup: "Al Malqa", pickupAr: "الملقا", dropoff: "Al Nakheel", dropoffAr: "النخيل", status: "completed", fare: 38, time: "07:35", distance: "9.4 km", pickupCoordinates: { lat: 24.8072, lng: 46.6125 }, dropoffCoordinates: { lat: 24.7557, lng: 46.6278 } },
  { id: "TRP-58277", employee: "Khalid Al-Otaibi", employeeAr: "خالد العتيبي", driver: "Sultan Al-Mutairi", vehicle: "Hyundai H1 · RYD 6619", pickup: "Al Narjis", pickupAr: "النرجس", dropoff: "Al Rawdah", dropoffAr: "الروضة", status: "delayed", fare: 59, time: "07:10", distance: "18.6 km", pickupCoordinates: { lat: 24.871, lng: 46.65 }, dropoffCoordinates: { lat: 24.7184, lng: 46.7578 } },
  { id: "TRP-58270", employee: "Omar Al-Dosari", employeeAr: "عمر الدوسري", driver: "—", vehicle: "—", pickup: "Al Malaz", pickupAr: "الملز", dropoff: "Al Sahafah", dropoffAr: "الصحافة", status: "cancelled", fare: 0, time: "06:55", distance: "—", pickupCoordinates: { lat: 24.6735, lng: 46.7388 }, dropoffCoordinates: { lat: 24.7994, lng: 46.6429 } },
];

export function getTripPoints(trip: Trip): {
  pickup: TripPoint;
  dropoff: TripPoint;
} {
  const seededTrip = trips.find((candidate) => candidate.id === trip.id);
  const center = { lat: 24.7136, lng: 46.6753 };
  return {
    pickup: trip.pickupCoordinates ?? seededTrip?.pickupCoordinates ?? center,
    dropoff: trip.dropoffCoordinates ?? seededTrip?.dropoffCoordinates ?? center,
  };
}

export const vehicles = [
  ["RYD 4821", "Toyota Camry", "Sedan", "Available", "Mohammed Al-Zahrani"],
  ["RYD 9284", "Hyundai Staria", "Van", "On trip", "Ahmed Al-Ghamdi"],
  ["RYD 1704", "Toyota Camry", "Sedan", "Available", "Yousef Al-Anazi"],
  ["RYD 6619", "Hyundai H1", "Shared", "Maintenance", "Sultan Al-Mutairi"],
  ["RYD 3318", "GMC Yukon", "Premium", "Available", "Hassan Al-Harbi"],
];

export const drivers = [
  ["Mohammed Al-Zahrani", "+966 55 402 1138", "RYD 4821", "Online", "4.9"],
  ["Ahmed Al-Ghamdi", "+966 50 781 6612", "RYD 9284", "On trip", "4.8"],
  ["Yousef Al-Anazi", "+966 54 972 1844", "RYD 1704", "Online", "4.9"],
  ["Sultan Al-Mutairi", "+966 56 440 2318", "RYD 6619", "Offline", "4.7"],
];

export type FleetVehicle = {
  id: string;
  plate: string;
  category: "Sedan" | "SUV" | "Van" | "Shared";
  manufacturer: string;
  model: string;
  color: string;
  year: number;
  capacity: number;
  fuel: "Petrol" | "Hybrid" | "Electric" | "Diesel";
  transmission: "Automatic" | "Manual";
  status: "Available" | "On trip" | "Maintenance" | "Inactive";
  driverId: string;
  registrationExpiry: string;
  insuranceExpiry: string;
};

export type FleetDriver = {
  id: string;
  name: string;
  phone: string;
  email: string;
  licenseNumber: string;
  licenseExpiry: string;
  status: "Online" | "On trip" | "Offline";
  shift: "Morning core" | "Midday flex" | "Evening core";
  rating: number;
  completedTrips: number;
};

export type CoverageItem = {
  id: string;
  name: string;
  kind: "Meeting point" | "Coverage zone";
  dailyDemand: number;
  serviceStart: string;
  serviceEnd: string;
  status: "Active" | "Review" | "Inactive";
  coordinates: { lat: number; lng: number }[];
};

export const fleetDrivers: FleetDriver[] = [
  { id: "DRV-201", name: "Mohammed Al-Zahrani", phone: "+966 55 402 1138", email: "m.zahrani@example.com", licenseNumber: "DL-90128", licenseExpiry: "2027-08-31", status: "On trip", shift: "Morning core", rating: 4.9, completedTrips: 486 },
  { id: "DRV-202", name: "Ahmed Al-Ghamdi", phone: "+966 50 781 6612", email: "a.ghamdi@example.com", licenseNumber: "DL-77412", licenseExpiry: "2027-04-15", status: "Online", shift: "Midday flex", rating: 4.8, completedTrips: 392 },
  { id: "DRV-203", name: "Yousef Al-Anazi", phone: "+966 54 972 1844", email: "y.anazi@example.com", licenseNumber: "DL-66290", licenseExpiry: "2028-01-22", status: "Online", shift: "Evening core", rating: 4.9, completedTrips: 527 },
  { id: "DRV-204", name: "Sultan Al-Mutairi", phone: "+966 56 440 2318", email: "s.mutairi@example.com", licenseNumber: "DL-55218", licenseExpiry: "2026-12-30", status: "Offline", shift: "Morning core", rating: 4.7, completedTrips: 318 },
  { id: "DRV-205", name: "Hassan Al-Harbi", phone: "+966 55 310 2840", email: "h.harbi@example.com", licenseNumber: "DL-44701", licenseExpiry: "2027-10-10", status: "Online", shift: "Midday flex", rating: 4.8, completedTrips: 441 },
];

export const fleetVehicles: FleetVehicle[] = [
  { id: "VEH-301", plate: "RYD 4821", category: "Sedan", manufacturer: "Toyota", model: "Camry", color: "Pearl white", year: 2024, capacity: 4, fuel: "Hybrid", transmission: "Automatic", status: "On trip", driverId: "DRV-201", registrationExpiry: "2027-03-31", insuranceExpiry: "2027-02-15" },
  { id: "VEH-302", plate: "RYD 9284", category: "Van", manufacturer: "Hyundai", model: "Staria", color: "Silver", year: 2023, capacity: 7, fuel: "Petrol", transmission: "Automatic", status: "Available", driverId: "DRV-202", registrationExpiry: "2027-06-30", insuranceExpiry: "2027-05-01" },
  { id: "VEH-303", plate: "RYD 1704", category: "Sedan", manufacturer: "Toyota", model: "Camry", color: "Black", year: 2022, capacity: 4, fuel: "Petrol", transmission: "Automatic", status: "Available", driverId: "DRV-203", registrationExpiry: "2026-12-31", insuranceExpiry: "2027-01-30" },
  { id: "VEH-304", plate: "RYD 6619", category: "Shared", manufacturer: "Hyundai", model: "H1", color: "White", year: 2021, capacity: 10, fuel: "Diesel", transmission: "Automatic", status: "Maintenance", driverId: "DRV-204", registrationExpiry: "2027-07-31", insuranceExpiry: "2027-04-30" },
  { id: "VEH-305", plate: "RYD 3318", category: "SUV", manufacturer: "GMC", model: "Yukon", color: "Navy", year: 2025, capacity: 7, fuel: "Petrol", transmission: "Automatic", status: "Available", driverId: "DRV-205", registrationExpiry: "2028-02-28", insuranceExpiry: "2028-02-01" },
];

export const coverageItems: CoverageItem[] = [
  { id: "COV-101", name: "KAFD Metro Station", kind: "Meeting point", dailyDemand: 86, serviceStart: "05:30", serviceEnd: "23:30", status: "Active", coordinates: [{ lat: 24.7673, lng: 46.6437 }] },
  { id: "COV-102", name: "Al Olaya business district", kind: "Coverage zone", dailyDemand: 142, serviceStart: "00:00", serviceEnd: "23:59", status: "Active", coordinates: [{ lat: 24.75, lng: 46.65 }, { lat: 24.735, lng: 46.69 }, { lat: 24.695, lng: 46.69 }, { lat: 24.69, lng: 46.655 }, { lat: 24.72, lng: 46.635 }] },
  { id: "COV-103", name: "King Khalid Airport T5", kind: "Meeting point", dailyDemand: 38, serviceStart: "06:00", serviceEnd: "22:00", status: "Review", coordinates: [{ lat: 24.9578, lng: 46.6989 }] },
  { id: "COV-104", name: "Al Malqa service zone", kind: "Coverage zone", dailyDemand: 74, serviceStart: "06:00", serviceEnd: "23:00", status: "Active", coordinates: [{ lat: 24.83, lng: 46.59 }, { lat: 24.85, lng: 46.64 }, { lat: 24.81, lng: 46.66 }, { lat: 24.79, lng: 46.62 }] },
];

export const moduleTables: Record<string, { headers: string[]; rows: string[][] }> = {
  wallet: { headers: ["Reference", "Transaction", "Amount", "State"], rows: [["TXN-9938", "Authority allocation · June", "+ SAR 350,000", "Approved"], ["TXN-9927", "Completed trip claim", "- SAR 28,460", "Paid"], ["TXN-9912", "Reserved scheduled trips", "- SAR 8,920", "Reserved"]] },
  purchaseOrders: { headers: ["Purchase order", "Provider", "Value", "Approval"], rows: [["PO-2026-048", "Riyadh Mobility Services", "SAR 125,000", "Pending"], ["PO-2026-042", "Executive Transport Co.", "SAR 84,500", "Approved"], ["PO-2026-037", "Airport Transfer Network", "SAR 46,200", "Completed"]] },
  reports: { headers: ["Report", "Coverage", "Generated", "Format"], rows: [["Monthly mobility", "May 2026", "Today, 08:30", "XLSX"], ["Department spend", "Q2 2026", "12 Jun 2026", "PDF"], ["Service quality", "May 2026", "01 Jun 2026", "XLSX"]] },
  complaints: { headers: ["Ticket", "Subject", "Owner", "Resolution"], rows: [["CMP-218", "Late pickup · Al Olaya", "Noura Al-Qahtani", "In review"], ["CMP-214", "Driver conduct", "Sara Al-Mutairi", "Resolved"], ["CMP-207", "Route deviation", "Faisal Al-Harbi", "Closed"]] },
  permissions: { headers: ["User", "Role", "Last access", "Access"], rows: [["Fahad Al-Rashid", "Authority administrator", "Today, 08:16", "Active"], ["Noura Al-Qahtani", "Finance approver", "Yesterday, 15:42", "Active"], ["Omar Al-Dosari", "Department manager", "09 Jun, 10:15", "Suspended"]] },
  settings: { headers: ["Policy", "Scope", "Last updated", "State"], rows: [["Monthly employee cap", "All departments", "Today", "Active"], ["Airport travel exception", "Leadership", "08 Jun 2026", "Active"], ["Shared route policy", "Digital Services", "30 May 2026", "Draft"]] },
  fleet: { headers: ["Registration", "Vehicle", "Capacity", "Availability", "Assigned driver"], rows: [["RYD 4821", "Toyota Camry", "4 seats", "Available", "Mohammed Al-Zahrani"], ["RYD 9284", "Hyundai Staria", "7 seats", "On trip", "Ahmed Al-Ghamdi"], ["RYD 6619", "Hyundai H1", "10 seats", "Maintenance", "Sultan Al-Mutairi"]] },
  drivers: { headers: ["Driver", "Mobile", "Vehicle", "Shift", "Rating"], rows: [["Mohammed Al-Zahrani", "+966 55 402 1138", "RYD 4821", "Online", "4.9"], ["Ahmed Al-Ghamdi", "+966 50 781 6612", "RYD 9284", "On trip", "4.8"], ["Yousef Al-Anazi", "+966 54 972 1844", "RYD 1704", "Online", "4.9"]] },
  shifts: { headers: ["Shift", "Window", "Drivers", "Coverage", "State"], rows: [["Morning core", "06:00–14:00", "18 drivers", "North Riyadh", "Live"], ["Midday flex", "10:00–18:00", "12 drivers", "Central Riyadh", "Planned"], ["Evening core", "14:00–22:00", "16 drivers", "All zones", "Planned"]] },
  contracts: { headers: ["Contract", "Provider", "Term", "Value", "State"], rows: [["CTR-2026-11", "Riyadh Mobility Services", "Jan–Dec 2026", "SAR 1.2M", "Active"], ["CTR-2026-08", "Executive Transport Co.", "Apr–Sep 2026", "SAR 480K", "Active"], ["CTR-2026-05", "Airport Transfer Network", "Jul–Dec 2026", "SAR 320K", "Renewal"]] },
  pricing: { headers: ["Tariff", "Vehicle category", "Per km", "Base fare", "State"], rows: [["Standard business", "Sedan", "SAR 3.60", "SAR 12", "Active"], ["Shared route", "Van", "SAR 2.20", "SAR 8", "Active"], ["Executive", "Premium SUV", "SAR 6.50", "SAR 28", "Draft"]] },
  coverage: { headers: ["Point / area", "Type", "Daily demand", "Service window", "State"], rows: [["KAFD Metro Station", "Meeting point", "86 requests", "05:30–23:30", "Active"], ["Al Olaya business district", "Coverage zone", "142 requests", "24 hours", "Active"], ["King Khalid Airport T5", "Meeting point", "38 requests", "06:00–22:00", "Review"]] },
  support: { headers: ["Ticket", "Passenger / trip", "Category", "Assigned to", "Resolution"], rows: [["SUP-662", "Noura Al-Qahtani · TRP-58290", "Pickup delay", "Huda Al-Qahtani", "Open"], ["SUP-658", "Faisal Al-Harbi · TRP-58261", "No-show review", "Mazen Al-Salem", "Investigating"], ["SUP-649", "Sara Al-Mutairi · TRP-58244", "Driver rating", "Huda Al-Qahtani", "Resolved"]] },
};

export const nav = {
  corporate: ["overview", "employees", "trips", "wallet", "purchaseOrders", "reports", "complaints", "permissions", "settings"],
  operations: ["overview", "live", "fleet", "drivers", "shifts", "trips", "bookings", "sharedTrips", "support", "contracts", "pricing", "coverage", "settings"],
} as const;
