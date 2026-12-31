export type PortalRole = "ADMIN" | "EMPLOYEE";
export type StaffStatus = "ACTIVE" | "SUSPENDED";
export type AttendanceSource = "MANUAL" | "GPS" | "ADMIN_OVERRIDE";
export type AttendanceStatus = "ACTIVE" | "COMPLETED" | "APPROVED" | "REJECTED";
export type SalaryType = "MONTHLY" | "DAILY" | "HOURLY";
export type WalletTxType =
  | "SALARY_PAYOUT"
  | "ADVANCE_SALARY"
  | "FINE_CUT"
  | "BONUS"
  | "OVERTIME"
  | "ADJUSTMENT";
export type PaymentMethod = "CASH" | "BKASH" | "NAGAD" | "BANK" | "DEDUCTION";
export type PaymentStatus = "COMPLETED" | "PARTIAL" | "PENDING";
export type RequestType =
  | "CLOSE_SHOP"
  | "LEAVE"
  | "OUTSIDE_WORK"
  | "TIME_CORRECTION"
  | "SHIFT_CHANGE"
  | "LATE_NOTICE"
  | "EARLY_LEAVE"
  | "ADVANCE_SALARY"
  | "PAYMENT_REQUEST"
  | "OTHER";
export type RequestStatus = "PENDING" | "APPROVED" | "REJECTED";
export type NoticeCategory = "MOTIVATION" | "URGENT" | "SHIFT" | "FINE_NOTICE" | "PAYOUT" | "SOS";

export interface ShiftTemplate {
  id: string;
  name: string;
  startTime: string; // HH:mm
  endTime: string; // HH:mm (if < startTime, supports overnight midnight crossing)
  breakMinutes: number;
  lateGraceMinutes: number;
  earlyLeaveGraceMinutes: number;
  overtimeAfterMinutes: number;
  weeklyHolidays: number[]; // 0=Sun..6=Sat (5=Fri)
}

export interface ShopOpenCloseEvent {
  id: string;
  action: "OPENED" | "CLOSED";
  timestamp: number;
  actorId: string;
  actorName: string;
  actorRole: PortalRole;
  approvedByName?: string;
  note?: string;
}

export interface ShopAuditEntry {
  id: string;
  action: string;
  actorId: string;
  actorName: string;
  actorRole: PortalRole;
  targetName?: string;
  detail: string;
  timestamp: number;
}

export interface ShopProfile {
  id: string;
  shopCode: string;
  name: string;
  address: string;
  phone: string;
  email: string;
  latitude: number | null;
  longitude: number | null;
  geofenceRadius: number;
  preferredStart: string;
  preferredEnd: string;
  dailyTargetHours: number;
  breakMinutes: number;
  lateGraceMinutes: number;
  earlyLeaveGraceMinutes: number;
  weeklyHolidays: number[];
  overtimeMultiplier: number;
  shifts: ShiftTemplate[];
  isOpen: boolean;
  lastOpenedAt: number | null;
  lastOpenedByName: string | null;
  lastClosedAt: number | null;
  lastClosedByName: string | null;
  lockEmployeeManualCheckIn: boolean;
  autoGeofenceEnabled: boolean;
  motivationalMessage: string;
  ownerId: string;
  createdAt: number;
  updatedAt: number;
}

export interface TeamMember {
  id: string;
  shopId: string;
  employeeCode: string; // e.g. EMP-101
  userId: string;
  role: PortalRole;
  status: StaffStatus;
  name: string;
  position: string;
  phone: string;
  joiningDate: string; // YYYY-MM-DD
  responsibilities: string;
  salaryType: SalaryType;
  hourlyRateBdt: number;
  dailySalaryBdt: number;
  monthlySalaryBdt: number;
  shiftId?: string;
  shiftName: string;
  shiftStart: string;
  shiftEnd: string;
  workingHours: number;
  breakMinutes: number;
  weeklyHoliday: number; // 0=Sun..6=Sat
  canManualCheckIn: boolean;
  canCloseShop: boolean;
  isCheckedIn: boolean;
  lastCheckInMs: number | null;
  faceDescriptor?: number[] | null;
  faceEnrolledAt?: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface TeamAttendanceLog {
  id: string;
  shopId: string;
  employeeId: string;
  employeeName: string;
  checkInMs: number;
  checkOutMs: number | null;
  source: AttendanceSource;
  checkOutSource?: AttendanceSource;
  status: AttendanceStatus;
  breakMinutes: number;
  activeBreakType?: "LUNCH" | "PRAYER" | null;
  activeBreakStartMs?: number | null;
  breakTakenCount?: number;
  lateMinutes: number;
  earlyLeaveMinutes: number;
  overtimeMinutes: number;
  geofenceVerified?: boolean;
  distanceMeters?: number;
  outsideReason?: string;
  notes?: string;
  adminNote?: string;
  lastVerifiedGpsMs?: number;
  lastFaceVerifiedMs?: number;
  integrityFlags?: string[];
  createdAt: number;
  updatedAt: number;
}

export interface WalletTransaction {
  id: string;
  txCode: string;
  shopId: string;
  employeeId: string;
  employeeName: string;
  type: WalletTxType;
  amountBdt: number;
  method: PaymentMethod;
  paymentStatus: PaymentStatus;
  reasonCategory: string;
  note: string;
  actorId: string;
  actorName: string;
  createdAt: number;
}

export interface RequestHistoryEntry {
  action: "SUBMITTED" | "APPROVED" | "REJECTED";
  actorName: string;
  timestamp: number;
  note?: string;
}

export interface TeamStaffRequest {
  id: string;
  requestCode: string;
  shopId: string;
  employeeId: string;
  employeeName: string;
  type: RequestType;
  title: string;
  reason: string;
  requestedMinutes?: number;
  requestedAmountBdt?: number;
  status: RequestStatus;
  adminReply?: string;
  reviewedByName?: string;
  history: RequestHistoryEntry[];
  createdAt: number;
  updatedAt: number;
}

export interface ShopNotice {
  id: string;
  shopId: string;
  targetEmployeeId: string; // "ALL" | "ADMINS" | employeeId
  senderId: string;
  senderName: string;
  senderRole: PortalRole;
  category: NoticeCategory;
  title: string;
  body: string;
  createdAt: number;
}

export interface DailyAttendanceDaySummary {
  dateStr: string;
  workedMinutes: number;
  lateMinutes: number;
  overtimeMinutes: number;
  status: "PRESENT" | "LATE" | "HOLIDAY" | "ABSENT";
}

export interface EmployeeWalletStats {
  employeeId: string;
  todayMinutes: number;
  weekMinutes: number;
  monthMinutes: number;
  totalMinutes: number;
  todayOvertimeMinutes: number;
  monthOvertimeMinutes: number;
  totalOvertimeMinutes: number;
  todayLateMinutes: number;
  monthLateMinutes: number;
  earlyLeaveCount: number;
  presentDaysThisMonth: number;
  absentDaysThisMonth: number;
  todayEarningsBdt: number;
  monthEarningsBdt: number;
  earnedWagesBdt: number;
  bonusBdt: number;
  finesBdt: number;
  advanceSalaryBdt: number;
  paidSalaryBdt: number;
  unpaidSalaryBdt: number;
  netWalletBalanceBdt: number;
  sessionCount: number;
  last7Days: DailyAttendanceDaySummary[];
}

export interface DailyChartPoint {
  dateStr: string;
  presentCount: number;
  absentCount: number;
  lateCount: number;
  workedHours: number;
  overtimeHours: number;
}

export interface WorkspaceSnapshot {
  shop: ShopProfile;
  currentUser: TeamMember;
  employees: TeamMember[]; // For Employee role, contains only [currentUser]
  attendanceLogs: TeamAttendanceLog[];
  walletTransactions: WalletTransaction[];
  requests: TeamStaffRequest[];
  notices: ShopNotice[];
  shopEvents: ShopOpenCloseEvent[];
  auditLogs: ShopAuditEntry[];
  statsByEmployee: Record<string, EmployeeWalletStats>;
  dailyChart: DailyChartPoint[];
}
