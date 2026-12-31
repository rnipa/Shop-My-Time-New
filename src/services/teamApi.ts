import {
  NoticeCategory,
  PaymentMethod,
  PaymentStatus,
  PortalRole,
  RequestType,
  SalaryType,
  ShiftTemplate,
  ShopProfile,
  StaffStatus,
  TeamAttendanceLog,
  TeamMember,
  WalletTxType,
  WorkspaceSnapshot,
} from "../types/team";
import {
  hasLocalShopEngineData,
  isLocalEngineToken,
  localShopEngine,
} from "./localShopEngine";

const LIVE_CLOUD_URLS = [
  "https://ais-pre-synoddodiqcz6tpwn4lbxg-438660352098.asia-east1.run.app",
  "https://ais-dev-synoddodiqcz6tpwn4lbxg-438660352098.asia-east1.run.app",
];

let remoteUnavailableThisSession = false;

export function isNativeApkRuntime(): boolean {
  if (typeof window === "undefined") return false;
  return Boolean(
    (window as unknown as { AndroidBridge?: { isNativeApp?: () => boolean } }).AndroidBridge?.isNativeApp?.()
  );
}

function isStandaloneLoopback(): boolean {
  if (typeof window === "undefined") return false;
  return isNativeApkRuntime() || (window.location.hostname === "localhost" && window.location.port !== "3000");
}

function resolveApiBaseUrl(): string {
  if (typeof window === "undefined") return "";
  if (isStandaloneLoopback()) {
    return LIVE_CLOUD_URLS[0];
  }
  return "";
}

class ApiServerHttpError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiServerHttpError";
    this.status = status;
  }
}

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs = 2200): Promise<Response> {
  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    globalThis.clearTimeout(timer);
  }
}

async function apiFetch<T>(
  path: string,
  options: {
    method?: string;
    body?: unknown;
    token?: string | null;
    localFallback?: () => T | Promise<T>;
  } = {}
): Promise<T> {
  // 1. Local device session tokens always execute against the local shop engine (0ms, offline-safe)
  if (isLocalEngineToken(options.token) && options.localFallback) {
    return await options.localFallback();
  }

  const standalone = isStandaloneLoopback();

  // 2. Inside APK / standalone WebView: if remote proxy was already detected as unreachable
  //    or the device already holds its shop database locally, use the on-device engine immediately.
  if (
    standalone &&
    options.localFallback &&
    !options.token &&
    (remoteUnavailableThisSession || hasLocalShopEngineData())
  ) {
    return await options.localFallback();
  }

  if (standalone && remoteUnavailableThisSession && options.localFallback) {
    return await options.localFallback();
  }

  const baseUrl = resolveApiBaseUrl();
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "X-Requested-With": "ShopTimeMaster",
  };
  if (options.token) {
    headers.Authorization = `Bearer ${options.token}`;
  }

  const tryUrl = async (targetBase: string, timeoutMs: number): Promise<T> => {
    const res = await fetchWithTimeout(
      `${targetBase}${path}`,
      {
        method: options.method || "GET",
        headers,
        body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      },
      timeoutMs
    );

    const contentType = (res.headers.get("content-type") || "").toLowerCase();
    const isJson = contentType.includes("application/json");

    if (!isJson || res.redirected) {
      throw new Error("PROXY_HTML_REDIRECT");
    }

    const data = (await res.json().catch(() => ({}))) as { error?: string } & T;
    if (!res.ok) {
      throw new ApiServerHttpError(data.error || `Request failed (${res.status})`, res.status);
    }
    return data;
  };

  try {
    return await tryUrl(baseUrl, standalone ? 1800 : 10000);
  } catch (err) {
    // Preserve genuine application/validation HTTP responses from our Express API (400, 401, 403, 404, 409)
    if (err instanceof ApiServerHttpError) {
      throw err;
    }

    // Network, CORS, proxy redirect (/__cookie_check.html), or timeout:
    if (standalone) {
      remoteUnavailableThisSession = true;
    }

    if (options.localFallback) {
      return await options.localFallback();
    }

    throw new Error("Network connection interrupted. Please check your internet and try again.");
  }
}

export async function registerShopApi(input: {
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
}): Promise<{ token: string; shop: ShopProfile; user: TeamMember }> {
  return apiFetch("/api/v2/auth/register-shop", {
    method: "POST",
    body: input,
    localFallback: () => localShopEngine.registerShop(input),
  });
}

export async function loginPortalApi(input: {
  portal: PortalRole;
  userId: string;
  password: string;
}): Promise<{ token: string; shop: ShopProfile; user: TeamMember }> {
  return apiFetch("/api/v2/auth/login", {
    method: "POST",
    body: input,
    localFallback: () => localShopEngine.loginPortal(input),
  });
}

export async function forgotPasswordApi(input: {
  portal: PortalRole;
  userId: string;
  verifyPhoneOrCode: string;
  newPassword?: string;
}): Promise<{ ok: boolean; message: string }> {
  return apiFetch("/api/v2/auth/forgot-password", {
    method: "POST",
    body: input,
    localFallback: () => localShopEngine.forgotPassword(input),
  });
}

export async function fetchWorkspaceApi(token: string): Promise<WorkspaceSnapshot> {
  return apiFetch("/api/v2/workspace", {
    token,
    localFallback: isLocalEngineToken(token) ? () => localShopEngine.fetchWorkspace(token) : undefined,
  });
}

export async function updateShopAdminApi(
  token: string,
  patch: Partial<{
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
    overtimeMultiplier: number;
    weeklyHolidays: number[];
    shifts: ShiftTemplate[];
    lockEmployeeManualCheckIn: boolean;
    autoGeofenceEnabled: boolean;
    motivationalMessage: string;
    isOpen: boolean;
  }>
): Promise<{ shop: ShopProfile }> {
  return apiFetch("/api/v2/admin/shop", {
    method: "POST",
    token,
    body: patch,
    localFallback: isLocalEngineToken(token) ? () => localShopEngine.updateShopAdmin(token, patch) : undefined,
  });
}

export async function addEmployeeAdminApi(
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
): Promise<{ employee: TeamMember }> {
  return apiFetch("/api/v2/admin/employees", {
    method: "POST",
    token,
    body: input,
    localFallback: isLocalEngineToken(token) ? () => localShopEngine.addEmployeeAdmin(token, input) : undefined,
  });
}

export async function updateEmployeeAdminApi(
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
): Promise<{ employee: TeamMember }> {
  return apiFetch(`/api/v2/admin/employees/${encodeURIComponent(employeeId)}`, {
    method: "PATCH",
    token,
    body: patch,
    localFallback: isLocalEngineToken(token)
      ? () => localShopEngine.updateEmployeeAdmin(token, employeeId, patch)
      : undefined,
  });
}

export async function deleteEmployeeAdminApi(token: string, employeeId: string): Promise<void> {
  await apiFetch(`/api/v2/admin/employees/${encodeURIComponent(employeeId)}`, {
    method: "DELETE",
    token,
    localFallback: isLocalEngineToken(token)
      ? () => localShopEngine.deleteEmployeeAdmin(token, employeeId)
      : undefined,
  });
}

export async function createWalletTxAdminApi(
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
): Promise<void> {
  await apiFetch("/api/v2/admin/wallet-tx", {
    method: "POST",
    token,
    body: input,
    localFallback: isLocalEngineToken(token) ? () => localShopEngine.createWalletTxAdmin(token, input) : undefined,
  });
}

export async function toggleEmployeeAttendanceAdminApi(
  token: string,
  employeeId: string
): Promise<{ isCheckedIn: boolean }> {
  return apiFetch("/api/v2/admin/attendance/toggle", {
    method: "POST",
    token,
    body: { employeeId },
    localFallback: isLocalEngineToken(token)
      ? () => localShopEngine.toggleEmployeeAttendanceAdmin(token, employeeId)
      : undefined,
  });
}

export async function updateAttendanceAdminApi(
  token: string,
  logId: string,
  patch: {
    status?: "APPROVED" | "REJECTED";
    adminNote?: string;
    checkInMs?: number;
    checkOutMs?: number;
  }
): Promise<void> {
  await apiFetch(`/api/v2/admin/attendance/${encodeURIComponent(logId)}`, {
    method: "PATCH",
    token,
    body: patch,
    localFallback: isLocalEngineToken(token)
      ? () => localShopEngine.updateAttendanceAdmin(token, logId, patch)
      : undefined,
  });
}

export async function deleteAttendanceAdminApi(token: string, logId: string): Promise<void> {
  await apiFetch(`/api/v2/admin/attendance/${encodeURIComponent(logId)}`, {
    method: "DELETE",
    token,
    localFallback: isLocalEngineToken(token)
      ? () => localShopEngine.deleteAttendanceAdmin(token, logId)
      : undefined,
  });
}

export async function reviewRequestAdminApi(
  token: string,
  requestId: string,
  input: { status: "APPROVED" | "REJECTED"; adminReply?: string; closeImmediately?: boolean }
): Promise<void> {
  await apiFetch(`/api/v2/admin/requests/${encodeURIComponent(requestId)}/review`, {
    method: "POST",
    token,
    body: input,
    localFallback: isLocalEngineToken(token)
      ? () => localShopEngine.reviewRequestAdmin(token, requestId, input)
      : undefined,
  });
}

export async function deleteRequestAdminApi(token: string, requestId: string): Promise<void> {
  await apiFetch(`/api/v2/admin/requests/${encodeURIComponent(requestId)}`, {
    method: "DELETE",
    token,
    localFallback: isLocalEngineToken(token)
      ? () => localShopEngine.deleteRequestAdmin(token, requestId)
      : undefined,
  });
}

export async function clearResolvedRequestsAdminApi(
  token: string
): Promise<{ ok: boolean; removedIds: string[] }> {
  return apiFetch("/api/v2/admin/requests/clear-resolved", {
    method: "POST",
    token,
    localFallback: isLocalEngineToken(token)
      ? () => localShopEngine.clearResolvedRequestsAdmin(token)
      : undefined,
  });
}

export async function sendNoticeAdminApi(
  token: string,
  input: {
    targetEmployeeId: string;
    category: NoticeCategory;
    title: string;
    body: string;
  }
): Promise<void> {
  await apiFetch("/api/v2/admin/notices", {
    method: "POST",
    token,
    body: input,
    localFallback: isLocalEngineToken(token) ? () => localShopEngine.sendNoticeAdmin(token, input) : undefined,
  });
}

export async function deleteNoticeAdminApi(token: string, noticeId: string): Promise<void> {
  await apiFetch(`/api/v2/admin/notices/${encodeURIComponent(noticeId)}`, {
    method: "DELETE",
    token,
    localFallback: isLocalEngineToken(token) ? () => localShopEngine.deleteNoticeAdmin(token, noticeId) : undefined,
  });
}

export async function cancelEmployeeRequestApi(token: string, requestId: string): Promise<void> {
  await apiFetch(`/api/v2/staff/requests/${encodeURIComponent(requestId)}`, {
    method: "DELETE",
    token,
    localFallback: isLocalEngineToken(token) ? () => localShopEngine.cancelEmployeeRequest(token, requestId) : undefined,
  });
}

export async function exportShopBackupApi(token: string): Promise<unknown> {
  return apiFetch("/api/v2/admin/backup", {
    token,
    localFallback: isLocalEngineToken(token) ? () => localShopEngine.exportShopBackup(token) : undefined,
  });
}

export async function restoreShopBackupApi(token: string, payload: unknown): Promise<{ ok: boolean }> {
  return apiFetch("/api/v2/admin/restore", {
    method: "POST",
    token,
    body: payload,
    localFallback: isLocalEngineToken(token)
      ? () => localShopEngine.restoreShopBackup(token, payload)
      : undefined,
  });
}

export async function exportSyncCodeApi(
  token: string
): Promise<{ code: string; shopName: string; userCount: number }> {
  return apiFetch("/api/v2/admin/sync-bundle", {
    token,
    localFallback: isLocalEngineToken(token) ? () => localShopEngine.exportSyncCode(token) : undefined,
  });
}

export async function importShopSyncApi(
  rawCodeOrJson: string
): Promise<{ shopName: string; userCount: number; staffIds: string[] }> {
  // Always hydrate on-device local engine too if standalone APK, or hit server on Web
  return apiFetch("/api/v2/auth/import-sync", {
    method: "POST",
    body: { payload: rawCodeOrJson },
    localFallback: () => localShopEngine.importSyncBundle(rawCodeOrJson),
  });
}

export async function employeeClockToggleApi(
  token: string,
  gpsInput?: {
    latitude?: number;
    longitude?: number;
    accuracy?: number;
    isMocked?: boolean;
    clientTimestampMs?: number;
  }
): Promise<{ isCheckedIn: boolean }> {
  return apiFetch("/api/v2/employee/clock", {
    method: "POST",
    token,
    body: gpsInput || {},
    localFallback: isLocalEngineToken(token)
      ? () => localShopEngine.employeeClockToggle(token, gpsInput)
      : undefined,
  });
}

export async function employeeAutoAttendanceApi(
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
): Promise<{ ok: boolean; isCheckedIn: boolean; distanceMeters: number; alreadyActive?: boolean }> {
  return apiFetch("/api/v2/employee/auto-attendance", {
    method: "POST",
    token,
    body: input,
    localFallback: isLocalEngineToken(token)
      ? () => localShopEngine.employeeAutoAttendance(token, input)
      : undefined,
  });
}

export async function recordEmployeeHeartbeatApi(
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
): Promise<{ ok: boolean; updatedAt: number; autoCheckedOut?: boolean; cheatAction?: string }> {
  return apiFetch("/api/v2/employee/heartbeat", {
    method: "POST",
    token,
    body: input || {},
    localFallback: isLocalEngineToken(token)
      ? () => localShopEngine.recordEmployeeHeartbeat(token, input)
      : undefined,
  });
}

export async function enrollEmployeeFaceApi(
  token: string,
  descriptor: number[]
): Promise<{ employee: TeamMember }> {
  return apiFetch("/api/v2/employee/face-enroll", {
    method: "POST",
    token,
    body: { descriptor },
    localFallback: isLocalEngineToken(token)
      ? () => localShopEngine.enrollEmployeeFace(token, descriptor)
      : undefined,
  });
}

export async function adminEnrollEmployeeFaceApi(
  token: string,
  employeeId: string,
  descriptor: number[]
): Promise<{ employee: TeamMember }> {
  return apiFetch(`/api/v2/admin/employees/${encodeURIComponent(employeeId)}/face-enroll`, {
    method: "POST",
    token,
    body: { descriptor },
    localFallback: isLocalEngineToken(token)
      ? () => localShopEngine.adminEnrollEmployeeFace(token, employeeId, descriptor)
      : undefined,
  });
}

export async function closeStaleAttendanceAdminApi(
  token: string,
  logId: string,
  atLastSeen: boolean
): Promise<{ ok: boolean }> {
  return apiFetch(`/api/v2/admin/attendance/${encodeURIComponent(logId)}/close-stale`, {
    method: "POST",
    token,
    body: { atLastSeen },
    localFallback: isLocalEngineToken(token)
      ? () => localShopEngine.closeStaleAttendanceAdmin(token, logId, atLastSeen)
      : undefined,
  });
}

export async function submitEmployeeRequestApi(
  token: string,
  input: {
    type: RequestType;
    title: string;
    reason: string;
    requestedMinutes?: number;
    requestedAmountBdt?: number;
  }
): Promise<void> {
  await apiFetch("/api/v2/employee/requests", {
    method: "POST",
    token,
    body: input,
    localFallback: isLocalEngineToken(token)
      ? () => localShopEngine.submitEmployeeRequest(token, input)
      : undefined,
  });
}

export async function closeShopByEmployeeApi(
  token: string,
  note?: string
): Promise<{ shop: ShopProfile }> {
  return apiFetch("/api/v2/employee/close-shop", {
    method: "POST",
    token,
    body: { note },
    localFallback: isLocalEngineToken(token) ? () => localShopEngine.closeShopByEmployee(token, note) : undefined,
  });
}

export async function openShopByEmployeeApi(
  token: string,
  note?: string
): Promise<{ shop: ShopProfile }> {
  return apiFetch("/api/v2/employee/open-shop", {
    method: "POST",
    token,
    body: { note },
    localFallback: isLocalEngineToken(token) ? () => localShopEngine.openShopByEmployee(token, note) : undefined,
  });
}

export async function employeeBreakApi(
  token: string,
  input: { action: "START" | "END"; breakType?: "LUNCH" | "PRAYER" }
): Promise<{ log: TeamAttendanceLog; alreadyOnBreak?: boolean }> {
  return apiFetch("/api/v2/employee/break", {
    method: "POST",
    token,
    body: input,
    localFallback: isLocalEngineToken(token) ? () => localShopEngine.employeeBreak(token, input) : undefined,
  });
}

export async function sendSosEmployeeApi(
  token: string,
  input: { title: string; body: string }
): Promise<void> {
  await apiFetch("/api/v2/employee/sos", {
    method: "POST",
    token,
    body: input,
    localFallback: isLocalEngineToken(token) ? () => localShopEngine.sendSosEmployee(token, input) : undefined,
  });
}
