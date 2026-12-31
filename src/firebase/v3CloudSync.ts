import { User, signInWithPopup, signOut } from "firebase/auth";
import {
  Timestamp,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from "firebase/firestore";
import {
  BOOTSTRAP_OWNER_EMAIL,
  OperationType,
  auth,
  db,
  googleProvider,
  handleFirestoreError,
  isFirestoreUnavailableError,
} from "./firebase";
import { localShopEngine } from "../services/localShopEngine";
import {
  NoticeCategory,
  ShopNotice,
  ShopProfile,
  TeamAttendanceLog,
  TeamMember,
  TeamStaffRequest,
  WalletTransaction,
  WorkspaceSnapshot,
} from "../types/team";
import { extractIntegrityFlagsFromNotes } from "../utils/antiCheat";

export const APK_BRIDGE_AUTH_URL =
  "https://ais-pre-synoddodiqcz6tpwn4lbxg-438660352098.asia-east1.run.app/?apk_auth=1";

const shopPushQueues = new Map<string, Promise<unknown>>();

function enqueueShopPush<T>(shopId: string, fn: () => Promise<T>): Promise<T> {
  const prev = shopPushQueues.get(shopId) ?? Promise.resolve();
  const next = prev.catch(() => undefined).then(fn);
  const tail = next.catch(() => undefined);
  shopPushQueues.set(shopId, tail);
  return next;
}

function clamp(val: unknown, max: number): string {
  if (typeof val !== "string") return "";
  return val.trim().slice(0, max);
}

function cleanId(val: unknown, fallback = "id_0"): string {
  const s = clamp(val, 128).replace(/[^a-zA-Z0-9_-]/g, "_");
  return s || fallback;
}

function isNativeApk(): boolean {
  if (typeof window === "undefined") return false;
  return Boolean(
    (window as unknown as { AndroidBridge?: { isNativeApp?: () => boolean } }).AndroidBridge?.isNativeApp?.()
  );
}

function normalizeShopCode(code: unknown): string {
  const cleaned = cleanId(code, "SHP-1000").slice(0, 32);
  return cleaned.length >= 4 ? cleaned : cleaned.padEnd(4, "0");
}

function normalizeHhmm(val: unknown, fallback: string): string {
  const s = clamp(val, 8);
  return s.length >= 4 ? s : fallback;
}

async function runFs<T>(op: OperationType, path: string, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    try {
      handleFirestoreError(err, op, path);
    } catch (wrapped) {
      const rawMsg = err instanceof Error ? err.message : String(err);
      if (rawMsg.toLowerCase().includes("missing or insufficient permissions")) {
        throw new Error(`Missing or insufficient permissions (${path})`);
      }
      throw wrapped instanceof Error ? err : new Error(rawMsg);
    }
  }
}

export async function startV3GoogleSignIn(): Promise<"popup" | "browser_bridge"> {
  const bridge =
    typeof window !== "undefined"
      ? (window as unknown as { AndroidBridge?: { openAuthInBrowser?: (url: string) => void } })
          .AndroidBridge
      : undefined;

  if (isNativeApk() && bridge?.openAuthInBrowser) {
    bridge.openAuthInBrowser(APK_BRIDGE_AUTH_URL);
    return "browser_bridge";
  }

  await signInWithPopup(auth, googleProvider);
  return "popup";
}

export async function switchV3GoogleAccount(): Promise<"popup" | "browser_bridge"> {
  if (auth.currentUser) {
    await signOut(auth).catch(() => undefined);
  }
  return await startV3GoogleSignIn();
}

export async function disconnectV3GoogleSync(): Promise<void> {
  if (auth.currentUser) {
    await signOut(auth);
  }
}

function buildShopPayload(shop: ShopProfile, ownerAuthUid: string, existingCreatedAt?: Timestamp) {
  const payload: Record<string, unknown> = {
    id: cleanId(shop.id),
    shopCode: normalizeShopCode(shop.shopCode),
    ownerAuthUid,
    ownerId: cleanId(shop.ownerId),
    name: clamp(shop.name, 120) || "SHOP TIME MASTER",
    geofenceRadius: Math.min(2000, Math.max(5, Math.round(Number(shop.geofenceRadius) || 15))),
    preferredStart: normalizeHhmm(shop.preferredStart, "09:00"),
    preferredEnd: normalizeHhmm(shop.preferredEnd, "21:00"),
    dailyTargetHours: Math.min(24, Math.max(1, Number(shop.dailyTargetHours) || 10)),
    breakMinutes: Math.min(360, Math.max(0, Math.round(Number(shop.breakMinutes) || 0))),
    lateGraceMinutes: Math.min(180, Math.max(0, Math.round(Number(shop.lateGraceMinutes) || 15))),
    earlyLeaveGraceMinutes: Math.min(
      180,
      Math.max(0, Math.round(Number(shop.earlyLeaveGraceMinutes) || 15))
    ),
    overtimeMultiplier: Math.min(5, Math.max(1, Number(shop.overtimeMultiplier) || 1.5)),
    isOpen: Boolean(shop.isOpen),
    lockEmployeeManualCheckIn: Boolean(shop.lockEmployeeManualCheckIn),
    autoGeofenceEnabled: Boolean(shop.autoGeofenceEnabled),
    motivationalMessage: clamp(shop.motivationalMessage, 400),
    updatedAtMs: Number(shop.updatedAt) || Date.now(),
    createdAt: existingCreatedAt ?? serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  if (typeof shop.latitude === "number" && Number.isFinite(shop.latitude)) {
    payload.latitude = shop.latitude;
  } else {
    payload.latitude = null;
  }
  if (typeof shop.longitude === "number" && Number.isFinite(shop.longitude)) {
    payload.longitude = shop.longitude;
  } else {
    payload.longitude = null;
  }
  if (typeof shop.lastOpenedAt === "number") payload.lastOpenedAt = shop.lastOpenedAt;
  if (shop.lastOpenedByName) payload.lastOpenedByName = clamp(shop.lastOpenedByName, 120);
  if (typeof shop.lastClosedAt === "number") payload.lastClosedAt = shop.lastClosedAt;
  if (shop.lastClosedByName) payload.lastClosedByName = clamp(shop.lastClosedByName, 120);

  return payload;
}

function buildEmployeePayload(emp: TeamMember, existingCreatedAt?: Timestamp) {
  const payload: Record<string, unknown> = {
    id: cleanId(emp.id),
    shopId: cleanId(emp.shopId),
    employeeCode: clamp(emp.employeeCode, 32) || "EMP-001",
    userId: clamp(emp.userId, 64) || "user",
    role: emp.role === "ADMIN" ? "ADMIN" : "EMPLOYEE",
    status: emp.status === "SUSPENDED" ? "SUSPENDED" : "ACTIVE",
    name: clamp(emp.name, 100) || "Staff",
    position: clamp(emp.position, 80),
    joiningDate: clamp(emp.joiningDate, 16),
    responsibilities: clamp(emp.responsibilities, 240),
    salaryType:
      emp.salaryType === "DAILY" || emp.salaryType === "HOURLY" ? emp.salaryType : "MONTHLY",
    hourlyRateBdt: Math.min(100000, Math.max(0, Number(emp.hourlyRateBdt) || 0)),
    dailySalaryBdt: Math.min(500000, Math.max(0, Number(emp.dailySalaryBdt) || 0)),
    monthlySalaryBdt: Math.min(5000000, Math.max(0, Number(emp.monthlySalaryBdt) || 0)),
    shiftName: clamp(emp.shiftName, 60) || "Full Day",
    shiftStart: clamp(emp.shiftStart, 8) || "09:00",
    shiftEnd: clamp(emp.shiftEnd, 8) || "21:00",
    workingHours: Math.min(24, Math.max(1, Number(emp.workingHours) || 10)),
    breakMinutes: Math.min(360, Math.max(0, Math.round(Number(emp.breakMinutes) || 0))),
    weeklyHoliday: Math.min(6, Math.max(0, Math.round(Number(emp.weeklyHoliday) ?? 5))),
    canManualCheckIn: Boolean(emp.canManualCheckIn),
    canCloseShop: Boolean(emp.canCloseShop),
    isCheckedIn: Boolean(emp.isCheckedIn),
    lastCheckInMs: typeof emp.lastCheckInMs === "number" ? emp.lastCheckInMs : null,
    faceDescriptor:
      Array.isArray(emp.faceDescriptor) &&
      (emp.faceDescriptor.length === 128 || emp.faceDescriptor.length === 64)
        ? emp.faceDescriptor.map((v) => Math.round((Number(v) || 0) * 10000) / 10000)
        : null,
    faceEnrolledAt:
      Array.isArray(emp.faceDescriptor) &&
      (emp.faceDescriptor.length === 128 || emp.faceDescriptor.length === 64) &&
      typeof emp.faceEnrolledAt === "number"
        ? emp.faceEnrolledAt
        : null,
    createdAtMs: Number(emp.createdAt) || Date.now(),
    updatedAtMs: Number(emp.updatedAt) || Date.now(),
    createdAt: existingCreatedAt ?? serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (emp.shiftId) payload.shiftId = clamp(emp.shiftId, 64);
  return payload;
}

const ALLOWED_NOTICE_CATEGORIES: NoticeCategory[] = [
  "MOTIVATION",
  "URGENT",
  "SHIFT",
  "FINE_NOTICE",
  "PAYOUT",
  "SOS",
];

function buildNoticePayload(n: ShopNotice) {
  const category = ALLOWED_NOTICE_CATEGORIES.includes(n.category) ? n.category : "URGENT";
  return {
    id: cleanId(n.id),
    shopId: cleanId(n.shopId),
    targetEmployeeId: cleanId(n.targetEmployeeId, "ALL"),
    senderId: cleanId(n.senderId),
    senderName: clamp(n.senderName, 100) || "User",
    senderRole: n.senderRole === "ADMIN" ? "ADMIN" : "EMPLOYEE",
    category,
    title: clamp(n.title, 140) || "Notice",
    body: clamp(n.body, 600) || "-",
    createdAtMs: Number(n.createdAt) || Date.now(),
    createdAt: serverTimestamp(),
  };
}

function buildRequestPayload(r: TeamStaffRequest, existingCreatedAt?: Timestamp) {
  const payload: Record<string, unknown> = {
    id: cleanId(r.id),
    requestCode: clamp(r.requestCode, 32) || `REQ-${String(r.createdAt || Date.now()).slice(-6)}`,
    shopId: cleanId(r.shopId),
    employeeId: cleanId(r.employeeId),
    employeeName: clamp(r.employeeName, 100) || "Staff",
    type: r.type,
    title: clamp(r.title, 140) || "Request",
    reason: clamp(r.reason, 500) || "-",
    status: r.status,
    createdAtMs: Number(r.createdAt) || Date.now(),
    updatedAtMs: Number(r.updatedAt) || Date.now(),
    createdAt: existingCreatedAt ?? serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (typeof r.requestedMinutes === "number" && r.requestedMinutes >= 0) {
    payload.requestedMinutes = Math.min(43200, Math.round(r.requestedMinutes));
  }
  if (typeof r.requestedAmountBdt === "number" && r.requestedAmountBdt >= 0) {
    payload.requestedAmountBdt = Math.min(500000, Math.round(r.requestedAmountBdt));
  }
  if (r.adminReply) payload.adminReply = clamp(r.adminReply, 400);
  if (r.reviewedByName) payload.reviewedByName = clamp(r.reviewedByName, 100);
  return payload;
}

function buildAttendancePayload(l: TeamAttendanceLog, existingCreatedAt?: Timestamp) {
  const payload: Record<string, unknown> = {
    id: cleanId(l.id),
    shopId: cleanId(l.shopId),
    employeeId: cleanId(l.employeeId),
    employeeName: clamp(l.employeeName, 100) || "Staff",
    checkInMs: Math.max(1, Number(l.checkInMs) || Date.now()),
    source: l.source,
    status: l.status,
    breakMinutes: Math.min(600, Math.max(0, Math.round(Number(l.breakMinutes) || 0))),
    activeBreakType:
      l.activeBreakType === "LUNCH" || l.activeBreakType === "PRAYER" ? l.activeBreakType : null,
    activeBreakStartMs:
      typeof l.activeBreakStartMs === "number" && l.activeBreakStartMs > 0
        ? l.activeBreakStartMs
        : null,
    breakTakenCount: Math.min(50, Math.max(0, Math.round(Number(l.breakTakenCount) || 0))),
    lateMinutes: Math.min(1440, Math.max(0, Math.round(Number(l.lateMinutes) || 0))),
    earlyLeaveMinutes: Math.min(1440, Math.max(0, Math.round(Number(l.earlyLeaveMinutes) || 0))),
    overtimeMinutes: Math.min(1440, Math.max(0, Math.round(Number(l.overtimeMinutes) || 0))),
    createdAtMs: Number(l.createdAt) || Date.now(),
    updatedAtMs: Number(l.updatedAt) || Date.now(),
    createdAt: existingCreatedAt ?? serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (typeof l.checkOutMs === "number" && l.checkOutMs >= Number(l.checkInMs)) {
    payload.checkOutMs = l.checkOutMs;
  } else {
    payload.checkOutMs = null;
  }
  if (l.checkOutSource) payload.checkOutSource = l.checkOutSource;
  if (typeof l.geofenceVerified === "boolean") payload.geofenceVerified = l.geofenceVerified;
  if (typeof l.distanceMeters === "number" && l.distanceMeters >= 0) {
    payload.distanceMeters = Math.round(l.distanceMeters);
  }
  if (l.outsideReason) payload.outsideReason = clamp(l.outsideReason, 120);
  if (l.notes) {
    const raw = l.notes.trim();
    const flagMatches = raw.match(/\[FLAG:[A-Z0-9_]+\]/g) || [];
    const flagSuffix = Array.from(new Set(flagMatches)).join(" ");
    if (raw.length <= 400) {
      payload.notes = raw;
    } else if (flagSuffix) {
      const headBudget = Math.max(0, 398 - flagSuffix.length);
      payload.notes = `${raw.replace(/\[FLAG:[A-Z0-9_]+\]/g, "").trim().slice(0, headBudget)} ${flagSuffix}`.trim();
    } else {
      payload.notes = raw.slice(0, 400);
    }
  }
  if (l.adminNote) payload.adminNote = clamp(l.adminNote, 400);
  return payload;
}

function buildWalletPayload(w: WalletTransaction) {
  return {
    id: cleanId(w.id),
    txCode: clamp(w.txCode, 32) || "TX",
    shopId: cleanId(w.shopId),
    employeeId: cleanId(w.employeeId),
    employeeName: clamp(w.employeeName, 100) || "Staff",
    type: w.type,
    amountBdt: Math.min(5000000, Math.max(0, Number(w.amountBdt) || 0)),
    method: w.method,
    paymentStatus: w.paymentStatus,
    reasonCategory: clamp(w.reasonCategory, 80),
    note: clamp(w.note, 400),
    actorId: cleanId(w.actorId),
    actorName: clamp(w.actorName, 100) || "Owner",
    createdAtMs: Number(w.createdAt) || Date.now(),
    createdAt: serverTimestamp(),
  };
}

export interface V3CloudPushTracker {
  shopUpdatedAt?: number;
  employees: Record<string, number>;
  notices: Set<string>;
  requests: Record<string, number>;
  attendance: Record<string, number>;
  wallet: Set<string>;
}

export function createV3Tracker(): V3CloudPushTracker {
  return {
    employees: {},
    notices: new Set(),
    requests: {},
    attendance: {},
    wallet: new Set(),
  };
}

export async function deleteV3NoticeFromCloud(
  shopId: string,
  noticeId: string
): Promise<void> {
  if (!auth.currentUser) return;
  try {
    await deleteDoc(doc(db, "v3Shops", cleanId(shopId), "notices", cleanId(noticeId)));
  } catch (err) {
    console.error("Failed to delete notice from cloud:", err);
  }
}

export async function deleteV3EmployeeFromCloud(
  shopId: string,
  employeeId: string
): Promise<void> {
  if (!auth.currentUser) return;
  const sid = cleanId(shopId);
  const eid = cleanId(employeeId);
  await enqueueShopPush(sid, async () => {
    try {
      await runFs(
        OperationType.DELETE,
        `v3Shops/${sid}/employees/${eid}`,
        () => deleteDoc(doc(db, "v3Shops", sid, "employees", eid))
      );
    } catch (err) {
      console.error("Failed to delete employee from cloud:", err);
    }
  });
}

export async function deleteV3RequestFromCloud(
  shopId: string,
  requestId: string
): Promise<void> {
  if (!auth.currentUser) return;
  const sid = cleanId(shopId);
  const rid = cleanId(requestId);
  await enqueueShopPush(sid, async () => {
    try {
      await runFs(
        OperationType.DELETE,
        `v3Shops/${sid}/requests/${rid}`,
        () => deleteDoc(doc(db, "v3Shops", sid, "requests", rid))
      );
    } catch (err) {
      console.error("Failed to delete request from cloud:", err);
    }
  });
}

export async function deleteV3RequestsFromCloud(
  shopId: string,
  requestIds: string[]
): Promise<void> {
  if (!auth.currentUser || requestIds.length === 0) return;
  const sid = cleanId(shopId);
  await enqueueShopPush(sid, async () => {
    for (const rawId of requestIds) {
      const rid = cleanId(rawId);
      try {
        await runFs(
          OperationType.DELETE,
          `v3Shops/${sid}/requests/${rid}`,
          () => deleteDoc(doc(db, "v3Shops", sid, "requests", rid))
        );
      } catch (err) {
        console.error("Failed to delete request from cloud:", err);
      }
    }
  });
}

export async function pushAdminSnapshotToCloud(
  authUser: User,
  snapshot: WorkspaceSnapshot,
  tracker: V3CloudPushTracker
): Promise<void> {
  const shopId = cleanId(snapshot.shop.id);
  return enqueueShopPush(shopId, () =>
    pushAdminSnapshotToCloudImpl(authUser, snapshot, tracker)
  );
}

async function pushAdminSnapshotToCloudImpl(
  authUser: User,
  snapshot: WorkspaceSnapshot,
  tracker: V3CloudPushTracker
): Promise<void> {
  if (!authUser.emailVerified) {
    throw new Error(
      "Your Google account email is not verified. Please sign in with a verified Gmail/Google account."
    );
  }

  const shopId = cleanId(snapshot.shop.id);
  const shopPath = `v3Shops/${shopId}`;
  const shopRef = doc(db, "v3Shops", shopId);
  const shopSnap = await runFs(OperationType.GET, shopPath, () => getDoc(shopRef));

  if (!shopSnap.exists()) {
    await runFs(OperationType.CREATE, shopPath, () =>
      setDoc(shopRef, buildShopPayload(snapshot.shop, authUser.uid))
    );
    tracker.shopUpdatedAt = snapshot.shop.updatedAt;
  } else {
    const remote = shopSnap.data();
    const isBootstrap = authUser.email?.toLowerCase() === BOOTSTRAP_OWNER_EMAIL;
    if (remote.ownerAuthUid !== authUser.uid && !isBootstrap) {
      throw new Error(
        `Shop (${snapshot.shop.shopCode}) is already linked to another Google Owner account. Tap "Switch Google Account" to sign in with the linked Owner account.`
      );
    }
    const needsOwnerClaim = remote.ownerAuthUid !== authUser.uid && isBootstrap;
    const hasNewerLocalShop =
      (snapshot.shop.updatedAt || 0) > (Number(remote.updatedAtMs) || 0) &&
      tracker.shopUpdatedAt !== snapshot.shop.updatedAt;

    if (needsOwnerClaim || hasNewerLocalShop) {
      await runFs(OperationType.UPDATE, shopPath, () =>
        updateDoc(shopRef, buildShopPayload(snapshot.shop, authUser.uid, remote.createdAt))
      );
      tracker.shopUpdatedAt = snapshot.shop.updatedAt;
    }
  }

  // Ensure owner's membership document exists without clobbering joinedAt
  const memberPath = `v3Shops/${shopId}/members/${authUser.uid}`;
  const memberRef = doc(db, "v3Shops", shopId, "members", authUser.uid);
  const memberSnap = await runFs(OperationType.GET, memberPath, () => getDoc(memberRef));
  if (!memberSnap.exists()) {
    await runFs(OperationType.CREATE, memberPath, () =>
      setDoc(memberRef, {
        uid: authUser.uid,
        shopId,
        shopCode: normalizeShopCode(snapshot.shop.shopCode),
        employeeId: cleanId(snapshot.currentUser.id),
        portalUserId: clamp(snapshot.currentUser.userId, 64) || "owner",
        role: "ADMIN",
        displayName: clamp(snapshot.currentUser.name, 100) || "Owner",
        joinedAt: serverTimestamp(),
      })
    );
  } else if (memberSnap.data().role !== "ADMIN") {
    await runFs(OperationType.UPDATE, memberPath, () =>
      updateDoc(memberRef, {
        uid: authUser.uid,
        shopId,
        shopCode: memberSnap.data().shopCode,
        employeeId: cleanId(snapshot.currentUser.id),
        portalUserId: clamp(snapshot.currentUser.userId, 64) || "owner",
        role: "ADMIN",
        displayName: clamp(snapshot.currentUser.name, 100) || "Owner",
        joinedAt: memberSnap.data().joinedAt,
      })
    );
  }

  // Push employees & prune employees that were removed locally by Admin
  const activeEmpIds = new Set(snapshot.employees.map((e) => cleanId(e.id)));
  for (const emp of snapshot.employees) {
    const eid = cleanId(emp.id);
    if (tracker.employees[eid] === emp.updatedAt) continue;
    const empPath = `v3Shops/${shopId}/employees/${eid}`;
    const empRef = doc(db, "v3Shops", shopId, "employees", eid);
    const existing = await runFs(OperationType.GET, empPath, () => getDoc(empRef));
    const remoteUpdatedAt = existing.exists() ? Number(existing.data().updatedAtMs) || 0 : 0;
    if (!existing.exists() || emp.updatedAt > remoteUpdatedAt) {
      await runFs(
        existing.exists() ? OperationType.UPDATE : OperationType.CREATE,
        empPath,
        () =>
          setDoc(
            empRef,
            buildEmployeePayload(emp, existing.exists() ? existing.data().createdAt : undefined)
          )
      );
    }
    tracker.employees[eid] = Math.max(emp.updatedAt, remoteUpdatedAt);
  }
  try {
    const remoteEmps = await getDocs(query(collection(db, "v3Shops", shopId, "employees"), limit(100)));
    for (const d of remoteEmps.docs) {
      if (!activeEmpIds.has(d.id) && d.data().role !== "ADMIN") {
        await runFs(
          OperationType.DELETE,
          `v3Shops/${shopId}/employees/${d.id}`,
          () => deleteDoc(d.ref)
        );
        delete tracker.employees[d.id];
      }
    }
  } catch {
    // ignore
  }

  // Push notices (new ones; explicit deletion uses deleteV3NoticeFromCloud)
  for (const n of snapshot.notices.slice(0, 60)) {
    const nid = cleanId(n.id);
    if (tracker.notices.has(nid)) continue;
    const noticePath = `v3Shops/${shopId}/notices/${nid}`;
    const nRef = doc(db, "v3Shops", shopId, "notices", nid);
    const existing = await runFs(OperationType.GET, noticePath, () => getDoc(nRef));
    if (!existing.exists()) {
      await runFs(OperationType.CREATE, noticePath, () => setDoc(nRef, buildNoticePayload(n)));
    }
    tracker.notices.add(nid);
  }

  // Push requests
  for (const req of snapshot.requests.slice(0, 100)) {
    const rid = cleanId(req.id);
    if (tracker.requests[rid] === req.updatedAt) continue;
    const reqPath = `v3Shops/${shopId}/requests/${rid}`;
    const rRef = doc(db, "v3Shops", shopId, "requests", rid);
    const existing = await runFs(OperationType.GET, reqPath, () => getDoc(rRef));
    const remoteUpd = existing.exists() ? Number(existing.data().updatedAtMs) || 0 : 0;
    if (!existing.exists() || req.updatedAt > remoteUpd) {
      await runFs(
        existing.exists() ? OperationType.UPDATE : OperationType.CREATE,
        reqPath,
        () =>
          setDoc(
            rRef,
            buildRequestPayload(req, existing.exists() ? existing.data().createdAt : undefined)
          )
      );
    }
    tracker.requests[rid] = Math.max(req.updatedAt, remoteUpd);
  }

  // Push attendance logs (latest 100)
  for (const log of snapshot.attendanceLogs.slice(0, 100)) {
    const lid = cleanId(log.id);
    if (tracker.attendance[lid] === log.updatedAt) continue;
    const attPath = `v3Shops/${shopId}/attendance/${lid}`;
    const lRef = doc(db, "v3Shops", shopId, "attendance", lid);
    const existing = await runFs(OperationType.GET, attPath, () => getDoc(lRef));
    const remoteUpd = existing.exists() ? Number(existing.data().updatedAtMs) || 0 : 0;
    if (!existing.exists() || log.updatedAt > remoteUpd) {
      await runFs(
        existing.exists() ? OperationType.UPDATE : OperationType.CREATE,
        attPath,
        () =>
          setDoc(
            lRef,
            buildAttendancePayload(log, existing.exists() ? existing.data().createdAt : undefined)
          )
      );
    }
    tracker.attendance[lid] = Math.max(log.updatedAt, remoteUpd);
  }

  // Push wallet transactions
  for (const tx of snapshot.walletTransactions.slice(0, 100)) {
    const tid = cleanId(tx.id);
    if (tracker.wallet.has(tid)) continue;
    const walletPath = `v3Shops/${shopId}/wallet/${tid}`;
    const tRef = doc(db, "v3Shops", shopId, "wallet", tid);
    const existing = await runFs(OperationType.GET, walletPath, () => getDoc(tRef));
    if (!existing.exists()) {
      await runFs(OperationType.CREATE, walletPath, () => setDoc(tRef, buildWalletPayload(tx)));
    }
    tracker.wallet.add(tid);
  }
}

export async function ensureEmployeeCloudMembership(
  authUser: User,
  snapshot: WorkspaceSnapshot
): Promise<{ joined: boolean; reason?: string }> {
  if (!authUser.emailVerified) {
    return {
      joined: false,
      reason: "Your Google account email is not verified. Please sign in with a verified Google account.",
    };
  }
  const shopId = cleanId(snapshot.shop.id);
  const memberPath = `v3Shops/${shopId}/members/${authUser.uid}`;
  const memberRef = doc(db, "v3Shops", shopId, "members", authUser.uid);
  try {
    const existing = await getDoc(memberRef);
    if (existing.exists()) {
      return { joined: true };
    }
  } catch {
    // Member doc not created yet -> proceed to create verified by shopCode
  }

  try {
    await runFs(OperationType.CREATE, memberPath, () =>
      setDoc(memberRef, {
        uid: authUser.uid,
        shopId,
        shopCode: normalizeShopCode(snapshot.shop.shopCode),
        employeeId: cleanId(snapshot.currentUser.id),
        portalUserId: clamp(snapshot.currentUser.userId, 64) || "staff",
        role: "EMPLOYEE",
        displayName: clamp(snapshot.currentUser.name, 100) || "Staff",
        joinedAt: serverTimestamp(),
      })
    );
    return { joined: true };
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Cloud shop not initialized by Owner yet";
    return { joined: false, reason: msg };
  }
}

export async function pushEmployeeActionToCloud(
  authUser: User,
  snapshot: WorkspaceSnapshot,
  tracker: V3CloudPushTracker
): Promise<void> {
  const shopId = cleanId(snapshot.shop.id);
  return enqueueShopPush(shopId, () =>
    pushEmployeeActionToCloudImpl(authUser, snapshot, tracker)
  );
}

async function pushEmployeeActionToCloudImpl(
  authUser: User,
  snapshot: WorkspaceSnapshot,
  tracker: V3CloudPushTracker
): Promise<void> {
  const shopId = cleanId(snapshot.shop.id);
  const empId = cleanId(snapshot.currentUser.id);
  const mem = await ensureEmployeeCloudMembership(authUser, snapshot);
  if (!mem.joined) {
    throw new Error(
      mem.reason ||
        "Owner has not enabled Cloud Live Sync for this shop yet. Ask Owner to enable 'Live Sync (Google)' first."
    );
  }

  // Push employee's check-in / canCloseShop / first-time face enrollment update (strict allowed keys)
  if (tracker.employees[empId] !== snapshot.currentUser.updatedAt) {
    try {
      const empRef = doc(db, "v3Shops", shopId, "employees", empId);
      const empSnap = await getDoc(empRef);
      const remoteLen =
        empSnap.exists() && Array.isArray(empSnap.data().faceDescriptor)
          ? empSnap.data().faceDescriptor.length
          : 0;
      const localLen = Array.isArray(snapshot.currentUser.faceDescriptor)
        ? snapshot.currentUser.faceDescriptor.length
        : 0;
      const canPushFace =
        (remoteLen === 0 && (localLen === 128 || localLen === 64)) ||
        (remoteLen === 64 && localLen === 128);
      const empPatch: Record<string, unknown> = {
        isCheckedIn: Boolean(snapshot.currentUser.isCheckedIn),
        lastCheckInMs: snapshot.currentUser.lastCheckInMs ?? null,
        updatedAtMs: snapshot.currentUser.updatedAt,
        updatedAt: serverTimestamp(),
      };
      if (
        canPushFace &&
        Array.isArray(snapshot.currentUser.faceDescriptor) &&
        typeof snapshot.currentUser.faceEnrolledAt === "number" &&
        snapshot.currentUser.faceEnrolledAt > 0
      ) {
        empPatch.faceDescriptor = snapshot.currentUser.faceDescriptor.map(
          (v) => Math.round((Number(v) || 0) * 10000) / 10000
        );
        empPatch.faceEnrolledAt = snapshot.currentUser.faceEnrolledAt;
      }
      await updateDoc(empRef, empPatch);
      tracker.employees[empId] = snapshot.currentUser.updatedAt;
    } catch {
      // ignore if Owner hasn't pushed employee record yet
    }
  }

  // Push shop open/close state if authorized Employee toggled the shop
  if (snapshot.currentUser.canCloseShop && tracker.shopUpdatedAt !== snapshot.shop.updatedAt) {
    try {
      const shopRef = doc(db, "v3Shops", shopId);
      const shopSnap = await getDoc(shopRef);
      if (
        shopSnap.exists() &&
        Boolean(shopSnap.data().isOpen) !== Boolean(snapshot.shop.isOpen) &&
        snapshot.shop.updatedAt > (Number(shopSnap.data().updatedAtMs) || 0)
      ) {
        if (snapshot.shop.isOpen) {
          await updateDoc(shopRef, {
            isOpen: true,
            lastOpenedAt: snapshot.shop.lastOpenedAt ?? Date.now(),
            lastOpenedByName: clamp(snapshot.shop.lastOpenedByName, 120),
            updatedAtMs: snapshot.shop.updatedAt,
            updatedAt: serverTimestamp(),
          });
        } else {
          await updateDoc(shopRef, {
            isOpen: false,
            lastClosedAt: snapshot.shop.lastClosedAt ?? Date.now(),
            lastClosedByName: clamp(snapshot.shop.lastClosedByName, 120),
            updatedAtMs: snapshot.shop.updatedAt,
            updatedAt: serverTimestamp(),
          });
        }
        tracker.shopUpdatedAt = snapshot.shop.updatedAt;
      }
    } catch {
      // ignore
    }
  }

  // Push new attendance check-ins, break toggles, or check-outs by this employee
  for (const log of snapshot.attendanceLogs.slice(0, 30)) {
    if (log.employeeId !== snapshot.currentUser.id) continue;
    const lid = cleanId(log.id);
    if (tracker.attendance[lid] === log.updatedAt) continue;
    const lRef = doc(db, "v3Shops", shopId, "attendance", lid);
    const existing = await getDoc(lRef);
    if (!existing.exists()) {
      await setDoc(lRef, buildAttendancePayload(log));
      tracker.attendance[lid] = log.updatedAt;
    } else if (
      existing.data().status === "ACTIVE" &&
      log.updatedAt > (Number(existing.data().updatedAtMs) || 0)
    ) {
      const attPatch: Record<string, unknown> = {
        status: log.status,
        breakMinutes: log.breakMinutes,
        activeBreakType:
          log.activeBreakType === "LUNCH" || log.activeBreakType === "PRAYER"
            ? log.activeBreakType
            : null,
        activeBreakStartMs:
          typeof log.activeBreakStartMs === "number" && log.activeBreakStartMs > 0
            ? log.activeBreakStartMs
            : null,
        breakTakenCount: Math.min(50, Math.max(0, Math.round(Number(log.breakTakenCount) || 0))),
        lateMinutes: log.lateMinutes,
        earlyLeaveMinutes: log.earlyLeaveMinutes,
        overtimeMinutes: log.overtimeMinutes,
        notes: clamp(log.notes, 400),
        updatedAtMs: log.updatedAt,
        updatedAt: serverTimestamp(),
      };
      if (log.status !== "ACTIVE" || log.checkOutMs != null) {
        attPatch.checkOutMs = log.checkOutMs ?? Date.now();
        attPatch.checkOutSource = log.checkOutSource ?? "MANUAL";
      }
      await runFs(
        OperationType.UPDATE,
        `v3Shops/${shopId}/attendance/${lid}`,
        () => updateDoc(lRef, attPatch)
      );
      tracker.attendance[lid] = log.updatedAt;
    }
  }

  // Push new requests & delete withdrawn pending requests
  const localReqIds = new Set(snapshot.requests.map((r) => cleanId(r.id)));
  for (const req of snapshot.requests.slice(0, 40)) {
    const rid = cleanId(req.id);
    if (tracker.requests[rid] === req.updatedAt) continue;
    const reqPath = `v3Shops/${shopId}/requests/${rid}`;
    const rRef = doc(db, "v3Shops", shopId, "requests", rid);
    const existing = await runFs(OperationType.GET, reqPath, () => getDoc(rRef));
    const remoteUpd = existing.exists() ? Number(existing.data().updatedAtMs) || 0 : 0;
    if (!existing.exists() && req.status === "PENDING") {
      await runFs(OperationType.CREATE, reqPath, () => setDoc(rRef, buildRequestPayload(req)));
    }
    tracker.requests[rid] = Math.max(req.updatedAt, remoteUpd);
  }
  try {
    const remoteReqs = await getDocs(
      query(
        collection(db, "v3Shops", shopId, "requests"),
        where("employeeId", "==", empId),
        limit(100)
      )
    );
    for (const d of remoteReqs.docs) {
      if (tracker.requests[d.id] && !localReqIds.has(d.id) && d.data().status === "PENDING") {
        await deleteDoc(d.ref);
        delete tracker.requests[d.id];
      } else {
        tracker.requests[d.id] = Number(d.data().updatedAtMs) || Date.now();
      }
    }
  } catch {
    // ignore
  }

  // Push SOS / arrival / clock notices sent by this employee to ADMINS
  for (const n of snapshot.notices.slice(0, 30)) {
    if (n.senderId !== snapshot.currentUser.id || n.targetEmployeeId !== "ADMINS") continue;
    const nid = cleanId(n.id);
    if (tracker.notices.has(nid)) continue;
    const noticePath = `v3Shops/${shopId}/notices/${nid}`;
    const nRef = doc(db, "v3Shops", shopId, "notices", nid);
    const existing = await runFs(OperationType.GET, noticePath, () => getDoc(nRef));
    if (!existing.exists()) {
      await runFs(OperationType.CREATE, noticePath, () => setDoc(nRef, buildNoticePayload(n)));
    }
    tracker.notices.add(nid);
  }
}

export function subscribeV3ShopCloud(params: {
  shopId: string;
  employeeId: string;
  isAdmin: boolean;
  tracker: V3CloudPushTracker;
  onMerged: () => void;
  onSyncError?: (msg: string) => void;
}): () => void {
  const shopId = cleanId(params.shopId);
  const empId = cleanId(params.employeeId);
  const unsubs: (() => void)[] = [];

  const handleErr = (path: string) => (err: unknown) => {
    const msg = err instanceof Error ? err.message : String(err);
    if (isFirestoreUnavailableError(err)) {
      console.warn(`Firestore v3 stream unavailable (${path}):`, msg);
      params.onSyncError?.(msg);
      return;
    }
    try {
      handleFirestoreError(err, OperationType.LIST, path);
    } catch {
      // Logged structured FirestoreErrorInfo JSON above
    }
    params.onSyncError?.(msg);
  };

  // 1. Shop document
  unsubs.push(
    onSnapshot(
      doc(db, "v3Shops", shopId),
      (snap) => {
        if (!snap.exists()) return;
        const d = snap.data();
        const updatedAt = Number(d.updatedAtMs) || Date.now();
        params.tracker.shopUpdatedAt = Math.max(params.tracker.shopUpdatedAt || 0, updatedAt);
        const changed = localShopEngine.mergeCloudShopSnapshot({
          shopId,
          shopPatch: {
            name: d.name,
            latitude: typeof d.latitude === "number" ? d.latitude : null,
            longitude: typeof d.longitude === "number" ? d.longitude : null,
            geofenceRadius: Number(d.geofenceRadius) || 15,
            preferredStart: d.preferredStart,
            preferredEnd: d.preferredEnd,
            dailyTargetHours: Number(d.dailyTargetHours) || 10,
            breakMinutes: Number(d.breakMinutes) || 0,
            lateGraceMinutes: Number(d.lateGraceMinutes) || 15,
            earlyLeaveGraceMinutes: Number(d.earlyLeaveGraceMinutes) || 15,
            overtimeMultiplier: Number(d.overtimeMultiplier) || 1.5,
            isOpen: Boolean(d.isOpen),
            lastOpenedAt: typeof d.lastOpenedAt === "number" ? d.lastOpenedAt : null,
            lastOpenedByName: d.lastOpenedByName ?? null,
            lastClosedAt: typeof d.lastClosedAt === "number" ? d.lastClosedAt : null,
            lastClosedByName: d.lastClosedByName ?? null,
            lockEmployeeManualCheckIn: Boolean(d.lockEmployeeManualCheckIn),
            autoGeofenceEnabled: Boolean(d.autoGeofenceEnabled),
            motivationalMessage: d.motivationalMessage ?? "",
            updatedAt,
          },
        });
        if (changed) params.onMerged();
      },
      handleErr(`v3Shops/${shopId}`)
    )
  );

  // 2. Employees
  if (params.isAdmin) {
    const seenRemoteEmpIds = new Set<string>();
    unsubs.push(
      onSnapshot(
        query(collection(db, "v3Shops", shopId, "employees"), limit(100)),
        (snap) => {
          const currentIds = new Set<string>();
          const list: TeamMember[] = snap.docs.map((docSnap) => {
            currentIds.add(docSnap.id);
            const d = docSnap.data();
            const updatedAt = Number(d.updatedAtMs) || Date.now();
            params.tracker.employees[docSnap.id] = Math.max(
              params.tracker.employees[docSnap.id] || 0,
              updatedAt
            );
            return {
              id: d.id,
              shopId: d.shopId,
              employeeCode: d.employeeCode,
              userId: d.userId,
              role: d.role,
              status: d.status,
              name: d.name,
              position: d.position || "",
              phone: "",
              joiningDate: d.joiningDate || "",
              responsibilities: d.responsibilities || "",
              salaryType: d.salaryType,
              hourlyRateBdt: Number(d.hourlyRateBdt) || 0,
              dailySalaryBdt: Number(d.dailySalaryBdt) || 0,
              monthlySalaryBdt: Number(d.monthlySalaryBdt) || 0,
              shiftId: d.shiftId,
              shiftName: d.shiftName,
              shiftStart: d.shiftStart,
              shiftEnd: d.shiftEnd,
              workingHours: Number(d.workingHours) || 10,
              breakMinutes: Number(d.breakMinutes) || 0,
              weeklyHoliday: Number(d.weeklyHoliday) ?? 5,
              canManualCheckIn: Boolean(d.canManualCheckIn),
              canCloseShop: Boolean(d.canCloseShop),
              isCheckedIn: Boolean(d.isCheckedIn),
              lastCheckInMs: typeof d.lastCheckInMs === "number" ? d.lastCheckInMs : null,
              faceDescriptor:
                Array.isArray(d.faceDescriptor) &&
                (d.faceDescriptor.length === 128 || d.faceDescriptor.length === 64)
                  ? d.faceDescriptor.map((v: unknown) => Number(v) || 0)
                  : null,
              faceEnrolledAt: typeof d.faceEnrolledAt === "number" ? d.faceEnrolledAt : null,
              createdAt: Number(d.createdAtMs) || Date.now(),
              updatedAt,
            };
          });
          const removedIds: string[] = [];
          seenRemoteEmpIds.forEach((prevId) => {
            if (!currentIds.has(prevId)) {
              removedIds.push(prevId);
              delete params.tracker.employees[prevId];
            }
          });
          seenRemoteEmpIds.clear();
          currentIds.forEach((id) => seenRemoteEmpIds.add(id));
          if (
            localShopEngine.mergeCloudShopSnapshot({
              shopId,
              employees: list,
              removeEmployeeIds: removedIds.length > 0 ? removedIds : undefined,
            })
          ) {
            params.onMerged();
          }
        },
        handleErr(`v3Shops/${shopId}/employees`)
      )
    );
  } else {
    unsubs.push(
      onSnapshot(
        doc(db, "v3Shops", shopId, "employees", empId),
        (docSnap) => {
          if (!docSnap.exists()) return;
          const d = docSnap.data();
          const updatedAt = Number(d.updatedAtMs) || Date.now();
          params.tracker.employees[docSnap.id] = Math.max(
            params.tracker.employees[docSnap.id] || 0,
            updatedAt
          );
          const emp: TeamMember = {
            id: d.id,
            shopId: d.shopId,
            employeeCode: d.employeeCode,
            userId: d.userId,
            role: d.role,
            status: d.status,
            name: d.name,
            position: d.position || "",
            phone: "",
            joiningDate: d.joiningDate || "",
            responsibilities: d.responsibilities || "",
            salaryType: d.salaryType,
            hourlyRateBdt: Number(d.hourlyRateBdt) || 0,
            dailySalaryBdt: Number(d.dailySalaryBdt) || 0,
            monthlySalaryBdt: Number(d.monthlySalaryBdt) || 0,
            shiftId: d.shiftId,
            shiftName: d.shiftName,
            shiftStart: d.shiftStart,
            shiftEnd: d.shiftEnd,
            workingHours: Number(d.workingHours) || 10,
            breakMinutes: Number(d.breakMinutes) || 0,
            weeklyHoliday: Number(d.weeklyHoliday) ?? 5,
            canManualCheckIn: Boolean(d.canManualCheckIn),
            canCloseShop: Boolean(d.canCloseShop),
            isCheckedIn: Boolean(d.isCheckedIn),
            lastCheckInMs: typeof d.lastCheckInMs === "number" ? d.lastCheckInMs : null,
            faceDescriptor:
              Array.isArray(d.faceDescriptor) &&
              (d.faceDescriptor.length === 128 || d.faceDescriptor.length === 64)
                ? d.faceDescriptor.map((v: unknown) => Number(v) || 0)
                : null,
            faceEnrolledAt: typeof d.faceEnrolledAt === "number" ? d.faceEnrolledAt : null,
            createdAt: Number(d.createdAtMs) || Date.now(),
            updatedAt,
          };
          if (localShopEngine.mergeCloudShopSnapshot({ shopId, employees: [emp] })) {
            params.onMerged();
          }
        },
        handleErr(`v3Shops/${shopId}/employees/${empId}`)
      )
    );
  }

  // 3. Notices
  const noticesQuery = params.isAdmin
    ? query(collection(db, "v3Shops", shopId, "notices"), limit(100))
    : query(
        collection(db, "v3Shops", shopId, "notices"),
        where("targetEmployeeId", "in", ["ALL", empId]),
        limit(100)
      );
  unsubs.push(
    onSnapshot(
      noticesQuery,
      (snap) => {
        const list: ShopNotice[] = snap.docs.map((docSnap) => {
          const d = docSnap.data();
          params.tracker.notices.add(docSnap.id);
          return {
            id: d.id,
            shopId: d.shopId,
            targetEmployeeId: d.targetEmployeeId,
            senderId: d.senderId,
            senderName: d.senderName,
            senderRole: d.senderRole,
            category: d.category,
            title: d.title,
            body: d.body,
            createdAt: Number(d.createdAtMs) || Date.now(),
          };
        });
        if (
          localShopEngine.mergeCloudShopSnapshot({
            shopId,
            notices: list,
            replaceNoticesForShop: true,
            preserveSentNoticesForEmployeeId: params.isAdmin ? undefined : empId,
          })
        ) {
          params.onMerged();
        }
      },
      handleErr(`v3Shops/${shopId}/notices`)
    )
  );

  // 4. Requests
  const requestsQuery = params.isAdmin
    ? query(collection(db, "v3Shops", shopId, "requests"), limit(100))
    : query(
        collection(db, "v3Shops", shopId, "requests"),
        where("employeeId", "==", empId),
        limit(100)
      );
  unsubs.push(
    onSnapshot(
      requestsQuery,
      (snap) => {
        const list: TeamStaffRequest[] = snap.docs.map((docSnap) => {
          const d = docSnap.data();
          const updatedAt = Number(d.updatedAtMs) || Date.now();
          params.tracker.requests[docSnap.id] = Math.max(
            params.tracker.requests[docSnap.id] || 0,
            updatedAt
          );
          return {
            id: d.id,
            requestCode: d.requestCode,
            shopId: d.shopId,
            employeeId: d.employeeId,
            employeeName: d.employeeName,
            type: d.type,
            title: d.title,
            reason: d.reason,
            requestedMinutes: typeof d.requestedMinutes === "number" ? d.requestedMinutes : undefined,
            requestedAmountBdt:
              typeof d.requestedAmountBdt === "number" ? d.requestedAmountBdt : undefined,
            status: d.status,
            adminReply: d.adminReply,
            reviewedByName: d.reviewedByName,
            history: [],
            createdAt: Number(d.createdAtMs) || Date.now(),
            updatedAt,
          };
        });
        if (
          localShopEngine.mergeCloudShopSnapshot({
            shopId,
            requests: list,
            replaceRequestsForShop: true,
            scopedEmployeeId: params.isAdmin ? undefined : empId,
          })
        ) {
          params.onMerged();
        }
      },
      handleErr(`v3Shops/${shopId}/requests`)
    )
  );

  // 5. Attendance
  const attQuery = params.isAdmin
    ? query(collection(db, "v3Shops", shopId, "attendance"), limit(100))
    : query(
        collection(db, "v3Shops", shopId, "attendance"),
        where("employeeId", "==", empId),
        limit(100)
      );
  unsubs.push(
    onSnapshot(
      attQuery,
      (snap) => {
        const list: TeamAttendanceLog[] = snap.docs.map((docSnap) => {
          const d = docSnap.data();
          const updatedAt = Number(d.updatedAtMs) || Date.now();
          params.tracker.attendance[docSnap.id] = Math.max(
            params.tracker.attendance[docSnap.id] || 0,
            updatedAt
          );
          return {
            id: d.id,
            shopId: d.shopId,
            employeeId: d.employeeId,
            employeeName: d.employeeName,
            checkInMs: Number(d.checkInMs) || Date.now(),
            checkOutMs: typeof d.checkOutMs === "number" ? d.checkOutMs : null,
            source: d.source,
            checkOutSource: d.checkOutSource,
            status: d.status,
            breakMinutes: Number(d.breakMinutes) || 0,
            activeBreakType:
              d.activeBreakType === "LUNCH" || d.activeBreakType === "PRAYER"
                ? d.activeBreakType
                : null,
            activeBreakStartMs:
              typeof d.activeBreakStartMs === "number" ? d.activeBreakStartMs : null,
            breakTakenCount: typeof d.breakTakenCount === "number" ? d.breakTakenCount : 0,
            lateMinutes: Number(d.lateMinutes) || 0,
            earlyLeaveMinutes: Number(d.earlyLeaveMinutes) || 0,
            overtimeMinutes: Number(d.overtimeMinutes) || 0,
            geofenceVerified: typeof d.geofenceVerified === "boolean" ? d.geofenceVerified : undefined,
            distanceMeters: typeof d.distanceMeters === "number" ? d.distanceMeters : undefined,
            outsideReason: d.outsideReason,
            notes: d.notes,
            adminNote: d.adminNote,
            integrityFlags: extractIntegrityFlagsFromNotes(typeof d.notes === "string" ? d.notes : undefined),
            createdAt: Number(d.createdAtMs) || Date.now(),
            updatedAt,
          };
        });
        if (
          localShopEngine.mergeCloudShopSnapshot({
            shopId,
            attendanceLogs: list,
            replaceAttendanceForShop: true,
            scopedEmployeeId: params.isAdmin ? undefined : empId,
          })
        ) {
          params.onMerged();
        }
      },
      handleErr(`v3Shops/${shopId}/attendance`)
    )
  );

  // 6. Wallet Transactions
  const walletQuery = params.isAdmin
    ? query(collection(db, "v3Shops", shopId, "wallet"), limit(100))
    : query(
        collection(db, "v3Shops", shopId, "wallet"),
        where("employeeId", "==", empId),
        limit(100)
      );
  unsubs.push(
    onSnapshot(
      walletQuery,
      (snap) => {
        const list: WalletTransaction[] = snap.docs.map((docSnap) => {
          const d = docSnap.data();
          params.tracker.wallet.add(docSnap.id);
          return {
            id: d.id,
            txCode: d.txCode,
            shopId: d.shopId,
            employeeId: d.employeeId,
            employeeName: d.employeeName,
            type: d.type,
            amountBdt: Number(d.amountBdt) || 0,
            method: d.method,
            paymentStatus: d.paymentStatus,
            reasonCategory: d.reasonCategory || "",
            note: d.note || "",
            actorId: d.actorId,
            actorName: d.actorName,
            createdAt: Number(d.createdAtMs) || Date.now(),
          };
        });
        if (
          localShopEngine.mergeCloudShopSnapshot({
            shopId,
            walletTransactions: list,
            replaceWalletForShop: true,
            scopedEmployeeId: params.isAdmin ? undefined : empId,
          })
        ) {
          params.onMerged();
        }
      },
      handleErr(`v3Shops/${shopId}/wallet`)
    )
  );

  return () => {
    unsubs.forEach((fn) => fn());
  };
}
