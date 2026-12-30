import {
  GoogleAuthProvider,
  User,
  signInWithCredential,
  signInWithPopup,
  signOut,
} from "firebase/auth";
import {
  Timestamp,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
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

export type TeamRole = "ADMIN" | "MANAGER" | "EMPLOYEE";
export type EmployeeStatus = "ACTIVE" | "PENDING" | "SUSPENDED";
export type CloudSessionSource = "MANUAL" | "GPS" | "ADMIN_OVERRIDE";
export type CloudSessionStatus = "ACTIVE" | "COMPLETED" | "NEEDS_REVIEW" | "APPROVED" | "REJECTED";
export type StaffRequestType = "LEAVE" | "OUTSIDE_WORK" | "TIME_CORRECTION" | "LATE_NOTICE";
export type StaffRequestStatus = "PENDING" | "APPROVED" | "REJECTED";
export type AlertCategory = "URGENT" | "SHIFT" | "ATTENDANCE" | "TARGET" | "ANNOUNCEMENT" | "SOS";

export interface CloudShop {
  id: string;
  name: string;
  address?: string;
  latitude?: number;
  longitude?: number;
  geofenceRadius: number;
  dailyTargetMinutes: number;
  weeklyTargetMinutes?: number;
  monthlyTargetMinutes?: number;
  preferredStart?: string;
  preferredEnd?: string;
  breakMinutes?: number;
  lockEmployeeManualEdit: boolean;
  requireApprovalForJoin?: boolean;
  ownerUid: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CloudEmployee {
  uid: string;
  displayName: string;
  designation?: string;
  shopId: string;
  role: TeamRole;
  status: EmployeeStatus;
  hourlyRateBdt: number;
  dailyTargetHours: number;
  shiftStart?: string;
  shiftEnd?: string;
  canManualCheckIn: boolean;
  isCheckedIn: boolean;
  inviteCode?: string;
  lastCheckInMs?: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface PrivateContact {
  uid: string;
  email?: string;
  phone?: string;
  emergencyNote?: string;
  updatedAt?: unknown;
}

export interface StaffInvite {
  code: string;
  shopId: string;
  designation: string;
  hourlyRateBdt: number;
  dailyTargetHours: number;
  status: "OPEN" | "REVOKED";
  createdBy: string;
  createdAt?: unknown;
}

export interface CloudAttendanceSession {
  id: string;
  uid: string;
  employeeName: string;
  shopId: string;
  checkInMs: number;
  checkOutMs?: number;
  source: CloudSessionSource;
  status: CloudSessionStatus;
  outsideReason?: string;
  notes?: string;
  adminNote?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CloudStaffRequest {
  id: string;
  uid: string;
  employeeName: string;
  shopId: string;
  type: StaffRequestType;
  title: string;
  reason: string;
  requestedMinutes?: number;
  status: StaffRequestStatus;
  adminReply?: string;
  reviewedBy?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CloudAlertBroadcast {
  id: string;
  shopId: string;
  targetUid: string; // "ALL", "ADMINS", or employee uid
  senderUid: string;
  senderName: string;
  senderRole: "ADMIN" | "EMPLOYEE";
  category: AlertCategory;
  title: string;
  body: string;
  requireAck: boolean;
  createdAt?: unknown;
}

export interface AlertAckReceipt {
  uid: string;
  displayName: string;
  acknowledgedAt?: unknown;
}

export interface AdminAuditEntry {
  id: string;
  actorUid: string;
  actorName: string;
  action: string;
  targetUid?: string;
  detail: string;
  createdAt?: unknown;
}

export const PRIMARY_SHOP_ID = "main_shop";

export function makeSafeId(prefix: string): string {
  const cleanPrefix = prefix.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 20) || "id";
  const rand = Math.random().toString(36).replace(/[^a-zA-Z0-9]/g, "").slice(0, 8);
  return `${cleanPrefix}_${Date.now()}_${rand}`;
}

export function tsToMs(val: unknown): number {
  if (!val) return 0;
  if (typeof val === "number") return val;
  if (val instanceof Timestamp) return val.toMillis();
  if (typeof val === "object" && "toMillis" in val && typeof (val as { toMillis: () => number }).toMillis === "function") {
    return (val as { toMillis: () => number }).toMillis();
  }
  return 0;
}

function clampStr(val: string | undefined, max: number): string {
  return (val ?? "").trim().slice(0, max);
}

export async function signInWithGoogleTeam(): Promise<User> {
  const cred = await signInWithPopup(auth, googleProvider);
  return cred.user;
}

export async function signInWithGoogleCredentialTokens(
  idToken?: string | null,
  accessToken?: string | null
): Promise<User> {
  const cred = GoogleAuthProvider.credential(idToken || undefined, accessToken || undefined);
  const res = await signInWithCredential(auth, cred);
  return res.user;
}

export async function signOutTeam(): Promise<void> {
  await signOut(auth);
}

export async function checkIsUserAdmin(user: User): Promise<boolean> {
  if (user.email === BOOTSTRAP_OWNER_EMAIL && user.emailVerified) {
    return true;
  }
  const path = `admins/${user.uid}`;
  try {
    const snap = await getDoc(doc(db, "admins", user.uid));
    return snap.exists();
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function getCloudShop(shopId = PRIMARY_SHOP_ID): Promise<CloudShop | null> {
  const path = `shops/${shopId}`;
  try {
    const snap = await getDoc(doc(db, "shops", shopId));
    return snap.exists() ? (snap.data() as CloudShop) : null;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function upsertCloudShop(shop: {
  id?: string;
  name: string;
  address?: string;
  latitude?: number | null;
  longitude?: number | null;
  geofenceRadius: number;
  dailyTargetMinutes: number;
  weeklyTargetMinutes?: number;
  monthlyTargetMinutes?: number;
  preferredStart?: string;
  preferredEnd?: string;
  breakMinutes?: number;
  lockEmployeeManualEdit: boolean;
  requireApprovalForJoin?: boolean;
  ownerUid: string;
}): Promise<void> {
  const id = (shop.id || PRIMARY_SHOP_ID).replace(/[^a-zA-Z0-9_-]/g, "_");
  const path = `shops/${id}`;
  try {
    const ref = doc(db, "shops", id);
    const existing = await getDoc(ref);
    const payload: Record<string, unknown> = {
      id,
      name: clampStr(shop.name, 120) || "SHOP TIME MASTER",
      geofenceRadius: Math.min(2000, Math.max(5, Math.round(shop.geofenceRadius || 15))),
      dailyTargetMinutes: Math.min(1440, Math.max(60, Math.round(shop.dailyTargetMinutes || 600))),
      lockEmployeeManualEdit: Boolean(shop.lockEmployeeManualEdit),
      requireApprovalForJoin: Boolean(shop.requireApprovalForJoin ?? true),
      ownerUid: existing.exists() ? (existing.data() as CloudShop).ownerUid : shop.ownerUid,
      createdAt: existing.exists() ? (existing.data() as CloudShop).createdAt : serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    const addr = clampStr(shop.address, 240);
    if (addr) payload.address = addr;
    if (typeof shop.latitude === "number" && Number.isFinite(shop.latitude)) payload.latitude = shop.latitude;
    if (typeof shop.longitude === "number" && Number.isFinite(shop.longitude)) payload.longitude = shop.longitude;
    if (typeof shop.weeklyTargetMinutes === "number" && shop.weeklyTargetMinutes >= 60) {
      payload.weeklyTargetMinutes = Math.round(shop.weeklyTargetMinutes);
    }
    if (typeof shop.monthlyTargetMinutes === "number" && shop.monthlyTargetMinutes >= 60) {
      payload.monthlyTargetMinutes = Math.round(shop.monthlyTargetMinutes);
    }
    if (shop.preferredStart) payload.preferredStart = clampStr(shop.preferredStart, 8);
    if (shop.preferredEnd) payload.preferredEnd = clampStr(shop.preferredEnd, 8);
    if (typeof shop.breakMinutes === "number") {
      payload.breakMinutes = Math.min(360, Math.max(0, Math.round(shop.breakMinutes)));
    }
    await setDoc(ref, payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function ensureAdminWorkspaceBootstrapped(
  user: User,
  localShopDefaults?: {
    name?: string;
    address?: string;
    latitude?: number | null;
    longitude?: number | null;
    geofenceRadius?: number;
    dailyTargetMinutes?: number;
    weeklyTargetMinutes?: number;
    monthlyTargetMinutes?: number;
    preferredStart?: string;
    preferredEnd?: string;
    breakMinutes?: number;
  }
): Promise<CloudEmployee> {
  const existingShop = await getCloudShop(PRIMARY_SHOP_ID);
  if (!existingShop) {
    await upsertCloudShop({
      id: PRIMARY_SHOP_ID,
      name: localShopDefaults?.name || "SHOP TIME MASTER",
      address: localShopDefaults?.address,
      latitude: localShopDefaults?.latitude,
      longitude: localShopDefaults?.longitude,
      geofenceRadius: localShopDefaults?.geofenceRadius || 15,
      dailyTargetMinutes: localShopDefaults?.dailyTargetMinutes || 600,
      weeklyTargetMinutes: localShopDefaults?.weeklyTargetMinutes,
      monthlyTargetMinutes: localShopDefaults?.monthlyTargetMinutes,
      preferredStart: localShopDefaults?.preferredStart || "09:00",
      preferredEnd: localShopDefaults?.preferredEnd || "21:00",
      breakMinutes: localShopDefaults?.breakMinutes ?? 45,
      lockEmployeeManualEdit: false,
      requireApprovalForJoin: true,
      ownerUid: user.uid,
    });
  }

  const empPath = `employees/${user.uid}`;
  try {
    const ref = doc(db, "employees", user.uid);
    const snap = await getDoc(ref);
    if (snap.exists()) {
      const data = snap.data() as CloudEmployee;
      if (data.role !== "ADMIN" || data.status !== "ACTIVE") {
        await updateDoc(ref, {
          role: "ADMIN",
          status: "ACTIVE",
          canManualCheckIn: true,
          updatedAt: serverTimestamp(),
        });
        return { ...data, role: "ADMIN", status: "ACTIVE", canManualCheckIn: true };
      }
      return data;
    }

    const adminEmp: CloudEmployee = {
      uid: user.uid,
      displayName: clampStr(user.displayName || user.email?.split("@")[0], 100) || "Shop Admin",
      designation: "Owner / Admin",
      shopId: PRIMARY_SHOP_ID,
      role: "ADMIN",
      status: "ACTIVE",
      hourlyRateBdt: 0,
      dailyTargetHours: Math.max(1, Math.min(24, Math.round((localShopDefaults?.dailyTargetMinutes || 600) / 60))),
      shiftStart: localShopDefaults?.preferredStart || "09:00",
      shiftEnd: localShopDefaults?.preferredEnd || "21:00",
      canManualCheckIn: true,
      isCheckedIn: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    await setDoc(ref, adminEmp);
    await savePrivateContact(user.uid, { email: user.email ?? undefined });
    return adminEmp;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, empPath);
  }
}

export async function getEmployeeProfile(uid: string): Promise<CloudEmployee | null> {
  const path = `employees/${uid}`;
  try {
    const snap = await getDoc(doc(db, "employees", uid));
    return snap.exists() ? (snap.data() as CloudEmployee) : null;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function joinTeamAsEmployee(params: {
  user: User;
  displayName: string;
  designation?: string;
  phone?: string;
  inviteCode?: string;
}): Promise<{ ok: true; employee: CloudEmployee } | { ok: false; reason: "INVALID_INVITE" }> {
  const { user, displayName, designation, phone, inviteCode } = params;
  const cleanCode = clampStr(inviteCode, 32).toUpperCase().replace(/[^A-Z0-9_-]/g, "");

  let inviteData: StaffInvite | null = null;
  if (cleanCode) {
    try {
      const invSnap = await getDoc(doc(db, "staffInvites", cleanCode));
      if (!invSnap.exists()) return { ok: false, reason: "INVALID_INVITE" };
      const data = invSnap.data() as StaffInvite;
      if (data.status !== "OPEN") return { ok: false, reason: "INVALID_INVITE" };
      inviteData = data;
    } catch {
      return { ok: false, reason: "INVALID_INVITE" };
    }
  }

  const empPath = `employees/${user.uid}`;
  try {
    const payload: Record<string, unknown> = {
      uid: user.uid,
      displayName: clampStr(displayName || user.displayName || "Staff", 100) || "Staff",
      designation: clampStr(inviteData?.designation || designation || "Sales Staff", 80),
      shopId: inviteData?.shopId || PRIMARY_SHOP_ID,
      role: "EMPLOYEE",
      status: inviteData ? "ACTIVE" : "PENDING",
      hourlyRateBdt: inviteData?.hourlyRateBdt ?? 120,
      dailyTargetHours: inviteData?.dailyTargetHours ?? 10,
      shiftStart: "09:00",
      shiftEnd: "21:00",
      canManualCheckIn: true,
      isCheckedIn: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (inviteData) {
      payload.inviteCode = inviteData.code;
    }
    await setDoc(doc(db, "employees", user.uid), payload);
    await savePrivateContact(user.uid, {
      email: user.email ?? undefined,
      phone: clampStr(phone, 40) || undefined,
    });
    return { ok: true, employee: payload as unknown as CloudEmployee };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, empPath);
  }
}

export async function savePrivateContact(
  uid: string,
  contact: { email?: string; phone?: string; emergencyNote?: string }
): Promise<void> {
  const path = `employees/${uid}/private/contact`;
  try {
    const payload: Record<string, unknown> = {
      uid,
      updatedAt: serverTimestamp(),
    };
    if (clampStr(contact.email, 160)) payload.email = clampStr(contact.email, 160);
    if (clampStr(contact.phone, 40)) payload.phone = clampStr(contact.phone, 40);
    if (clampStr(contact.emergencyNote, 240)) payload.emergencyNote = clampStr(contact.emergencyNote, 240);
    await setDoc(doc(db, "employees", uid, "private", "contact"), payload, { merge: true });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function getPrivateContact(uid: string): Promise<PrivateContact | null> {
  const path = `employees/${uid}/private/contact`;
  try {
    const snap = await getDoc(doc(db, "employees", uid, "private", "contact"));
    return snap.exists() ? (snap.data() as PrivateContact) : null;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

// ---------- Admin Employee Controls ----------

export async function updateEmployeeByAdmin(params: {
  actor: CloudEmployee;
  targetUid: string;
  patch: Partial<
    Pick<
      CloudEmployee,
      "displayName" | "designation" | "role" | "status" | "hourlyRateBdt" | "dailyTargetHours" | "shiftStart" | "shiftEnd" | "canManualCheckIn"
    >
  >;
  auditDetail: string;
}): Promise<void> {
  const { actor, targetUid, patch, auditDetail } = params;
  const path = `employees/${targetUid}`;
  try {
    const cleanPatch: Record<string, unknown> = {
      updatedAt: serverTimestamp(),
    };
    if (patch.displayName !== undefined) cleanPatch.displayName = clampStr(patch.displayName, 100);
    if (patch.designation !== undefined) cleanPatch.designation = clampStr(patch.designation, 80);
    if (patch.role !== undefined) cleanPatch.role = patch.role;
    if (patch.status !== undefined) cleanPatch.status = patch.status;
    if (patch.hourlyRateBdt !== undefined) {
      cleanPatch.hourlyRateBdt = Math.min(100000, Math.max(0, Number(patch.hourlyRateBdt) || 0));
    }
    if (patch.dailyTargetHours !== undefined) {
      cleanPatch.dailyTargetHours = Math.min(24, Math.max(1, Number(patch.dailyTargetHours) || 8));
    }
    if (patch.shiftStart !== undefined) cleanPatch.shiftStart = clampStr(patch.shiftStart, 8);
    if (patch.shiftEnd !== undefined) cleanPatch.shiftEnd = clampStr(patch.shiftEnd, 8);
    if (patch.canManualCheckIn !== undefined) cleanPatch.canManualCheckIn = Boolean(patch.canManualCheckIn);

    await updateDoc(doc(db, "employees", targetUid), cleanPatch);

    // Sync admins registry doc when promoting or revoking ADMIN role
    if (patch.role === "ADMIN") {
      await setDoc(doc(db, "admins", targetUid), {
        uid: targetUid,
        grantedBy: actor.uid,
        createdAt: serverTimestamp(),
      });
    } else if (patch.role && targetUid !== actor.uid) {
      try {
        const admSnap = await getDoc(doc(db, "admins", targetUid));
        if (admSnap.exists()) {
          await deleteDoc(doc(db, "admins", targetUid));
        }
      } catch {
        // Ignore if not present
      }
    }

    await writeAdminAuditLog({
      actorUid: actor.uid,
      actorName: actor.displayName,
      action: "UPDATE_EMPLOYEE",
      targetUid,
      detail: auditDetail,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteEmployeeByAdmin(actor: CloudEmployee, targetUid: string, targetName: string): Promise<void> {
  const path = `employees/${targetUid}`;
  try {
    await deleteDoc(doc(db, "employees", targetUid));
    if (targetUid !== actor.uid) {
      try {
        const admSnap = await getDoc(doc(db, "admins", targetUid));
        if (admSnap.exists()) {
          await deleteDoc(doc(db, "admins", targetUid));
        }
      } catch {
        // ignore
      }
    }
    await writeAdminAuditLog({
      actorUid: actor.uid,
      actorName: actor.displayName,
      action: "REMOVE_EMPLOYEE",
      targetUid,
      detail: `Removed staff profile: ${targetName}`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function payOutEmployeeWage(params: {
  actor: CloudEmployee;
  targetUid: string;
  targetName: string;
  amountBdt: number;
  note?: string;
}): Promise<void> {
  const { actor, targetUid, targetName, amountBdt, note } = params;
  const path = `employees/${targetUid}`;
  try {
    const amt = Math.max(0, Number(amountBdt) || 0);
    const payoutId = makeSafeId("pay");
    await setDoc(doc(db, "wagePayouts", payoutId), {
      id: payoutId,
      adminUid: actor.uid,
      adminName: actor.displayName,
      targetUid,
      targetName,
      amountBdt: amt,
      note: clampStr(note, 200) || "Wage settlement payout",
      createdAt: serverTimestamp(),
    });

    await writeAdminAuditLog({
      actorUid: actor.uid,
      actorName: actor.displayName,
      action: "WAGE_PAYOUT",
      targetUid,
      detail: `Paid out ৳${amt} wage settlement to ${targetName}. Note: ${note || "-"}`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteStaffRequest(actor: CloudEmployee, requestId: string): Promise<void> {
  const path = `staffRequests/${requestId}`;
  try {
    await deleteDoc(doc(db, "staffRequests", requestId));
    await writeAdminAuditLog({
      actorUid: actor.uid,
      actorName: actor.displayName,
      action: "DELETE_REQUEST",
      detail: `Deleted staff request ${requestId}`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function deleteAuditLog(actor: CloudEmployee, logId: string): Promise<void> {
  const path = `adminAuditLogs/${logId}`;
  try {
    await deleteDoc(doc(db, "adminAuditLogs", logId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}


export async function createStaffInvite(params: {
  actor: CloudEmployee;
  shopId: string;
  designation: string;
  hourlyRateBdt: number;
  dailyTargetHours: number;
}): Promise<StaffInvite> {
  const code = `STM_${Math.random().toString(36).slice(2, 7).toUpperCase()}`;
  const path = `staffInvites/${code}`;
  try {
    const invite: StaffInvite = {
      code,
      shopId: params.shopId || PRIMARY_SHOP_ID,
      designation: clampStr(params.designation, 80) || "Sales Staff",
      hourlyRateBdt: Math.min(100000, Math.max(0, Number(params.hourlyRateBdt) || 0)),
      dailyTargetHours: Math.min(24, Math.max(1, Number(params.dailyTargetHours) || 10)),
      status: "OPEN",
      createdBy: params.actor.uid,
      createdAt: serverTimestamp(),
    };
    await setDoc(doc(db, "staffInvites", code), invite);
    await writeAdminAuditLog({
      actorUid: params.actor.uid,
      actorName: params.actor.displayName,
      action: "CREATE_INVITE",
      detail: `Created invite ${code} (${invite.designation}, ${invite.hourlyRateBdt} BDT/hr)`,
    });
    return invite;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function revokeStaffInvite(actor: CloudEmployee, code: string): Promise<void> {
  const path = `staffInvites/${code}`;
  try {
    await updateDoc(doc(db, "staffInvites", code), { status: "REVOKED" });
    await writeAdminAuditLog({
      actorUid: actor.uid,
      actorName: actor.displayName,
      action: "REVOKE_INVITE",
      detail: `Revoked invite code ${code}`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

// ---------- Attendance Sessions ----------

export async function clockInCloud(params: {
  employee: CloudEmployee;
  source: CloudSessionSource;
  notes?: string;
}): Promise<string> {
  const { employee, source, notes } = params;
  const sessionId = makeSafeId("sess");
  const now = Date.now();
  const sessPath = `attendanceSessions/${sessionId}`;
  try {
    const payload: Record<string, unknown> = {
      id: sessionId,
      uid: employee.uid,
      employeeName: clampStr(employee.displayName, 100) || "Staff",
      shopId: employee.shopId,
      checkInMs: now,
      source,
      status: "ACTIVE",
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (clampStr(notes, 400)) payload.notes = clampStr(notes, 400);

    await setDoc(doc(db, "attendanceSessions", sessionId), payload);
    await updateDoc(doc(db, "employees", employee.uid), {
      isCheckedIn: true,
      lastCheckInMs: now,
      updatedAt: serverTimestamp(),
    });
    return sessionId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, sessPath);
  }
}

export async function clockOutCloud(params: {
  employee: CloudEmployee;
  activeSession: CloudAttendanceSession;
  outsideReason?: string;
  notes?: string;
  isAdminOverride?: boolean;
  actor?: CloudEmployee;
}): Promise<void> {
  const { employee, activeSession, outsideReason, notes, isAdminOverride, actor } = params;
  const sessPath = `attendanceSessions/${activeSession.id}`;
  const now = Math.max(Date.now(), activeSession.checkInMs + 1000);
  try {
    const patch: Record<string, unknown> = {
      checkOutMs: now,
      status: isAdminOverride ? "APPROVED" : "COMPLETED",
      updatedAt: serverTimestamp(),
    };
    if (clampStr(outsideReason, 80)) patch.outsideReason = clampStr(outsideReason, 80);
    if (clampStr(notes, 400)) patch.notes = clampStr(notes, 400);
    if (isAdminOverride && actor) {
      patch.adminNote = `Force checked out by ${clampStr(actor.displayName, 80)}`;
    }

    await updateDoc(doc(db, "attendanceSessions", activeSession.id), patch);
    await updateDoc(doc(db, "employees", employee.uid), {
      isCheckedIn: false,
      updatedAt: serverTimestamp(),
    });

    if (isAdminOverride && actor) {
      await writeAdminAuditLog({
        actorUid: actor.uid,
        actorName: actor.displayName,
        action: "FORCE_CHECK_OUT",
        targetUid: employee.uid,
        detail: `Force checked out ${employee.displayName}`,
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, sessPath);
  }
}

export async function adminForceCheckIn(actor: CloudEmployee, targetEmployee: CloudEmployee): Promise<void> {
  await clockInCloud({
    employee: targetEmployee,
    source: "ADMIN_OVERRIDE",
    notes: `Force checked in by Admin (${actor.displayName})`,
  });
  await writeAdminAuditLog({
    actorUid: actor.uid,
    actorName: actor.displayName,
    action: "FORCE_CHECK_IN",
    targetUid: targetEmployee.uid,
    detail: `Force checked in ${targetEmployee.displayName}`,
  });
}

export async function adminReviewSession(params: {
  actor: CloudEmployee;
  session: CloudAttendanceSession;
  status: "APPROVED" | "REJECTED";
  adminNote?: string;
}): Promise<void> {
  const { actor, session, status, adminNote } = params;
  const path = `attendanceSessions/${session.id}`;
  try {
    const patch: Record<string, unknown> = {
      status,
      updatedAt: serverTimestamp(),
    };
    if (clampStr(adminNote, 400)) patch.adminNote = clampStr(adminNote, 400);
    await updateDoc(doc(db, "attendanceSessions", session.id), patch);
    await writeAdminAuditLog({
      actorUid: actor.uid,
      actorName: actor.displayName,
      action: `SESSION_${status}`,
      targetUid: session.uid,
      detail: `${status} session for ${session.employeeName}`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function adminDeleteSession(actor: CloudEmployee, session: CloudAttendanceSession): Promise<void> {
  const path = `attendanceSessions/${session.id}`;
  try {
    await deleteDoc(doc(db, "attendanceSessions", session.id));
    if (session.status === "ACTIVE") {
      await updateDoc(doc(db, "employees", session.uid), {
        isCheckedIn: false,
        updatedAt: serverTimestamp(),
      });
    }
    await writeAdminAuditLog({
      actorUid: actor.uid,
      actorName: actor.displayName,
      action: "DELETE_SESSION",
      targetUid: session.uid,
      detail: `Deleted attendance session for ${session.employeeName}`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ---------- Staff Requests ----------

export async function submitStaffRequest(params: {
  employee: CloudEmployee;
  type: StaffRequestType;
  title: string;
  reason: string;
  requestedMinutes?: number;
}): Promise<void> {
  const id = makeSafeId("req");
  const path = `staffRequests/${id}`;
  try {
    const payload: Record<string, unknown> = {
      id,
      uid: params.employee.uid,
      employeeName: clampStr(params.employee.displayName, 100) || "Staff",
      shopId: params.employee.shopId,
      type: params.type,
      title: clampStr(params.title, 140) || "Request",
      reason: clampStr(params.reason, 500) || "-",
      status: "PENDING",
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (typeof params.requestedMinutes === "number" && params.requestedMinutes >= 0) {
      payload.requestedMinutes = Math.min(43200, Math.round(params.requestedMinutes));
    }
    await setDoc(doc(db, "staffRequests", id), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function cancelStaffRequestCloud(requestId: string): Promise<void> {
  const path = `staffRequests/${requestId}`;
  try {
    await deleteDoc(doc(db, "staffRequests", requestId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function reviewStaffRequest(params: {
  actor: CloudEmployee;
  request: CloudStaffRequest;
  status: "APPROVED" | "REJECTED";
  adminReply?: string;
}): Promise<void> {
  const { actor, request, status, adminReply } = params;
  const path = `staffRequests/${request.id}`;
  try {
    const patch: Record<string, unknown> = {
      status,
      reviewedBy: actor.uid,
      updatedAt: serverTimestamp(),
    };
    const reply = clampStr(adminReply, 400);
    if (reply) patch.adminReply = reply;

    await updateDoc(doc(db, "staffRequests", request.id), patch);

    // Automatically notify the employee
    await sendAlertBroadcast({
      shopId: request.shopId,
      targetUid: request.uid,
      sender: actor,
      senderRole: "ADMIN",
      category: status === "APPROVED" ? "ANNOUNCEMENT" : "URGENT",
      title: `${status}: ${request.title}`,
      body: reply || `Your ${request.type} request was ${status.toLowerCase()} by Admin.`,
      requireAck: false,
    });

    await writeAdminAuditLog({
      actorUid: actor.uid,
      actorName: actor.displayName,
      action: `REQUEST_${status}`,
      targetUid: request.uid,
      detail: `${status} ${request.type} request (${request.title}) for ${request.employeeName}`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

// ---------- Broadcasts, Emergency SOS Alerts & Acknowledgements ----------

export async function sendAlertBroadcast(params: {
  shopId: string;
  targetUid: string; // "ALL", "ADMINS", or specific employee uid
  sender: CloudEmployee;
  senderRole: "ADMIN" | "EMPLOYEE";
  category: AlertCategory;
  title: string;
  body: string;
  requireAck: boolean;
}): Promise<string> {
  const id = makeSafeId("alrt");
  const path = `alertsBroadcasts/${id}`;
  try {
    await setDoc(doc(db, "alertsBroadcasts", id), {
      id,
      shopId: params.shopId || PRIMARY_SHOP_ID,
      targetUid: params.targetUid.replace(/[^a-zA-Z0-9_-]/g, "_"),
      senderUid: params.sender.uid,
      senderName: clampStr(params.sender.displayName, 100) || "Team Member",
      senderRole: params.senderRole,
      category: params.category,
      title: clampStr(params.title, 140) || "Alert",
      body: clampStr(params.body, 600) || "-",
      requireAck: Boolean(params.requireAck),
      createdAt: serverTimestamp(),
    });
    if (params.senderRole === "ADMIN") {
      await writeAdminAuditLog({
        actorUid: params.sender.uid,
        actorName: params.sender.displayName,
        action: "SEND_ALERT",
        targetUid: params.targetUid,
        detail: `Broadcast [${params.category}] to ${params.targetUid}: ${clampStr(params.title, 100)}`,
      });
    }
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function acknowledgeAlertBroadcast(
  alertId: string,
  user: { uid: string; displayName: string }
): Promise<void> {
  const path = `alertsBroadcasts/${alertId}/acks/${user.uid}`;
  try {
    await setDoc(doc(db, "alertsBroadcasts", alertId, "acks", user.uid), {
      uid: user.uid,
      displayName: clampStr(user.displayName, 100) || "Staff",
      acknowledgedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function hasUserAcknowledgedAlert(alertId: string, uid: string): Promise<boolean> {
  const path = `alertsBroadcasts/${alertId}/acks/${uid}`;
  try {
    const snap = await getDoc(doc(db, "alertsBroadcasts", alertId, "acks", uid));
    return snap.exists();
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function listAlertAcknowledgements(alertId: string): Promise<AlertAckReceipt[]> {
  const path = `alertsBroadcasts/${alertId}/acks`;
  try {
    const snap = await getDocs(query(collection(db, "alertsBroadcasts", alertId, "acks"), limit(100)));
    return snap.docs.map((d) => d.data() as AlertAckReceipt);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function deleteAlertBroadcast(actor: CloudEmployee, alertId: string): Promise<void> {
  const path = `alertsBroadcasts/${alertId}`;
  try {
    await deleteDoc(doc(db, "alertsBroadcasts", alertId));
    await writeAdminAuditLog({
      actorUid: actor.uid,
      actorName: actor.displayName,
      action: "DELETE_ALERT",
      detail: `Deleted alert ${alertId}`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ---------- Audit Log ----------

export async function writeAdminAuditLog(entry: {
  actorUid: string;
  actorName: string;
  action: string;
  targetUid?: string;
  detail: string;
}): Promise<void> {
  const id = makeSafeId("log");
  const path = `adminAuditLogs/${id}`;
  try {
    const payload: Record<string, unknown> = {
      id,
      actorUid: entry.actorUid,
      actorName: clampStr(entry.actorName, 100) || "Admin",
      action: clampStr(entry.action, 80) || "ACTION",
      detail: clampStr(entry.detail, 400) || "-",
      createdAt: serverTimestamp(),
    };
    if (entry.targetUid) payload.targetUid = clampStr(entry.targetUid, 128);
    await setDoc(doc(db, "adminAuditLogs", id), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

// ---------- Live Scoped Subscriptions ----------

const handleListenerErr = (err: unknown, path: string) => {
  if (isFirestoreUnavailableError(err)) {
    console.warn(`Firestore stream temporarily unavailable (${path})`);
    return;
  }
  handleFirestoreError(err, OperationType.LIST, path);
};

export function subscribeAdminEmployees(onData: (rows: CloudEmployee[]) => void): () => void {
  const path = "employees";
  const q = query(collection(db, path), limit(100));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs.map((d) => d.data() as CloudEmployee);
      list.sort((a, b) => a.displayName.localeCompare(b.displayName));
      onData(list);
    },
    (err) => handleListenerErr(err, path)
  );
}

export function subscribeInvites(onData: (rows: StaffInvite[]) => void): () => void {
  const path = "staffInvites";
  const q = query(collection(db, path), orderBy("createdAt", "desc"), limit(40));
  return onSnapshot(
    q,
    (snap) => onData(snap.docs.map((d) => d.data() as StaffInvite)),
    (err) => handleListenerErr(err, path)
  );
}

export function subscribeSessions(
  isAdmin: boolean,
  uid: string,
  onData: (rows: CloudAttendanceSession[]) => void
): () => void {
  const path = "attendanceSessions";
  const q = isAdmin
    ? query(collection(db, path), orderBy("createdAt", "desc"), limit(120))
    : query(collection(db, path), where("uid", "==", uid), limit(60));
  return onSnapshot(
    q,
    (snap) => {
      const rows = snap.docs.map((d) => d.data() as CloudAttendanceSession);
      rows.sort((a, b) => b.checkInMs - a.checkInMs);
      onData(rows);
    },
    (err) => handleListenerErr(err, path)
  );
}

export function subscribeStaffRequests(
  isAdmin: boolean,
  uid: string,
  onData: (rows: CloudStaffRequest[]) => void
): () => void {
  const path = "staffRequests";
  const q = isAdmin
    ? query(collection(db, path), orderBy("createdAt", "desc"), limit(80))
    : query(collection(db, path), where("uid", "==", uid), limit(50));
  return onSnapshot(
    q,
    (snap) => {
      const rows = snap.docs.map((d) => d.data() as CloudStaffRequest);
      rows.sort((a, b) => tsToMs(b.createdAt) - tsToMs(a.createdAt));
      onData(rows);
    },
    (err) => handleListenerErr(err, path)
  );
}

export function subscribeAlerts(
  isAdmin: boolean,
  uid: string,
  onData: (rows: CloudAlertBroadcast[]) => void
): () => void {
  const path = "alertsBroadcasts";
  if (isAdmin) {
    const q = query(collection(db, path), orderBy("createdAt", "desc"), limit(60));
    return onSnapshot(
      q,
      (snap) => onData(snap.docs.map((d) => d.data() as CloudAlertBroadcast)),
      (err) => handleListenerErr(err, path)
    );
  }

  let incomingRows: CloudAlertBroadcast[] = [];
  let sentRows: CloudAlertBroadcast[] = [];
  const emit = () => {
    const merged = new Map<string, CloudAlertBroadcast>();
    for (const r of [...incomingRows, ...sentRows]) merged.set(r.id, r);
    const sorted = Array.from(merged.values()).sort((a, b) => tsToMs(b.createdAt) - tsToMs(a.createdAt));
    onData(sorted);
  };

  const unsub1 = onSnapshot(
    query(collection(db, path), where("targetUid", "in", ["ALL", uid]), limit(40)),
    (snap) => {
      incomingRows = snap.docs.map((d) => d.data() as CloudAlertBroadcast);
      emit();
    },
    (err) => handleListenerErr(err, path)
  );
  const unsub2 = onSnapshot(
    query(collection(db, path), where("senderUid", "==", uid), limit(25)),
    (snap) => {
      sentRows = snap.docs.map((d) => d.data() as CloudAlertBroadcast);
      emit();
    },
    (err) => handleListenerErr(err, path)
  );

  return () => {
    unsub1();
    unsub2();
  };
}

export function subscribeAdminAuditLogs(onData: (rows: AdminAuditEntry[]) => void): () => void {
  const path = "adminAuditLogs";
  const q = query(collection(db, path), orderBy("createdAt", "desc"), limit(60));
  return onSnapshot(
    q,
    (snap) => onData(snap.docs.map((d) => d.data() as AdminAuditEntry)),
    (err) => handleListenerErr(err, path)
  );
}
