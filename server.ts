import express, { type NextFunction, type Request, type Response } from "express";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import dotenv from "dotenv";
import JSZip from "jszip";
import { GoogleGenAI, Type } from "@google/genai";
import {
  type NoticeCategory,
  type PaymentMethod,
  type PaymentStatus,
  type PortalRole,
  type RequestType,
  type SalaryType,
  type SessionTokenPayload,
  type ShiftTemplate,
  type StoredUser,
  type WalletTxType,
  appendServerIntegrityFlag,
  applyLogCloseMetrics,
  clampStr,
  computeEmployeeStats,
  createSessionToken,
  defaultShifts,
  evaluateAttendanceMetrics,
  getDhakaDateStr,
  getShopAuditLogs,
  getShopOpenCloseEvents,
  hashPassword,
  haversineMeters,
  loadDb,
  makeId,
  normalizeUserId,
  recordAudit,
  recordShopEvent,
  runServerAutoShiftProtection,
  sanitizeFaceDescriptor,
  sanitizeUser,
  saveDb,
  verifyPassword,
  verifySessionToken,
} from "./server/shopStore.ts";

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const ANDROID_PROJECT_DIR = path.resolve(__dirname, "android-studio-project");

interface AuthedRequest extends Request {
  authPayload?: SessionTokenPayload;
}

function isAllowedOrigin(origin: string | undefined): boolean {
  if (!origin) return true;
  if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)) return true;
  if (/^https:\/\/ais-(dev|pre)-[a-z0-9-]+\.[a-z0-9.-]+\.run\.app$/i.test(origin)) return true;
  const appUrl = process.env.APP_URL?.trim();
  if (appUrl && origin.startsWith(appUrl)) return true;
  return false;
}

function digitsOnly(val: string): string {
  return (val || "").replace(/\D/g, "");
}

function createGeminiClient() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        "User-Agent": "aistudio-build",
      },
    },
  });
}

function collectFilesRecursively(dirPath: string, baseDir: string): string[] {
  if (!fs.existsSync(dirPath)) return [];
  const entries = fs.readdirSync(dirPath, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    if (
      entry.name === ".gradle" ||
      entry.name === "build" ||
      entry.name === ".idea" ||
      entry.name === ".apk-signing" ||
      entry.name === "prebuilt"
    ) {
      continue;
    }
    const fullPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectFilesRecursively(fullPath, baseDir));
    } else if (entry.isFile()) {
      files.push(path.relative(baseDir, fullPath).replace(/\\/g, "/"));
    }
  }
  return files.sort();
}

function requireAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  const payload = verifySessionToken(token);
  if (!payload) {
    res.status(401).json({ error: "Authentication required. Please sign in." });
    return;
  }
  req.authPayload = payload;
  next();
}

function requireAdmin(req: AuthedRequest, res: Response, next: NextFunction) {
  if (!req.authPayload || req.authPayload.role !== "ADMIN") {
    res.status(403).json({ error: "Admin / Owner privileges required." });
    return;
  }
  next();
}

async function startServer() {
  const app = express();
  app.set("trust proxy", true);
  app.use(express.json({ limit: "2mb" }));

  // Scoped CORS for Web preview + Android APK WebView localhost
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (origin && isAllowedOrigin(origin)) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Vary", "Origin");
      res.setHeader("Access-Control-Allow-Methods", "GET, POST, PATCH, DELETE, OPTIONS");
      res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Requested-With");
    }
    if (req.method === "OPTIONS") {
      res.status(204).end();
      return;
    }
    next();
  });

  // Health check & Server Clock Time
  app.get("/api/health", (_req, res) => {
    res.json({ ok: true, timezone: "Asia/Dhaka", version: "3.1.0" });
  });

  app.get("/api/v2/time", (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.json({ serverNowMs: Date.now() });
  });

  // ==================== AUTH ROUTES (SHOP REGISTRATION, LOGIN & RECOVERY) ====================

  app.post("/api/v2/auth/register-shop", (req, res) => {
    const body = req.body ?? {};
    const shopName = clampStr(body.shopName, 120);
    const address = clampStr(body.address, 240);
    const ownerName = clampStr(body.ownerName, 100);
    const userId = normalizeUserId(body.userId);
    const password = typeof body.password === "string" ? body.password : "";
    const phone = clampStr(body.phone, 40);
    const email = clampStr(body.email, 120);
    const preferredStart = clampStr(body.preferredStart, 8) || "09:00";
    const preferredEnd = clampStr(body.preferredEnd, 8) || "21:00";
    const dailyTargetHours = Math.min(24, Math.max(1, Number(body.dailyTargetHours) || 10));
    const latitude = typeof body.latitude === "number" && Number.isFinite(body.latitude) ? body.latitude : null;
    const longitude = typeof body.longitude === "number" && Number.isFinite(body.longitude) ? body.longitude : null;

    if (!shopName || !ownerName || userId.length < 3 || password.length < 4) {
      res.status(400).json({
        error: "Shop name, owner name, User ID (min 3 chars), and password (min 4 chars) are required.",
      });
      return;
    }

    const db = loadDb();
    const existingUser = db.users.find((u) => u.userId === userId);
    if (existingUser) {
      res.status(409).json({
        error: "This User ID is already registered. Please sign in or choose a different User ID.",
      });
      return;
    }

    const now = Date.now();
    const shopId = makeId("shop");
    const adminId = makeId("adm");
    const shopCode = `SHP-${Math.floor(1000 + Math.random() * 9000)}`;

    const shop = {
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

    const adminUser: StoredUser = {
      id: adminId,
      shopId,
      employeeCode: "ADM-001",
      userId,
      passwordHash: hashPassword(password),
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
    saveDb(db);

    const token = createSessionToken({ uid: adminUser.id, shopId: shop.id, role: "ADMIN" });
    res.status(201).json({
      token,
      shop,
      user: sanitizeUser(adminUser),
    });
  });

  function findPortalUser(users: StoredUser[], rawInput: unknown, portal: PortalRole): StoredUser | undefined {
    const rawStr = typeof rawInput === "string" ? rawInput.trim().toLowerCase() : "";
    const normId = normalizeUserId(rawInput);
    const alnum = rawStr.replace(/[^a-z0-9]/g, "");
    return users.find(
      (u) =>
        u.role === portal &&
        (u.userId === normId ||
          u.employeeCode.toLowerCase() === rawStr ||
          (alnum.length >= 3 && u.employeeCode.toLowerCase().replace(/[^a-z0-9]/g, "") === alnum))
    );
  }

  app.post("/api/v2/auth/login", (req, res) => {
    const body = req.body ?? {};
    const portal: PortalRole = body.portal === "ADMIN" ? "ADMIN" : "EMPLOYEE";
    const userId = normalizeUserId(body.userId);
    const password = typeof body.password === "string" ? body.password : "";

    if (!userId || !password) {
      res.status(400).json({ error: "User ID and Password are required." });
      return;
    }

    const db = loadDb();
    const matchedUser = findPortalUser(db.users, body.userId, portal);
    if (!matchedUser) {
      const otherPortal: PortalRole = portal === "ADMIN" ? "EMPLOYEE" : "ADMIN";
      const otherUser = findPortalUser(db.users, body.userId, otherPortal);
      if (otherUser) {
        res.status(401).json({
          error:
            otherPortal === "ADMIN"
              ? "This account is an Admin / Owner account. Please switch to the 'Admin / Owner' tab above."
              : "This account is an Employee account. Please switch to the 'Employee Login' tab above.",
        });
        return;
      }
      res.status(401).json({
        error:
          portal === "ADMIN"
            ? "Invalid Admin User ID or Password. If your shop is new, register it first."
            : "Invalid Employee User ID or Password. Contact your Shop Admin.",
      });
      return;
    }

    if (!verifyPassword(password, matchedUser.passwordHash)) {
      res.status(401).json({
        error:
          portal === "ADMIN"
            ? "Invalid Admin password. Use Forgot Password if needed."
            : "Invalid Employee password. Contact your Shop Admin to reset it.",
      });
      return;
    }

    if (matchedUser.status === "SUSPENDED") {
      res.status(403).json({
        error: "Your account is currently deactivated. Contact the Shop Owner.",
      });
      return;
    }

    const shop = db.shops.find((s) => s.id === matchedUser.shopId);
    if (!shop) {
      res.status(404).json({ error: "Associated shop record was not found." });
      return;
    }

    const token = createSessionToken({
      uid: matchedUser.id,
      shopId: shop.id,
      role: matchedUser.role,
    });

    res.json({
      token,
      shop,
      user: sanitizeUser(matchedUser),
    });
  });

  app.post("/api/v2/auth/forgot-password", (req, res) => {
    const body = req.body ?? {};
    const portal: PortalRole = body.portal === "ADMIN" ? "ADMIN" : "EMPLOYEE";
    const userId = normalizeUserId(body.userId);
    const verifyText = clampStr(body.verifyPhoneOrCode, 60);
    const newPassword = typeof body.newPassword === "string" ? body.newPassword : "";

    if (!userId || !verifyText) {
      res.status(400).json({ error: "User ID and registered Mobile Number or Email are required." });
      return;
    }

    const db = loadDb();
    const user = findPortalUser(db.users, body.userId, portal);
    if (!user) {
      res.status(404).json({ error: "Account not found for that User ID." });
      return;
    }
    const shop = db.shops.find((s) => s.id === user.shopId);
    if (!shop) {
      res.status(404).json({ error: "Shop record not found." });
      return;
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
        res.status(403).json({
          error: "Verification failed. Registered Owner Mobile Number or Email does not match.",
        });
        return;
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
        res.status(403).json({
          error: "Verification failed. Registered Mobile Number does not match.",
        });
        return;
      }
    }

    if (portal === "ADMIN") {
      if (newPassword.length < 4) {
        res.status(400).json({ error: "Please enter a new password (min 4 characters)." });
        return;
      }
      user.passwordHash = hashPassword(newPassword);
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
      saveDb(db);
      res.json({ ok: true, message: "Admin password updated! You can now sign in with your new password." });
      return;
    }

    // Employee forgot-password logs an immediate Admin notice/request for secure owner reset
    const now = Date.now();
    db.notices.push({
      id: makeId("ntc"),
      shopId: shop.id,
      targetEmployeeId: "ADMINS",
      senderId: user.id,
      senderName: user.name,
      senderRole: "EMPLOYEE",
      category: "URGENT",
      title: `Password Reset Needed: ${user.name} (@${user.userId})`,
      body: `${user.name} requested a password reset from the login screen. Open Employees → Edit to set a new password.`,
      createdAt: now,
    });
    saveDb(db);
    res.json({
      ok: true,
      message: "Password reset alert sent to your Shop Owner. Please ask the Owner to set your new password.",
    });
  });

  app.post("/api/v2/auth/import-sync", (req, res) => {
    const rawInput = req.body?.payload ?? req.body;
    let parsed: {
      shop?: { id?: string; name?: string } & Record<string, unknown>;
      users?: Array<StoredUser>;
      attendanceLogs?: Array<{ shopId?: string } & Record<string, unknown>>;
      walletTransactions?: Array<{ shopId?: string } & Record<string, unknown>>;
      requests?: Array<{ shopId?: string } & Record<string, unknown>>;
      notices?: Array<{ shopId?: string } & Record<string, unknown>>;
    };

    if (typeof rawInput === "string") {
      const trimmed = rawInput.trim();
      if (!trimmed) {
        res.status(400).json({ error: "Please paste a valid Shop Sync Code (STM3:...) or JSON backup." });
        return;
      }
      try {
        if (trimmed.startsWith("STM3:")) {
          parsed = JSON.parse(Buffer.from(trimmed.slice(5).trim(), "base64").toString("utf8"));
        } else {
          parsed = JSON.parse(trimmed);
        }
      } catch {
        res.status(400).json({ error: "Invalid Sync Code or JSON backup format." });
        return;
      }
    } else {
      parsed = rawInput;
    }

    if (!parsed || !parsed.shop || !parsed.shop.id || !Array.isArray(parsed.users) || parsed.users.length === 0) {
      res.status(400).json({ error: "Sync data does not contain a valid shop and user list." });
      return;
    }

    const validUsers = parsed.users.filter(
      (u) => u && u.id && u.userId && typeof u.passwordHash === "string" && u.passwordHash.length > 0
    );
    if (validUsers.length === 0) {
      res.status(400).json({
        error: "Backup is missing login credentials. Please export using 'Share Sync Code' or Backup v3.",
      });
      return;
    }

    const db = loadDb();
    const shopId = parsed.shop.id;
    const existingShop = db.shops.find((s) => s.id === shopId);
    if (existingShop) {
      // Only add missing new employees for an existing server shop unless authenticated admin restores
      const existingIds = new Set(db.users.map((u) => u.id));
      for (const u of validUsers) {
        if (!existingIds.has(u.id) && !db.users.some((eu) => eu.userId === u.userId)) {
          db.users.push({ ...u, shopId });
        }
      }
      saveDb(db);
      res.json({
        shopName: existingShop.name,
        userCount: db.users.filter((u) => u.shopId === shopId).length,
        staffIds: validUsers.map((u) => `${u.userId} (${u.role})`),
      });
      return;
    }

    db.shops.push(parsed.shop as never);
    for (const u of validUsers) {
      if (!db.users.some((eu) => eu.userId === u.userId)) {
        db.users.push({ ...u, shopId });
      }
    }
    if (Array.isArray(parsed.attendanceLogs)) {
      db.attendanceLogs.push(...(parsed.attendanceLogs.filter((l) => l.shopId === shopId) as never[]));
    }
    if (Array.isArray(parsed.walletTransactions)) {
      db.walletTransactions.push(...(parsed.walletTransactions.filter((t) => t.shopId === shopId) as never[]));
    }
    if (Array.isArray(parsed.requests)) {
      db.requests.push(...(parsed.requests.filter((r) => r.shopId === shopId) as never[]));
    }
    if (Array.isArray(parsed.notices)) {
      db.notices.push(...(parsed.notices.filter((n) => n.shopId === shopId) as never[]));
    }
    saveDb(db);

    res.json({
      shopName: parsed.shop.name || "Shop",
      userCount: validUsers.length,
      staffIds: validUsers.map((u) => `${u.userId} (${u.role})`),
    });
  });

  // ==================== WORKSPACE SNAPSHOT (STRICTLY SCOPED BY ROLE) ====================

  app.get("/api/v2/workspace", requireAuth, (req: AuthedRequest, res) => {
    const { uid, shopId, role } = req.authPayload!;
    const db = loadDb();
    const shop = db.shops.find((s) => s.id === shopId);
    const currentUser = db.users.find((u) => u.id === uid && u.shopId === shopId);
    if (!shop || !currentUser) {
      res.status(404).json({ error: "Session account or shop not found." });
      return;
    }

    const nowMs = Date.now();
    if (runServerAutoShiftProtection(db, shop, nowMs)) {
      saveDb(db);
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

      res.json({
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
      });
      return;
    }

    // EMPLOYEE strict isolation: receives ONLY self data!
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

    res.json({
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
    });
  });

  // ==================== ADMIN ROUTES ====================

  app.post("/api/v2/admin/shop", requireAuth, requireAdmin, (req: AuthedRequest, res) => {
    const { uid, shopId } = req.authPayload!;
    const db = loadDb();
    const shop = db.shops.find((s) => s.id === shopId);
    const admin = db.users.find((u) => u.id === uid && u.shopId === shopId);
    if (!shop || !admin) {
      res.status(404).json({ error: "Shop not found." });
      return;
    }

    const body = req.body ?? {};
    const now = Date.now();
    if (typeof body.name === "string" && body.name.trim()) shop.name = clampStr(body.name, 120);
    if (typeof body.address === "string") shop.address = clampStr(body.address, 240);
    if (typeof body.phone === "string") shop.phone = clampStr(body.phone, 40);
    if (typeof body.email === "string") shop.email = clampStr(body.email, 120);
    if (typeof body.latitude === "number" && Number.isFinite(body.latitude)) shop.latitude = body.latitude;
    if (typeof body.longitude === "number" && Number.isFinite(body.longitude)) shop.longitude = body.longitude;
    if (body.latitude === null) shop.latitude = null;
    if (body.longitude === null) shop.longitude = null;
    if (body.geofenceRadius !== undefined) {
      shop.geofenceRadius = Math.min(2000, Math.max(5, Math.round(Number(body.geofenceRadius) || 15)));
    }
    if (typeof body.preferredStart === "string" && body.preferredStart) {
      shop.preferredStart = clampStr(body.preferredStart, 8);
    }
    if (typeof body.preferredEnd === "string" && body.preferredEnd) {
      shop.preferredEnd = clampStr(body.preferredEnd, 8);
    }
    if (body.dailyTargetHours !== undefined) {
      shop.dailyTargetHours = Math.min(24, Math.max(1, Number(body.dailyTargetHours) || 10));
    }
    if (body.breakMinutes !== undefined) {
      shop.breakMinutes = Math.min(240, Math.max(0, Math.round(Number(body.breakMinutes) || 0)));
    }
    if (body.lateGraceMinutes !== undefined) {
      shop.lateGraceMinutes = Math.min(120, Math.max(0, Math.round(Number(body.lateGraceMinutes) || 0)));
    }
    if (body.earlyLeaveGraceMinutes !== undefined) {
      shop.earlyLeaveGraceMinutes = Math.min(120, Math.max(0, Math.round(Number(body.earlyLeaveGraceMinutes) || 0)));
    }
    if (body.overtimeMultiplier !== undefined) {
      shop.overtimeMultiplier = Math.min(3, Math.max(1, Number(body.overtimeMultiplier) || 1.5));
    }
    if (Array.isArray(body.weeklyHolidays)) {
      shop.weeklyHolidays = body.weeklyHolidays.filter((d: unknown) => typeof d === "number" && d >= 0 && d <= 6);
    }
    if (Array.isArray(body.shifts)) {
      shop.shifts = (body.shifts as ShiftTemplate[]).slice(0, 12).map((s) => ({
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
    if (typeof body.lockEmployeeManualCheckIn === "boolean") {
      shop.lockEmployeeManualCheckIn = body.lockEmployeeManualCheckIn;
    }
    if (typeof body.autoGeofenceEnabled === "boolean") {
      shop.autoGeofenceEnabled = body.autoGeofenceEnabled;
    }
    if (typeof body.motivationalMessage === "string") {
      shop.motivationalMessage = clampStr(body.motivationalMessage, 320);
    }
    if (typeof body.isOpen === "boolean" && body.isOpen !== shop.isOpen) {
      shop.isOpen = body.isOpen;
      if (body.isOpen) {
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
        for (const log of db.attendanceLogs) {
          if (log.shopId !== shopId || log.status !== "ACTIVE") continue;
          const emp = db.users.find((u) => u.id === log.employeeId && u.shopId === shopId);
          const outMs = Math.max(now, log.checkInMs + 1000);
          applyLogCloseMetrics(log, emp, shop, outMs);
          if (emp) {
            emp.isCheckedIn = false;
            emp.updatedAt = now;
          }
          log.checkOutMs = outMs;
          log.checkOutSource = "ADMIN_OVERRIDE";
          log.status = "COMPLETED";
          log.notes = `${log.notes ? `${log.notes} · ` : ""}Auto Check-Out (দোকান বন্ধ: ${admin.name})`;
          log.updatedAt = now;
        }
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
          action: body.isOpen ? "SHOP_OPENED" : "SHOP_CLOSED",
          actorId: admin.id,
          actorName: admin.name,
          actorRole: "ADMIN",
          detail: `${admin.name} marked shop as ${body.isOpen ? "OPEN" : "CLOSED"}`,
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
    saveDb(db);
    res.json({ shop });
  });

  app.post("/api/v2/admin/employees", requireAuth, requireAdmin, (req: AuthedRequest, res) => {
    const { uid, shopId } = req.authPayload!;
    const body = req.body ?? {};
    const name = clampStr(body.name, 100);
    const userId = normalizeUserId(body.userId);
    const password = typeof body.password === "string" ? body.password : "";
    const position = clampStr(body.position, 80) || "Sales Staff";
    const phone = clampStr(body.phone, 40);
    const joiningDate = clampStr(body.joiningDate, 12) || getDhakaDateStr(Date.now());
    const responsibilities = clampStr(body.responsibilities, 240);
    const salaryType: SalaryType =
      body.salaryType === "DAILY" || body.salaryType === "HOURLY" ? body.salaryType : "MONTHLY";
    const shiftId = clampStr(body.shiftId, 40) || undefined;
    const shiftName = clampStr(body.shiftName, 60) || "Full Day";
    const shiftStart = clampStr(body.shiftStart, 8) || "09:00";
    const shiftEnd = clampStr(body.shiftEnd, 8) || "21:00";
    const workingHours = Math.min(24, Math.max(1, Number(body.workingHours) || 10));
    const breakMinutes = Math.min(240, Math.max(0, Number(body.breakMinutes) || 30));
    const weeklyHoliday = typeof body.weeklyHoliday === "number" ? Math.min(6, Math.max(0, body.weeklyHoliday)) : 5;
    const hourlyRateBdt = Math.min(100000, Math.max(0, Number(body.hourlyRateBdt) || 0));
    const dailySalaryBdt = Math.min(500000, Math.max(0, Number(body.dailySalaryBdt) || 0));
    const monthlySalaryBdt = Math.min(5000000, Math.max(0, Number(body.monthlySalaryBdt) || 0));
    const canManualCheckIn = body.canManualCheckIn !== false;
    const canCloseShop = Boolean(body.canCloseShop);

    if (!name || userId.length < 3 || password.length < 4) {
      res.status(400).json({
        error: "Employee name, User ID (min 3 chars), and Password (min 4 chars) are required.",
      });
      return;
    }

    const db = loadDb();
    const admin = db.users.find((u) => u.id === uid && u.shopId === shopId);
    if (!admin) {
      res.status(404).json({ error: "Admin not found." });
      return;
    }
    if (db.users.some((u) => u.userId === userId)) {
      res.status(409).json({ error: "This User ID already exists. Pick a unique Employee User ID." });
      return;
    }

    const existingStaffCount = db.users.filter((u) => u.shopId === shopId && u.role === "EMPLOYEE").length;
    const employeeCode = `EMP-${String(101 + existingStaffCount).padStart(3, "0")}`;
    const now = Date.now();
    const emp: StoredUser = {
      id: makeId("emp"),
      shopId,
      employeeCode,
      userId,
      passwordHash: hashPassword(password),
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
    saveDb(db);
    res.status(201).json({ employee: sanitizeUser(emp) });
  });

  app.patch("/api/v2/admin/employees/:id", requireAuth, requireAdmin, (req: AuthedRequest, res) => {
    const { uid, shopId } = req.authPayload!;
    const targetId = req.params.id;
    const db = loadDb();
    const admin = db.users.find((u) => u.id === uid && u.shopId === shopId);
    const emp = db.users.find((u) => u.id === targetId && u.shopId === shopId);
    if (!admin || !emp) {
      res.status(404).json({ error: "Employee not found." });
      return;
    }

    const body = req.body ?? {};
    if (typeof body.name === "string" && body.name.trim()) emp.name = clampStr(body.name, 100);
    if (typeof body.position === "string" && body.position.trim()) emp.position = clampStr(body.position, 80);
    if (typeof body.phone === "string") emp.phone = clampStr(body.phone, 40);
    if (typeof body.joiningDate === "string" && body.joiningDate) emp.joiningDate = clampStr(body.joiningDate, 12);
    if (typeof body.responsibilities === "string") emp.responsibilities = clampStr(body.responsibilities, 240);
    if (body.salaryType === "MONTHLY" || body.salaryType === "DAILY" || body.salaryType === "HOURLY") {
      emp.salaryType = body.salaryType;
    }
    if (typeof body.shiftId === "string") emp.shiftId = clampStr(body.shiftId, 40) || undefined;
    if (typeof body.shiftName === "string" && body.shiftName.trim()) emp.shiftName = clampStr(body.shiftName, 60);
    if (typeof body.shiftStart === "string" && body.shiftStart) emp.shiftStart = clampStr(body.shiftStart, 8);
    if (typeof body.shiftEnd === "string" && body.shiftEnd) emp.shiftEnd = clampStr(body.shiftEnd, 8);
    if (body.workingHours !== undefined) {
      emp.workingHours = Math.min(24, Math.max(1, Number(body.workingHours) || 10));
    }
    if (body.breakMinutes !== undefined) {
      emp.breakMinutes = Math.min(240, Math.max(0, Number(body.breakMinutes) || 0));
    }
    if (typeof body.weeklyHoliday === "number") {
      emp.weeklyHoliday = Math.min(6, Math.max(0, body.weeklyHoliday));
    }
    if (body.hourlyRateBdt !== undefined) {
      emp.hourlyRateBdt = Math.min(100000, Math.max(0, Number(body.hourlyRateBdt) || 0));
    }
    if (body.dailySalaryBdt !== undefined) {
      emp.dailySalaryBdt = Math.min(500000, Math.max(0, Number(body.dailySalaryBdt) || 0));
    }
    if (body.monthlySalaryBdt !== undefined) {
      emp.monthlySalaryBdt = Math.min(5000000, Math.max(0, Number(body.monthlySalaryBdt) || 0));
    }
    if (typeof body.canManualCheckIn === "boolean") emp.canManualCheckIn = body.canManualCheckIn;
    if (typeof body.canCloseShop === "boolean") emp.canCloseShop = body.canCloseShop;
    if (body.status === "ACTIVE" || body.status === "SUSPENDED") emp.status = body.status;
    if (typeof body.newPassword === "string" && body.newPassword.length >= 4) {
      emp.passwordHash = hashPassword(body.newPassword);
    }
    const isFaceReset = body.resetFace === true;
    if (isFaceReset) {
      emp.faceDescriptor = null;
      emp.faceEnrolledAt = null;
    }
    emp.updatedAt = Date.now();

    recordAudit(
      db,
      {
        action: isFaceReset ? "EMPLOYEE_FACE_RESET" : "EMPLOYEE_UPDATED",
        actorId: admin.id,
        actorName: admin.name,
        actorRole: "ADMIN",
        targetName: emp.name,
        detail: isFaceReset
          ? `${admin.name} reset biometric face enrollment for ${emp.name}`
          : `Updated profile / schedule / permissions for ${emp.name} (${emp.status})`,
      },
      shopId
    );
    saveDb(db);
    res.json({ employee: sanitizeUser(emp) });
  });

  app.delete("/api/v2/admin/employees/:id", requireAuth, requireAdmin, (req: AuthedRequest, res) => {
    const { uid, shopId } = req.authPayload!;
    const targetId = req.params.id;
    if (targetId === uid) {
      res.status(400).json({ error: "Cannot delete the primary owner account." });
      return;
    }
    const db = loadDb();
    const admin = db.users.find((u) => u.id === uid && u.shopId === shopId);
    const target = db.users.find((u) => u.id === targetId && u.shopId === shopId);
    const shop = db.shops.find((s) => s.id === shopId);
    if (!target) {
      res.status(404).json({ error: "Employee not found." });
      return;
    }
    if (target.role === "ADMIN") {
      res.status(400).json({ error: "Cannot remove an Admin / Owner account." });
      return;
    }
    const now = Date.now();
    for (const log of db.attendanceLogs) {
      if (log.shopId === shopId && log.employeeId === targetId && log.status === "ACTIVE") {
        const outMs = Math.max(now, log.checkInMs + 1000);
        if (shop) {
          applyLogCloseMetrics(log, target, shop, outMs);
        }
        log.checkOutMs = outMs;
        log.checkOutSource = "ADMIN_OVERRIDE";
        log.status = "COMPLETED";
        log.adminNote = log.adminNote || "Closed upon staff removal";
        log.updatedAt = now;
      }
    }
    db.users = db.users.filter((u) => !(u.id === targetId && u.shopId === shopId));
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
    saveDb(db);
    res.json({ ok: true });
  });

  app.post("/api/v2/admin/wallet-tx", requireAuth, requireAdmin, (req: AuthedRequest, res) => {
    const { uid, shopId } = req.authPayload!;
    const body = req.body ?? {};
    const employeeId = clampStr(body.employeeId, 80);
    const allowedTx: WalletTxType[] = [
      "SALARY_PAYOUT",
      "ADVANCE_SALARY",
      "FINE_CUT",
      "BONUS",
      "OVERTIME",
      "ADJUSTMENT",
    ];
    const type: WalletTxType = allowedTx.includes(body.type) ? body.type : "SALARY_PAYOUT";
    const amountBdt = Math.min(5000000, Math.max(1, Math.round(Number(body.amountBdt) || 0)));
    const method: PaymentMethod =
      body.method === "BKASH" || body.method === "NAGAD" || body.method === "BANK" || body.method === "DEDUCTION"
        ? body.method
        : type === "FINE_CUT"
          ? "DEDUCTION"
          : "CASH";
    const paymentStatus: PaymentStatus =
      body.paymentStatus === "PARTIAL" || body.paymentStatus === "PENDING" ? body.paymentStatus : "COMPLETED";
    const rawReason = clampStr(body.reasonCategory, 80);
    const note = clampStr(body.note, 300);
    if (type === "FINE_CUT" && !rawReason && !note) {
      res.status(400).json({ error: "A recorded reason is required for every fine or deduction." });
      return;
    }
    if (type === "FINE_CUT" && rawReason === "Other" && !note) {
      res.status(400).json({ error: "Please provide details for 'Other' deduction reason." });
      return;
    }
    const reasonCategory =
      rawReason ||
      (type === "FINE_CUT" ? "Discipline / Late" : type === "ADVANCE_SALARY" ? "Advance Salary" : "Salary Payout");

    const db = loadDb();
    const admin = db.users.find((u) => u.id === uid && u.shopId === shopId);
    const emp = db.users.find((u) => u.id === employeeId && u.shopId === shopId);
    if (!admin || !emp) {
      res.status(404).json({ error: "Employee not found." });
      return;
    }

    const now = Date.now();
    const tx = {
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
    saveDb(db);
    res.status(201).json({ transaction: tx });
  });

  app.post("/api/v2/admin/attendance/toggle", requireAuth, requireAdmin, (req: AuthedRequest, res) => {
    const { uid, shopId } = req.authPayload!;
    const body = req.body ?? {};
    const employeeId = clampStr(body.employeeId, 80);
    const db = loadDb();
    const shop = db.shops.find((s) => s.id === shopId);
    const admin = db.users.find((u) => u.id === uid && u.shopId === shopId);
    const emp = db.users.find((u) => u.id === employeeId && u.shopId === shopId);
    if (!shop || !admin || !emp) {
      res.status(404).json({ error: "Employee not found." });
      return;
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
    saveDb(db);
    res.json({ ok: true, isCheckedIn: emp.isCheckedIn });
  });

  app.patch("/api/v2/admin/attendance/:id", requireAuth, requireAdmin, (req: AuthedRequest, res) => {
    const { uid, shopId } = req.authPayload!;
    const logId = req.params.id;
    const body = req.body ?? {};
    const db = loadDb();
    const shop = db.shops.find((s) => s.id === shopId);
    const admin = db.users.find((u) => u.id === uid && u.shopId === shopId);
    const log = db.attendanceLogs.find((l) => l.id === logId && l.shopId === shopId);
    if (!shop || !admin || !log) {
      res.status(404).json({ error: "Attendance log not found." });
      return;
    }
    const emp = db.users.find((u) => u.id === log.employeeId && u.shopId === shopId);

    if (typeof body.checkInMs === "number" && Number.isFinite(body.checkInMs)) {
      log.checkInMs = body.checkInMs;
    }
    if (typeof body.checkOutMs === "number" && Number.isFinite(body.checkOutMs)) {
      log.checkOutMs = Math.max(body.checkOutMs, log.checkInMs + 60000);
      if (log.status === "ACTIVE") {
        log.status = "APPROVED";
        if (emp) emp.isCheckedIn = false;
      }
    }
    if (body.status === "APPROVED" || body.status === "REJECTED") {
      log.status = body.status;
    }
    if (typeof body.adminNote === "string") {
      log.adminNote = clampStr(body.adminNote, 300);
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
    saveDb(db);
    res.json({ log });
  });

  app.delete("/api/v2/admin/attendance/:id", requireAuth, requireAdmin, (req: AuthedRequest, res) => {
    const { uid, shopId } = req.authPayload!;
    const logId = req.params.id;
    const db = loadDb();
    const admin = db.users.find((u) => u.id === uid && u.shopId === shopId);
    const log = db.attendanceLogs.find((l) => l.id === logId && l.shopId === shopId);
    if (!log) {
      res.status(404).json({ error: "Attendance log not found." });
      return;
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
    saveDb(db);
    res.json({ ok: true });
  });

  app.post("/api/v2/admin/attendance/:id/close-stale", requireAuth, requireAdmin, (req: AuthedRequest, res) => {
    const { uid, shopId } = req.authPayload!;
    const logId = req.params.id;
    const atLastSeen = Boolean(req.body?.atLastSeen ?? true);
    const db = loadDb();
    const shop = db.shops.find((s) => s.id === shopId);
    const admin = db.users.find((u) => u.id === uid && u.shopId === shopId);
    const log = db.attendanceLogs.find((l) => l.id === logId && l.shopId === shopId);
    if (!shop || !admin || !log || log.status !== "ACTIVE") {
      res.json({ ok: false });
      return;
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
    saveDb(db);
    res.json({ ok: true });
  });

  app.post("/api/v2/admin/requests/:id/review", requireAuth, requireAdmin, (req: AuthedRequest, res) => {
    const { uid, shopId } = req.authPayload!;
    const reqId = req.params.id;
    const body = req.body ?? {};
    const status = body.status === "APPROVED" ? "APPROVED" : "REJECTED";
    const adminReply = clampStr(body.adminReply, 400);

    const db = loadDb();
    const admin = db.users.find((u) => u.id === uid && u.shopId === shopId);
    const staffReq = db.requests.find((r) => r.id === reqId && r.shopId === shopId);
    const shop = db.shops.find((s) => s.id === shopId);
    if (!admin || !staffReq || !shop) {
      res.status(404).json({ error: "Request not found." });
      return;
    }

    const now = Date.now();
    staffReq.status = status;
    staffReq.adminReply = adminReply;
    staffReq.reviewedByName = admin.name;
    staffReq.updatedAt = now;
    staffReq.history = [
      ...(staffReq.history || []),
      {
        action: status,
        actorName: admin.name,
        timestamp: now,
        note: adminReply || undefined,
      },
    ];

    if (staffReq.type === "CLOSE_SHOP" && status === "APPROVED") {
      const emp = db.users.find((u) => u.id === staffReq.employeeId && u.shopId === shopId);
      if (emp) {
        emp.canCloseShop = true;
        emp.updatedAt = now;
      }
      if (body.closeImmediately) {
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
    saveDb(db);
    res.json({ request: staffReq });
  });

  app.delete("/api/v2/admin/requests/:id", requireAuth, requireAdmin, (req: AuthedRequest, res) => {
    const { uid, shopId } = req.authPayload!;
    const reqId = req.params.id;
    const db = loadDb();
    const admin = db.users.find((u) => u.id === uid && u.shopId === shopId);
    const stReq = db.requests.find((r) => r.id === reqId && r.shopId === shopId);
    if (!stReq) {
      res.status(404).json({ error: "Request not found." });
      return;
    }
    db.requests = db.requests.filter((r) => !(r.id === reqId && r.shopId === shopId));
    if (admin) {
      recordAudit(
        db,
        {
          action: "REQUEST_DELETED",
          actorId: admin.id,
          actorName: admin.name,
          actorRole: "ADMIN",
          targetName: stReq.employeeName,
          detail: `Removed request ${stReq.requestCode} (${stReq.status})`,
        },
        shopId
      );
    }
    saveDb(db);
    res.json({ ok: true });
  });

  app.post("/api/v2/admin/requests/clear-resolved", requireAuth, requireAdmin, (req: AuthedRequest, res) => {
    const { uid, shopId } = req.authPayload!;
    const db = loadDb();
    const admin = db.users.find((u) => u.id === uid && u.shopId === shopId);
    const removedIds = db.requests
      .filter((r) => r.shopId === shopId && (r.status === "APPROVED" || r.status === "REJECTED"))
      .map((r) => r.id);
    if (removedIds.length === 0) {
      res.json({ ok: true, removedIds: [] });
      return;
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
    saveDb(db);
    res.json({ ok: true, removedIds });
  });

  app.post("/api/v2/admin/notices", requireAuth, requireAdmin, (req: AuthedRequest, res) => {
    const { uid, shopId } = req.authPayload!;
    const body = req.body ?? {};
    const targetEmployeeId = clampStr(body.targetEmployeeId, 80) || "ALL";
    const category: NoticeCategory =
      body.category === "URGENT" || body.category === "SHIFT" || body.category === "MOTIVATION"
        ? body.category
        : "MOTIVATION";
    const title = clampStr(body.title, 140);
    const message = clampStr(body.body, 500);
    if (!title || !message) {
      res.status(400).json({ error: "Title and message are required." });
      return;
    }

    const db = loadDb();
    const admin = db.users.find((u) => u.id === uid && u.shopId === shopId);
    const shop = db.shops.find((s) => s.id === shopId);
    if (!admin || !shop) {
      res.status(404).json({ error: "Admin or shop not found." });
      return;
    }

    if (category === "MOTIVATION" && targetEmployeeId === "ALL") {
      shop.motivationalMessage = message;
      shop.updatedAt = Date.now();
    }

    const notice = {
      id: makeId("ntc"),
      shopId,
      targetEmployeeId,
      senderId: admin.id,
      senderName: admin.name,
      senderRole: "ADMIN" as PortalRole,
      category,
      title,
      body: message,
      createdAt: Date.now(),
    };
    db.notices.push(notice);
    saveDb(db);
    res.status(201).json({ notice });
  });

  app.delete("/api/v2/admin/notices/:id", requireAuth, requireAdmin, (req: AuthedRequest, res) => {
    const { shopId } = req.authPayload!;
    const noticeId = req.params.id;
    const db = loadDb();
    const notice = db.notices.find((n) => n.id === noticeId && n.shopId === shopId);
    if (!notice) {
      res.status(404).json({ error: "Notice not found." });
      return;
    }
    db.notices = db.notices.filter((n) => n.id !== noticeId);
    saveDb(db);
    res.json({ ok: true });
  });

  app.delete("/api/v2/staff/requests/:id", requireAuth, (req: AuthedRequest, res) => {
    const { uid, shopId } = req.authPayload!;
    const requestId = req.params.id;
    const db = loadDb();
    const stReq = db.requests.find((r) => r.id === requestId && r.shopId === shopId);
    if (!stReq) {
      res.status(404).json({ error: "Request not found." });
      return;
    }
    if (stReq.employeeId !== uid) {
      res.status(403).json({ error: "Unauthorized." });
      return;
    }
    if (stReq.status !== "PENDING") {
      res.status(400).json({ error: "Only pending requests can be cancelled." });
      return;
    }
    db.requests = db.requests.filter((r) => r.id !== requestId);
    saveDb(db);
    res.json({ ok: true });
  });

  app.get("/api/v2/admin/sync-bundle", requireAuth, requireAdmin, (req: AuthedRequest, res) => {
    const { shopId } = req.authPayload!;
    const db = loadDb();
    const shop = db.shops.find((s) => s.id === shopId);
    if (!shop) {
      res.status(404).json({ error: "Shop not found." });
      return;
    }
    const bundle = {
      exportedAt: Date.now(),
      schemaVersion: db.schemaVersion,
      shop,
      users: db.users.filter((u) => u.shopId === shopId),
    };
    const encoded = Buffer.from(JSON.stringify(bundle), "utf8").toString("base64");
    res.json({ code: `STM3:${encoded}`, shopName: shop.name, userCount: bundle.users.length });
  });

  app.get("/api/v2/admin/backup", requireAuth, requireAdmin, (req: AuthedRequest, res) => {
    const { shopId } = req.authPayload!;
    const db = loadDb();
    const shop = db.shops.find((s) => s.id === shopId);
    if (!shop) {
      res.status(404).json({ error: "Shop not found." });
      return;
    }
    const payload = {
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
    res.json(payload);
  });

  app.post("/api/v2/admin/restore", requireAuth, requireAdmin, (req: AuthedRequest, res) => {
    const { uid, shopId } = req.authPayload!;
    const snap = req.body ?? {};
    if (!snap || typeof snap !== "object" || !snap.shop || snap.shop.id !== shopId) {
      res.status(400).json({ error: "Backup file does not match this shop account." });
      return;
    }
    const db = loadDb();
    const admin = db.users.find((u) => u.id === uid && u.shopId === shopId);
    if (!admin) {
      res.status(404).json({ error: "Admin not found." });
      return;
    }

    if (Array.isArray(snap.attendanceLogs)) {
      db.attendanceLogs = [
        ...db.attendanceLogs.filter((l) => l.shopId !== shopId),
        ...snap.attendanceLogs.filter((l: { shopId?: string }) => l.shopId === shopId),
      ];
    }
    if (Array.isArray(snap.walletTransactions)) {
      db.walletTransactions = [
        ...db.walletTransactions.filter((t) => t.shopId !== shopId),
        ...snap.walletTransactions.filter((t: { shopId?: string }) => t.shopId === shopId),
      ];
    }
    if (Array.isArray(snap.requests)) {
      db.requests = [
        ...db.requests.filter((r) => r.shopId !== shopId),
        ...snap.requests.filter((r: { shopId?: string }) => r.shopId === shopId),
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
    saveDb(db);
    res.json({ ok: true });
  });

  // ==================== EMPLOYEE ROUTES (STRICT SELF-ONLY + GEOFENCE + RAISE REQUEST + PERMISSION-GATED CLOSE SHOP) ====================

  app.post("/api/v2/employee/clock", requireAuth, (req: AuthedRequest, res) => {
    const { uid, shopId } = req.authPayload!;
    const gpsInput = req.body ?? {};
    const db = loadDb();
    const shop = db.shops.find((s) => s.id === shopId);
    const user = db.users.find((u) => u.id === uid && u.shopId === shopId);
    if (!shop || !user) {
      res.status(404).json({ error: "Account not found." });
      return;
    }

    if (user.role === "EMPLOYEE" && (shop.lockEmployeeManualCheckIn || !user.canManualCheckIn)) {
      res.status(403).json({
        error: "Manual Check-In is locked by the Shop Owner. Use automatic geofence or ask Admin.",
      });
      return;
    }

    const now = Date.now();
    if (gpsInput.isMocked) {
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
      saveDb(db);
      res.status(403).json({ error: "ফেক / মক GPS শনাক্ত হয়েছে! আসল GPS ছাড়া হাজিরা দেওয়া যাবে না।" });
      return;
    }

    const activeLog = db.attendanceLogs.find(
      (l) => l.shopId === shopId && l.employeeId === user.id && l.status === "ACTIVE"
    );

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
        const lat = Number(gpsInput.latitude);
        const lng = Number(gpsInput.longitude);
        const acc = Number(gpsInput.accuracy ?? 999);
        if (!Number.isFinite(lat) || !Number.isFinite(lng) || acc <= 0 || acc > 150) {
          res.status(403).json({
            error: "দোকানের GPS লোকেশন চালু ও স্থির না থাকলে Check-In করা যাবে না। লোকেশন চালু করে পুনরায় চেষ্টা করুন।",
          });
          return;
        }
        verifiedDist = Math.round(haversineMeters(lat, lng, shop.latitude, shop.longitude));
        const accAllowance = acc <= 65 ? Math.min(20, Math.round(acc * 0.35)) : 0;
        const allowedDist = Math.max(15, (shop.geofenceRadius || 15) + 5 + accAllowance);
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
          saveDb(db);
          res.status(403).json({
            error: `দোকানের সীমানার বাইরে থেকে Check-In করা যাবে না! আপনি দোকান থেকে ${verifiedDist} মিটার দূরে আছেন (অনুমোদিত ${allowedDist} মি.)।`,
          });
          return;
        }
        geofenceVerified = true;
      }

      let notes: string | undefined;
      let flags: string[] | undefined;
      if (
        typeof gpsInput.clientTimestampMs === "number" &&
        Number.isFinite(gpsInput.clientTimestampMs) &&
        Math.abs(now - gpsInput.clientTimestampMs) > 180_000
      ) {
        flags = ["TIME_TAMPER"];
        notes = appendServerIntegrityFlag("Clock tamper detected at check-in", "TIME_TAMPER");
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

    saveDb(db);
    res.json({ ok: true, isCheckedIn: user.isCheckedIn });
  });

  app.post("/api/v2/employee/auto-attendance", requireAuth, (req: AuthedRequest, res) => {
    const { uid, shopId } = req.authPayload!;
    const body = req.body ?? {};
    const action = body.action === "AUTO_CHECKOUT" ? "AUTO_CHECKOUT" : "AUTO_CHECKIN";
    const reason = typeof body.reason === "string" ? body.reason : "GEOFENCE_EXIT";
    const isAntiCheatExit =
      action === "AUTO_CHECKOUT" &&
      (reason === "GPS_DISABLED" ||
        reason === "MOCK_GPS" ||
        reason === "TIME_TAMPER" ||
        reason === "GPS_TELEPORT" ||
        reason === "INACTIVITY_TIMEOUT");
    const lat = Number(body.latitude ?? 0);
    const lng = Number(body.longitude ?? 0);
    const accuracy = Number(body.accuracy ?? 50);

    if (!isAntiCheatExit) {
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
        res.status(400).json({ error: "Valid GPS coordinates are required." });
        return;
      }
      if (accuracy > 150) {
        res.status(400).json({ error: "GPS accuracy is too weak (>150m). Skipping auto-attendance to avoid false logs." });
        return;
      }
    }

    const db = loadDb();
    const shop = db.shops.find((s) => s.id === shopId);
    const user = db.users.find((u) => u.id === uid && u.shopId === shopId);
    if (!shop || !user) {
      res.status(404).json({ error: "Shop or account not found." });
      return;
    }
    if (!isAntiCheatExit && (!shop.autoGeofenceEnabled || shop.latitude === null || shop.longitude === null)) {
      res.status(400).json({ error: "Shop GPS geofence is not configured by the Owner." });
      return;
    }

    const hasCoords =
      shop.latitude !== null &&
      shop.longitude !== null &&
      Number.isFinite(lat) &&
      Number.isFinite(lng) &&
      (lat !== 0 || lng !== 0);
    const distanceMeters =
      hasCoords && shop.latitude !== null && shop.longitude !== null
        ? Math.round(haversineMeters(lat, lng, shop.latitude, shop.longitude))
        : 0;
    const radius = Math.max(5, shop.geofenceRadius || 15);
    const now = Date.now();
    const activeLog = db.attendanceLogs.find(
      (l) => l.shopId === shopId && l.employeeId === user.id && l.status === "ACTIVE"
    );

    if (action === "AUTO_CHECKIN") {
      if (body.passive) {
        if (!shop.isOpen) {
          res.status(409).json({ error: "Shop is currently CLOSED." });
          return;
        }
        if (accuracy > 65) {
          res.status(400).json({ error: `Passive GPS accuracy too weak (${Math.round(accuracy)}m).` });
          return;
        }
        const todayStr = getDhakaDateStr(now);
        const latestLog = db.attendanceLogs
          .filter((l) => l.shopId === shopId && l.employeeId === user.id && l.status !== "REJECTED")
          .sort((a, b) => (b.checkOutMs ?? b.checkInMs) - (a.checkOutMs ?? a.checkInMs))[0];
        if (
          !body.allowAfterManualOut &&
          latestLog &&
          latestLog.status !== "ACTIVE" &&
          latestLog.checkOutMs &&
          latestLog.checkOutSource === "MANUAL" &&
          getDhakaDateStr(latestLog.checkOutMs) === todayStr
        ) {
          res.status(409).json({ error: "Auto Check-In paused after Manual Check-Out today." });
          return;
        }
      }
      const checkInAllowance = accuracy <= 65 ? Math.min(20, Math.round(accuracy * 0.35)) : 0;
      const allowedCheckInDist = radius + checkInAllowance;
      if (distanceMeters > allowedCheckInDist) {
        res.status(403).json({
          error: `Outside shop geofence (${distanceMeters}m away, permitted ${allowedCheckInDist}m).`,
          distanceMeters,
        });
        return;
      }
      if (activeLog) {
        activeLog.lastVerifiedGpsMs = now;
        activeLog.updatedAt = now;
        saveDb(db);
        res.json({ ok: true, alreadyActive: true, isCheckedIn: true, distanceMeters });
        return;
      }
      const rawEvtInMs =
        typeof body.eventTimestampMs === "number" && Number.isFinite(body.eventTimestampMs)
          ? Math.min(now, Math.round(body.eventTimestampMs))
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
      saveDb(db);
      res.json({ ok: true, isCheckedIn: true, distanceMeters });
      return;
    }

    // AUTO_CHECKOUT
    if (!activeLog) {
      res.json({ ok: true, isCheckedIn: false, distanceMeters });
      return;
    }
    if (!isAntiCheatExit && accuracy > 60) {
      res.status(400).json({ error: `GPS accuracy too weak (${Math.round(accuracy)}m) to confirm shop exit.`, distanceMeters });
      return;
    }
    if (!isAntiCheatExit && distanceMeters <= radius) {
      res.status(400).json({ error: "Still inside shop perimeter.", distanceMeters });
      return;
    }
    if (!isAntiCheatExit && activeLog.activeBreakStartMs && now - activeLog.activeBreakStartMs < 15 * 60 * 1000) {
      res.json({ ok: true, isCheckedIn: true, distanceMeters, pausedForBreak: true });
      return;
    }
    const rawEvtMs =
      typeof body.eventTimestampMs === "number" && Number.isFinite(body.eventTimestampMs)
        ? Math.min(now, Math.max(activeLog.checkInMs + 1000, Math.round(body.eventTimestampMs)))
        : activeLog.lastVerifiedGpsMs
          ? Math.min(now, Math.max(activeLog.checkInMs + 1000, activeLog.lastVerifiedGpsMs))
          : now;
    const outMs = Math.max(rawEvtMs, activeLog.checkInMs + 1000);
    applyLogCloseMetrics(activeLog, user, shop, outMs);
    activeLog.checkOutMs = outMs;
    activeLog.checkOutSource = isAntiCheatExit && reason !== "GPS_DISABLED" ? "ADMIN_OVERRIDE" : "GPS";
    activeLog.status = "COMPLETED";
    if (isAntiCheatExit) {
      activeLog.integrityFlags = Array.from(new Set([...(activeLog.integrityFlags || []), reason]));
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
      activeLog.notes = appendServerIntegrityFlag(
        `${activeLog.notes ? `${activeLog.notes} · ` : ""}${reasonText}`,
        reason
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
    saveDb(db);
    res.json({ ok: true, isCheckedIn: false, distanceMeters });
  });

  app.post("/api/v2/employee/heartbeat", requireAuth, (req: AuthedRequest, res) => {
    const { uid, shopId } = req.authPayload!;
    const body = req.body ?? {};
    const db = loadDb();
    const shop = db.shops.find((s) => s.id === shopId);
    const user = db.users.find((u) => u.id === uid && u.shopId === shopId);
    const activeLog = db.attendanceLogs.find(
      (l) => l.shopId === shopId && l.employeeId === uid && l.status === "ACTIVE"
    );
    if (!activeLog || !shop || !user) {
      res.json({ ok: false, updatedAt: 0 });
      return;
    }
    const now = Date.now();
    if (body.isMocked) {
      activeLog.integrityFlags = Array.from(new Set([...(activeLog.integrityFlags || []), "MOCK_GPS"]));
      activeLog.notes = appendServerIntegrityFlag(activeLog.notes, "MOCK_GPS");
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
      saveDb(db);
      res.json({ ok: false, updatedAt: now, cheatAction: "MOCK_GPS" });
      return;
    }

    if (
      typeof body.clientTimestampMs === "number" &&
      Number.isFinite(body.clientTimestampMs) &&
      Math.abs(now - body.clientTimestampMs) > 180_000
    ) {
      activeLog.integrityFlags = Array.from(new Set([...(activeLog.integrityFlags || []), "TIME_TAMPER"]));
      activeLog.notes = appendServerIntegrityFlag(activeLog.notes, "TIME_TAMPER");
    }

    const lat = Number(body.latitude);
    const lng = Number(body.longitude);
    const acc = Number(body.accuracy ?? 999);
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
          saveDb(db);
          res.json({ ok: true, updatedAt: now, autoCheckedOut: true });
          return;
        }
      } else {
        const dist = Number(body.distanceMeters);
        if (Number.isFinite(dist)) {
          activeLog.distanceMeters = Math.max(0, Math.round(dist));
        }
      }
      if (body.presenceVerified) {
        activeLog.lastFaceVerifiedMs = now;
        const methodLabel =
          body.verificationMethod === "FALLBACK_GPS" ? "GPS + পিন চেক" : "লাইভ ফেস + GPS যাচাই";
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
      saveDb(db);
      res.json({ ok: true, updatedAt: now });
      return;
    }

    saveDb(db);
    res.json({ ok: false, updatedAt: activeLog.lastVerifiedGpsMs || activeLog.updatedAt });
  });

  app.post("/api/v2/employee/face-enroll", requireAuth, (req: AuthedRequest, res) => {
    const { uid, shopId } = req.authPayload!;
    const descriptor = sanitizeFaceDescriptor(req.body?.descriptor);
    if (!descriptor) {
      res.status(400).json({ error: "অবৈধ ফেস বায়োমেট্রিক ডাটা পাওয়া গেছে।" });
      return;
    }

    const db = loadDb();
    const user = db.users.find((u) => u.id === uid && u.shopId === shopId);
    if (!user) {
      res.status(404).json({ error: "Employee not found." });
      return;
    }
    const alreadyNeural =
      Array.isArray(user.faceDescriptor) && user.faceDescriptor.length === 128;
    const isUpgradingLegacy =
      Array.isArray(user.faceDescriptor) &&
      user.faceDescriptor.length === 64 &&
      descriptor.length === 128;
    if (alreadyNeural || (Array.isArray(user.faceDescriptor) && user.faceDescriptor.length === 64 && !isUpgradingLegacy)) {
      res.status(403).json({
        error: "আপনার মুখ ইতিমধ্যেই নিবন্ধিত আছে। পরিবর্তন করতে মালিককে রিসেট করতে বলুন।",
      });
      return;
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
    saveDb(db);
    res.json({ employee: sanitizeUser(user) });
  });

  app.post("/api/v2/admin/employees/:id/face-enroll", requireAuth, requireAdmin, (req: AuthedRequest, res) => {
    const { uid, shopId } = req.authPayload!;
    const descriptor = sanitizeFaceDescriptor(req.body?.descriptor);
    if (!descriptor || descriptor.length !== 128) {
      res.status(400).json({ error: "অবৈধ AI ফেস বায়োমেট্রিক ডাটা পাওয়া গেছে।" });
      return;
    }

    const db = loadDb();
    const admin = db.users.find((u) => u.id === uid && u.shopId === shopId);
    const emp = db.users.find((u) => u.id === req.params.id && u.shopId === shopId);
    if (!admin || !emp) {
      res.status(404).json({ error: "Employee not found." });
      return;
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
    saveDb(db);
    res.json({ employee: sanitizeUser(emp) });
  });

  app.post("/api/v2/employee/requests", requireAuth, (req: AuthedRequest, res) => {
    const { uid, shopId } = req.authPayload!;
    const body = req.body ?? {};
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
    const type: RequestType = allowedTypes.includes(body.type) ? body.type : "LEAVE";
    const title = clampStr(body.title, 140);
    const reason = clampStr(body.reason, 500);
    if (!title || !reason) {
      res.status(400).json({ error: "Subject and reason are required." });
      return;
    }

    const db = loadDb();
    const user = db.users.find((u) => u.id === uid && u.shopId === shopId);
    if (!user) {
      res.status(404).json({ error: "Account not found." });
      return;
    }

    const now = Date.now();
    const reqDoc = {
      id: makeId("req"),
      requestCode: `REQ-${String(now).slice(-6)}`,
      shopId,
      employeeId: user.id,
      employeeName: user.name,
      type,
      title,
      reason,
      requestedMinutes: body.requestedMinutes ? Math.min(43200, Math.max(0, Number(body.requestedMinutes))) : undefined,
      requestedAmountBdt: body.requestedAmountBdt ? Math.min(500000, Math.max(0, Number(body.requestedAmountBdt))) : undefined,
      status: "PENDING" as const,
      history: [
        {
          action: "SUBMITTED" as const,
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
      title: type === "CLOSE_SHOP" ? `Shop Closing Permission Request: ${user.name}` : `Staff Request (${type}): ${title}`,
      body: reason,
      createdAt: now,
    });

    saveDb(db);
    res.status(201).json({ request: reqDoc });
  });

  app.post("/api/v2/employee/close-shop", requireAuth, (req: AuthedRequest, res) => {
    const { uid, shopId } = req.authPayload!;
    const db = loadDb();
    const shop = db.shops.find((s) => s.id === shopId);
    const user = db.users.find((u) => u.id === uid && u.shopId === shopId);
    if (!shop || !user) {
      res.status(404).json({ error: "Shop or user not found." });
      return;
    }

    if (user.role !== "ADMIN" && !user.canCloseShop) {
      res.status(403).json({
        error: "Shop closing permission required from Owner. Raise a Close Shop request first.",
      });
      return;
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

    // Auto close all active shifts including current employee
    for (const log of db.attendanceLogs) {
      if (log.shopId !== shopId || log.status !== "ACTIVE") continue;
      const emp = db.users.find((u) => u.id === log.employeeId && u.shopId === shopId);
      const outMs = Math.max(now, log.checkInMs + 1000);
      applyLogCloseMetrics(log, emp, shop, outMs);
      if (emp) {
        emp.isCheckedIn = false;
        emp.updatedAt = now;
      }
      log.checkOutMs = outMs;
      log.checkOutSource = log.employeeId === user.id ? "MANUAL" : "ADMIN_OVERRIDE";
      log.status = "COMPLETED";
      log.notes = `${log.notes ? `${log.notes} · ` : ""}${
        log.employeeId === user.id ? "Closed shop for the day" : `Auto Check-Out (দোকান বন্ধ: ${user.name})`
      }`;
      log.updatedAt = now;
    }

    const closeNote = clampStr(req.body?.note, 240) || `${user.name} দোকান বন্ধ করেছেন (Admin পাওয়ার)।`;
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

    saveDb(db);
    res.json({ shop });
  });

  app.post("/api/v2/employee/open-shop", requireAuth, (req: AuthedRequest, res) => {
    const { uid, shopId } = req.authPayload!;
    const db = loadDb();
    const shop = db.shops.find((s) => s.id === shopId);
    const user = db.users.find((u) => u.id === uid && u.shopId === shopId);
    if (!shop || !user) {
      res.status(404).json({ error: "Shop or user not found." });
      return;
    }

    if (user.role !== "ADMIN" && !user.canCloseShop) {
      res.status(403).json({
        error: "দোকান খোলার অনুমতি নেই। মালিক (Admin)-এর কাছ থেকে Open/Close পাওয়ার নিন।",
      });
      return;
    }

    const now = Date.now();
    shop.isOpen = true;
    shop.lastOpenedAt = now;
    shop.lastOpenedByName = user.role === "ADMIN" ? user.name : `${user.name} (অনুমোদিত কর্মী)`;
    shop.updatedAt = now;

    const openNote = clampStr(req.body?.note, 240) || `${user.name} দোকান খুলেছেন (Admin পাওয়ার)।`;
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

    saveDb(db);
    res.json({ shop });
  });

  app.post("/api/v2/employee/break", requireAuth, (req: AuthedRequest, res) => {
    const { uid, shopId } = req.authPayload!;
    const db = loadDb();
    const shop = db.shops.find((s) => s.id === shopId);
    const user = db.users.find((u) => u.id === uid && u.shopId === shopId);
    if (!shop || !user) {
      res.status(404).json({ error: "Shop or user not found." });
      return;
    }

    const activeLog = db.attendanceLogs.find(
      (l) => l.shopId === shopId && l.employeeId === user.id && l.status === "ACTIVE"
    );
    if (!activeLog) {
      res.status(409).json({ error: "বিরতি নিতে হলে আগে Check-In চালু থাকতে হবে।" });
      return;
    }

    const now = Date.now();
    const action = req.body?.action === "END" ? "END" : "START";
    const breakType: "LUNCH" | "PRAYER" =
      req.body?.breakType === "PRAYER" ? "PRAYER" : "LUNCH";

    if (action === "START") {
      if (activeLog.activeBreakStartMs) {
        if (now - activeLog.activeBreakStartMs >= 15 * 60 * 1000) {
          activeLog.breakMinutes = (activeLog.breakMinutes || 0) + 15;
          activeLog.activeBreakStartMs = null;
          activeLog.activeBreakType = null;
        } else {
          res.json({ log: activeLog, alreadyOnBreak: true });
          return;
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
      saveDb(db);
      res.json({ log: activeLog });
      return;
    }

    // END break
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
      saveDb(db);
    }
    res.json({ log: activeLog });
  });

  app.post("/api/v2/employee/sos", requireAuth, (req: AuthedRequest, res) => {
    const { uid, shopId } = req.authPayload!;
    const title = clampStr(req.body?.title, 140) || "Urgent SOS Alert";
    const message = clampStr(req.body?.body, 500);
    if (!message) {
      res.status(400).json({ error: "SOS message is required." });
      return;
    }
    const db = loadDb();
    const user = db.users.find((u) => u.id === uid && u.shopId === shopId);
    if (!user) {
      res.status(404).json({ error: "User not found." });
      return;
    }
    const notice = {
      id: makeId("ntc"),
      shopId,
      targetEmployeeId: "ADMINS",
      senderId: user.id,
      senderName: user.name,
      senderRole: user.role,
      category: "SOS" as const,
      title,
      body: message,
      createdAt: Date.now(),
    };
    db.notices.push(notice);
    saveDb(db);
    res.status(201).json({ notice });
  });


  // ==================== OPTIONAL GEMINI COACH ====================

  app.post("/api/coach/analyze", async (req, res) => {
    const ai = createGeminiClient();
    if (!ai) {
      res.status(503).json({
        error: "GEMINI_API_KEY is not configured in environment secrets.",
      });
      return;
    }

    const { language, summary } = req.body ?? {};
    if (!summary || typeof summary !== "object") {
      res.status(400).json({ error: "Aggregated summary payload is required." });
      return;
    }

    const langLabel = language === "en" ? "English" : "Bengali (bn-BD)";
    const sanitizedSummary = {
      periodDaysAnalyzed: Number(summary.periodDaysAnalyzed ?? 0),
      totalShopHours: Number(summary.totalShopHours ?? 0),
      totalBusinessOutsideHours: Number(summary.totalBusinessOutsideHours ?? 0),
      totalPersonalOutsideHours: Number(summary.totalPersonalOutsideHours ?? 0),
      dailyTargetHours: Number(summary.dailyTargetHours ?? 0),
      goalAchievementRatePct: Number(summary.goalAchievementRatePct ?? 0),
      avgArrivalDelayMinutes: Number(summary.avgArrivalDelayMinutes ?? 0),
      exitCount: Number(summary.exitCount ?? 0),
      revenuePerHourBdt: Number(summary.revenuePerHourBdt ?? 0),
      profitPerHourBdt: Number(summary.profitPerHourBdt ?? 0),
      currentStreakDays: Number(summary.currentStreakDays ?? 0),
      topLeakageReasons: Array.isArray(summary.topLeakageReasons)
        ? summary.topLeakageReasons.slice(0, 5)
        : [],
    };

    try {
      const response = await ai.models.generateContent({
        model: "gemini-4-hydrogen",
        contents: `Analyze this shop owner's aggregated time & business productivity metrics and respond strictly in ${langLabel}.
Metrics: ${JSON.stringify(sanitizedSummary)}
Rules:
1. Never invent statistics not present in the metrics.
2. Clearly separate factual observations from practical habit suggestions.
3. Keep tone encouraging, practical, respectful, and concise.
4. Suggest 1 realistic weekly challenge and 2 concrete habit adjustments.`,
        config: {
          systemInstruction:
            "You are a practical business productivity coach for a retail/shop owner in Bangladesh (BDT currency, Asia/Dhaka schedule). Never fabricate numbers or mention raw GPS coordinates.",
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              observations: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              suggestions: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              weeklyChallenge: {
                type: Type.STRING,
              },
            },
            required: ["observations", "suggestions", "weeklyChallenge"],
          },
        },
      });

      const raw = (response.text ?? "{}").trim();
      const parsed = JSON.parse(raw);
      res.json(parsed);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Failed to generate coaching analysis";
      res.status(502).json({ error: message });
    }
  });

  // ==================== ANDROID STUDIO & APK DOWNLOAD ROUTES ====================

  app.get("/api/android-project/tree", (_req, res) => {
    const files = collectFilesRecursively(ANDROID_PROJECT_DIR, ANDROID_PROJECT_DIR);
    res.json({ files });
  });

  app.get("/api/android-project/file", (req, res) => {
    const relPath = typeof req.query.path === "string" ? req.query.path : "";
    if (!relPath || relPath.includes("..")) {
      res.status(400).json({ error: "Invalid file path" });
      return;
    }
    const targetPath = path.resolve(ANDROID_PROJECT_DIR, relPath);
    if (!targetPath.startsWith(ANDROID_PROJECT_DIR + path.sep) || !fs.existsSync(targetPath)) {
      res.status(404).json({ error: "File not found" });
      return;
    }
    const content = fs.readFileSync(targetPath, "utf-8");
    res.json({ path: relPath, content });
  });

  app.get("/api/android-project/download", async (_req, res) => {
    if (!fs.existsSync(ANDROID_PROJECT_DIR)) {
      res.status(404).json({ error: "Android project source directory not found." });
      return;
    }
    const files = collectFilesRecursively(ANDROID_PROJECT_DIR, ANDROID_PROJECT_DIR);
    const zip = new JSZip();
    for (const rel of files) {
      const abs = path.join(ANDROID_PROJECT_DIR, rel);
      zip.file(`ShopTimeMaster/${rel}`, fs.readFileSync(abs));
    }
    const buffer = await zip.generateAsync({ type: "nodebuffer" });
    res.setHeader("Content-Type", "application/zip");
    res.setHeader("Content-Disposition", 'attachment; filename="ShopTimeMaster-AndroidStudio.zip"');
    res.send(buffer);
  });

  const getApkPath = () => {
    const candidates = [
      path.resolve(__dirname, "public", "downloads", "SHOP-TIME-MASTER-v3.0.0.apk"),
      path.join(ANDROID_PROJECT_DIR, "app/build/outputs/apk/debug/SHOP-TIME-MASTER-v3.0.0.apk"),
      path.resolve(__dirname, "public", "downloads", "SHOP-TIME-MASTER-v2.0.0.apk"),
      path.join(ANDROID_PROJECT_DIR, "app/build/outputs/apk/debug/SHOP-TIME-MASTER-v2.0.0.apk"),
    ];
    for (const c of candidates) {
      if (fs.existsSync(c)) return c;
    }
    return null;
  };

  app.get("/api/android-project/apk-info", (_req, res) => {
    const apkPath = getApkPath();
    if (!apkPath) {
      res.json({
        available: false,
        sizeBytes: 0,
        filename: "SHOP-TIME-MASTER-v3.0.0.apk",
      });
      return;
    }
    const stat = fs.statSync(apkPath);
    res.json({
      available: stat.size > 0,
      sizeBytes: stat.size,
      filename: path.basename(apkPath),
    });
  });

  app.get("/api/app-version", (_req, res) => {
    const apkPath = getApkPath();
    const apkExists = Boolean(apkPath && fs.existsSync(apkPath));
    const apkSizeBytes = apkExists && apkPath ? fs.statSync(apkPath).size : 0;
    res.setHeader("Cache-Control", "no-store");
    res.json({
      version: "3.0.0",
      buildCode: 300,
      releaseNotesBn:
        "নতুন আপডেট: ১-ক্লিক স্যালারি স্লিপ (PDF/WhatsApp), র‍্যান্ডম লাইভ ফেস চেক, অ্যাডমিন PIN লক ও দ্রুতগতির বুট।",
      releaseNotesEn:
        "New update: 1-click salary slip (PDF/WhatsApp), random live face liveness, Admin PIN lock & faster boot.",
      apkAvailable: apkExists && apkSizeBytes > 0,
      apkSizeBytes,
      apkUrl: "/api/android-project/apk",
    });
  });

  app.get("/api/android-project/apk", (_req, res) => {
    const apkPath = getApkPath();
    if (!apkPath) {
      res.status(404).json({ error: "APK has not been built yet." });
      return;
    }
    const stat = fs.statSync(apkPath);
    const fname = path.basename(apkPath);
    res.setHeader("Content-Type", "application/vnd.android.package-archive");
    res.setHeader("Content-Disposition", `attachment; filename="${fname}"`);
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Content-Length", String(stat.size));
    fs.createReadStream(apkPath).pipe(res);
  });

  app.get("/downloads/:filename", (req, res, next) => {
    const filename = path.basename(req.params.filename);
    if (!filename.endsWith(".apk")) {
      next();
      return;
    }
    const publicApk = path.resolve(__dirname, "public", "downloads", filename);
    const fallbackApk = getApkPath();
    const targetPath = fs.existsSync(publicApk) ? publicApk : fallbackApk;
    if (!targetPath || !fs.existsSync(targetPath)) {
      res.status(404).json({ error: "APK file not found." });
      return;
    }
    const stat = fs.statSync(targetPath);
    res.setHeader("Content-Type", "application/vnd.android.package-archive");
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Content-Length", String(stat.size));
    fs.createReadStream(targetPath).pipe(res);
  });

  if (process.env.NODE_ENV !== "production") {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, "dist");
    app.use(express.static(distDir));
    app.get("*", (_req, res) => {
      res.sendFile(path.join(distDir, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`SHOP TIME MASTER v3 server listening on http://localhost:${PORT}`);
  });
}

startServer();
