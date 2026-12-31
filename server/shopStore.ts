import crypto from "crypto";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DATA_DIR = path.resolve(__dirname, "..", ".data");
const DB_FILE = path.join(DATA_DIR, "shop_master_db.json");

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
  startTime: string;
  endTime: string;
  breakMinutes: number;
  lateGraceMinutes: number;
  earlyLeaveGraceMinutes: number;
  overtimeAfterMinutes: number;
  weeklyHolidays: number[];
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

export interface StoredShop {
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

export interface StoredUser {
  id: string;
  shopId: string;
  employeeCode: string;
  userId: string; // normalized lowercase login ID
  passwordHash: string;
  role: PortalRole;
  status: StaffStatus;
  name: string;
  position: string;
  phone: string;
  joiningDate: string;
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
  weeklyHoliday: number;
  canManualCheckIn: boolean;
  canCloseShop: boolean;
  isCheckedIn: boolean;
  lastCheckInMs: number | null;
  faceDescriptor?: number[] | null;
  faceEnrolledAt?: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface StoredAttendanceLog {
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

export interface StoredWalletTx {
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

export interface StoredRequest {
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

export interface StoredNotice {
  id: string;
  shopId: string;
  targetEmployeeId: string;
  senderId: string;
  senderName: string;
  senderRole: PortalRole;
  category: NoticeCategory;
  title: string;
  body: string;
  createdAt: number;
}

export interface ShopDatabase {
  schemaVersion: number;
  shops: StoredShop[];
  users: StoredUser[];
  attendanceLogs: StoredAttendanceLog[];
  walletTransactions: StoredWalletTx[];
  requests: StoredRequest[];
  notices: StoredNotice[];
  shopEvents: ShopOpenCloseEvent[];
  auditLogs: ShopAuditEntry[];
}

export function defaultShifts(openTime = "09:00", closeTime = "21:00"): ShiftTemplate[] {
  return [
    {
      id: "shf_full",
      name: "Full Day",
      startTime: openTime,
      endTime: closeTime,
      breakMinutes: 60,
      lateGraceMinutes: 15,
      earlyLeaveGraceMinutes: 15,
      overtimeAfterMinutes: 600,
      weeklyHolidays: [5],
    },
    {
      id: "shf_morning",
      name: "Morning Shift",
      startTime: "08:00",
      endTime: "16:00",
      breakMinutes: 30,
      lateGraceMinutes: 10,
      earlyLeaveGraceMinutes: 10,
      overtimeAfterMinutes: 450,
      weeklyHolidays: [5],
    },
    {
      id: "shf_evening",
      name: "Evening Shift",
      startTime: "14:00",
      endTime: "22:00",
      breakMinutes: 30,
      lateGraceMinutes: 10,
      earlyLeaveGraceMinutes: 10,
      overtimeAfterMinutes: 450,
      weeklyHolidays: [5],
    },
    {
      id: "shf_night",
      name: "Night Shift",
      startTime: "22:00",
      endTime: "06:00",
      breakMinutes: 30,
      lateGraceMinutes: 15,
      earlyLeaveGraceMinutes: 15,
      overtimeAfterMinutes: 450,
      weeklyHolidays: [5],
    },
  ];
}

const RUNTIME_SESSION_SECRET = crypto.randomBytes(32).toString("hex");

function getSigningSecret(): string {
  return process.env.SESSION_SECRET?.trim() || RUNTIME_SESSION_SECRET;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${hash}`;
}

function verifyLsh1Password(password: string, storedHash: string): boolean {
  const parts = storedHash.split(":");
  if (parts.length !== 3 || parts[0] !== "lsh1") return false;
  const [, salt, original] = parts;
  if (!salt || !original) return false;
  let digest = crypto.createHash("sha256").update(`${salt}:${password}`).digest("hex");
  for (let i = 0; i < 600; i++) {
    digest = crypto.createHash("sha256").update(`${digest}:${salt}:${i}`).digest("hex");
  }
  const a = Buffer.from(digest, "hex");
  const b = Buffer.from(original, "hex");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function verifySinglePassword(password: string, storedHash: string): boolean {
  if (storedHash.startsWith("lsh1:")) {
    return verifyLsh1Password(password, storedHash);
  }
  const parts = storedHash.split(":");
  if (parts.length !== 2) return false;
  const [salt, originalHex] = parts;
  if (!salt || !originalHex) return false;
  try {
    const derived = crypto.scryptSync(password, salt, 64);
    const original = Buffer.from(originalHex, "hex");
    if (derived.length !== original.length) return false;
    return crypto.timingSafeEqual(derived, original);
  } catch {
    return false;
  }
}

export function verifyPassword(password: string, storedHash: string): boolean {
  if (verifySinglePassword(password, storedHash)) return true;
  const trimmed = password.trim();
  if (trimmed && trimmed !== password) {
    return verifySinglePassword(trimmed, storedHash);
  }
  return false;
}

export interface SessionTokenPayload {
  uid: string;
  shopId: string;
  role: PortalRole;
  exp: number;
}

export function createSessionToken(payload: Omit<SessionTokenPayload, "exp">): string {
  const full: SessionTokenPayload = {
    ...payload,
    exp: Date.now() + 7 * 24 * 60 * 60 * 1000,
  };
  const encoded = Buffer.from(JSON.stringify(full), "utf8").toString("base64url");
  const sig = crypto
    .createHmac("sha256", getSigningSecret())
    .update(encoded)
    .digest("base64url");
  return `${encoded}.${sig}`;
}

export function verifySessionToken(token: string): SessionTokenPayload | null {
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;
  const expectedSig = crypto
    .createHmac("sha256", getSigningSecret())
    .update(encoded)
    .digest("base64url");
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as SessionTokenPayload;
    if (!parsed.uid || !parsed.shopId || !parsed.role || parsed.exp < Date.now()) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function sanitizeUser(u: StoredUser) {
  const { passwordHash: _ignored, ...rest } = u;
  return rest;
}

export function sanitizeFaceDescriptor(raw: unknown): number[] | null {
  if (!Array.isArray(raw) || (raw.length !== 128 && raw.length !== 64)) return null;
  const out: number[] = [];
  for (let i = 0; i < raw.length; i++) {
    const v = Number(raw[i]);
    if (!Number.isFinite(v)) return null;
    out.push(Math.round(Math.max(-1, Math.min(1, v)) * 10000) / 10000);
  }
  return out;
}

export function makeId(prefix: string): string {
  return `${prefix}_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
}

export function clampStr(val: unknown, max: number): string {
  if (typeof val !== "string") return "";
  return val.trim().slice(0, max);
}

export function normalizeUserId(val: unknown): string {
  if (typeof val !== "string") return "";
  return val
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_.-]/g, "")
    .slice(0, 48);
}

/**
 * Safely migrate older v1/v2 database records forward without altering or losing existing data.
 */
function migrateDb(raw: Partial<ShopDatabase>): ShopDatabase {
  const shops = (Array.isArray(raw.shops) ? raw.shops : []).map((s) => ({
    ...s,
    phone: s.phone ?? "",
    email: s.email ?? "",
    breakMinutes: s.breakMinutes ?? 60,
    lateGraceMinutes: s.lateGraceMinutes ?? 15,
    earlyLeaveGraceMinutes: s.earlyLeaveGraceMinutes ?? 15,
    weeklyHolidays: Array.isArray(s.weeklyHolidays) ? s.weeklyHolidays : [5],
    overtimeMultiplier: s.overtimeMultiplier ?? 1.5,
    shifts: Array.isArray(s.shifts) && s.shifts.length > 0 ? s.shifts : defaultShifts(s.preferredStart, s.preferredEnd),
    lastOpenedAt: s.lastOpenedAt ?? s.createdAt ?? null,
    lastOpenedByName: s.lastOpenedByName ?? null,
    autoGeofenceEnabled: s.autoGeofenceEnabled ?? true,
  })) as StoredShop[];

  const users = (Array.isArray(raw.users) ? raw.users : []).map((u, idx) => ({
    ...u,
    employeeCode: u.employeeCode || (u.role === "ADMIN" ? "ADM-001" : `EMP-${String(101 + idx).padStart(3, "0")}`),
    joiningDate: u.joiningDate || getDhakaDateStr(u.createdAt || Date.now()),
    responsibilities: u.responsibilities ?? "",
    salaryType: u.salaryType || (u.monthlySalaryBdt > 0 ? "MONTHLY" : "HOURLY"),
    dailySalaryBdt: u.dailySalaryBdt ?? Math.round((u.monthlySalaryBdt || 0) / 26),
    breakMinutes: u.breakMinutes ?? 30,
    weeklyHoliday: typeof u.weeklyHoliday === "number" ? u.weeklyHoliday : 5,
  })) as StoredUser[];

  const attendanceLogs = (Array.isArray(raw.attendanceLogs) ? raw.attendanceLogs : []).map((l) => ({
    ...l,
    breakMinutes: l.breakMinutes ?? 0,
    lateMinutes: l.lateMinutes ?? 0,
    earlyLeaveMinutes: l.earlyLeaveMinutes ?? 0,
    overtimeMinutes: l.overtimeMinutes ?? 0,
  })) as StoredAttendanceLog[];

  const walletTransactions = (Array.isArray(raw.walletTransactions) ? raw.walletTransactions : []).map((t) => ({
    ...t,
    txCode: t.txCode || `TXN-${String(t.createdAt || Date.now()).slice(-6)}`,
    paymentStatus: t.paymentStatus || "COMPLETED",
  })) as StoredWalletTx[];

  const requests = (Array.isArray(raw.requests) ? raw.requests : []).map((r) => ({
    ...r,
    requestCode: r.requestCode || `REQ-${String(r.createdAt || Date.now()).slice(-6)}`,
    history: Array.isArray(r.history) && r.history.length > 0
      ? r.history
      : [
          {
            action: "SUBMITTED" as const,
            actorName: r.employeeName,
            timestamp: r.createdAt || Date.now(),
          },
          ...(r.status !== "PENDING"
            ? [
                {
                  action: r.status as "APPROVED" | "REJECTED",
                  actorName: r.reviewedByName || "Admin",
                  timestamp: r.updatedAt || r.createdAt || Date.now(),
                  note: r.adminReply,
                },
              ]
            : []),
        ],
  })) as StoredRequest[];

  return {
    schemaVersion: 3,
    shops,
    users,
    attendanceLogs,
    walletTransactions,
    requests,
    notices: Array.isArray(raw.notices) ? raw.notices : [],
    shopEvents: Array.isArray(raw.shopEvents) ? raw.shopEvents : [],
    auditLogs: Array.isArray(raw.auditLogs) ? raw.auditLogs : [],
  };
}

export function loadDb(): ShopDatabase {
  try {
    if (!fs.existsSync(DB_FILE)) {
      return migrateDb({});
    }
    const raw = fs.readFileSync(DB_FILE, "utf8");
    const parsed = JSON.parse(raw) as Partial<ShopDatabase>;
    return migrateDb(parsed);
  } catch {
    return migrateDb({});
  }
}

export function saveDb(db: ShopDatabase): void {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmpFile = `${DB_FILE}.${process.pid}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(db, null, 2), "utf8");
  fs.renameSync(tmpFile, DB_FILE);
}

export function recordAudit(
  db: ShopDatabase,
  entry: {
    action: string;
    actorId: string;
    actorName: string;
    actorRole: PortalRole;
    targetName?: string;
    detail: string;
  },
  shopId: string
): void {
  // Store shopId inside id prefix so audit logs remain shop-isolated without changing public shape
  db.auditLogs.push({
    id: `aud_${shopId}_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
    action: entry.action,
    actorId: entry.actorId,
    actorName: entry.actorName,
    actorRole: entry.actorRole,
    targetName: entry.targetName,
    detail: entry.detail,
    timestamp: Date.now(),
  });
  if (db.auditLogs.length > 1500) {
    db.auditLogs = db.auditLogs.slice(-1500);
  }
}

export function getShopAuditLogs(db: ShopDatabase, shopId: string): ShopAuditEntry[] {
  const prefix = `aud_${shopId}_`;
  return db.auditLogs
    .filter((a) => a.id.startsWith(prefix))
    .sort((a, b) => b.timestamp - a.timestamp)
    .slice(0, 120);
}

export function recordShopEvent(
  db: ShopDatabase,
  shopId: string,
  ev: Omit<ShopOpenCloseEvent, "id">
): void {
  db.shopEvents.push({
    id: `sev_${shopId}_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
    ...ev,
  });
  if (db.shopEvents.length > 1000) {
    db.shopEvents = db.shopEvents.slice(-1000);
  }
}

export function getShopOpenCloseEvents(db: ShopDatabase, shopId: string): ShopOpenCloseEvent[] {
  const prefix = `sev_${shopId}_`;
  return db.shopEvents
    .filter((e) => e.id.startsWith(prefix))
    .sort((a, b) => b.timestamp - a.timestamp)
    .slice(0, 80);
}

export function getDhakaDateStr(ms: number): string {
  const dhakaMs = ms + 6 * 3600 * 1000;
  return new Date(dhakaMs).toISOString().slice(0, 10);
}

export function getDhakaTimeParts(ms: number): { dateStr: string; minuteOfDay: number; dayOfWeek: number } {
  const d = new Date(ms + 6 * 3600 * 1000);
  return {
    dateStr: d.toISOString().slice(0, 10),
    minuteOfDay: d.getUTCHours() * 60 + d.getUTCMinutes(),
    dayOfWeek: d.getUTCDay(),
  };
}

function parseHhmmToMinutes(hhmm: string): number {
  const [h, m] = (hhmm || "09:00").split(":").map(Number);
  return (Number.isFinite(h) ? h : 9) * 60 + (Number.isFinite(m) ? m : 0);
}

/**
 * Calculate shift schedule metrics supporting overnight / midnight-crossing shifts.
 */
export function evaluateAttendanceMetrics(
  user: StoredUser,
  shop: StoredShop,
  checkInMs: number,
  checkOutMs: number | null
): {
  workedMinutes: number;
  breakMinutes: number;
  lateMinutes: number;
  earlyLeaveMinutes: number;
  overtimeMinutes: number;
} {
  const shiftStartMins = parseHhmmToMinutes(user.shiftStart || shop.preferredStart);
  const shiftEndMins = parseHhmmToMinutes(user.shiftEnd || shop.preferredEnd);
  const isOvernight = shiftEndMins <= shiftStartMins;
  const scheduledGrossMins = isOvernight
    ? 24 * 60 - shiftStartMins + shiftEndMins
    : shiftEndMins - shiftStartMins;

  const breakMins = user.breakMinutes ?? shop.breakMinutes ?? 0;
  const scheduledNetMins = Math.max(60, (user.workingHours || shop.dailyTargetHours || 8) * 60);

  const inParts = getDhakaTimeParts(checkInMs);
  let lateMinutes = 0;
  let deltaIn = inParts.minuteOfDay - shiftStartMins;
  if (isOvernight && inParts.minuteOfDay < shiftEndMins) {
    deltaIn += 24 * 60;
  }
  const lateGrace = shop.lateGraceMinutes ?? 15;
  if (deltaIn > lateGrace && deltaIn < 6 * 60) {
    lateMinutes = Math.round(deltaIn);
  }

  let workedMinutes = 0;
  let earlyLeaveMinutes = 0;
  let overtimeMinutes = 0;

  if (checkOutMs && checkOutMs > checkInMs) {
    const rawMins = Math.max(1, Math.round((checkOutMs - checkInMs) / 60000));
    const appliedBreak = rawMins > 240 ? Math.min(breakMins, Math.floor(rawMins / 4)) : 0;
    workedMinutes = Math.max(0, rawMins - appliedBreak);

    const outParts = getDhakaTimeParts(checkOutMs);
    let effectiveOut = outParts.minuteOfDay;
    if (isOvernight && effectiveOut < shiftStartMins) {
      effectiveOut += 24 * 60;
    }
    const targetEnd = isOvernight ? shiftStartMins + scheduledGrossMins : shiftEndMins;
    const earlyGrace = shop.earlyLeaveGraceMinutes ?? 15;
    if (effectiveOut < targetEnd - earlyGrace && rawMins < scheduledNetMins) {
      earlyLeaveMinutes = Math.max(0, Math.round(targetEnd - effectiveOut));
    }

    if (workedMinutes > scheduledNetMins) {
      overtimeMinutes = workedMinutes - scheduledNetMins;
    }
    return {
      workedMinutes,
      breakMinutes: appliedBreak,
      lateMinutes,
      earlyLeaveMinutes,
      overtimeMinutes,
    };
  }

  return {
    workedMinutes: 0,
    breakMinutes: 0,
    lateMinutes,
    earlyLeaveMinutes: 0,
    overtimeMinutes: 0,
  };
}

export function applyLogCloseMetrics(
  log: StoredAttendanceLog,
  emp: StoredUser | undefined,
  shop: StoredShop,
  outMs: number
): { lateMinutes: number; earlyLeaveMinutes: number; overtimeMinutes: number; breakMinutes: number } {
  if (log.activeBreakStartMs && log.activeBreakStartMs > 0) {
    const pendingMins = Math.min(
      15,
      Math.max(0, Math.round(Math.max(0, outMs - log.activeBreakStartMs) / 60000))
    );
    log.breakMinutes = (log.breakMinutes || 0) + pendingMins;
    log.activeBreakType = null;
    log.activeBreakStartMs = null;
  }

  if (!emp) {
    return {
      lateMinutes: log.lateMinutes || 0,
      earlyLeaveMinutes: log.earlyLeaveMinutes || 0,
      overtimeMinutes: log.overtimeMinutes || 0,
      breakMinutes: log.breakMinutes || 0,
    };
  }

  const m = evaluateAttendanceMetrics(emp, shop, log.checkInMs, outMs);
  const hasTrackedBreaks = (log.breakTakenCount ?? 0) > 0 || (log.breakMinutes ?? 0) > 0;
  const finalBreak = hasTrackedBreaks ? log.breakMinutes || 0 : m.breakMinutes;
  const rawMins = Math.max(1, Math.round((outMs - log.checkInMs) / 60000));
  const finalWorked = Math.max(0, rawMins - finalBreak);
  const scheduledNetMins = Math.max(60, (emp.workingHours || shop.dailyTargetHours || 8) * 60);
  const finalOvertime = finalWorked > scheduledNetMins ? finalWorked - scheduledNetMins : 0;

  log.breakMinutes = finalBreak;
  log.lateMinutes = m.lateMinutes;
  log.earlyLeaveMinutes = m.earlyLeaveMinutes;
  log.overtimeMinutes = finalOvertime;

  return {
    lateMinutes: m.lateMinutes,
    earlyLeaveMinutes: m.earlyLeaveMinutes,
    overtimeMinutes: finalOvertime,
    breakMinutes: finalBreak,
  };
}

export function haversineMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function appendServerIntegrityFlag(notes: string | undefined, flag: string): string {
  const token = `[FLAG:${flag}]`;
  const clean = (notes || "").trim();
  if (clean.includes(token)) return clean;
  return (clean ? `${clean} ${token}` : token).slice(0, 480);
}

function computeServerShiftEndGraceMs(
  checkInMs: number,
  shiftStart: string,
  shiftEnd: string
): number {
  const startMin = parseHhmmToMinutes(shiftStart);
  const endMin = parseHhmmToMinutes(shiftEnd);
  const isOvernight = endMin <= startMin;
  const durationMins = Math.max(
    60,
    isOvernight ? 24 * 60 - startMin + endMin : endMin - startMin
  );
  const inParts = getDhakaTimeParts(checkInMs);
  let deltaToEndMins = endMin - inParts.minuteOfDay;
  if (isOvernight && inParts.minuteOfDay >= startMin) {
    deltaToEndMins += 24 * 60;
  } else if (deltaToEndMins < -120) {
    deltaToEndMins = durationMins;
  }
  const clampedMins = Math.min(durationMins + 180, Math.max(30, deltaToEndMins));
  return checkInMs + (clampedMins + 30) * 60 * 1000;
}

export function runServerAutoShiftProtection(
  db: ShopDatabase,
  shop: StoredShop,
  nowMs: number
): boolean {
  let changed = false;
  const autoClosedNames: string[] = [];

  for (const log of db.attendanceLogs) {
    if (log.shopId !== shop.id || log.status !== "ACTIVE") continue;
    const u = db.users.find((usr) => usr.shopId === shop.id && usr.id === log.employeeId);

    // Auto-complete a 15-minute Lunch/Prayer break if 15 minutes have elapsed
    if (log.activeBreakStartMs && nowMs - log.activeBreakStartMs >= 15 * 60 * 1000) {
      log.breakMinutes = (log.breakMinutes || 0) + 15;
      log.activeBreakType = null;
      log.activeBreakStartMs = null;
      log.notes = `${log.notes ? `${log.notes} · ` : ""}১৫ মি. বিরতি স্বয়ংক্রিয়ভাবে শেষ`;
      log.updatedAt = nowMs;
      changed = true;
    }

    if (!shop.isOpen) {
      const closeBoundary =
        shop.lastClosedAt && shop.lastClosedAt >= log.checkInMs ? shop.lastClosedAt : nowMs;
      const outMs = Math.max(log.checkInMs + 1000, Math.min(nowMs, closeBoundary));
      applyLogCloseMetrics(log, u, shop, outMs);
      if (u) {
        u.isCheckedIn = false;
        u.updatedAt = nowMs;
      }
      log.checkOutMs = outMs;
      log.checkOutSource = "ADMIN_OVERRIDE";
      log.status = "COMPLETED";
      log.notes = `${log.notes ? `${log.notes} · ` : ""}Auto Check-Out (দোকান বন্ধ অবস্থায় ছিল)`;
      log.updatedAt = nowMs;
      changed = true;
      autoClosedNames.push(log.employeeName);
      continue;
    }

    const shiftEndGraceMs = computeServerShiftEndGraceMs(
      log.checkInMs,
      u?.shiftStart || shop.preferredStart,
      u?.shiftEnd || shop.preferredEnd
    );
    if (nowMs > shiftEndGraceMs) {
      const outMs = Math.max(log.checkInMs + 1000, Math.min(nowMs, shiftEndGraceMs));
      applyLogCloseMetrics(log, u, shop, outMs);
      if (u) {
        u.isCheckedIn = false;
        u.updatedAt = nowMs;
      }
      log.checkOutMs = outMs;
      log.checkOutSource = "ADMIN_OVERRIDE";
      log.status = "COMPLETED";
      log.notes = `${log.notes ? `${log.notes} · ` : ""}অটো শিফট ক্লোজ (শিফট সময় শেষ)`;
      log.updatedAt = nowMs;
      changed = true;
      autoClosedNames.push(log.employeeName);
      continue;
    }

    // 3. Mandatory 3-Hour Continuous Shift Face Verification Auto-Stop (+ 5 min grace)
    const faceBaselineMs = Math.max(log.checkInMs, log.lastFaceVerifiedMs || 0);
    const faceLimitMs = 3 * 60 * 60 * 1000;
    const faceGraceMs = 5 * 60 * 1000;
    if (nowMs - faceBaselineMs >= faceLimitMs + faceGraceMs) {
      const outMs = Math.max(log.checkInMs + 1000, Math.min(nowMs, faceBaselineMs + faceLimitMs));
      applyLogCloseMetrics(log, u, shop, outMs);
      if (u) {
        u.isCheckedIn = false;
        u.updatedAt = nowMs;
      }
      log.checkOutMs = outMs;
      log.checkOutSource = "ADMIN_OVERRIDE";
      log.status = "COMPLETED";
      log.integrityFlags = Array.from(new Set([...(log.integrityFlags || []), "INACTIVITY_TIMEOUT"]));
      log.notes = appendServerIntegrityFlag(
        `${log.notes ? `${log.notes} · ` : ""}৩ ঘণ্টা একটানা শিফট ও ফেস ভেরিফিকেশন না করায় অটো চেক-আউট`,
        "INACTIVITY_TIMEOUT"
      );
      log.updatedAt = nowMs;
      changed = true;
      autoClosedNames.push(`${log.employeeName} (৩ ঘণ্টা ফেস যাচাই হয়নি)`);
      recordAudit(
        db,
        {
          action: "ANTI_CHEAT_INACTIVITY_TIMEOUT",
          actorId: shop.ownerId,
          actorName: "Anti-Cheat Guard",
          actorRole: "ADMIN",
          targetName: log.employeeName,
          detail: `Auto-closed ${log.employeeName} at ${new Date(outMs).toISOString()} after 3h+5m without face verification.`,
        },
        shop.id
      );
      continue;
    }

    // 4. Only auto-close after 3+ hours without GPS/app heartbeat so minimized indoor shifts
    // do not prematurely close and reset when the employee reopens the app.
    const isEmployeeInitiated = log.source !== "ADMIN_OVERRIDE" || Boolean(log.lastVerifiedGpsMs);
    const lastVerified = log.lastVerifiedGpsMs || log.updatedAt || log.checkInMs;
    const staleThresholdMs = 3 * 60 * 60 * 1000;
    if (isEmployeeInitiated && nowMs - lastVerified > staleThresholdMs) {
      const outMs = Math.max(log.checkInMs + 1000, Math.min(nowMs, lastVerified));
      applyLogCloseMetrics(log, u, shop, outMs);
      if (u) {
        u.isCheckedIn = false;
        u.updatedAt = nowMs;
      }
      log.checkOutMs = outMs;
      log.checkOutSource = "ADMIN_OVERRIDE";
      log.status = "COMPLETED";
      log.integrityFlags = Array.from(new Set([...(log.integrityFlags || []), "SIGNAL_LOST"]));
      log.notes = appendServerIntegrityFlag(
        `${log.notes ? `${log.notes} · ` : ""}অটো ক্লোজ (GPS/অ্যাপ সিগন্যাল ৩+ ঘণ্টা বিচ্ছিন্ন ছিল)`,
        "SIGNAL_LOST"
      );
      log.updatedAt = nowMs;
      changed = true;
      autoClosedNames.push(`${log.employeeName} (সিগন্যাল বিচ্ছিন্ন)`);
      recordAudit(
        db,
        {
          action: "ANTI_CHEAT_SIGNAL_LOST_CLOSE",
          actorId: shop.ownerId,
          actorName: "Anti-Cheat Guard",
          actorRole: "ADMIN",
          targetName: log.employeeName,
          detail: `Auto-closed ${log.employeeName} at last verified timestamp after 3+ hours without GPS/app heartbeat.`,
        },
        shop.id
      );
    }
  }

  if (autoClosedNames.length > 0) {
    db.notices.push({
      id: makeId("ntc"),
      shopId: shop.id,
      targetEmployeeId: "ADMINS",
      senderId: shop.ownerId,
      senderName: shop.name,
      senderRole: "ADMIN",
      category: "URGENT",
      title: `অটো শিফট সুরক্ষা (${autoClosedNames.length} জন)`,
      body: `শিফটের সময় শেষ, দোকান বন্ধ, বা GPS/অ্যাপ বিচ্ছিন্ন থাকায় স্বয়ংক্রিয়ভাবে Check-Out করা হয়েছে: ${autoClosedNames.join(", ")}`,
      createdAt: nowMs,
    });
  }

  return changed;
}

export function computeEmployeeStats(
  db: ShopDatabase,
  shop: StoredShop,
  targetUsers: StoredUser[],
  nowMs: number
) {
  const todayStr = getDhakaDateStr(nowMs);
  const weekCutoffMs = nowMs - 7 * 24 * 3600 * 1000;
  const monthPrefix = todayStr.slice(0, 7);
  const otMultiplier = shop.overtimeMultiplier || 1.5;

  // Build 7-day date list (oldest -> today)
  const last7Dates: string[] = [];
  for (let i = 6; i >= 0; i--) {
    last7Dates.push(getDhakaDateStr(nowMs - i * 24 * 3600 * 1000));
  }

  const stats: Record<
    string,
    {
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
      last7Days: Array<{
        dateStr: string;
        workedMinutes: number;
        lateMinutes: number;
        overtimeMinutes: number;
        status: "PRESENT" | "LATE" | "HOLIDAY" | "ABSENT";
      }>;
    }
  > = {};

  const dayAggregate: Record<
    string,
    { presentSet: Set<string>; lateSet: Set<string>; workedMins: number; otMins: number }
  > = {};
  for (const d of last7Dates) {
    dayAggregate[d] = { presentSet: new Set(), lateSet: new Set(), workedMins: 0, otMins: 0 };
  }

  for (const u of targetUsers) {
    let todayMins = 0;
    let weekMins = 0;
    let monthMins = 0;
    let totalMins = 0;
    let todayOtMins = 0;
    let monthOtMins = 0;
    let totalOtMins = 0;
    let todayLateMins = 0;
    let monthLateMins = 0;
    let earlyLeaveCount = 0;
    let sessionCount = 0;

    const presentDaysAll = new Set<string>();
    const presentDaysMonth = new Set<string>();
    const perDayMap: Record<string, { worked: number; late: number; ot: number }> = {};

    for (const log of db.attendanceLogs) {
      if (log.shopId !== shop.id || log.employeeId !== u.id) continue;
      if (log.status === "REJECTED") continue;
      sessionCount++;

      const endMs = log.checkOutMs ?? (log.status === "ACTIVE" ? nowMs : log.checkInMs);
      const rawMins = Math.max(0, endMs - log.checkInMs) / 60000;
      const activeBreakExtraMins =
        !log.checkOutMs && log.status === "ACTIVE" && log.activeBreakStartMs
          ? Math.min(15, Math.max(0, (nowMs - log.activeBreakStartMs) / 60000))
          : 0;
      const breakApplied = (log.breakMinutes || 0) + activeBreakExtraMins;
      const netMins = Math.max(0, rawMins - breakApplied);
      const targetMins = Math.max(60, (u.workingHours || 8) * 60);
      const otMins = log.checkOutMs
        ? (log.overtimeMinutes || Math.max(0, netMins - targetMins))
        : Math.max(0, netMins - targetMins);

      totalMins += netMins;
      totalOtMins += otMins;
      if (log.earlyLeaveMinutes > 0) earlyLeaveCount++;

      const dateStr = getDhakaDateStr(log.checkInMs);
      presentDaysAll.add(dateStr);

      if (!perDayMap[dateStr]) perDayMap[dateStr] = { worked: 0, late: 0, ot: 0 };
      perDayMap[dateStr].worked += netMins;
      perDayMap[dateStr].late += log.lateMinutes || 0;
      perDayMap[dateStr].ot += otMins;

      if (dateStr === todayStr) {
        todayMins += netMins;
        todayOtMins += otMins;
        todayLateMins += log.lateMinutes || 0;
      }
      if (log.checkInMs >= weekCutoffMs) {
        weekMins += netMins;
      }
      if (dateStr.startsWith(monthPrefix)) {
        monthMins += netMins;
        monthOtMins += otMins;
        monthLateMins += log.lateMinutes || 0;
        presentDaysMonth.add(dateStr);
      }

      if (u.role === "EMPLOYEE" && dayAggregate[dateStr]) {
        dayAggregate[dateStr].presentSet.add(u.id);
        if ((log.lateMinutes || 0) > 0) dayAggregate[dateStr].lateSet.add(u.id);
        dayAggregate[dateStr].workedMins += netMins;
        dayAggregate[dateStr].otMins += otMins;
      }
    }

    // Calculate earned salary cleanly across Monthly, Daily, or Hourly rule
    const effectiveHourly =
      u.salaryType === "HOURLY"
        ? u.hourlyRateBdt || 0
        : u.salaryType === "DAILY"
          ? (u.dailySalaryBdt || 0) / Math.max(1, u.workingHours || 8)
          : u.hourlyRateBdt > 0
            ? u.hourlyRateBdt
            : (u.monthlySalaryBdt || 0) / (26 * Math.max(1, u.workingHours || 8));

    const calcWages = (mins: number, otMins: number, daysCount: number): number => {
      const regMins = Math.max(0, mins - otMins);
      const otPay = (otMins / 60) * effectiveHourly * otMultiplier;
      if (u.salaryType === "DAILY") {
        return Math.round(daysCount * (u.dailySalaryBdt || effectiveHourly * (u.workingHours || 8)) + otPay);
      }
      return Math.round((regMins / 60) * effectiveHourly + otPay);
    };

    const todayEarningsBdt = calcWages(todayMins, todayOtMins, todayMins > 0 ? 1 : 0);
    const monthEarningsBdt = calcWages(monthMins, monthOtMins, presentDaysMonth.size);
    const earnedWagesBdt = calcWages(totalMins, totalOtMins, presentDaysAll.size);

    let bonusBdt = 0;
    let finesBdt = 0;
    let advanceSalaryBdt = 0;
    let paidSalaryBdt = 0;
    let adjustmentBdt = 0;

    for (const tx of db.walletTransactions) {
      if (tx.shopId !== shop.id || tx.employeeId !== u.id) continue;
      if (tx.type === "BONUS" || tx.type === "OVERTIME") bonusBdt += tx.amountBdt;
      else if (tx.type === "FINE_CUT") finesBdt += tx.amountBdt;
      else if (tx.type === "ADVANCE_SALARY") advanceSalaryBdt += tx.amountBdt;
      else if (tx.type === "SALARY_PAYOUT") paidSalaryBdt += tx.amountBdt;
      else if (tx.type === "ADJUSTMENT") adjustmentBdt += tx.amountBdt;
    }

    const netWalletBalanceBdt = Math.round(
      earnedWagesBdt + bonusBdt + adjustmentBdt - finesBdt - advanceSalaryBdt - paidSalaryBdt
    );
    const unpaidSalaryBdt = Math.max(0, netWalletBalanceBdt);

    // Compute absent days up to today in current month (since joining date, excluding weekly holidays)
    const dayOfMonth = Number(todayStr.slice(8, 10)) || 1;
    let expectedWorkDays = 0;
    for (let day = 1; day <= dayOfMonth; day++) {
      const ds = `${monthPrefix}-${String(day).padStart(2, "0")}`;
      if (u.joiningDate && ds < u.joiningDate) continue;
      const dow = new Date(`${ds}T12:00:00Z`).getUTCDay();
      if (dow === (u.weeklyHoliday ?? 5)) continue;
      expectedWorkDays++;
    }
    const absentDaysThisMonth = Math.max(0, expectedWorkDays - presentDaysMonth.size);

    const last7Days = last7Dates.map((ds) => {
      const p = perDayMap[ds];
      const dow = new Date(`${ds}T12:00:00Z`).getUTCDay();
      let status: "PRESENT" | "LATE" | "HOLIDAY" | "ABSENT" = "ABSENT";
      if (p && p.worked > 0) {
        status = p.late > 0 ? "LATE" : "PRESENT";
      } else if (dow === (u.weeklyHoliday ?? 5)) {
        status = "HOLIDAY";
      }
      return {
        dateStr: ds,
        workedMinutes: Math.round(p?.worked || 0),
        lateMinutes: Math.round(p?.late || 0),
        overtimeMinutes: Math.round(p?.ot || 0),
        status,
      };
    });

    stats[u.id] = {
      employeeId: u.id,
      todayMinutes: Math.round(todayMins),
      weekMinutes: Math.round(weekMins),
      monthMinutes: Math.round(monthMins),
      totalMinutes: Math.round(totalMins),
      todayOvertimeMinutes: Math.round(todayOtMins),
      monthOvertimeMinutes: Math.round(monthOtMins),
      totalOvertimeMinutes: Math.round(totalOtMins),
      todayLateMinutes: Math.round(todayLateMins),
      monthLateMinutes: Math.round(monthLateMins),
      earlyLeaveCount,
      presentDaysThisMonth: presentDaysMonth.size,
      absentDaysThisMonth,
      todayEarningsBdt,
      monthEarningsBdt,
      earnedWagesBdt,
      bonusBdt: Math.round(bonusBdt),
      finesBdt: Math.round(finesBdt),
      advanceSalaryBdt: Math.round(advanceSalaryBdt),
      paidSalaryBdt: Math.round(paidSalaryBdt),
      unpaidSalaryBdt,
      netWalletBalanceBdt,
      sessionCount,
      last7Days,
    };
  }

  const employeeTotalCount = targetUsers.filter((u) => u.role === "EMPLOYEE" && u.status === "ACTIVE").length;
  const dailyChart = last7Dates.map((dateStr) => {
    const agg = dayAggregate[dateStr];
    const presentCount = agg.presentSet.size;
    return {
      dateStr,
      presentCount,
      absentCount: Math.max(0, employeeTotalCount - presentCount),
      lateCount: agg.lateSet.size,
      workedHours: Math.round((agg.workedMins / 60) * 10) / 10,
      overtimeHours: Math.round((agg.otMins / 60) * 10) / 10,
    };
  });

  return { stats, dailyChart };
}
