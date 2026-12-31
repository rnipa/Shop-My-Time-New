import * as scryptJs from "scrypt-js";
import {
  EmployeeWalletStats,
  DailyChartPoint,
  NoticeCategory,
  PaymentMethod,
  PaymentStatus,
  PortalRole,
  RequestHistoryEntry,
  RequestStatus,
  RequestType,
  SalaryType,
  ShiftTemplate,
  ShopAuditEntry,
  ShopNotice,
  ShopOpenCloseEvent,
  ShopProfile,
  StaffStatus,
  TeamAttendanceLog,
  TeamMember,
  TeamStaffRequest,
  WalletTransaction,
  WalletTxType,
  WorkspaceSnapshot,
} from "../types/team";
import {
  appendIntegrityFlagToNotes,
  extractIntegrityFlagsFromNotes,
  IntegrityFlag,
} from "../utils/antiCheat";

const STORAGE_KEY = "stm_v3_local_db_v1";

interface LocalStoredUser extends TeamMember {
  passwordHash: string;
}

interface LocalShopDatabase {
  schemaVersion: number;
  shops: ShopProfile[];
  users: LocalStoredUser[];
  attendanceLogs: TeamAttendanceLog[];
  walletTransactions: WalletTransaction[];
  requests: TeamStaffRequest[];
  notices: ShopNotice[];
  shopEvents: ShopOpenCloseEvent[];
  auditLogs: ShopAuditEntry[];
}

interface LocalTokenPayload {
  uid: string;
  shopId: string;
  role: PortalRole;
  exp: number;
}

let memoryStorageFallback: string | null = null;

function getStorage(): Storage | undefined {
  try {
    if (typeof window !== "undefined" && window.localStorage) {
      return window.localStorage;
    }
    if (typeof globalThis !== "undefined" && (globalThis as { localStorage?: Storage }).localStorage) {
      return (globalThis as { localStorage?: Storage }).localStorage;
    }
  } catch {
    // Fallback below
  }
  return undefined;
}

function readStorageRaw(): string | null {
  try {
    const store = getStorage();
    if (store) return store.getItem(STORAGE_KEY);
  } catch {
    // Fallback below
  }
  return memoryStorageFallback;
}

function writeStorageRaw(raw: string): void {
  memoryStorageFallback = raw;
  try {
    const store = getStorage();
    if (store) store.setItem(STORAGE_KEY, raw);
  } catch {
    // Keep in-memory fallback
  }
}

function emptyDb(): LocalShopDatabase {
  return {
    schemaVersion: 3,
    shops: [],
    users: [],
    attendanceLogs: [],
    walletTransactions: [],
    requests: [],
    notices: [],
    shopEvents: [],
    auditLogs: [],
  };
}

function loadLocalDb(): LocalShopDatabase {
  try {
    const raw = readStorageRaw();
    if (!raw) return emptyDb();
    const parsed = JSON.parse(raw) as Partial<LocalShopDatabase>;
    return {
      schemaVersion: 3,
      shops: Array.isArray(parsed.shops) ? parsed.shops : [],
      users: Array.isArray(parsed.users) ? parsed.users : [],
      attendanceLogs: Array.isArray(parsed.attendanceLogs) ? parsed.attendanceLogs : [],
      walletTransactions: Array.isArray(parsed.walletTransactions) ? parsed.walletTransactions : [],
      requests: Array.isArray(parsed.requests) ? parsed.requests : [],
      notices: Array.isArray(parsed.notices) ? parsed.notices : [],
      shopEvents: Array.isArray(parsed.shopEvents) ? parsed.shopEvents : [],
      auditLogs: Array.isArray(parsed.auditLogs) ? parsed.auditLogs : [],
    };
  } catch {
    return emptyDb();
  }
}

function saveLocalDb(db: LocalShopDatabase): void {
  writeStorageRaw(JSON.stringify(db));
}

export function hasLocalShopEngineData(): boolean {
  const db = loadLocalDb();
  return db.shops.length > 0 && db.users.length > 0;
}

// Pure synchronous SHA-256 for browser WebView & offline runtime compatibility
function sha256Hex(input: string): string {
  const utf8 = new TextEncoder().encode(input);
  const K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ]);
  const H = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);

  const bitLen = utf8.length * 8;
  const paddedLen = Math.ceil((utf8.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(utf8);
  padded[utf8.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  const W = new Uint32Array(64);
  const rotr = (n: number, x: number) => (x >>> n) | (x << (32 - n));

  for (let i = 0; i < paddedLen; i += 64) {
    for (let t = 0; t < 16; t++) {
      W[t] = view.getUint32(i + t * 4, false);
    }
    for (let t = 16; t < 64; t++) {
      const s0 = rotr(7, W[t - 15]) ^ rotr(18, W[t - 15]) ^ (W[t - 15] >>> 3);
      const s1 = rotr(17, W[t - 2]) ^ rotr(19, W[t - 2]) ^ (W[t - 2] >>> 10);
      W[t] = (W[t - 16] + s0 + W[t - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, h] = H;
    for (let t = 0; t < 64; t++) {
      const S1 = rotr(6, e) ^ rotr(11, e) ^ rotr(25, e);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + K[t] + W[t]) >>> 0;
      const S0 = rotr(2, a) ^ rotr(13, a) ^ rotr(22, a);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }
    H[0] = (H[0] + a) >>> 0;
    H[1] = (H[1] + b) >>> 0;
    H[2] = (H[2] + c) >>> 0;
    H[3] = (H[3] + d) >>> 0;
    H[4] = (H[4] + e) >>> 0;
    H[5] = (H[5] + f) >>> 0;
    H[6] = (H[6] + g) >>> 0;
    H[7] = (H[7] + h) >>> 0;
  }

  return Array.from(H)
    .map((x) => x.toString(16).padStart(8, "0"))
    .join("");
}

function randomHex(bytes = 8): string {
  const arr = new Uint8Array(bytes);
  if (typeof crypto !== "undefined" && crypto.getRandomValues) {
    crypto.getRandomValues(arr);
  } else {
    for (let i = 0; i < arr.length; i++) arr[i] = Math.floor(Math.random() * 256);
  }
  return Array.from(arr)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function hashLocalPassword(password: string): string {
  const salt = randomHex(12);
  let digest = sha256Hex(`${salt}:${password}`);
  for (let i = 0; i < 600; i++) {
    digest = sha256Hex(`${digest}:${salt}:${i}`);
  }
  return `lsh1:${salt}:${digest}`;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function verifySingleLocalPassword(password: string, storedHash: string): boolean {
  if (!storedHash) return false;
  if (storedHash.startsWith("lsh1:")) {
    const parts = storedHash.split(":");
    if (parts.length !== 3) return false;
    const [, salt, original] = parts;
    let digest = sha256Hex(`${salt}:${password}`);
    for (let i = 0; i < 600; i++) {
      digest = sha256Hex(`${digest}:${salt}:${i}`);
    }
    return digest === original;
  }

  // Node crypto.scryptSync format: "<saltHex>:<64ByteHashHex>"
  const parts = storedHash.split(":");
  if (parts.length === 2 && parts[0] && parts[1]) {
    try {
      const encoder = new TextEncoder();
      const scryptFn =
        scryptJs.syncScrypt ||
        (scryptJs as unknown as { default?: { syncScrypt?: typeof scryptJs.syncScrypt } }).default?.syncScrypt;
      if (!scryptFn) return false;
      const derived = scryptFn(encoder.encode(password), encoder.encode(parts[0]), 16384, 8, 1, 64);
      return bytesToHex(derived) === parts[1];
    } catch {
      return false;
    }
  }
  return false;
}

function verifyLocalPassword(password: string, storedHash: string): boolean {
  if (verifySingleLocalPassword(password, storedHash)) return true;
  const trimmed = password.trim();
  if (trimmed && trimmed !== password) {
    return verifySingleLocalPassword(trimmed, storedHash);
  }
  return false;
}

function toBase64Url(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(b64u: string): string {
  const b64 = b64u.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((b64u.length + 3) % 4);
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

const LOCAL_TOKEN_SALT = "stm_v3_device_session_key";

export function isLocalEngineToken(token?: string | null): boolean {
  return typeof token === "string" && token.startsWith("lcl_");
}

function createLocalToken(payload: Omit<LocalTokenPayload, "exp">): string {
  const full: LocalTokenPayload = {
    ...payload,
    exp: Date.now() + 30 * 24 * 60 * 60 * 1000,
  };
  const encoded = toBase64Url(JSON.stringify(full));
  const sig = sha256Hex(`${encoded}.${LOCAL_TOKEN_SALT}`).slice(0, 32);
  return `lcl_${encoded}.${sig}`;
}

function verifyLocalToken(token: string | null | undefined): LocalTokenPayload {
  if (!token || !token.startsWith("lcl_")) {
    throw new Error("Authentication required. Please sign in.");
  }
  const raw = token.slice(4);
  const dot = raw.indexOf(".");
  if (dot <= 0) {
    throw new Error("Invalid session token. Please sign in again.");
  }
  const encoded = raw.slice(0, dot);
  const sig = raw.slice(dot + 1);
  const expected = sha256Hex(`${encoded}.${LOCAL_TOKEN_SALT}`).slice(0, 32);
  if (sig !== expected) {
    throw new Error("Session verification failed. Please sign in again.");
  }
  try {
    const parsed = JSON.parse(fromBase64Url(encoded)) as LocalTokenPayload;
    if (!parsed.uid || !parsed.shopId || !parsed.role || parsed.exp < Date.now()) {
      throw new Error("Session expired. Please sign in again.");
    }
    return parsed;
  } catch {
    throw new Error("Session expired. Please sign in again.");
  }
}

function clampStr(val: unknown, max: number): string {
  if (typeof val !== "string") return "";
  return val.trim().slice(0, max);
}

function normalizeUserId(val: unknown): string {
  if (typeof val !== "string") return "";
  return val
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_.-]/g, "")
    .slice(0, 48);
}

function digitsOnly(val: string): string {
  return (val || "").replace(/\D/g, "");
}

function makeId(prefix: string): string {
  return `${prefix}_${Date.now()}_${randomHex(4)}`;
}

function sanitizeUser(u: LocalStoredUser): TeamMember {
  const { passwordHash: _ignored, ...rest } = u;
  return rest;
}

function defaultShifts(openTime = "09:00", closeTime = "21:00"): ShiftTemplate[] {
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

function getDhakaDateStr(ms: number): string {
  const dhakaMs = ms + 6 * 3600 * 1000;
  return new Date(dhakaMs).toISOString().slice(0, 10);
}

function getDhakaTimeParts(ms: number): { dateStr: string; minuteOfDay: number; dayOfWeek: number } {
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

function evaluateAttendanceMetrics(
  user: LocalStoredUser,
  shop: ShopProfile,
  checkInMs: number,
  checkOutMs: number | null
) {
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

function computeShiftEndGraceMs(
  checkInMs: number,
  shiftStart: string,
  shiftEnd: string
): number {
  const startMins = parseHhmmToMinutes(shiftStart || "09:00");
  const endMins = parseHhmmToMinutes(shiftEnd || "21:00");
  const isOvernight = endMins <= startMins;
  const inParts = getDhakaTimeParts(checkInMs);

  let deltaMins = endMins - inParts.minuteOfDay;
  if (isOvernight && deltaMins <= 0) {
    deltaMins += 24 * 60;
  }
  // If checked in after scheduled end time (e.g. emergency late shift), allow 3h before auto-cap
  if (deltaMins < -30) {
    return checkInMs + 3 * 60 * 60 * 1000;
  }
  return checkInMs + Math.max(30, deltaMins + 30) * 60 * 1000;
}

function applyLogCloseMetrics(
  log: TeamAttendanceLog,
  emp: LocalStoredUser | undefined,
  shop: ShopProfile,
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

function closeAllActiveOnShopClose(
  db: LocalShopDatabase,
  shop: ShopProfile,
  now: number,
  closedByName: string,
  excludeEmployeeId?: string
): number {
  let closedCount = 0;
  const closedNames: string[] = [];

  for (const log of db.attendanceLogs) {
    if (log.shopId !== shop.id || log.status !== "ACTIVE") continue;
    if (excludeEmployeeId && log.employeeId === excludeEmployeeId) continue;

    const u = db.users.find((usr) => usr.shopId === shop.id && usr.id === log.employeeId);
    const outMs = Math.max(now, log.checkInMs + 1000);
    applyLogCloseMetrics(log, u, shop, outMs);
    if (u) {
      u.isCheckedIn = false;
      u.updatedAt = now;
    }
    log.checkOutMs = outMs;
    log.checkOutSource = "ADMIN_OVERRIDE";
    log.status = "COMPLETED";
    log.notes = `${log.notes ? `${log.notes} · ` : ""}Auto Check-Out (দোকান বন্ধ: ${closedByName})`;
    log.updatedAt = now;
    closedCount++;
    closedNames.push(log.employeeName);
  }

  if (closedCount > 0) {
    db.notices.push({
      id: makeId("ntc"),
      shopId: shop.id,
      targetEmployeeId: "ADMINS",
      senderId: shop.ownerId,
      senderName: closedByName,
      senderRole: "ADMIN",
      category: "SHIFT",
      title: `দোকান বন্ধ — ${closedCount} জন কর্মী অটো Check-Out`,
      body: `দোকান বন্ধ হওয়ায় চলমান শিফট স্বয়ংক্রিয়ভাবে বন্ধ হয়েছে: ${closedNames.join(", ")}`,
      createdAt: now,
    });
  }

  return closedCount;
}

function runAutoShiftProtection(
  db: LocalShopDatabase,
  shop: ShopProfile,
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

    // 1. If shop is CLOSED and session was active before/at close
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

    // 2. If scheduled shift end + 30m grace has passed
    const shiftEndGraceMs = computeShiftEndGraceMs(
      log.checkInMs,
      u?.shiftStart || shop.preferredStart,
      u?.shiftEnd || shop.preferredEnd
    );
    if (nowMs > shiftEndGraceMs) {
      const outMs = Math.max(log.checkInMs + 1000, Math.min(nowMs, shiftEndGraceMs));
      const staleGapMs = outMs - (log.updatedAt || log.checkInMs);
      applyLogCloseMetrics(log, u, shop, outMs);
      if (u) {
        u.isCheckedIn = false;
        u.updatedAt = nowMs;
      }
      log.checkOutMs = outMs;
      log.checkOutSource = "ADMIN_OVERRIDE";
      log.status = "COMPLETED";
      log.notes = `${log.notes ? `${log.notes} · ` : ""}${
        staleGapMs > 30 * 60 * 1000
          ? "অটো শিফট ক্লোজ (শিফট শেষ + অ্যাপ অফলাইন ছিল)"
          : "অটো শিফট ক্লোজ (শিফট সময় শেষ)"
      }`;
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
      log.integrityFlags = extractIntegrityFlagsFromNotes(
        log.notes,
        [...(log.integrityFlags || []), "INACTIVITY_TIMEOUT"]
      );
      log.notes = appendIntegrityFlagToNotes(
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

    // 4. Stale / Abandoned Shift Auto-Close (3h without verified GPS heartbeat)
    // Note: Do NOT close active shifts after 20 min because Android WebView suspends JS timers
    // when minimized inside the shop while the native duty service keeps running.
    // Shift-end, shop-close, real GEOFENCE_EXIT, GPS_DISABLED, MOCK_GPS, and 3h face check still govern active shifts.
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
      log.integrityFlags = extractIntegrityFlagsFromNotes(
        log.notes,
        [...(log.integrityFlags || []), "SIGNAL_LOST"]
      );
      log.notes = appendIntegrityFlagToNotes(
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

function haversineMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function recordAudit(
  db: LocalShopDatabase,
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
  db.auditLogs.push({
    id: `aud_${shopId}_${Date.now()}_${randomHex(3)}`,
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

function getShopAuditLogs(db: LocalShopDatabase, shopId: string): ShopAuditEntry[] {
  const prefix = `aud_${shopId}_`;
  return db.auditLogs
    .filter((a) => a.id.startsWith(prefix))
    .sort((a, b) => b.timestamp - a.timestamp)
    .slice(0, 120);
}

function recordShopEvent(
  db: LocalShopDatabase,
  shopId: string,
  ev: Omit<ShopOpenCloseEvent, "id">
): void {
  db.shopEvents.push({
    id: `sev_${shopId}_${Date.now()}_${randomHex(3)}`,
    ...ev,
  });
  if (db.shopEvents.length > 1000) {
    db.shopEvents = db.shopEvents.slice(-1000);
  }
}

function getShopOpenCloseEvents(db: LocalShopDatabase, shopId: string): ShopOpenCloseEvent[] {
  const prefix = `sev_${shopId}_`;
  return db.shopEvents
    .filter((e) => e.id.startsWith(prefix))
    .sort((a, b) => b.timestamp - a.timestamp)
    .slice(0, 80);
}

function computeEmployeeStats(
  db: LocalShopDatabase,
  shop: ShopProfile,
  targetUsers: LocalStoredUser[],
  nowMs: number
): { stats: Record<string, EmployeeWalletStats>; dailyChart: DailyChartPoint[] } {
  const todayStr = getDhakaDateStr(nowMs);
  const weekCutoffMs = nowMs - 7 * 24 * 3600 * 1000;
  const monthPrefix = todayStr.slice(0, 7);
  const otMultiplier = shop.overtimeMultiplier || 1.5;

  const last7Dates: string[] = [];
  for (let i = 6; i >= 0; i--) {
    last7Dates.push(getDhakaDateStr(nowMs - i * 24 * 3600 * 1000));
  }

  const stats: Record<string, EmployeeWalletStats> = {};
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

function requireLocalAdmin(token: string | null | undefined): LocalTokenPayload {
  const payload = verifyLocalToken(token);
  if (payload.role !== "ADMIN") {
    throw new Error("Admin / Owner privileges required.");
  }
  return payload;
}

export const localShopEngine = {
  registerShop(input: {
    shopName: string;
    address: string;
    ownerName: string;
    phone: string;
    email?: string;
    userId: string;
    password: string;
    preferredStart: string;
    preferredEnd: string;
    dailyTargetHours: number;
    latitude?: number | null;
    longitude?: number | null;
  }): { token: string; shop: ShopProfile; user: TeamMember } {
    const shopName = clampStr(input.shopName, 120);
    const address = clampStr(input.address, 240);
    const ownerName = clampStr(input.ownerName, 100);
    const userId = normalizeUserId(input.userId);
    const password = typeof input.password === "string" ? input.password : "";
    const phone = clampStr(input.phone, 40);
    const email = clampStr(input.email || "", 120);
    const preferredStart = clampStr(input.preferredStart, 8) || "09:00";
    const preferredEnd = clampStr(input.preferredEnd, 8) || "21:00";
    const dailyTargetHours = Math.min(24, Math.max(1, Number(input.dailyTargetHours) || 10));
    const latitude = typeof input.latitude === "number" && Number.isFinite(input.latitude) ? input.latitude : null;
    const longitude = typeof input.longitude === "number" && Number.isFinite(input.longitude) ? input.longitude : null;

    if (!shopName || !ownerName || userId.length < 3 || password.length < 4) {
      throw new Error("Shop name, owner name, User ID (min 3 chars), and password (min 4 chars) are required.");
    }

    const db = loadLocalDb();
    if (db.users.some((u) => u.userId === userId)) {
      throw new Error("This User ID is already registered. Please sign in or choose a different User ID.");
    }

    const now = Date.now();
    const shopId = makeId("shop");
    const adminId = makeId("adm");
    const shopCode = `SHP-${Math.floor(1000 + Math.random() * 9000)}`;

    const shop: ShopProfile = {
      id: shopId,
      shopCode,
      name: shopName,
      address,
      phone,
      email,
      latitude,
      longitude,
      geofenceRadius: 15,
      preferredStart,
      preferredEnd,
      dailyTargetHours,
      breakMinutes: 60,
      lateGraceMinutes: 15,
      earlyLeaveGraceMinutes: 15,
      weeklyHolidays: [5],
      overtimeMultiplier: 1.5,
      shifts: defaultShifts(preferredStart, preferredEnd),
      isOpen: true,
      lastOpenedAt: now,
      lastOpenedByName: ownerName,
      lastClosedAt: null,
      lastClosedByName: null,
      lockEmployeeManualCheckIn: false,
      autoGeofenceEnabled: true,
      motivationalMessage:
        "Great work starts with great discipline! · সময়ানুবর্তিতা ও সততাই ব্যবসার আসল শক্তি।",
      ownerId: adminId,
      createdAt: now,
      updatedAt: now,
    };

    const adminUser: LocalStoredUser = {
      id: adminId,
      shopId,
      employeeCode: "ADM-001",
      userId,
      passwordHash: hashLocalPassword(password),
      role: "ADMIN",
      status: "ACTIVE",
      name: ownerName,
      position: "Owner / Admin",
      phone,
      joiningDate: getDhakaDateStr(now),
      responsibilities: "Full Shop Ownership & Operations",
      salaryType: "MONTHLY",
      hourlyRateBdt: 0,
      dailySalaryBdt: 0,
      monthlySalaryBdt: 0,
      shiftId: "shf_full",
      shiftName: "Full Day",
      shiftStart: preferredStart,
      shiftEnd: preferredEnd,
      workingHours: dailyTargetHours,
      breakMinutes: 60,
      weeklyHoliday: 5,
      canManualCheckIn: true,
      canCloseShop: true,
      isCheckedIn: false,
      lastCheckInMs: null,
      createdAt: now,
      updatedAt: now,
    };

    db.shops.push(shop);
    db.users.push(adminUser);
    recordShopEvent(db, shopId, {
      action: "OPENED",
      timestamp: now,
      actorId: adminUser.id,
      actorName: adminUser.name,
      actorRole: "ADMIN",
      note: "Shop registered and opened",
    });
    recordAudit(
      db,
      {
        action: "SHOP_REGISTERED",
        actorId: adminUser.id,
        actorName: adminUser.name,
        actorRole: "ADMIN",
        targetName: shop.name,
        detail: `Registered shop ${shop.name} (${shop.shopCode})`,
      },
      shopId
    );
    saveLocalDb(db);

    const token = createLocalToken({ uid: adminUser.id, shopId: shop.id, role: "ADMIN" });
    return { token, shop, user: sanitizeUser(adminUser) };
  },

  loginPortal(input: {
    portal: PortalRole;
    userId: string;
    password: string;
  }): { token: string; shop: ShopProfile; user: TeamMember } {
    const portal: PortalRole = input.portal === "ADMIN" ? "ADMIN" : "EMPLOYEE";
    const rawStr = typeof input.userId === "string" ? input.userId.trim().toLowerCase() : "";
    const userId = normalizeUserId(input.userId);
    const alnum = rawStr.replace(/[^a-z0-9]/g, "");
    const password = typeof input.password === "string" ? input.password : "";

    if (!userId || !password) {
      throw new Error("User ID and Password are required.");
    }

    const db = loadLocalDb();
    if (db.shops.length === 0 || db.users.length === 0) {
      throw new Error(
        portal === "ADMIN"
          ? "এই ফোনে এখনো কোনো দোকান নিবন্ধিত নেই। উপরে 'দোকান নিবন্ধন' (Register Shop) করুন অথবা নিচের 'Sync Shop Code' দিয়ে যুক্ত করুন।"
          : "এই ফোনে এখনো কোনো দোকান যুক্ত করা হয়নি। দোকান যদি অন্য ফোন বা ওয়েবে তৈরি হয়ে থাকে, তবে মালিকের কাছ থেকে Sync Code নিয়ে নিচের 'দোকান যুক্ত করুন' ব্যবহার করুন।"
      );
    }

    const findMatch = (targetRole: PortalRole) =>
      db.users.find(
        (u) =>
          u.role === targetRole &&
          (u.userId === userId ||
            u.employeeCode.toLowerCase() === rawStr ||
            (alnum.length >= 3 && u.employeeCode.toLowerCase().replace(/[^a-z0-9]/g, "") === alnum))
      );

    const matchedUser = findMatch(portal);
    if (!matchedUser) {
      const oppositeRole: PortalRole = portal === "ADMIN" ? "EMPLOYEE" : "ADMIN";
      const oppositeUser = findMatch(oppositeRole);
      if (oppositeUser) {
        throw new Error(
          oppositeRole === "ADMIN"
            ? `'${input.userId.trim()}' একটি অ্যাডমিন/মালিক অ্যাকাউন্ট — অনুগ্রহ করে উপরের 'অ্যাডমিন / মালিক' ট্যাব থেকে লগইন করুন।`
            : `'${input.userId.trim()}' একটি কর্মচারী অ্যাকাউন্ট — অনুগ্রহ করে উপরের 'কর্মচারী লগইন' ট্যাব থেকে লগইন করুন।`
        );
      }
      throw new Error(
        portal === "ADMIN"
          ? `এই ডিভাইসে '${input.userId.trim()}' নামে কোনো অ্যাডমিন অ্যাকাউন্ট নেই। নতুন দোকান হলে 'দোকান নিবন্ধন' করুন অথবা 'Sync Code' ইম্পোর্ট করুন।`
          : `এই ডিভাইসে '${input.userId.trim()}' নামে কোনো কর্মচারী নেই। অ্যাডমিন প্যানেল থেকে কর্মচারী যোগ করুন অথবা মালিকের Sync Code ইম্পোর্ট করুন।`
      );
    }

    if (!verifyLocalPassword(password, matchedUser.passwordHash)) {
      throw new Error(
        portal === "ADMIN"
          ? `অ্যাডমিন '@${matchedUser.userId}'-এর পাসওয়ার্ড ভুল হয়েছে। প্রয়োজনে 'পাসওয়ার্ড ভুলে গেছেন?' ব্যবহার করুন।`
          : `কর্মচারী '@${matchedUser.userId}' (${matchedUser.employeeCode})-এর পাসওয়ার্ড ভুল হয়েছে। মালিককে পাসওয়ার্ড রিসেট করতে বলুন।`
      );
    }

    if (matchedUser.status === "SUSPENDED") {
      throw new Error("Your account is currently deactivated. Contact the Shop Owner.");
    }

    const shop = db.shops.find((s) => s.id === matchedUser.shopId);
    if (!shop) {
      throw new Error("Associated shop record was not found.");
    }

    const token = createLocalToken({
      uid: matchedUser.id,
      shopId: shop.id,
      role: matchedUser.role,
    });
    return { token, shop, user: sanitizeUser(matchedUser) };
  },

  forgotPassword(input: {
    portal: PortalRole;
    userId: string;
    verifyPhoneOrCode: string;
    newPassword?: string;
  }): { ok: boolean; message: string } {
    const portal: PortalRole = input.portal === "ADMIN" ? "ADMIN" : "EMPLOYEE";
    const rawStr = typeof input.userId === "string" ? input.userId.trim().toLowerCase() : "";
    const userId = normalizeUserId(input.userId);
    const alnum = rawStr.replace(/[^a-z0-9]/g, "");
    const verifyText = clampStr(input.verifyPhoneOrCode, 60);
    const newPassword = typeof input.newPassword === "string" ? input.newPassword : "";

    if (!userId || !verifyText) {
      throw new Error("User ID and registered Mobile Number or Email are required.");
    }

    const db = loadLocalDb();
    const user = db.users.find(
      (u) =>
        u.role === portal &&
        (u.userId === userId ||
          u.employeeCode.toLowerCase() === rawStr ||
          (alnum.length >= 3 && u.employeeCode.toLowerCase().replace(/[^a-z0-9]/g, "") === alnum))
    );
    if (!user) {
      throw new Error("Account not found for that User ID on this device.");
    }
    const shop = db.shops.find((s) => s.id === user.shopId);
    if (!shop) {
      throw new Error("Shop record not found.");
    }

    const inputDigits = digitsOnly(verifyText);
    const userPhoneDigits = digitsOnly(user.phone);
    const shopPhoneDigits = digitsOnly(shop.phone);
    const shopEmailNorm = (shop.email || "").trim().toLowerCase();

    if (portal === "ADMIN") {
      const hasRegisteredContact =
        userPhoneDigits.length >= 6 || shopPhoneDigits.length >= 6 || shopEmailNorm.length >= 3;
      const phoneMatch =
        inputDigits.length >= 6 &&
        ((userPhoneDigits.length >= 6 && userPhoneDigits.endsWith(inputDigits)) ||
          (shopPhoneDigits.length >= 6 && shopPhoneDigits.endsWith(inputDigits)));
      const emailMatch =
        shopEmailNorm.length >= 3 && verifyText.trim().toLowerCase() === shopEmailNorm;
      const legacyCodeFallback =
        !hasRegisteredContact && verifyText.trim().toUpperCase() === shop.shopCode.toUpperCase();

      if (!phoneMatch && !emailMatch && !legacyCodeFallback) {
        throw new Error(
          "Verification failed. Registered Owner Mobile Number or Email does not match."
        );
      }
    } else {
      const hasEmpPhone = userPhoneDigits.length >= 6;
      const hasAnyPhone = hasEmpPhone || shopPhoneDigits.length >= 6;
      const phoneMatch =
        inputDigits.length >= 6 &&
        (hasEmpPhone
          ? userPhoneDigits.endsWith(inputDigits)
          : shopPhoneDigits.length >= 6 && shopPhoneDigits.endsWith(inputDigits));
      const legacyCodeFallback =
        !hasAnyPhone && verifyText.trim().toUpperCase() === shop.shopCode.toUpperCase();

      if (!phoneMatch && !legacyCodeFallback) {
        throw new Error("Verification failed. Registered Mobile Number does not match.");
      }
    }

    if (portal === "ADMIN") {
      if (newPassword.length < 4) {
        throw new Error("Please enter a new password (min 4 characters).");
      }
      user.passwordHash = hashLocalPassword(newPassword);
      user.updatedAt = Date.now();
      recordAudit(
        db,
        {
          action: "ADMIN_PASSWORD_RESET",
          actorId: user.id,
          actorName: user.name,
          actorRole: "ADMIN",
          detail: "Owner password recovered using verified shop credentials",
        },
        shop.id
      );
      saveLocalDb(db);
      return { ok: true, message: "Admin password updated! You can now sign in with your new password." };
    }

    db.notices.push({
      id: makeId("ntc"),
      shopId: shop.id,
      targetEmployeeId: "ADMINS",
      senderId: user.id,
      senderName: user.name,
      senderRole: "EMPLOYEE",
      category: "URGENT",
      title: `Password Reset Needed: ${user.name} (@${user.userId})`,
      body: `${user.name} requested a password reset from the login screen. Open Employees -> Edit to set a new password.`,
      createdAt: Date.now(),
    });
    saveLocalDb(db);
    return {
      ok: true,
      message: "Password reset alert sent to your Shop Owner. Please ask the Owner to set your new password.",
    };
  },

  fetchWorkspace(token: string): WorkspaceSnapshot {
    const { uid, shopId, role } = verifyLocalToken(token);
    const db = loadLocalDb();
    const shop = db.shops.find((s) => s.id === shopId);
    const currentUser = db.users.find((u) => u.id === uid && u.shopId === shopId);
    if (!shop || !currentUser) {
      throw new Error("Session account or shop not found.");
    }

    const nowMs = Date.now();
    if (runAutoShiftProtection(db, shop, nowMs)) {
      saveLocalDb(db);
    }

    if (role === "ADMIN") {
      const rawUsers = db.users.filter((u) => u.shopId === shopId);
      const shopUsers = rawUsers.map(sanitizeUser);
      const { stats: statsByEmployee, dailyChart } = computeEmployeeStats(db, shop, rawUsers, nowMs);
      const attendanceLogs = db.attendanceLogs
        .filter((l) => l.shopId === shopId)
        .sort((a, b) => b.checkInMs - a.checkInMs)
        .slice(0, 400);
      const walletTransactions = db.walletTransactions
        .filter((t) => t.shopId === shopId)
        .sort((a, b) => b.createdAt - a.createdAt)
        .slice(0, 400);
      const requests = db.requests
        .filter((r) => r.shopId === shopId)
        .sort((a, b) => b.createdAt - a.createdAt)
        .slice(0, 250);
      const notices = db.notices
        .filter((n) => n.shopId === shopId)
        .sort((a, b) => b.createdAt - a.createdAt)
        .slice(0, 150);

      return {
        shop,
        currentUser: sanitizeUser(currentUser),
        employees: shopUsers,
        attendanceLogs,
        walletTransactions,
        requests,
        notices,
        shopEvents: getShopOpenCloseEvents(db, shopId),
        auditLogs: getShopAuditLogs(db, shopId),
        statsByEmployee,
        dailyChart,
      };
    }

    const { stats: statsByEmployee } = computeEmployeeStats(db, shop, [currentUser], nowMs);
    const attendanceLogs = db.attendanceLogs
      .filter((l) => l.shopId === shopId && l.employeeId === uid)
      .sort((a, b) => b.checkInMs - a.checkInMs)
      .slice(0, 200);
    const walletTransactions = db.walletTransactions
      .filter((t) => t.shopId === shopId && t.employeeId === uid)
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, 200);
    const requests = db.requests
      .filter((r) => r.shopId === shopId && r.employeeId === uid)
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, 120);
    const notices = db.notices
      .filter(
        (n) =>
          n.shopId === shopId &&
          (n.targetEmployeeId === "ALL" || n.targetEmployeeId === uid || n.senderId === uid)
      )
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, 80);

    return {
      shop,
      currentUser: sanitizeUser(currentUser),
      employees: [sanitizeUser(currentUser)],
      attendanceLogs,
      walletTransactions,
      requests,
      notices,
      shopEvents: [],
      auditLogs: [],
      statsByEmployee,
      dailyChart: [],
    };
  },

  updateShopAdmin(token: string, patch: Partial<ShopProfile>): { shop: ShopProfile } {
    const { uid, shopId } = requireLocalAdmin(token);
    const db = loadLocalDb();
    const shop = db.shops.find((s) => s.id === shopId);
    const admin = db.users.find((u) => u.id === uid && u.shopId === shopId);
    if (!shop || !admin) {
      throw new Error("Shop not found.");
    }

    const now = Date.now();
    if (typeof patch.name === "string" && patch.name.trim()) shop.name = clampStr(patch.name, 120);
    if (typeof patch.address === "string") shop.address = clampStr(patch.address, 240);
    if (typeof patch.phone === "string") shop.phone = clampStr(patch.phone, 40);
    if (typeof patch.email === "string") shop.email = clampStr(patch.email, 120);
    if (typeof patch.latitude === "number" && Number.isFinite(patch.latitude)) shop.latitude = patch.latitude;
    if (typeof patch.longitude === "number" && Number.isFinite(patch.longitude)) shop.longitude = patch.longitude;
    if (patch.latitude === null) shop.latitude = null;
    if (patch.longitude === null) shop.longitude = null;
    if (patch.geofenceRadius !== undefined) {
      shop.geofenceRadius = Math.min(2000, Math.max(5, Math.round(Number(patch.geofenceRadius) || 15)));
    }
    if (typeof patch.preferredStart === "string" && patch.preferredStart) {
      shop.preferredStart = clampStr(patch.preferredStart, 8);
    }
    if (typeof patch.preferredEnd === "string" && patch.preferredEnd) {
      shop.preferredEnd = clampStr(patch.preferredEnd, 8);
    }
    if (patch.dailyTargetHours !== undefined) {
      shop.dailyTargetHours = Math.min(24, Math.max(1, Number(patch.dailyTargetHours) || 10));
    }
    if (patch.breakMinutes !== undefined) {
      shop.breakMinutes = Math.min(240, Math.max(0, Math.round(Number(patch.breakMinutes) || 0)));
    }
    if (patch.lateGraceMinutes !== undefined) {
      shop.lateGraceMinutes = Math.min(120, Math.max(0, Math.round(Number(patch.lateGraceMinutes) || 0)));
    }
    if (patch.earlyLeaveGraceMinutes !== undefined) {
      shop.earlyLeaveGraceMinutes = Math.min(120, Math.max(0, Math.round(Number(patch.earlyLeaveGraceMinutes) || 0)));
    }
    if (patch.overtimeMultiplier !== undefined) {
      shop.overtimeMultiplier = Math.min(3, Math.max(1, Number(patch.overtimeMultiplier) || 1.5));
    }
    if (Array.isArray(patch.weeklyHolidays)) {
      shop.weeklyHolidays = patch.weeklyHolidays.filter((d) => typeof d === "number" && d >= 0 && d <= 6);
    }
    if (Array.isArray(patch.shifts)) {
      shop.shifts = patch.shifts.slice(0, 12).map((s) => ({
        id: clampStr(s.id, 40) || makeId("shf"),
        name: clampStr(s.name, 60) || "Custom Shift",
        startTime: clampStr(s.startTime, 8) || "09:00",
        endTime: clampStr(s.endTime, 8) || "21:00",
        breakMinutes: Math.min(240, Math.max(0, Number(s.breakMinutes) || 0)),
        lateGraceMinutes: Math.min(120, Math.max(0, Number(s.lateGraceMinutes) || 10)),
        earlyLeaveGraceMinutes: Math.min(120, Math.max(0, Number(s.earlyLeaveGraceMinutes) || 10)),
        overtimeAfterMinutes: Math.min(1440, Math.max(60, Number(s.overtimeAfterMinutes) || 600)),
        weeklyHolidays: Array.isArray(s.weeklyHolidays) ? s.weeklyHolidays : [5],
      }));
    }
    if (typeof patch.lockEmployeeManualCheckIn === "boolean") {
      shop.lockEmployeeManualCheckIn = patch.lockEmployeeManualCheckIn;
    }
    if (typeof patch.autoGeofenceEnabled === "boolean") {
      shop.autoGeofenceEnabled = patch.autoGeofenceEnabled;
    }
    if (typeof patch.motivationalMessage === "string") {
      shop.motivationalMessage = clampStr(patch.motivationalMessage, 320);
    }

    if (typeof patch.isOpen === "boolean" && patch.isOpen !== shop.isOpen) {
      shop.isOpen = patch.isOpen;
      if (patch.isOpen) {
        shop.lastOpenedAt = now;
        shop.lastOpenedByName = admin.name;
        recordShopEvent(db, shopId, {
          action: "OPENED",
          timestamp: now,
          actorId: admin.id,
          actorName: admin.name,
          actorRole: "ADMIN",
          note: "Shop opened by Owner",
        });
      } else {
        shop.lastClosedAt = now;
        shop.lastClosedByName = admin.name;
        closeAllActiveOnShopClose(db, shop, now, admin.name);
        recordShopEvent(db, shopId, {
          action: "CLOSED",
          timestamp: now,
          actorId: admin.id,
          actorName: admin.name,
          actorRole: "ADMIN",
          approvedByName: admin.name,
          note: "Shop closed by Owner",
        });
      }
      recordAudit(
        db,
        {
          action: patch.isOpen ? "SHOP_OPENED" : "SHOP_CLOSED",
          actorId: admin.id,
          actorName: admin.name,
          actorRole: "ADMIN",
          detail: `${admin.name} marked shop as ${patch.isOpen ? "OPEN" : "CLOSED"}`,
        },
        shopId
      );
    } else {
      recordAudit(
        db,
        {
          action: "SHOP_SETTINGS_UPDATED",
          actorId: admin.id,
          actorName: admin.name,
          actorRole: "ADMIN",
          detail: "Updated shop profile, shifts, or geofence configuration",
        },
        shopId
      );
    }

    shop.updatedAt = now;
    saveLocalDb(db);
    return { shop };
  },

  addEmployeeAdmin(
    token: string,
    input: {
      name: string;
      userId: string;
      password: string;
      position: string;
      phone?: string;
      joiningDate?: string;
      responsibilities?: string;
      salaryType: SalaryType;
      shiftId?: string;
      shiftName: string;
      shiftStart: string;
      shiftEnd: string;
      workingHours: number;
      breakMinutes?: number;
      weeklyHoliday?: number;
      hourlyRateBdt: number;
      dailySalaryBdt?: number;
      monthlySalaryBdt: number;
      canManualCheckIn: boolean;
      canCloseShop: boolean;
    }
  ): { employee: TeamMember } {
    const { uid, shopId } = requireLocalAdmin(token);
    const name = clampStr(input.name, 100);
    const userId = normalizeUserId(input.userId);
    const password = typeof input.password === "string" ? input.password : "";
    const position = clampStr(input.position, 80) || "Sales Staff";
    const phone = clampStr(input.phone || "", 40);
    const joiningDate = clampStr(input.joiningDate || "", 12) || getDhakaDateStr(Date.now());
    const responsibilities = clampStr(input.responsibilities || "", 240);
    const salaryType: SalaryType =
      input.salaryType === "DAILY" || input.salaryType === "HOURLY" ? input.salaryType : "MONTHLY";
    const shiftId = clampStr(input.shiftId || "", 40) || undefined;
    const shiftName = clampStr(input.shiftName, 60) || "Full Day";
    const shiftStart = clampStr(input.shiftStart, 8) || "09:00";
    const shiftEnd = clampStr(input.shiftEnd, 8) || "21:00";
    const workingHours = Math.min(24, Math.max(1, Number(input.workingHours) || 10));
    const breakMinutes = Math.min(240, Math.max(0, Number(input.breakMinutes) || 30));
    const weeklyHoliday = typeof input.weeklyHoliday === "number" ? Math.min(6, Math.max(0, input.weeklyHoliday)) : 5;
    const hourlyRateBdt = Math.min(100000, Math.max(0, Number(input.hourlyRateBdt) || 0));
    const dailySalaryBdt = Math.min(500000, Math.max(0, Number(input.dailySalaryBdt) || 0));
    const monthlySalaryBdt = Math.min(5000000, Math.max(0, Number(input.monthlySalaryBdt) || 0));
    const canManualCheckIn = input.canManualCheckIn !== false;
    const canCloseShop = Boolean(input.canCloseShop);

    if (!name || userId.length < 3 || password.length < 4) {
      throw new Error("Employee name, User ID (min 3 chars), and Password (min 4 chars) are required.");
    }

    const db = loadLocalDb();
    const admin = db.users.find((u) => u.id === uid && u.shopId === shopId);
    if (!admin) {
      throw new Error("Admin not found.");
    }
    if (db.users.some((u) => u.userId === userId)) {
      throw new Error("This User ID already exists. Pick a unique Employee User ID.");
    }

    const existingStaffCount = db.users.filter((u) => u.shopId === shopId && u.role === "EMPLOYEE").length;
    const employeeCode = `EMP-${String(101 + existingStaffCount).padStart(3, "0")}`;
    const now = Date.now();
    const emp: LocalStoredUser = {
      id: makeId("emp"),
      shopId,
      employeeCode,
      userId,
      passwordHash: hashLocalPassword(password),
      role: "EMPLOYEE",
      status: "ACTIVE",
      name,
      position,
      phone,
      joiningDate,
      responsibilities,
      salaryType,
      hourlyRateBdt,
      dailySalaryBdt,
      monthlySalaryBdt,
      shiftId,
      shiftName,
      shiftStart,
      shiftEnd,
      workingHours,
      breakMinutes,
      weeklyHoliday,
      canManualCheckIn,
      canCloseShop,
      isCheckedIn: false,
      lastCheckInMs: null,
      createdAt: now,
      updatedAt: now,
    };

    db.users.push(emp);
    recordAudit(
      db,
      {
        action: "EMPLOYEE_CREATED",
        actorId: admin.id,
        actorName: admin.name,
        actorRole: "ADMIN",
        targetName: emp.name,
        detail: `Added ${emp.name} (${emp.employeeCode}, ${emp.position}, ${emp.salaryType})`,
      },
      shopId
    );
    saveLocalDb(db);
    return { employee: sanitizeUser(emp) };
  },

  updateEmployeeAdmin(
    token: string,
    employeeId: string,
    patch: Partial<{
      name: string;
      position: string;
      phone: string;
      joiningDate: string;
      responsibilities: string;
      salaryType: SalaryType;
      shiftId: string;
      shiftName: string;
      shiftStart: string;
      shiftEnd: string;
      workingHours: number;
      breakMinutes: number;
      weeklyHoliday: number;
      hourlyRateBdt: number;
      dailySalaryBdt: number;
      monthlySalaryBdt: number;
      canManualCheckIn: boolean;
      canCloseShop: boolean;
      status: StaffStatus;
      newPassword: string;
      resetFace: boolean;
    }>
  ): { employee: TeamMember } {
    const { uid, shopId } = requireLocalAdmin(token);
    const db = loadLocalDb();
    const admin = db.users.find((u) => u.id === uid && u.shopId === shopId);
    const emp = db.users.find((u) => u.id === employeeId && u.shopId === shopId);
    if (!admin || !emp) {
      throw new Error("Employee not found.");
    }

    if (typeof patch.name === "string" && patch.name.trim()) emp.name = clampStr(patch.name, 100);
    if (typeof patch.position === "string" && patch.position.trim()) emp.position = clampStr(patch.position, 80);
    if (typeof patch.phone === "string") emp.phone = clampStr(patch.phone, 40);
    if (typeof patch.joiningDate === "string" && patch.joiningDate) emp.joiningDate = clampStr(patch.joiningDate, 12);
    if (typeof patch.responsibilities === "string") emp.responsibilities = clampStr(patch.responsibilities, 240);
    if (patch.salaryType === "MONTHLY" || patch.salaryType === "DAILY" || patch.salaryType === "HOURLY") {
      emp.salaryType = patch.salaryType;
    }
    if (typeof patch.shiftId === "string") emp.shiftId = clampStr(patch.shiftId, 40) || undefined;
    if (typeof patch.shiftName === "string" && patch.shiftName.trim()) emp.shiftName = clampStr(patch.shiftName, 60);
    if (typeof patch.shiftStart === "string" && patch.shiftStart) emp.shiftStart = clampStr(patch.shiftStart, 8);
    if (typeof patch.shiftEnd === "string" && patch.shiftEnd) emp.shiftEnd = clampStr(patch.shiftEnd, 8);
    if (patch.workingHours !== undefined) {
      emp.workingHours = Math.min(24, Math.max(1, Number(patch.workingHours) || 10));
    }
    if (patch.breakMinutes !== undefined) {
      emp.breakMinutes = Math.min(240, Math.max(0, Number(patch.breakMinutes) || 0));
    }
    if (typeof patch.weeklyHoliday === "number") {
      emp.weeklyHoliday = Math.min(6, Math.max(0, patch.weeklyHoliday));
    }
    if (patch.hourlyRateBdt !== undefined) {
      emp.hourlyRateBdt = Math.min(100000, Math.max(0, Number(patch.hourlyRateBdt) || 0));
    }
    if (patch.dailySalaryBdt !== undefined) {
      emp.dailySalaryBdt = Math.min(500000, Math.max(0, Number(patch.dailySalaryBdt) || 0));
    }
    if (patch.monthlySalaryBdt !== undefined) {
      emp.monthlySalaryBdt = Math.min(5000000, Math.max(0, Number(patch.monthlySalaryBdt) || 0));
    }
    if (typeof patch.canManualCheckIn === "boolean") emp.canManualCheckIn = patch.canManualCheckIn;
    if (typeof patch.canCloseShop === "boolean") emp.canCloseShop = patch.canCloseShop;
    if (patch.status === "ACTIVE" || patch.status === "SUSPENDED") emp.status = patch.status;
    if (typeof patch.newPassword === "string" && patch.newPassword.length >= 4) {
      emp.passwordHash = hashLocalPassword(patch.newPassword);
    }
    if (patch.resetFace === true) {
      emp.faceDescriptor = null;
      emp.faceEnrolledAt = null;
    }
    emp.updatedAt = Date.now();

    recordAudit(
      db,
      {
        action: patch.resetFace === true ? "EMPLOYEE_FACE_RESET" : "EMPLOYEE_UPDATED",
        actorId: admin.id,
        actorName: admin.name,
        actorRole: "ADMIN",
        targetName: emp.name,
        detail:
          patch.resetFace === true
            ? `${admin.name} reset biometric face enrollment for ${emp.name}`
            : `Updated profile / schedule / permissions for ${emp.name} (${emp.status})`,
      },
      shopId
    );
    saveLocalDb(db);
    return { employee: sanitizeUser(emp) };
  },

  deleteEmployeeAdmin(token: string, employeeId: string): { ok: boolean } {
    const { uid, shopId } = requireLocalAdmin(token);
    if (employeeId === uid) {
      throw new Error("Cannot delete the primary owner account.");
    }
    const db = loadLocalDb();
    const admin = db.users.find((u) => u.id === uid && u.shopId === shopId);
    const target = db.users.find((u) => u.id === employeeId && u.shopId === shopId);
    if (!target) {
      throw new Error("Employee not found.");
    }
    if (target.role === "ADMIN") {
      throw new Error("Cannot remove an Admin / Owner account.");
    }
    const now = Date.now();
    for (const log of db.attendanceLogs) {
      if (log.shopId === shopId && log.employeeId === employeeId && log.status === "ACTIVE") {
        const outMs = Math.max(now, log.checkInMs + 1000);
        const shopRef = db.shops.find((s) => s.id === shopId);
        if (shopRef) applyLogCloseMetrics(log, target, shopRef, outMs);
        log.checkOutMs = outMs;
        log.checkOutSource = "ADMIN_OVERRIDE";
        log.status = "COMPLETED";
        log.adminNote = log.adminNote || "Closed upon staff removal";
        log.updatedAt = now;
      }
    }
    db.users = db.users.filter((u) => !(u.id === employeeId && u.shopId === shopId));
    if (admin) {
      recordAudit(
        db,
        {
          action: "EMPLOYEE_DELETED",
          actorId: admin.id,
          actorName: admin.name,
          actorRole: "ADMIN",
          targetName: target.name,
          detail: `Removed employee account ${target.name} (@${target.userId})`,
        },
        shopId
      );
    }
    saveLocalDb(db);
    return { ok: true };
  },

  createWalletTxAdmin(
    token: string,
    input: {
      employeeId: string;
      type: WalletTxType;
      amountBdt: number;
      method: PaymentMethod;
      paymentStatus?: PaymentStatus;
      reasonCategory: string;
      note: string;
    }
  ): { transaction: WalletTransaction } {
    const { uid, shopId } = requireLocalAdmin(token);
    const employeeId = clampStr(input.employeeId, 80);
    const allowedTx: WalletTxType[] = [
      "SALARY_PAYOUT",
      "ADVANCE_SALARY",
      "FINE_CUT",
      "BONUS",
      "OVERTIME",
      "ADJUSTMENT",
    ];
    const type: WalletTxType = allowedTx.includes(input.type) ? input.type : "SALARY_PAYOUT";
    const amountBdt = Math.min(5000000, Math.max(1, Math.round(Number(input.amountBdt) || 0)));
    const method: PaymentMethod =
      input.method === "BKASH" || input.method === "NAGAD" || input.method === "BANK" || input.method === "DEDUCTION"
        ? input.method
        : type === "FINE_CUT"
          ? "DEDUCTION"
          : "CASH";
    const paymentStatus: PaymentStatus =
      input.paymentStatus === "PARTIAL" || input.paymentStatus === "PENDING" ? input.paymentStatus : "COMPLETED";
    const rawReason = clampStr(input.reasonCategory, 80);
    const note = clampStr(input.note, 300);

    if (type === "FINE_CUT" && !rawReason && !note) {
      throw new Error("A recorded reason is required for every fine or deduction.");
    }
    if (type === "FINE_CUT" && rawReason === "Other" && !note) {
      throw new Error("Please provide details for 'Other' deduction reason.");
    }

    const reasonCategory =
      rawReason ||
      (type === "FINE_CUT" ? "Discipline / Late" : type === "ADVANCE_SALARY" ? "Advance Salary" : "Salary Payout");

    const db = loadLocalDb();
    const admin = db.users.find((u) => u.id === uid && u.shopId === shopId);
    const emp = db.users.find((u) => u.id === employeeId && u.shopId === shopId);
    if (!admin || !emp) {
      throw new Error("Employee not found.");
    }

    const now = Date.now();
    const tx: WalletTransaction = {
      id: makeId("wtx"),
      txCode: `TXN-${String(now).slice(-6)}`,
      shopId,
      employeeId: emp.id,
      employeeName: emp.name,
      type,
      amountBdt,
      method,
      paymentStatus,
      reasonCategory,
      note: note || reasonCategory,
      actorId: admin.id,
      actorName: admin.name,
      createdAt: now,
    };
    db.walletTransactions.push(tx);

    const noticeCategory: NoticeCategory = type === "FINE_CUT" ? "FINE_NOTICE" : "PAYOUT";
    const noticeTitle =
      type === "FINE_CUT"
        ? `Salary Cut / Fine: -৳${amountBdt} (${reasonCategory})`
        : type === "ADVANCE_SALARY"
          ? `Advance Salary Issued: ৳${amountBdt} (${method})`
          : type === "BONUS" || type === "OVERTIME" || type === "ADJUSTMENT"
            ? `${type === "ADJUSTMENT" ? "Wallet Adjustment" : "Bonus Added"}: +৳${amountBdt} (${reasonCategory})`
            : `Salary Paid (${paymentStatus}): ৳${amountBdt} (${method})`;

    db.notices.push({
      id: makeId("ntc"),
      shopId,
      targetEmployeeId: emp.id,
      senderId: admin.id,
      senderName: admin.name,
      senderRole: "ADMIN",
      category: noticeCategory,
      title: noticeTitle,
      body: note || reasonCategory,
      createdAt: now,
    });

    recordAudit(
      db,
      {
        action: `WALLET_${type}`,
        actorId: admin.id,
        actorName: admin.name,
        actorRole: "ADMIN",
        targetName: emp.name,
        detail: `${tx.txCode}: ${type} ৳${amountBdt} (${reasonCategory})`,
      },
      shopId
    );
    saveLocalDb(db);
    return { transaction: tx };
  },

  toggleEmployeeAttendanceAdmin(token: string, employeeId: string): { ok: boolean; isCheckedIn: boolean } {
    const { uid, shopId } = requireLocalAdmin(token);
    const db = loadLocalDb();
    const shop = db.shops.find((s) => s.id === shopId);
    const admin = db.users.find((u) => u.id === uid && u.shopId === shopId);
    const emp = db.users.find((u) => u.id === employeeId && u.shopId === shopId);
    if (!shop || !admin || !emp) {
      throw new Error("Employee not found.");
    }

    const now = Date.now();
    const activeLog = db.attendanceLogs.find(
      (l) => l.shopId === shopId && l.employeeId === emp.id && l.status === "ACTIVE"
    );

    if (activeLog) {
      const outMs = Math.max(now, activeLog.checkInMs + 1000);
      applyLogCloseMetrics(activeLog, emp, shop, outMs);
      activeLog.checkOutMs = outMs;
      activeLog.checkOutSource = "ADMIN_OVERRIDE";
      activeLog.status = "APPROVED";
      activeLog.adminNote = `Checked out by ${admin.name}`;
      activeLog.updatedAt = now;
      emp.isCheckedIn = false;
      emp.updatedAt = now;
    } else {
      const metrics = evaluateAttendanceMetrics(emp, shop, now, null);
      db.attendanceLogs.push({
        id: makeId("att"),
        shopId,
        employeeId: emp.id,
        employeeName: emp.name,
        checkInMs: now,
        checkOutMs: null,
        source: "ADMIN_OVERRIDE",
        status: "ACTIVE",
        breakMinutes: 0,
        lateMinutes: metrics.lateMinutes,
        earlyLeaveMinutes: 0,
        overtimeMinutes: 0,
        notes: `Checked in by Admin (${admin.name})`,
        createdAt: now,
        updatedAt: now,
      });
      emp.isCheckedIn = true;
      emp.lastCheckInMs = now;
      emp.updatedAt = now;
    }

    recordAudit(
      db,
      {
        action: emp.isCheckedIn ? "ADMIN_CHECKIN" : "ADMIN_CHECKOUT",
        actorId: admin.id,
        actorName: admin.name,
        actorRole: "ADMIN",
        targetName: emp.name,
        detail: `${admin.name} marked ${emp.name} as ${emp.isCheckedIn ? "Checked In" : "Checked Out"}`,
      },
      shopId
    );
    saveLocalDb(db);
    return { ok: true, isCheckedIn: emp.isCheckedIn };
  },

  updateAttendanceAdmin(
    token: string,
    logId: string,
    patch: {
      status?: "APPROVED" | "REJECTED";
      adminNote?: string;
      checkInMs?: number;
      checkOutMs?: number;
    }
  ): { log: TeamAttendanceLog } {
    const { uid, shopId } = requireLocalAdmin(token);
    const db = loadLocalDb();
    const shop = db.shops.find((s) => s.id === shopId);
    const admin = db.users.find((u) => u.id === uid && u.shopId === shopId);
    const log = db.attendanceLogs.find((l) => l.id === logId && l.shopId === shopId);
    if (!shop || !admin || !log) {
      throw new Error("Attendance log not found.");
    }
    const emp = db.users.find((u) => u.id === log.employeeId && u.shopId === shopId);

    if (typeof patch.checkInMs === "number" && Number.isFinite(patch.checkInMs)) {
      log.checkInMs = patch.checkInMs;
    }
    if (typeof patch.checkOutMs === "number" && Number.isFinite(patch.checkOutMs)) {
      log.checkOutMs = Math.max(patch.checkOutMs, log.checkInMs + 60000);
      if (log.status === "ACTIVE") {
        log.status = "APPROVED";
        if (emp) emp.isCheckedIn = false;
      }
    }
    if (patch.status === "APPROVED" || patch.status === "REJECTED") {
      log.status = patch.status;
    }
    if (typeof patch.adminNote === "string") {
      log.adminNote = clampStr(patch.adminNote, 300);
    }
    if (emp) {
      const m = evaluateAttendanceMetrics(emp, shop, log.checkInMs, log.checkOutMs);
      log.breakMinutes = m.breakMinutes;
      log.lateMinutes = m.lateMinutes;
      log.earlyLeaveMinutes = m.earlyLeaveMinutes;
      log.overtimeMinutes = m.overtimeMinutes;
    }
    log.updatedAt = Date.now();

    recordAudit(
      db,
      {
        action: "ATTENDANCE_CORRECTED",
        actorId: admin.id,
        actorName: admin.name,
        actorRole: "ADMIN",
        targetName: log.employeeName,
        detail: `Updated attendance ${log.id} (${log.status})`,
      },
      shopId
    );
    saveLocalDb(db);
    return { log };
  },

  deleteAttendanceAdmin(token: string, logId: string): { ok: boolean } {
    const { uid, shopId } = requireLocalAdmin(token);
    const db = loadLocalDb();
    const admin = db.users.find((u) => u.id === uid && u.shopId === shopId);
    const log = db.attendanceLogs.find((l) => l.id === logId && l.shopId === shopId);
    if (!log) {
      throw new Error("Attendance log not found.");
    }
    if (log.status === "ACTIVE") {
      const emp = db.users.find((u) => u.id === log.employeeId);
      if (emp) emp.isCheckedIn = false;
    }
    db.attendanceLogs = db.attendanceLogs.filter((l) => l.id !== logId);
    if (admin) {
      recordAudit(
        db,
        {
          action: "ATTENDANCE_DELETED",
          actorId: admin.id,
          actorName: admin.name,
          actorRole: "ADMIN",
          targetName: log.employeeName,
          detail: `Deleted attendance record ${log.id}`,
        },
        shopId
      );
    }
    saveLocalDb(db);
    return { ok: true };
  },

  reviewRequestAdmin(
    token: string,
    requestId: string,
    input: { status: "APPROVED" | "REJECTED"; adminReply?: string; closeImmediately?: boolean }
  ): { request: TeamStaffRequest } {
    const { uid, shopId } = requireLocalAdmin(token);
    const status: RequestStatus = input.status === "APPROVED" ? "APPROVED" : "REJECTED";
    const adminReply = clampStr(input.adminReply || "", 400);

    const db = loadLocalDb();
    const admin = db.users.find((u) => u.id === uid && u.shopId === shopId);
    const staffReq = db.requests.find((r) => r.id === requestId && r.shopId === shopId);
    const shop = db.shops.find((s) => s.id === shopId);
    if (!admin || !staffReq || !shop) {
      throw new Error("Request not found.");
    }

    const now = Date.now();
    staffReq.status = status;
    staffReq.adminReply = adminReply;
    staffReq.reviewedByName = admin.name;
    staffReq.updatedAt = now;
    const nextHist: RequestHistoryEntry = {
      action: status,
      actorName: admin.name,
      timestamp: now,
      note: adminReply || undefined,
    };
    staffReq.history = [...(staffReq.history || []), nextHist];

    if (staffReq.type === "CLOSE_SHOP" && status === "APPROVED") {
      const emp = db.users.find((u) => u.id === staffReq.employeeId && u.shopId === shopId);
      if (emp) {
        emp.canCloseShop = true;
        emp.updatedAt = now;
      }
      if (input.closeImmediately) {
        shop.isOpen = false;
        shop.lastClosedAt = now;
        shop.lastClosedByName = `${staffReq.employeeName} (Approved by ${admin.name})`;
        shop.updatedAt = now;
        recordShopEvent(db, shopId, {
          action: "CLOSED",
          timestamp: now,
          actorId: staffReq.employeeId,
          actorName: staffReq.employeeName,
          actorRole: "EMPLOYEE",
          approvedByName: admin.name,
          note: adminReply || "Closed via approved CLOSE_SHOP request",
        });
      }
    }

    db.notices.push({
      id: makeId("ntc"),
      shopId,
      targetEmployeeId: staffReq.employeeId,
      senderId: admin.id,
      senderName: admin.name,
      senderRole: "ADMIN",
      category: status === "APPROVED" ? "SHIFT" : "URGENT",
      title: `Request ${status} (${staffReq.requestCode}): ${staffReq.title}`,
      body: adminReply || `Your ${staffReq.type} request was ${status.toLowerCase()} by Owner.`,
      createdAt: now,
    });

    recordAudit(
      db,
      {
        action: `REQUEST_${status}`,
        actorId: admin.id,
        actorName: admin.name,
        actorRole: "ADMIN",
        targetName: staffReq.employeeName,
        detail: `${staffReq.requestCode} (${staffReq.type}) -> ${status}`,
      },
      shopId
    );
    saveLocalDb(db);
    return { request: staffReq };
  },

  sendNoticeAdmin(
    token: string,
    input: {
      targetEmployeeId: string;
      category: NoticeCategory;
      title: string;
      body: string;
    }
  ): { notice: ShopNotice } {
    const { uid, shopId } = requireLocalAdmin(token);
    const targetEmployeeId = clampStr(input.targetEmployeeId, 80) || "ALL";
    const category: NoticeCategory =
      input.category === "URGENT" || input.category === "SHIFT" || input.category === "MOTIVATION"
        ? input.category
        : "MOTIVATION";
    const title = clampStr(input.title, 140);
    const message = clampStr(input.body, 500);
    if (!title || !message) {
      throw new Error("Title and message are required.");
    }

    const db = loadLocalDb();
    const admin = db.users.find((u) => u.id === uid && u.shopId === shopId);
    const shop = db.shops.find((s) => s.id === shopId);
    if (!admin || !shop) {
      throw new Error("Admin or shop not found.");
    }

    if (category === "MOTIVATION" && targetEmployeeId === "ALL") {
      shop.motivationalMessage = message;
      shop.updatedAt = Date.now();
    }

    const notice: ShopNotice = {
      id: makeId("ntc"),
      shopId,
      targetEmployeeId,
      senderId: admin.id,
      senderName: admin.name,
      senderRole: "ADMIN",
      category,
      title,
      body: message,
      createdAt: Date.now(),
    };
    db.notices.push(notice);
    saveLocalDb(db);
    return { notice };
  },

  deleteNoticeAdmin(token: string, noticeId: string): { ok: boolean } {
    const { shopId } = requireLocalAdmin(token);
    const db = loadLocalDb();
    const notice = db.notices.find((n) => n.id === noticeId && n.shopId === shopId);
    if (!notice) {
      throw new Error("Notice not found.");
    }
    db.notices = db.notices.filter((n) => n.id !== noticeId);
    saveLocalDb(db);
    return { ok: true };
  },

  cancelEmployeeRequest(token: string, requestId: string): { ok: boolean } {
    const { uid, shopId } = verifyLocalToken(token);
    const db = loadLocalDb();
    const req = db.requests.find((r) => r.id === requestId && r.shopId === shopId);
    if (!req) {
      throw new Error("Request not found.");
    }
    if (req.employeeId !== uid) {
      throw new Error("You can only cancel your own requests.");
    }
    if (req.status !== "PENDING") {
      throw new Error("Only pending requests can be cancelled.");
    }
    db.requests = db.requests.filter((r) => r.id !== requestId);
    saveLocalDb(db);
    return { ok: true };
  },

  deleteRequestAdmin(token: string, requestId: string): { ok: boolean } {
    const { uid, shopId } = requireLocalAdmin(token);
    const db = loadLocalDb();
    const admin = db.users.find((u) => u.id === uid && u.shopId === shopId);
    const req = db.requests.find((r) => r.id === requestId && r.shopId === shopId);
    if (!req) {
      throw new Error("Request not found.");
    }
    db.requests = db.requests.filter((r) => !(r.id === requestId && r.shopId === shopId));
    if (admin) {
      recordAudit(
        db,
        {
          action: "REQUEST_DELETED",
          actorId: admin.id,
          actorName: admin.name,
          actorRole: "ADMIN",
          targetName: req.employeeName,
          detail: `Removed request ${req.requestCode} (${req.status})`,
        },
        shopId
      );
    }
    saveLocalDb(db);
    return { ok: true };
  },

  clearResolvedRequestsAdmin(token: string): { ok: boolean; removedIds: string[] } {
    const { uid, shopId } = requireLocalAdmin(token);
    const db = loadLocalDb();
    const admin = db.users.find((u) => u.id === uid && u.shopId === shopId);
    const removedIds = db.requests
      .filter((r) => r.shopId === shopId && (r.status === "APPROVED" || r.status === "REJECTED"))
      .map((r) => r.id);
    if (removedIds.length === 0) {
      return { ok: true, removedIds: [] };
    }
    const removeSet = new Set(removedIds);
    db.requests = db.requests.filter((r) => !(r.shopId === shopId && removeSet.has(r.id)));
    if (admin) {
      recordAudit(
        db,
        {
          action: "REQUESTS_CLEARED",
          actorId: admin.id,
          actorName: admin.name,
          actorRole: "ADMIN",
          detail: `Cleared ${removedIds.length} approved/rejected staff requests`,
        },
        shopId
      );
    }
    saveLocalDb(db);
    return { ok: true, removedIds };
  },

  exportSyncCode(token: string): { code: string; shopName: string; userCount: number } {
    const { shopId } = requireLocalAdmin(token);
    const db = loadLocalDb();
    const shop = db.shops.find((s) => s.id === shopId);
    if (!shop) {
      throw new Error("Shop not found.");
    }
    const shopUsers = db.users.filter((u) => u.shopId === shopId);
    const payload = {
      exportedAt: Date.now(),
      schemaVersion: db.schemaVersion,
      shop,
      users: shopUsers,
    };
    const bytes = new TextEncoder().encode(JSON.stringify(payload));
    let bin = "";
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return {
      code: `STM3:${btoa(bin)}`,
      shopName: shop.name,
      userCount: shopUsers.length,
    };
  },

  importSyncBundle(rawInput: string | Record<string, unknown>): {
    shopName: string;
    userCount: number;
    staffIds: string[];
  } {
    let parsed: {
      shop?: ShopProfile;
      users?: LocalStoredUser[];
      attendanceLogs?: TeamAttendanceLog[];
      walletTransactions?: WalletTransaction[];
      requests?: TeamStaffRequest[];
      notices?: ShopNotice[];
      shopEvents?: ShopOpenCloseEvent[];
    };

    if (typeof rawInput === "string") {
      const trimmed = rawInput.trim();
      if (!trimmed) {
        throw new Error("Please paste a valid Shop Sync Code (STM3:...) or JSON backup.");
      }
      if (trimmed.startsWith("STM3:")) {
        try {
          const bin = atob(trimmed.slice(5).trim());
          const bytes = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
          parsed = JSON.parse(new TextDecoder().decode(bytes));
        } catch {
          throw new Error("Invalid or corrupted STM3 Sync Code.");
        }
      } else {
        try {
          parsed = JSON.parse(trimmed);
        } catch {
          throw new Error("Invalid JSON backup or Sync Code format.");
        }
      }
    } else {
      parsed = rawInput as typeof parsed;
    }

    if (!parsed || !parsed.shop || !parsed.shop.id || !Array.isArray(parsed.users) || parsed.users.length === 0) {
      throw new Error("Sync data does not contain a valid shop and user list.");
    }

    const incomingShop = parsed.shop;
    const validUsers = parsed.users.filter((u) => u && u.id && u.userId && typeof u.passwordHash === "string" && u.passwordHash.length > 0);
    if (validUsers.length === 0) {
      throw new Error("Backup is missing encrypted login credentials (passwordHash). Export using 'Share Sync Code' or Backup v3.");
    }

    const db = loadLocalDb();
    db.shops = [...db.shops.filter((s) => s.id !== incomingShop.id), incomingShop];
    db.users = [...db.users.filter((u) => u.shopId !== incomingShop.id), ...validUsers];

    if (Array.isArray(parsed.attendanceLogs)) {
      db.attendanceLogs = [
        ...db.attendanceLogs.filter((l) => l.shopId !== incomingShop.id),
        ...parsed.attendanceLogs.filter((l) => l.shopId === incomingShop.id),
      ];
    }
    if (Array.isArray(parsed.walletTransactions)) {
      db.walletTransactions = [
        ...db.walletTransactions.filter((t) => t.shopId !== incomingShop.id),
        ...parsed.walletTransactions.filter((t) => t.shopId === incomingShop.id),
      ];
    }
    if (Array.isArray(parsed.requests)) {
      db.requests = [
        ...db.requests.filter((r) => r.shopId !== incomingShop.id),
        ...parsed.requests.filter((r) => r.shopId === incomingShop.id),
      ];
    }
    if (Array.isArray(parsed.notices)) {
      db.notices = [
        ...db.notices.filter((n) => n.shopId !== incomingShop.id),
        ...parsed.notices.filter((n) => n.shopId === incomingShop.id),
      ];
    }

    saveLocalDb(db);
    return {
      shopName: incomingShop.name,
      userCount: validUsers.length,
      staffIds: validUsers.map((u) => `${u.userId} (${u.role})`),
    };
  },

  exportShopBackup(token: string) {
    const { shopId } = requireLocalAdmin(token);
    const db = loadLocalDb();
    const shop = db.shops.find((s) => s.id === shopId);
    if (!shop) {
      throw new Error("Shop not found.");
    }
    return {
      exportedAt: Date.now(),
      schemaVersion: db.schemaVersion,
      shop,
      users: db.users.filter((u) => u.shopId === shopId),
      attendanceLogs: db.attendanceLogs.filter((l) => l.shopId === shopId),
      walletTransactions: db.walletTransactions.filter((t) => t.shopId === shopId),
      requests: db.requests.filter((r) => r.shopId === shopId),
      notices: db.notices.filter((n) => n.shopId === shopId),
      shopEvents: getShopOpenCloseEvents(db, shopId),
    };
  },

  restoreShopBackup(token: string, payload: unknown): { ok: boolean } {
    const { uid, shopId } = requireLocalAdmin(token);
    const snap = payload as {
      shop?: { id?: string };
      users?: LocalStoredUser[];
      attendanceLogs?: TeamAttendanceLog[];
      walletTransactions?: WalletTransaction[];
      requests?: TeamStaffRequest[];
    } | null;
    if (!snap || typeof snap !== "object" || !snap.shop || snap.shop.id !== shopId) {
      throw new Error("Backup file does not match this shop account.");
    }
    const db = loadLocalDb();
    const admin = db.users.find((u) => u.id === uid && u.shopId === shopId);
    if (!admin) {
      throw new Error("Admin not found.");
    }

    if (Array.isArray(snap.users)) {
      const withHash = snap.users.filter((u) => u && u.id && u.shopId === shopId && typeof u.passwordHash === "string" && u.passwordHash);
      if (withHash.length > 0) {
        db.users = [...db.users.filter((u) => u.shopId !== shopId), ...withHash];
      }
    }
    if (Array.isArray(snap.attendanceLogs)) {
      db.attendanceLogs = [
        ...db.attendanceLogs.filter((l) => l.shopId !== shopId),
        ...snap.attendanceLogs.filter((l) => l.shopId === shopId),
      ];
    }
    if (Array.isArray(snap.walletTransactions)) {
      db.walletTransactions = [
        ...db.walletTransactions.filter((t) => t.shopId !== shopId),
        ...snap.walletTransactions.filter((t) => t.shopId === shopId),
      ];
    }
    if (Array.isArray(snap.requests)) {
      db.requests = [
        ...db.requests.filter((r) => r.shopId !== shopId),
        ...snap.requests.filter((r) => r.shopId === shopId),
      ];
    }

    recordAudit(
      db,
      {
        action: "BACKUP_RESTORED",
        actorId: admin.id,
        actorName: admin.name,
        actorRole: "ADMIN",
        detail: "Restored shop attendance, ledger, and requests from JSON backup",
      },
      shopId
    );
    saveLocalDb(db);
    return { ok: true };
  },

  employeeClockToggle(
    token: string,
    gpsInput?: {
      latitude?: number;
      longitude?: number;
      accuracy?: number;
      isMocked?: boolean;
      clientTimestampMs?: number;
    }
  ): { ok: boolean; isCheckedIn: boolean } {
    const { uid, shopId } = verifyLocalToken(token);
    const db = loadLocalDb();
    const shop = db.shops.find((s) => s.id === shopId);
    const user = db.users.find((u) => u.id === uid && u.shopId === shopId);
    if (!shop || !user) {
      throw new Error("Account not found.");
    }

    if (user.role === "EMPLOYEE" && (shop.lockEmployeeManualCheckIn || !user.canManualCheckIn)) {
      throw new Error("Manual Check-In is locked by the Shop Owner. Use automatic geofence or ask Admin.");
    }

    const now = Date.now();
    const activeLog = db.attendanceLogs.find(
      (l) => l.shopId === shopId && l.employeeId === user.id && l.status === "ACTIVE"
    );

    if (gpsInput?.isMocked) {
      db.notices.push({
        id: makeId("ntc"),
        shopId,
        targetEmployeeId: "ADMINS",
        senderId: user.id,
        senderName: user.name,
        senderRole: user.role,
        category: "URGENT",
        title: `🚨 ফেক GPS সতর্কতা: ${user.name}`,
        body: `${user.name} ম্যানুয়াল Check-In করার সময় ফেক/মক GPS ব্যবহার করার চেষ্টা করেছে।`,
        createdAt: now,
      });
      recordAudit(
        db,
        {
          action: "ANTI_CHEAT_MOCK_GPS_BLOCKED",
          actorId: user.id,
          actorName: user.name,
          actorRole: user.role,
          detail: "Blocked manual clock toggle due to mock GPS provider",
        },
        shopId
      );
      saveLocalDb(db);
      throw new Error("ফেক / মক GPS শনাক্ত হয়েছে! আসল GPS ছাড়া হাজিরা দেওয়া যাবে না।");
    }

    if (activeLog) {
      const outMs = Math.max(now, activeLog.checkInMs + 1000);
      const m = applyLogCloseMetrics(activeLog, user, shop, outMs);
      activeLog.checkOutMs = outMs;
      activeLog.checkOutSource = "MANUAL";
      activeLog.status = "COMPLETED";
      activeLog.updatedAt = now;
      user.isCheckedIn = false;
      user.updatedAt = now;
      db.notices.push({
        id: makeId("ntc"),
        shopId,
        targetEmployeeId: "ADMINS",
        senderId: user.id,
        senderName: user.name,
        senderRole: user.role,
        category: "SHIFT",
        title: `Employee Checked Out: ${user.name}`,
        body: `Worked session ended manually. Overtime: ${m.overtimeMinutes}m.`,
        createdAt: now,
      });
    } else {
      let verifiedDist: number | undefined;
      let geofenceVerified = false;
      const hasShopGps = shop.latitude !== null && shop.longitude !== null;
      if (user.role === "EMPLOYEE" && hasShopGps && shop.latitude !== null && shop.longitude !== null) {
        const lat = Number(gpsInput?.latitude);
        const lng = Number(gpsInput?.longitude);
        const acc = Number(gpsInput?.accuracy ?? 999);
        if (!Number.isFinite(lat) || !Number.isFinite(lng) || acc <= 0 || acc > 150) {
          throw new Error(
            "দোকানের GPS লোকেশন চালু ও স্থির না থাকলে Check-In করা যাবে না। লোকেশন চালু করে পুনরায় চেষ্টা করুন।"
          );
        }
        verifiedDist = Math.round(haversineMeters(lat, lng, shop.latitude, shop.longitude));
        const allowedDist = Math.max(15, (shop.geofenceRadius || 15) + 5);
        if (verifiedDist > allowedDist) {
          recordAudit(
            db,
            {
              action: "REMOTE_CHECKIN_BLOCKED",
              actorId: user.id,
              actorName: user.name,
              actorRole: user.role,
              detail: `Blocked remote manual check-in (${verifiedDist}m > ${allowedDist}m)`,
            },
            shopId
          );
          saveLocalDb(db);
          throw new Error(
            `দোকানের সীমানার বাইরে থেকে Check-In করা যাবে না! আপনি দোকান থেকে ${verifiedDist} মিটার দূরে আছেন (অনুমোদিত ${allowedDist} মি.)।`
          );
        }
        geofenceVerified = true;
      }

      let notes: string | undefined;
      let flags: IntegrityFlag[] | undefined;
      if (
        typeof gpsInput?.clientTimestampMs === "number" &&
        Number.isFinite(gpsInput.clientTimestampMs) &&
        Math.abs(now - gpsInput.clientTimestampMs) > 180_000
      ) {
        flags = ["TIME_TAMPER"];
        notes = appendIntegrityFlagToNotes("Clock tamper detected at check-in", "TIME_TAMPER");
        db.notices.push({
          id: makeId("ntc"),
          shopId,
          targetEmployeeId: "ADMINS",
          senderId: user.id,
          senderName: user.name,
          senderRole: user.role,
          category: "URGENT",
          title: `🚨 ঘড়ি পরিবর্তনের সতর্কতা: ${user.name}`,
          body: `${user.name}-এর ফোনের ঘড়ির সাথে আসল সময়ের অমিল পাওয়া গেছে।`,
          createdAt: now,
        });
      }

      const m = evaluateAttendanceMetrics(user, shop, now, null);
      db.attendanceLogs.push({
        id: makeId("att"),
        shopId,
        employeeId: user.id,
        employeeName: user.name,
        checkInMs: now,
        checkOutMs: null,
        source: "MANUAL",
        status: "ACTIVE",
        breakMinutes: 0,
        lateMinutes: m.lateMinutes,
        earlyLeaveMinutes: 0,
        overtimeMinutes: 0,
        geofenceVerified,
        distanceMeters: verifiedDist,
        lastVerifiedGpsMs: geofenceVerified ? now : undefined,
        integrityFlags: flags,
        notes,
        createdAt: now,
        updatedAt: now,
      });
      user.isCheckedIn = true;
      user.lastCheckInMs = now;
      user.updatedAt = now;
      db.notices.push({
        id: makeId("ntc"),
        shopId,
        targetEmployeeId: "ADMINS",
        senderId: user.id,
        senderName: user.name,
        senderRole: user.role,
        category: m.lateMinutes > 0 ? "URGENT" : "SHIFT",
        title: m.lateMinutes > 0 ? `Late Arrival (${m.lateMinutes}m): ${user.name}` : `Checked In: ${user.name}`,
        body: `${user.name} clocked in for ${user.shiftName}${
          typeof verifiedDist === "number" ? ` (${verifiedDist}m from shop)` : ""
        }.`,
        createdAt: now,
      });
    }

    saveLocalDb(db);
    return { ok: true, isCheckedIn: user.isCheckedIn };
  },

  employeeAutoAttendance(
    token: string,
    input: {
      action: "AUTO_CHECKIN" | "AUTO_CHECKOUT";
      latitude: number;
      longitude: number;
      accuracy: number;
      eventTimestampMs?: number;
      passive?: boolean;
      allowAfterManualOut?: boolean;
      reason?: "GEOFENCE_EXIT" | "GPS_DISABLED" | "MOCK_GPS" | "TIME_TAMPER" | "GPS_TELEPORT" | "INACTIVITY_TIMEOUT";
    }
  ): { ok: boolean; isCheckedIn: boolean; distanceMeters: number; alreadyActive?: boolean } {
    const { uid, shopId } = verifyLocalToken(token);
    const action = input.action === "AUTO_CHECKOUT" ? "AUTO_CHECKOUT" : "AUTO_CHECKIN";
    const reason = input.reason || "GEOFENCE_EXIT";
    const isAntiCheatExit =
      action === "AUTO_CHECKOUT" &&
      (reason === "GPS_DISABLED" ||
        reason === "MOCK_GPS" ||
        reason === "TIME_TAMPER" ||
        reason === "GPS_TELEPORT" ||
        reason === "INACTIVITY_TIMEOUT");

    const lat = Number(input.latitude ?? 0);
    const lng = Number(input.longitude ?? 0);
    const accuracy = Number(input.accuracy ?? 50);

    if (!isAntiCheatExit) {
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
        throw new Error("Valid GPS coordinates are required.");
      }
      if (accuracy > 150) {
        throw new Error("GPS accuracy is too weak (>150m). Skipping auto-attendance to avoid false logs.");
      }
    }

    const db = loadLocalDb();
    const shop = db.shops.find((s) => s.id === shopId);
    const user = db.users.find((u) => u.id === uid && u.shopId === shopId);
    if (!shop || !user) {
      throw new Error("Shop or account not found.");
    }
    if (!isAntiCheatExit && (!shop.autoGeofenceEnabled || shop.latitude === null || shop.longitude === null)) {
      throw new Error("Shop GPS geofence is not configured by the Owner.");
    }

    const hasCoords =
      shop.latitude !== null &&
      shop.longitude !== null &&
      Number.isFinite(lat) &&
      Number.isFinite(lng) &&
      (lat !== 0 || lng !== 0);
    const distanceMeters = hasCoords && shop.latitude !== null && shop.longitude !== null
      ? Math.round(haversineMeters(lat, lng, shop.latitude, shop.longitude))
      : 0;
    const radius = Math.max(5, shop.geofenceRadius || 15);
    const now = Date.now();
    const activeLog = db.attendanceLogs.find(
      (l) => l.shopId === shopId && l.employeeId === user.id && l.status === "ACTIVE"
    );

    if (action === "AUTO_CHECKIN") {
      if (input.passive) {
        if (!shop.isOpen) {
          throw new Error("Shop is currently CLOSED.");
        }
        if (accuracy > 65) {
          throw new Error(`Passive GPS accuracy too weak (${Math.round(accuracy)}m) to avoid network drift.`);
        }
        const todayStr = getDhakaDateStr(now);
        const latestLog = db.attendanceLogs
          .filter((l) => l.shopId === shopId && l.employeeId === user.id && l.status !== "REJECTED")
          .sort((a, b) => (b.checkOutMs ?? b.checkInMs) - (a.checkOutMs ?? a.checkInMs))[0];
        if (
          !input.allowAfterManualOut &&
          latestLog &&
          latestLog.status !== "ACTIVE" &&
          latestLog.checkOutMs &&
          latestLog.checkOutSource === "MANUAL" &&
          getDhakaDateStr(latestLog.checkOutMs) === todayStr
        ) {
          throw new Error("Auto Check-In paused after Manual Check-Out today.");
        }
      }
      const checkInAllowance = accuracy <= 65 ? Math.min(20, Math.round(accuracy * 0.35)) : 0;
      const allowedCheckInDist = radius + checkInAllowance;
      if (distanceMeters > allowedCheckInDist) {
        throw new Error(`Outside shop geofence (${distanceMeters}m away, permitted ${allowedCheckInDist}m).`);
      }
      if (activeLog) {
        activeLog.lastVerifiedGpsMs = now;
        activeLog.updatedAt = now;
        saveLocalDb(db);
        return { ok: true, alreadyActive: true, isCheckedIn: true, distanceMeters };
      }
      const rawEvtInMs =
        typeof input.eventTimestampMs === "number" && Number.isFinite(input.eventTimestampMs)
          ? Math.min(now, Math.round(input.eventTimestampMs))
          : now;
      const inMs =
        getDhakaDateStr(rawEvtInMs) === getDhakaDateStr(now) ? rawEvtInMs : now;
      const m = evaluateAttendanceMetrics(user, shop, inMs, null);
      db.attendanceLogs.push({
        id: makeId("att"),
        shopId,
        employeeId: user.id,
        employeeName: user.name,
        checkInMs: inMs,
        checkOutMs: null,
        source: "GPS",
        status: "ACTIVE",
        breakMinutes: 0,
        lateMinutes: m.lateMinutes,
        earlyLeaveMinutes: 0,
        overtimeMinutes: 0,
        geofenceVerified: true,
        distanceMeters,
        lastVerifiedGpsMs: now,
        notes: `Auto GPS check-in (${distanceMeters}m from shop)`,
        createdAt: now,
        updatedAt: now,
      });
      user.isCheckedIn = true;
      user.lastCheckInMs = inMs;
      user.updatedAt = now;
      db.notices.push({
        id: makeId("ntc"),
        shopId,
        targetEmployeeId: "ADMINS",
        senderId: user.id,
        senderName: user.name,
        senderRole: user.role,
        category: m.lateMinutes > 0 ? "URGENT" : "SHIFT",
        title:
          m.lateMinutes > 0
            ? `GPS Late Arrival (${m.lateMinutes}m): ${user.name}`
            : `GPS Shop Arrival: ${user.name}`,
        body: `${user.name} entered shop geofence (${distanceMeters}m) and auto-checked in.`,
        createdAt: now,
      });
      recordAudit(
        db,
        {
          action: "GEOFENCE_CHECKIN",
          actorId: user.id,
          actorName: user.name,
          actorRole: user.role,
          detail: `Verified GPS check-in at ${distanceMeters}m (acc ${Math.round(accuracy)}m)`,
        },
        shopId
      );
      saveLocalDb(db);
      return { ok: true, isCheckedIn: true, distanceMeters };
    }

    if (!activeLog) {
      return { ok: true, isCheckedIn: false, distanceMeters };
    }
    if (!isAntiCheatExit && accuracy > 60) {
      throw new Error(`GPS accuracy too weak (${Math.round(accuracy)}m) to confirm shop exit.`);
    }
    if (!isAntiCheatExit && distanceMeters <= radius) {
      throw new Error("Still inside shop perimeter.");
    }
    if (!isAntiCheatExit && activeLog.activeBreakStartMs && now - activeLog.activeBreakStartMs < 15 * 60 * 1000) {
      return { ok: true, isCheckedIn: true, distanceMeters };
    }
    const rawEvtMs =
      typeof input.eventTimestampMs === "number" && Number.isFinite(input.eventTimestampMs)
        ? Math.min(now, Math.max(activeLog.checkInMs + 1000, Math.round(input.eventTimestampMs)))
        : activeLog.lastVerifiedGpsMs
          ? Math.min(now, Math.max(activeLog.checkInMs + 1000, activeLog.lastVerifiedGpsMs))
          : now;
    const outMs = Math.max(rawEvtMs, activeLog.checkInMs + 1000);
    applyLogCloseMetrics(activeLog, user, shop, outMs);
    activeLog.checkOutMs = outMs;
    activeLog.checkOutSource = isAntiCheatExit && reason !== "GPS_DISABLED" ? "ADMIN_OVERRIDE" : "GPS";
    activeLog.status = "COMPLETED";

    if (isAntiCheatExit) {
      const flag = reason as IntegrityFlag;
      activeLog.integrityFlags = extractIntegrityFlagsFromNotes(
        activeLog.notes,
        [...(activeLog.integrityFlags || []), flag]
      );
      const reasonText =
        reason === "GPS_DISABLED"
          ? "লোকেশন (GPS) বন্ধ করায় অটো চেক-আউট"
          : reason === "MOCK_GPS"
            ? "ফেক/মক GPS শনাক্ত হওয়ায় অটো চেক-আউট"
            : reason === "GPS_TELEPORT"
              ? "অস্বাভাবিক GPS টেলিপোর্টে অটো চেক-আউট"
              : reason === "INACTIVITY_TIMEOUT"
                ? "৩ ঘণ্টা নিষ্ক্রিয়তা ও ফেস ভেরিফিকেশন না করায় অটো চেক-আউট"
                : "ফোনের ঘড়ি পরিবর্তনের কারণে অটো চেক-আউট";
      activeLog.notes = appendIntegrityFlagToNotes(
        `${activeLog.notes ? `${activeLog.notes} · ` : ""}${reasonText}`,
        flag
      );
      db.notices.push({
        id: makeId("ntc"),
        shopId,
        targetEmployeeId: "ADMINS",
        senderId: user.id,
        senderName: user.name,
        senderRole: user.role,
        category: "URGENT",
        title: `🚨 অ্যান্টি-চিট অটো চেক-আউট: ${user.name}`,
        body: `${user.name}-এর ডিভাইসে "${reasonText}" ঘটায় শেষ যাচাইকৃত সময়ে শিফট স্বয়ংক্রিয়ভাবে বন্ধ করা হয়েছে।`,
        createdAt: now,
      });
      recordAudit(
        db,
        {
          action: `ANTI_CHEAT_${reason}`,
          actorId: user.id,
          actorName: user.name,
          actorRole: user.role,
          detail: `${user.name} auto-checked out due to ${reason} (capped at ${new Date(outMs).toISOString()})`,
        },
        shopId
      );
    } else {
      activeLog.notes = `${activeLog.notes ? `${activeLog.notes} · ` : ""}Auto GPS exit (${distanceMeters}m)`;
      db.notices.push({
        id: makeId("ntc"),
        shopId,
        targetEmployeeId: "ADMINS",
        senderId: user.id,
        senderName: user.name,
        senderRole: user.role,
        category: "SHIFT",
        title: `GPS Left Shop: ${user.name}`,
        body: `${user.name} moved outside shop perimeter (${distanceMeters}m) and auto-checked out.`,
        createdAt: now,
      });
      recordAudit(
        db,
        {
          action: "GEOFENCE_CHECKOUT",
          actorId: user.id,
          actorName: user.name,
          actorRole: user.role,
          detail: `Verified GPS check-out at ${distanceMeters}m`,
        },
        shopId
      );
    }

    activeLog.updatedAt = now;
    user.isCheckedIn = false;
    user.updatedAt = now;
    saveLocalDb(db);
    return { ok: true, isCheckedIn: false, distanceMeters };
  },

  submitEmployeeRequest(
    token: string,
    input: {
      type: RequestType;
      title: string;
      reason: string;
      requestedMinutes?: number;
      requestedAmountBdt?: number;
    }
  ): { request: TeamStaffRequest } {
    const { uid, shopId } = verifyLocalToken(token);
    const allowedTypes: RequestType[] = [
      "CLOSE_SHOP",
      "LEAVE",
      "OUTSIDE_WORK",
      "TIME_CORRECTION",
      "SHIFT_CHANGE",
      "LATE_NOTICE",
      "EARLY_LEAVE",
      "ADVANCE_SALARY",
      "PAYMENT_REQUEST",
      "OTHER",
    ];
    const type: RequestType = allowedTypes.includes(input.type) ? input.type : "LEAVE";
    const title = clampStr(input.title, 140);
    const reason = clampStr(input.reason, 500);
    if (!title || !reason) {
      throw new Error("Subject and reason are required.");
    }

    const db = loadLocalDb();
    const user = db.users.find((u) => u.id === uid && u.shopId === shopId);
    if (!user) {
      throw new Error("Account not found.");
    }

    const now = Date.now();
    const reqDoc: TeamStaffRequest = {
      id: makeId("req"),
      requestCode: `REQ-${String(now).slice(-6)}`,
      shopId,
      employeeId: user.id,
      employeeName: user.name,
      type,
      title,
      reason,
      requestedMinutes: input.requestedMinutes
        ? Math.min(43200, Math.max(0, Number(input.requestedMinutes)))
        : undefined,
      requestedAmountBdt: input.requestedAmountBdt
        ? Math.min(500000, Math.max(0, Number(input.requestedAmountBdt)))
        : undefined,
      status: "PENDING",
      history: [
        {
          action: "SUBMITTED",
          actorName: user.name,
          timestamp: now,
          note: reason,
        },
      ],
      createdAt: now,
      updatedAt: now,
    };
    db.requests.push(reqDoc);

    db.notices.push({
      id: makeId("ntc"),
      shopId,
      targetEmployeeId: "ADMINS",
      senderId: user.id,
      senderName: user.name,
      senderRole: user.role,
      category: type === "CLOSE_SHOP" ? "URGENT" : "SHIFT",
      title:
        type === "CLOSE_SHOP"
          ? `Shop Closing Permission Request: ${user.name}`
          : `Staff Request (${type}): ${title}`,
      body: reason,
      createdAt: now,
    });

    saveLocalDb(db);
    return { request: reqDoc };
  },

  closeShopByEmployee(token: string, note?: string): { shop: ShopProfile } {
    const { uid, shopId } = verifyLocalToken(token);
    const db = loadLocalDb();
    const shop = db.shops.find((s) => s.id === shopId);
    const user = db.users.find((u) => u.id === uid && u.shopId === shopId);
    if (!shop || !user) {
      throw new Error("Shop or user not found.");
    }

    if (user.role !== "ADMIN" && !user.canCloseShop) {
      throw new Error("Shop closing permission required from Owner. Raise a Close Shop request first.");
    }

    const now = Date.now();
    const latestApproval = db.requests
      .filter((r) => r.shopId === shopId && r.employeeId === user.id && r.type === "CLOSE_SHOP" && r.status === "APPROVED")
      .sort((a, b) => b.updatedAt - a.updatedAt)[0];
    const approvingAdmin = latestApproval?.reviewedByName || "Owner";

    shop.isOpen = false;
    shop.lastClosedAt = now;
    shop.lastClosedByName = latestApproval
      ? `${user.name} (Approved by ${approvingAdmin})`
      : `${user.name} (অনুমোদিত কর্মী)`;
    shop.updatedAt = now;

    const activeLog = db.attendanceLogs.find(
      (l) => l.shopId === shopId && l.employeeId === user.id && l.status === "ACTIVE"
    );
    if (activeLog) {
      const outMs = Math.max(now, activeLog.checkInMs + 1000);
      applyLogCloseMetrics(activeLog, user, shop, outMs);
      activeLog.checkOutMs = outMs;
      activeLog.checkOutSource = "MANUAL";
      activeLog.status = "COMPLETED";
      activeLog.notes = `${activeLog.notes ? `${activeLog.notes} · ` : ""}Closed shop for the day`;
      activeLog.updatedAt = now;
      user.isCheckedIn = false;
      user.updatedAt = now;
    }

    const closeNote = clampStr(note || "", 240) || `${user.name} দোকান বন্ধ করেছেন (Admin পাওয়ার)।`;
    closeAllActiveOnShopClose(db, shop, now, user.name, user.id);
    recordShopEvent(db, shopId, {
      action: "CLOSED",
      timestamp: now,
      actorId: user.id,
      actorName: user.name,
      actorRole: user.role,
      approvedByName: approvingAdmin,
      note: closeNote,
    });
    recordAudit(
      db,
      {
        action: "SHOP_CLOSED_BY_STAFF",
        actorId: user.id,
        actorName: user.name,
        actorRole: user.role,
        detail: `${user.name} closed shop (authorized staff)`,
      },
      shopId
    );
    db.notices.push({
      id: makeId("ntc"),
      shopId,
      targetEmployeeId: "ADMINS",
      senderId: user.id,
      senderName: user.name,
      senderRole: user.role,
      category: "URGENT",
      title: `দোকান বন্ধ করেছেন: ${user.name}`,
      body: closeNote,
      createdAt: now,
    });

    saveLocalDb(db);
    return { shop };
  },

  openShopByEmployee(token: string, note?: string): { shop: ShopProfile } {
    const { uid, shopId } = verifyLocalToken(token);
    const db = loadLocalDb();
    const shop = db.shops.find((s) => s.id === shopId);
    const user = db.users.find((u) => u.id === uid && u.shopId === shopId);
    if (!shop || !user) {
      throw new Error("Shop or user not found.");
    }

    if (user.role !== "ADMIN" && !user.canCloseShop) {
      throw new Error("দোকান খোলার অনুমতি নেই। মালিক (Admin)-এর কাছ থেকে Open/Close পাওয়ার নিন।");
    }

    const now = Date.now();
    shop.isOpen = true;
    shop.lastOpenedAt = now;
    shop.lastOpenedByName = user.role === "ADMIN" ? user.name : `${user.name} (অনুমোদিত কর্মী)`;
    shop.updatedAt = now;

    const openNote = clampStr(note || "", 240) || `${user.name} দোকান খুলেছেন (Admin পাওয়ার)।`;
    recordShopEvent(db, shopId, {
      action: "OPENED",
      timestamp: now,
      actorId: user.id,
      actorName: user.name,
      actorRole: user.role,
      note: openNote,
    });
    recordAudit(
      db,
      {
        action: "SHOP_OPENED_BY_STAFF",
        actorId: user.id,
        actorName: user.name,
        actorRole: user.role,
        detail: `${user.name} opened the shop`,
      },
      shopId
    );
    db.notices.push({
      id: makeId("ntc"),
      shopId,
      targetEmployeeId: "ADMINS",
      senderId: user.id,
      senderName: user.name,
      senderRole: user.role,
      category: "SHIFT",
      title: `দোকান খোলা হয়েছে: ${user.name}`,
      body: openNote,
      createdAt: now,
    });

    saveLocalDb(db);
    return { shop };
  },

  employeeBreak(
    token: string,
    input: { action: "START" | "END"; breakType?: "LUNCH" | "PRAYER" }
  ): { log: TeamAttendanceLog; alreadyOnBreak?: boolean } {
    const { uid, shopId } = verifyLocalToken(token);
    const db = loadLocalDb();
    const shop = db.shops.find((s) => s.id === shopId);
    const user = db.users.find((u) => u.id === uid && u.shopId === shopId);
    if (!shop || !user) {
      throw new Error("Shop or user not found.");
    }
    const activeLog = db.attendanceLogs.find(
      (l) => l.shopId === shopId && l.employeeId === user.id && l.status === "ACTIVE"
    );
    if (!activeLog) {
      throw new Error("বিরতি নিতে হলে আগে Check-In চালু থাকতে হবে।");
    }

    const now = Date.now();
    const action = input.action === "END" ? "END" : "START";
    const breakType: "LUNCH" | "PRAYER" = input.breakType === "PRAYER" ? "PRAYER" : "LUNCH";

    if (action === "START") {
      if (activeLog.activeBreakStartMs) {
        if (now - activeLog.activeBreakStartMs >= 15 * 60 * 1000) {
          activeLog.breakMinutes = (activeLog.breakMinutes || 0) + 15;
          activeLog.activeBreakStartMs = null;
          activeLog.activeBreakType = null;
        } else {
          return { log: activeLog, alreadyOnBreak: true };
        }
      }
      activeLog.activeBreakType = breakType;
      activeLog.activeBreakStartMs = now;
      activeLog.breakTakenCount = (activeLog.breakTakenCount || 0) + 1;
      activeLog.updatedAt = now;
      const label = breakType === "PRAYER" ? "নামাজের বিরতি (১৫ মি.)" : "লাঞ্চ ব্রেক (১৫ মি.)";
      activeLog.notes = `${activeLog.notes ? `${activeLog.notes} · ` : ""}${label} শুরু`;
      db.notices.push({
        id: makeId("ntc"),
        shopId,
        targetEmployeeId: "ADMINS",
        senderId: user.id,
        senderName: user.name,
        senderRole: user.role,
        category: "SHIFT",
        title: `${label}: ${user.name}`,
        body: `${user.name} ১৫ মিনিটের ${label} শুরু করেছেন।`,
        createdAt: now,
      });
      recordAudit(
        db,
        {
          action: "EMPLOYEE_BREAK_STARTED",
          actorId: user.id,
          actorName: user.name,
          actorRole: user.role,
          detail: `${user.name} started 15-min ${breakType} break`,
        },
        shopId
      );
      saveLocalDb(db);
      return { log: activeLog };
    }

    if (activeLog.activeBreakStartMs) {
      const elapsedMs = Math.max(0, now - activeLog.activeBreakStartMs);
      const mins = elapsedMs >= 15 * 60 * 1000 ? 15 : Math.min(15, Math.max(0, Math.round(elapsedMs / 60000)));
      const prevType = activeLog.activeBreakType === "PRAYER" ? "নামাজের বিরতি" : "লাঞ্চ ব্রেক";
      activeLog.breakMinutes = (activeLog.breakMinutes || 0) + mins;
      activeLog.activeBreakStartMs = null;
      activeLog.activeBreakType = null;
      activeLog.notes = `${activeLog.notes ? `${activeLog.notes} · ` : ""}${prevType} শেষ (${mins} মি.)`;
      activeLog.updatedAt = now;
      recordAudit(
        db,
        {
          action: "EMPLOYEE_BREAK_ENDED",
          actorId: user.id,
          actorName: user.name,
          actorRole: user.role,
          detail: `${user.name} resumed work after ${mins}m ${prevType}`,
        },
        shopId
      );
      saveLocalDb(db);
    }
    return { log: activeLog };
  },

  sendSosEmployee(token: string, input: { title: string; body: string }): { notice: ShopNotice } {
    const { uid, shopId } = verifyLocalToken(token);
    const title = clampStr(input.title, 140) || "Urgent SOS Alert";
    const message = clampStr(input.body, 500);
    if (!message) {
      throw new Error("SOS message is required.");
    }
    const db = loadLocalDb();
    const user = db.users.find((u) => u.id === uid && u.shopId === shopId);
    if (!user) {
      throw new Error("User not found.");
    }
    const notice: ShopNotice = {
      id: makeId("ntc"),
      shopId,
      targetEmployeeId: "ADMINS",
      senderId: user.id,
      senderName: user.name,
      senderRole: user.role,
      category: "SOS",
      title,
      body: message,
      createdAt: Date.now(),
    };
    db.notices.push(notice);
    saveLocalDb(db);
    return { notice };
  },

  recordEmployeeHeartbeat(
    token: string,
    input?: {
      distanceMeters?: number;
      latitude?: number;
      longitude?: number;
      accuracy?: number;
      isMocked?: boolean;
      clientTimestampMs?: number;
      presenceVerified?: boolean;
      verificationMethod?: "LIVE_FACE_GPS" | "FALLBACK_GPS";
    }
  ): { ok: boolean; updatedAt: number; autoCheckedOut?: boolean; cheatAction?: string } {
    const { uid, shopId } = verifyLocalToken(token);
    const db = loadLocalDb();
    const shop = db.shops.find((s) => s.id === shopId);
    const user = db.users.find((u) => u.id === uid && u.shopId === shopId);
    const activeLog = db.attendanceLogs.find(
      (l) => l.shopId === shopId && l.employeeId === uid && l.status === "ACTIVE"
    );
    if (!activeLog || !shop || !user) {
      return { ok: false, updatedAt: 0 };
    }
    const now = Date.now();

    if (input?.isMocked) {
      activeLog.integrityFlags = extractIntegrityFlagsFromNotes(
        activeLog.notes,
        [...(activeLog.integrityFlags || []), "MOCK_GPS"]
      );
      activeLog.notes = appendIntegrityFlagToNotes(activeLog.notes, "MOCK_GPS");
      activeLog.updatedAt = now;
      db.notices.push({
        id: makeId("ntc"),
        shopId,
        targetEmployeeId: "ADMINS",
        senderId: user.id,
        senderName: user.name,
        senderRole: user.role,
        category: "URGENT",
        title: `🚨 ফেক GPS শনাক্ত: ${user.name}`,
        body: `হার্টবিটে ${user.name}-এর ডিভাইসে মক GPS ধরা পড়েছে।`,
        createdAt: now,
      });
      saveLocalDb(db);
      return { ok: false, updatedAt: now, cheatAction: "MOCK_GPS" };
    }

    if (
      typeof input?.clientTimestampMs === "number" &&
      Number.isFinite(input.clientTimestampMs) &&
      Math.abs(now - input.clientTimestampMs) > 180_000
    ) {
      activeLog.integrityFlags = extractIntegrityFlagsFromNotes(
        activeLog.notes,
        [...(activeLog.integrityFlags || []), "TIME_TAMPER"]
      );
      activeLog.notes = appendIntegrityFlagToNotes(activeLog.notes, "TIME_TAMPER");
    }

    const lat = Number(input?.latitude);
    const lng = Number(input?.longitude);
    const acc = Number(input?.accuracy ?? 999);
    const hasVerifiedCoords =
      Number.isFinite(lat) &&
      Number.isFinite(lng) &&
      (lat !== 0 || lng !== 0) &&
      acc > 0 &&
      acc <= 150;

    if (hasVerifiedCoords) {
      activeLog.lastVerifiedGpsMs = now;
      activeLog.updatedAt = now;
      if (shop.latitude !== null && shop.longitude !== null) {
        const dist = Math.round(haversineMeters(lat, lng, shop.latitude, shop.longitude));
        activeLog.distanceMeters = dist;
        const radius = Math.max(5, shop.geofenceRadius || 15);
        const exitBuf = Math.min(12, Math.max(5, Math.round(radius * 0.5)));
        const exitMargin = Math.min(18, Math.round(acc * 0.4));
        const onActiveBreak = Boolean(
          activeLog.activeBreakStartMs && now - activeLog.activeBreakStartMs < 15 * 60 * 1000
        );
        if (shop.autoGeofenceEnabled && !onActiveBreak && acc <= 65 && dist - exitMargin > radius + exitBuf) {
          const outMs = Math.max(now, activeLog.checkInMs + 1000);
          applyLogCloseMetrics(activeLog, user, shop, outMs);
          activeLog.checkOutMs = outMs;
          activeLog.checkOutSource = "GPS";
          activeLog.status = "COMPLETED";
          activeLog.notes = `${activeLog.notes ? `${activeLog.notes} · ` : ""}Auto GPS exit via heartbeat (${dist}m)`;
          user.isCheckedIn = false;
          user.updatedAt = now;
          saveLocalDb(db);
          return { ok: true, updatedAt: now, autoCheckedOut: true };
        }
      } else if (typeof input?.distanceMeters === "number" && Number.isFinite(input.distanceMeters)) {
        activeLog.distanceMeters = Math.max(0, Math.round(input.distanceMeters));
      }
      if (input?.presenceVerified) {
        activeLog.lastFaceVerifiedMs = now;
        const methodLabel =
          input.verificationMethod === "FALLBACK_GPS" ? "GPS + পিন চেক" : "লাইভ ফেস + GPS যাচাই";
        activeLog.notes = `${activeLog.notes ? `${activeLog.notes} · ` : ""}${methodLabel} সম্পন্ন`;
        recordAudit(
          db,
          {
            action: "PRESENCE_FACE_VERIFIED",
            actorId: user.id,
            actorName: user.name,
            actorRole: user.role,
            detail: `${user.name} completed live presence verification (${methodLabel})`,
          },
          shopId
        );
      }
      saveLocalDb(db);
      return { ok: true, updatedAt: now };
    }

    // Without verified GPS coordinates, do NOT advance lastVerifiedGpsMs!
    saveLocalDb(db);
    return { ok: false, updatedAt: activeLog.lastVerifiedGpsMs || activeLog.updatedAt };
  },

  closeStaleAttendanceAdmin(
    token: string,
    logId: string,
    atLastSeen: boolean
  ): { ok: boolean } {
    const { uid, shopId } = requireLocalAdmin(token);
    const db = loadLocalDb();
    const shop = db.shops.find((s) => s.id === shopId);
    const admin = db.users.find((u) => u.id === uid && u.shopId === shopId);
    const log = db.attendanceLogs.find((l) => l.id === logId && l.shopId === shopId);
    if (!shop || !admin || !log || log.status !== "ACTIVE") {
      return { ok: false };
    }
    const now = Date.now();
    const targetOut = atLastSeen
      ? Math.max(log.checkInMs + 1000, Math.min(now, log.updatedAt || log.checkInMs + 1000))
      : now;
    const emp = db.users.find((u) => u.id === log.employeeId && u.shopId === shopId);
    if (emp) {
      applyLogCloseMetrics(log, emp, shop, targetOut);
      emp.isCheckedIn = false;
      emp.updatedAt = now;
    }
    log.checkOutMs = targetOut;
    log.checkOutSource = "ADMIN_OVERRIDE";
    log.status = "COMPLETED";
    log.notes = `${log.notes ? `${log.notes} · ` : ""}${
      atLastSeen ? "মালিক কর্তৃক শেষ অ্যাক্টিভ সময়ে ক্লোজ" : "মালিক কর্তৃক ক্লোজ"
    }`;
    log.updatedAt = now;
    recordAudit(
      db,
      {
        action: "STALE_SHIFT_CLOSED",
        actorId: admin.id,
        actorName: admin.name,
        actorRole: "ADMIN",
        targetName: log.employeeName,
        detail: `${admin.name} closed offline/stale shift for ${log.employeeName}`,
      },
      shopId
    );
    saveLocalDb(db);
    return { ok: true };
  },

  enrollEmployeeFace(token: string, rawDescriptor: unknown): { employee: TeamMember } {
    const { uid, shopId } = verifyLocalToken(token);
    if (
      !Array.isArray(rawDescriptor) ||
      (rawDescriptor.length !== 128 && rawDescriptor.length !== 64)
    ) {
      throw new Error("অবৈধ ফেস বায়োমেট্রিক ডাটা পাওয়া গেছে।");
    }
    const descriptor: number[] = [];
    for (let i = 0; i < rawDescriptor.length; i++) {
      const v = Number(rawDescriptor[i]);
      if (!Number.isFinite(v)) {
        throw new Error("অবৈধ ফেস বায়োমেট্রিক ডাটা পাওয়া গেছে।");
      }
      descriptor.push(Math.round(Math.max(-1, Math.min(1, v)) * 10000) / 10000);
    }

    const db = loadLocalDb();
    const user = db.users.find((u) => u.id === uid && u.shopId === shopId);
    if (!user) {
      throw new Error("কর্মচারী পাওয়া যায়নি।");
    }
    const alreadyNeural =
      Array.isArray(user.faceDescriptor) && user.faceDescriptor.length === 128;
    const isUpgradingLegacy =
      Array.isArray(user.faceDescriptor) &&
      user.faceDescriptor.length === 64 &&
      descriptor.length === 128;
    if (
      alreadyNeural ||
      (Array.isArray(user.faceDescriptor) &&
        user.faceDescriptor.length === 64 &&
        !isUpgradingLegacy)
    ) {
      throw new Error("আপনার মুখ ইতিমধ্যেই নিবন্ধিত আছে। পরিবর্তন করতে মালিককে রিসেট করতে বলুন।");
    }

    const now = Date.now();
    user.faceDescriptor = descriptor;
    user.faceEnrolledAt = now;
    user.updatedAt = now;

    recordAudit(
      db,
      {
        action: isUpgradingLegacy ? "EMPLOYEE_FACE_UPGRADED" : "EMPLOYEE_FACE_ENROLLED",
        actorId: user.id,
        actorName: user.name,
        actorRole: user.role,
        detail: isUpgradingLegacy
          ? `${user.name} upgraded face profile to 128-D AI neural template`
          : `${user.name} enrolled biometric face template`,
      },
      shopId
    );
    saveLocalDb(db);
    return { employee: sanitizeUser(user) };
  },

  adminEnrollEmployeeFace(
    token: string,
    employeeId: string,
    rawDescriptor: unknown
  ): { employee: TeamMember } {
    const { uid, shopId } = verifyLocalToken(token);
    if (!Array.isArray(rawDescriptor) || rawDescriptor.length !== 128) {
      throw new Error("অবৈধ AI ফেস বায়োমেট্রিক ডাটা পাওয়া গেছে।");
    }
    const descriptor: number[] = [];
    for (let i = 0; i < 128; i++) {
      const v = Number(rawDescriptor[i]);
      if (!Number.isFinite(v)) {
        throw new Error("অবৈধ AI ফেস বায়োমেট্রিক ডাটা পাওয়া গেছে।");
      }
      descriptor.push(Math.round(Math.max(-1, Math.min(1, v)) * 10000) / 10000);
    }

    const db = loadLocalDb();
    const admin = db.users.find((u) => u.id === uid && u.shopId === shopId && u.role === "ADMIN");
    const emp = db.users.find((u) => u.id === employeeId && u.shopId === shopId);
    if (!admin) {
      throw new Error("এই কাজের জন্য অ্যাডমিন অনুমতি প্রয়োজন।");
    }
    if (!emp) {
      throw new Error("কর্মচারী পাওয়া যায়নি।");
    }

    const now = Date.now();
    emp.faceDescriptor = descriptor;
    emp.faceEnrolledAt = now;
    emp.updatedAt = now;

    recordAudit(
      db,
      {
        action: "ADMIN_FACE_ENROLLED",
        actorId: admin.id,
        actorName: admin.name,
        actorRole: "ADMIN",
        targetName: emp.name,
        detail: `${admin.name} scanned & enrolled 128-D AI face profile for ${emp.name}`,
      },
      shopId
    );
    saveLocalDb(db);
    return { employee: sanitizeUser(emp) };
  },

  mergeCloudShopSnapshot(input: {
    shopId: string;
    shopPatch?: Partial<ShopProfile>;
    employees?: TeamMember[];
    removeEmployeeIds?: string[];
    notices?: ShopNotice[];
    requests?: TeamStaffRequest[];
    attendanceLogs?: TeamAttendanceLog[];
    walletTransactions?: WalletTransaction[];
    replaceRequestsForShop?: boolean;
    replaceNoticesForShop?: boolean;
    preserveSentNoticesForEmployeeId?: string;
    replaceAttendanceForShop?: boolean;
    replaceWalletForShop?: boolean;
    scopedEmployeeId?: string;
  }): boolean {
    const { shopId } = input;
    const db = loadLocalDb();
    let changed = false;

    if (input.shopPatch) {
      const idx = db.shops.findIndex((s) => s.id === shopId);
      if (idx >= 0) {
        const current = db.shops[idx];
        if ((input.shopPatch.updatedAt ?? 0) >= current.updatedAt) {
          db.shops[idx] = { ...current, ...input.shopPatch, id: shopId };
          changed = true;
        }
      }
    }

    if (Array.isArray(input.removeEmployeeIds) && input.removeEmployeeIds.length > 0) {
      const rmSet = new Set(input.removeEmployeeIds);
      const before = db.users.length;
      db.users = db.users.filter(
        (u) => !(u.shopId === shopId && u.role === "EMPLOYEE" && rmSet.has(u.id))
      );
      if (db.users.length !== before) {
        changed = true;
      }
    }

    if (Array.isArray(input.employees) && input.employees.length > 0) {
      for (const remoteEmp of input.employees) {
        if (!remoteEmp?.id || remoteEmp.shopId !== shopId) continue;
        const existingIdx = db.users.findIndex((u) => u.id === remoteEmp.id && u.shopId === shopId);
        if (existingIdx >= 0) {
          const prev = db.users[existingIdx];
          if (remoteEmp.updatedAt >= prev.updatedAt) {
            db.users[existingIdx] = {
              ...prev,
              ...remoteEmp,
              phone: prev.phone,
              passwordHash: prev.passwordHash,
            };
            changed = true;
          }
        }
      }
    }

    if (Array.isArray(input.notices)) {
      const prevScope = db.notices.filter((n) => n.shopId === shopId);
      const otherShops = db.notices.filter((n) => n.shopId !== shopId);
      if (input.replaceNoticesForShop) {
        const preservedSent = input.preserveSentNoticesForEmployeeId
          ? prevScope.filter(
              (n) =>
                n.targetEmployeeId === "ADMINS" &&
                n.senderId === input.preserveSentNoticesForEmployeeId
            )
          : [];
        const byId = new Map(preservedSent.map((n) => [n.id, n]));
        for (const n of input.notices) {
          if (n.shopId === shopId) byId.set(n.id, n);
        }
        const nextNotices = Array.from(byId.values());
        if (JSON.stringify(prevScope) !== JSON.stringify(nextNotices)) {
          db.notices = [...otherShops, ...nextNotices];
          changed = true;
        }
      } else {
        const byId = new Map(prevScope.map((n) => [n.id, n]));
        for (const n of input.notices) {
          if (n.shopId === shopId) byId.set(n.id, n);
        }
        const merged = Array.from(byId.values());
        if (JSON.stringify(prevScope) !== JSON.stringify(merged)) {
          db.notices = [...otherShops, ...merged];
          changed = true;
        }
      }
    }

    if (Array.isArray(input.requests)) {
      const otherRequests = db.requests.filter(
        (r) =>
          r.shopId !== shopId ||
          (input.scopedEmployeeId ? r.employeeId !== input.scopedEmployeeId : false)
      );
      const prevScoped = db.requests.filter(
        (r) =>
          r.shopId === shopId &&
          (input.scopedEmployeeId ? r.employeeId === input.scopedEmployeeId : true)
      );
      const prevById = new Map(prevScoped.map((r) => [r.id, r]));
      const nextScoped = input.requests
        .filter(
          (r) =>
            r.shopId === shopId &&
            (input.scopedEmployeeId ? r.employeeId === input.scopedEmployeeId : true)
        )
        .map((r) => {
          const prev = prevById.get(r.id);
          return {
            ...r,
            history: r.history?.length ? r.history : prev?.history || [],
          };
        });
      if (input.replaceRequestsForShop) {
        if (JSON.stringify(prevScoped) !== JSON.stringify(nextScoped)) {
          db.requests = [...otherRequests, ...nextScoped];
          changed = true;
        }
      } else {
        for (const r of nextScoped) {
          const cur = prevById.get(r.id);
          if (!cur || r.updatedAt >= cur.updatedAt) prevById.set(r.id, r);
        }
        const merged = Array.from(prevById.values());
        if (JSON.stringify(prevScoped) !== JSON.stringify(merged)) {
          db.requests = [...otherRequests, ...merged];
          changed = true;
        }
      }
    }

    if (Array.isArray(input.attendanceLogs)) {
      const otherLogs = db.attendanceLogs.filter(
        (l) =>
          l.shopId !== shopId ||
          (input.scopedEmployeeId ? l.employeeId !== input.scopedEmployeeId : false)
      );
      const prevScoped = db.attendanceLogs.filter(
        (l) =>
          l.shopId === shopId &&
          (input.scopedEmployeeId ? l.employeeId === input.scopedEmployeeId : true)
      );
      const nextScoped = input.attendanceLogs.filter(
        (l) =>
          l.shopId === shopId &&
          (input.scopedEmployeeId ? l.employeeId === input.scopedEmployeeId : true)
      );
      const prevById = new Map(prevScoped.map((l) => [l.id, l]));
      const mergedNextScoped = nextScoped.map((remote) => {
        const prev = prevById.get(remote.id);
        if (!prev) return remote;
        const bestVerified = Math.max(prev.lastVerifiedGpsMs || 0, remote.lastVerifiedGpsMs || 0);
        // Never overwrite a newer local ACTIVE record with a stale remote copy
        if (prev.status === "ACTIVE" && remote.status === "ACTIVE" && (prev.updatedAt || 0) > (remote.updatedAt || 0)) {
          return {
            ...prev,
            ...(bestVerified > 0 ? { lastVerifiedGpsMs: bestVerified } : {}),
          };
        }
        return bestVerified > 0 && bestVerified !== remote.lastVerifiedGpsMs
          ? { ...remote, lastVerifiedGpsMs: bestVerified }
          : remote;
      });
      if (input.replaceAttendanceForShop) {
        if (JSON.stringify(prevScoped) !== JSON.stringify(mergedNextScoped)) {
          db.attendanceLogs = [...otherLogs, ...mergedNextScoped];
          changed = true;
        }
      } else {
        const byId = new Map(prevScoped.map((l) => [l.id, l]));
        for (const l of mergedNextScoped) {
          const cur = byId.get(l.id);
          if (!cur || l.updatedAt >= cur.updatedAt) byId.set(l.id, l);
        }
        const merged = Array.from(byId.values());
        if (JSON.stringify(prevScoped) !== JSON.stringify(merged)) {
          db.attendanceLogs = [...otherLogs, ...merged];
          changed = true;
        }
      }
    }

    if (Array.isArray(input.walletTransactions)) {
      const otherWallet = db.walletTransactions.filter(
        (t) =>
          t.shopId !== shopId ||
          (input.scopedEmployeeId ? t.employeeId !== input.scopedEmployeeId : false)
      );
      const prevScoped = db.walletTransactions.filter(
        (t) =>
          t.shopId === shopId &&
          (input.scopedEmployeeId ? t.employeeId === input.scopedEmployeeId : true)
      );
      const nextScoped = input.walletTransactions.filter(
        (t) =>
          t.shopId === shopId &&
          (input.scopedEmployeeId ? t.employeeId === input.scopedEmployeeId : true)
      );
      if (input.replaceWalletForShop) {
        if (JSON.stringify(prevScoped) !== JSON.stringify(nextScoped)) {
          db.walletTransactions = [...otherWallet, ...nextScoped];
          changed = true;
        }
      } else {
        const byId = new Map(prevScoped.map((t) => [t.id, t]));
        for (const t of nextScoped) byId.set(t.id, t);
        const merged = Array.from(byId.values());
        if (JSON.stringify(prevScoped) !== JSON.stringify(merged)) {
          db.walletTransactions = [...otherWallet, ...merged];
          changed = true;
        }
      }
    }

    if (changed) {
      saveLocalDb(db);
    }
    return changed;
  },
};
