export type B2bCurrencyCode = "EGP" | "SAR" | "AED";
export type B2bRegionCode = "EGY" | "KSA" | "UAE";

export interface B2bOrgPolicyConfig {
  unusedAllowanceRollover: boolean;
  allowScheduleEditMinutesBeforePickup: number;
  requireManagerPoApproval: boolean;
  allowAirportOverrideForLeadership: boolean;
}

export interface B2bOrgSummary {
  id: string;
  slug: string;
  name: string;
  nameAr: string;
  regionCode: B2bRegionCode;
  cityCode: string;
  currencyCode: B2bCurrencyCode;
  policyConfig: B2bOrgPolicyConfig;
}

export interface B2bDepartmentDto {
  id: string;
  name: string;
  nameAr: string;
  employeeCount: number;
}

export interface B2bPackageDto {
  id: string;
  name: string;
  nameAr: string;
  monthlyBudget: number;
  monthlyKmLimit: number;
  dailyTripLimit: number | null;
  allowedVehicleKeys: string[];
  allowScheduled: boolean;
  allowAirport: boolean;
  active: boolean;
}

export interface B2bOrgWalletSummaryDto {
  id: string;
  organizationId: string;
  currencyCode: B2bCurrencyCode;
  status: "active" | "frozen";
  balance: number;
  reserved: number;
  available: number;
  totalCredited: number;
  totalDebited: number;
}

export interface B2bOrgWalletTxDto {
  id: string;
  organizationId: string;
  currencyCode: B2bCurrencyCode;
  type: string;
  amount: number;
  balanceAfter: number;
  reservedAfter: number;
  referenceType: string | null;
  referenceId: string | null;
  idempotencyKey: string;
  description: string;
  actorUserId: string | null;
  createdAt: string;
}

export interface B2bPurchaseOrderDto {
  id: string;
  organizationId: string;
  poNumber: string;
  currencyCode: B2bCurrencyCode;
  amount: number;
  title: string;
  description: string;
  billingReference: string | null;
  status:
    | "draft"
    | "pending_approval"
    | "approved"
    | "rejected"
    | "funded"
    | "cancelled";
  requestedByUserId: string | null;
  approvedByUserId: string | null;
  approvedAt: string | null;
  fundedByUserId: string | null;
  fundedAt: string | null;
  walletTransactionId: string | null;
  createdAt: string;
}

export interface B2bOrgMemberDto {
  id: string;
  userId: string;
  name: string;
  email: string | null;
  phone: string;
  role: string;
  status: "active" | "invited" | "suspended";
  createdAt: string;
}

export interface B2bComplaintDto {
  id: string;
  ticketNumber: string;
  kind: "trip_report" | "ride_incident";
  tripNumber: number | null;
  subject: string;
  employeeName: string;
  status: string;
  createdAt: string;
}

export interface B2bAuditLogDto {
  id: string;
  action: string;
  entityType: string;
  entityId: string | null;
  actorUserId: string | null;
  actorRole: string | null;
  reason: string | null;
  createdAt: string;
}

export interface B2bActorCapabilities {
  role: string;
  isPlatformOverride: boolean;
  canManageEmployees: boolean;
  canManagePackages: boolean;
  canManageSettings: boolean;
  canManageMembers: boolean;
  canCreatePo: boolean;
  canApprovePo: boolean;
  canFundPo: boolean;
  canExportReports: boolean;
  canReadAudit: boolean;
}

export interface B2bLivePortalPayload {
  organization: B2bOrgSummary;
  capabilities: B2bActorCapabilities;
  wallet: B2bOrgWalletSummaryDto | null;
  walletTransactions: B2bOrgWalletTxDto[];
  purchaseOrders: B2bPurchaseOrderDto[];
  members: B2bOrgMemberDto[];
  packages: B2bPackageDto[];
  departments: B2bDepartmentDto[];
  complaints: B2bComplaintDto[];
  auditLogs: B2bAuditLogDto[];
}

export interface B2bProviderSummary {
  id: string;
  slug: string;
  name: string;
  nameAr: string;
  regionCode: B2bRegionCode;
  cityCode: string;
  currencyCode: B2bCurrencyCode;
}

export interface B2bProviderCapabilities {
  role: string;
  isPlatformOverride: boolean;
  canManageFleet: boolean;
  canManageDrivers: boolean;
  canManageShifts: boolean;
  canManageContracts: boolean;
  canRequestPayout: boolean;
  canReviewPayout: boolean;
  canManageMembers: boolean;
  canExportReports: boolean;
  canReadAudit: boolean;
}

export interface B2bFleetVehicleDto {
  dbId: string;
  id: string;
  plate: string;
  category: "Sedan" | "SUV" | "Van" | "Shared";
  vehicleTypeKey: string;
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
}

export interface B2bFleetDriverDto {
  dbId: string;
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
  compliant: boolean;
}

export interface B2bProviderShiftDto {
  id: string;
  name: string;
  nameAr: string;
  startTime: string;
  endTime: string;
  coverageZone: string;
  targetDrivers: number;
  assignedDriversCount: number;
  status: "planned" | "live" | "completed" | "cancelled";
}

export interface B2bProviderContractDto {
  id: string;
  contractNumber: string;
  currencyCode: B2bCurrencyCode;
  status: "draft" | "active" | "renewal" | "expired" | "terminated";
  startDate: string;
  endDate: string;
  contractValue: number;
  commissionBps: number;
  commissionPct: number;
  perKmRate: number;
  baseFare: number;
  slaOnTimeTargetPct: number;
}

export interface B2bProviderWalletSummaryDto {
  id: string;
  providerId: string;
  currencyCode: B2bCurrencyCode;
  status: "active" | "frozen";
  balance: number;
  pendingPayout: number;
  withdrawable: number;
  totalEarned: number;
  totalSettled: number;
  totalPenalties: number;
}

export interface B2bProviderWalletTxDto {
  id: string;
  providerId: string;
  currencyCode: B2bCurrencyCode;
  type: string;
  amount: number;
  balanceAfter: number;
  pendingPayoutAfter: number;
  referenceType: string | null;
  referenceId: string | null;
  idempotencyKey: string;
  description: string;
  createdAt: string;
}

export interface B2bProviderPayoutDto {
  id: string;
  providerId: string;
  payoutNumber: string;
  currencyCode: B2bCurrencyCode;
  amount: number;
  status: "pending" | "approved" | "paid" | "rejected" | "cancelled";
  bankReference: string | null;
  note: string;
  requestedByUserId: string | null;
  reviewedByUserId: string | null;
  reviewedAt: string | null;
  settledAt: string | null;
  rejectionReason: string | null;
  createdAt: string;
}

export interface B2bProviderMemberDto {
  id: string;
  userId: string;
  name: string;
  email: string | null;
  phone: string;
  role: string;
  status: "active" | "invited" | "suspended";
  createdAt: string;
}

export interface B2bProviderLivePortalPayload {
  provider: B2bProviderSummary;
  capabilities: B2bProviderCapabilities;
  vehicles: B2bFleetVehicleDto[];
  drivers: B2bFleetDriverDto[];
  shifts: B2bProviderShiftDto[];
  contracts: B2bProviderContractDto[];
  wallet: B2bProviderWalletSummaryDto | null;
  walletTransactions: B2bProviderWalletTxDto[];
  payoutRequests: B2bProviderPayoutDto[];
  members: B2bProviderMemberDto[];
  auditLogs: B2bAuditLogDto[];
}

export function formatB2bMoney(
  value: number,
  lang: "ar" | "en",
  currencyCode: B2bCurrencyCode = "EGP",
): string {
  const safe = Number.isFinite(value) ? value : 0;
  if (currencyCode === "SAR") {
    return lang === "ar"
      ? `${safe.toLocaleString("ar-SA")} ر.س`
      : `SAR ${safe.toLocaleString("en-US")}`;
  }
  if (currencyCode === "AED") {
    return lang === "ar"
      ? `${safe.toLocaleString("ar-AE")} د.إ`
      : `AED ${safe.toLocaleString("en-US")}`;
  }
  return lang === "ar"
    ? `${safe.toLocaleString("ar-EG")} ج.م`
    : `EGP ${safe.toLocaleString("en-US")}`;
}
