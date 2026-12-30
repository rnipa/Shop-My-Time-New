import { LanguageCode, NotificationSetting, NotificationType } from "../types/domain";
import { getDhakaDateParts } from "./dhakaTime";

export type AlertSeverity = "info" | "success" | "warning" | "urgent";
export type AlertSoundProfile = "chime" | "bell" | "urgent" | "silent";

export interface AlertLogEntry {
  id: string;
  type: NotificationType | "SYSTEM" | "CLOUD_ALERT";
  title: string;
  body: string;
  timestamp: number;
  read: boolean;
  severity: AlertSeverity;
  senderName?: string;
}

export interface AlertAudioPrefs {
  soundEnabled: boolean;
  vibrationEnabled: boolean;
  soundProfile: AlertSoundProfile;
  quietEnabled: boolean;
  quietStart: string; // HH:mm
  quietEnd: string; // HH:mm
}

const ALERT_HISTORY_KEY = "stm_alert_history_v1";
const ALERT_AUDIO_PREFS_KEY = "stm_alert_audio_prefs_v1";
export const ALERT_EVENT_NAME = "stm-alert-dispatched";

export const NOTIFICATION_LABELS: Record<NotificationType, { bn: string; en: string; descBn: string; descEn: string }> = {
  SHOP_OPENING_REMINDER: {
    bn: "দোকান খোলার রিমাইন্ডার",
    en: "Shop Opening Reminder",
    descBn: "নির্ধারিত খোলার সময়ে দোকান Check In করার সতর্কতা",
    descEn: "Reminds you to Check In at preferred opening time",
  },
  DAILY_TARGET_PROGRESS: {
    bn: "দৈনিক কর্মঘণ্টা অগ্রগতি",
    en: "Daily Target Progress Alert",
    descBn: "বিকালে দিনের বাকি কর্মঘণ্টার হিসাব জানায়",
    descEn: "Afternoon progress check on remaining daily target hours",
  },
  CHECKOUT_REMINDER: {
    bn: "দোকান বন্ধ ও Check Out অ্যালার্ট",
    en: "Check Out Reminder",
    descBn: "বন্ধের সময়ে সক্রিয় সেশন থাকলে Check Out মনে করিয়ে দেয়",
    descEn: "Reminds you to Check Out if a session is still active",
  },
  GPS_ARRIVAL: {
    bn: "জিপিএস দোকানে আগমন অ্যালার্ট",
    en: "GPS Arrival Alert",
    descBn: "দোকানের জিওফেন্সে প্রবেশ ও স্বয়ংক্রিয় Check In হলে নোটিফিকেশন",
    descEn: "Notifies when entering shop geofence or auto checking in",
  },
  GPS_DEPARTURE: {
    bn: "জিপিএস দোকান ত্যাগ অ্যালার্ট",
    en: "GPS Departure Alert",
    descBn: "দোকানের বাইরে গেলে ও স্বয়ংক্রিয় Check Out হলে নোটিফিকেশন",
    descEn: "Notifies when exiting shop geofence or auto checking out",
  },
  MISSING_SESSION_WARNING: {
    bn: "সেশন অনুপস্থিতি সতর্কতা",
    en: "Missing Session Warning",
    descBn: "কাজের দিনে কোনো সেশন না থাকলে রাতের আগেই সতর্ক করে",
    descEn: "Alerts on workdays if no shop hours have been logged",
  },
  DAILY_SUMMARY: {
    bn: "দৈনিক সারসংক্ষেপ",
    en: "Daily Summary",
    descBn: "দিনের মোট কর্মঘণ্টা ও লক্ষ্য অর্জনের সারসংক্ষেপ",
    descEn: "End-of-day hours & goal completion summary",
  },
  WEEKLY_REPORT: {
    bn: "সাপ্তাহিক রিপোর্ট অ্যালার্ট",
    en: "Weekly Report Alert",
    descBn: "সপ্তাহের কর্মঘণ্টা ও আয় পর্যালোচনার সময় জানায়",
    descEn: "Weekly hours & earnings review reminder",
  },
  GOAL_ACHIEVEMENT: {
    bn: "লক্ষ্য অর্জন অভিনন্দন",
    en: "Goal Achievement Alert",
    descBn: "দৈনিক কর্মঘণ্টার লক্ষ্য পূর্ণ হওয়া মাত্র টপ বারে অ্যালার্ট দেয়",
    descEn: "Top-bar celebration alert as soon as daily hours goal is reached",
  },
};

export function getAlertAudioPrefs(): AlertAudioPrefs {
  try {
    const raw = localStorage.getItem(ALERT_AUDIO_PREFS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        soundEnabled: parsed.soundEnabled !== false,
        vibrationEnabled: parsed.vibrationEnabled !== false,
        soundProfile:
          parsed.soundProfile === "bell" ||
          parsed.soundProfile === "urgent" ||
          parsed.soundProfile === "silent"
            ? parsed.soundProfile
            : "chime",
        quietEnabled: Boolean(parsed.quietEnabled),
        quietStart: typeof parsed.quietStart === "string" ? parsed.quietStart : "23:00",
        quietEnd: typeof parsed.quietEnd === "string" ? parsed.quietEnd : "07:00",
      };
    }
  } catch {
    // ignore
  }
  return {
    soundEnabled: true,
    vibrationEnabled: true,
    soundProfile: "chime",
    quietEnabled: false,
    quietStart: "23:00",
    quietEnd: "07:00",
  };
}

export function setAlertAudioPrefs(next: AlertAudioPrefs): void {
  try {
    localStorage.setItem(ALERT_AUDIO_PREFS_KEY, JSON.stringify(next));
  } catch {
    // ignore
  }
}

export function isWithinQuietHours(prefs: AlertAudioPrefs, nowMs = Date.now()): boolean {
  if (!prefs.quietEnabled) return false;
  const p = getDhakaDateParts(nowMs);
  const nowMin = p.hour * 60 + p.minute;
  const [sh, sm] = prefs.quietStart.split(":").map(Number);
  const [eh, em] = prefs.quietEnd.split(":").map(Number);
  if (!Number.isFinite(sh) || !Number.isFinite(eh)) return false;
  const startMin = sh * 60 + (sm || 0);
  const endMin = eh * 60 + (em || 0);
  if (startMin === endMin) return false;
  if (startMin < endMin) {
    return nowMin >= startMin && nowMin < endMin;
  }
  return nowMin >= startMin || nowMin < endMin;
}

export function getAlertHistory(): AlertLogEntry[] {
  try {
    const raw = localStorage.getItem(ALERT_HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function markAllAlertsRead(): AlertLogEntry[] {
  const updated = getAlertHistory().map((a) => ({ ...a, read: true }));
  try {
    localStorage.setItem(ALERT_HISTORY_KEY, JSON.stringify(updated));
    window.dispatchEvent(new CustomEvent(ALERT_EVENT_NAME));
  } catch {
    // ignore
  }
  return updated;
}

export function removeAlertHistoryItem(id: string): AlertLogEntry[] {
  const updated = getAlertHistory().filter((a) => a.id !== id);
  try {
    localStorage.setItem(ALERT_HISTORY_KEY, JSON.stringify(updated));
    window.dispatchEvent(new CustomEvent(ALERT_EVENT_NAME));
  } catch {
    // ignore
  }
  return updated;
}

export function clearAlertHistory(): void {
  try {
    localStorage.removeItem(ALERT_HISTORY_KEY);
    window.dispatchEvent(new CustomEvent(ALERT_EVENT_NAME));
  } catch {
    // ignore
  }
}

const DISMISSED_NOTICE_PREFIX = "stm_dismissed_notices_v1_";

export function getDismissedNoticeIds(scopeKey: string): string[] {
  try {
    const raw = localStorage.getItem(`${DISMISSED_NOTICE_PREFIX}${scopeKey}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

export function dismissNoticeId(scopeKey: string, noticeId: string): string[] {
  const next = Array.from(new Set([noticeId, ...getDismissedNoticeIds(scopeKey)])).slice(0, 150);
  try {
    localStorage.setItem(`${DISMISSED_NOTICE_PREFIX}${scopeKey}`, JSON.stringify(next));
  } catch {
    // ignore
  }
  return next;
}

export function dismissMultipleNoticeIds(scopeKey: string, noticeIds: string[]): string[] {
  const next = Array.from(new Set([...noticeIds, ...getDismissedNoticeIds(scopeKey)])).slice(0, 200);
  try {
    localStorage.setItem(`${DISMISSED_NOTICE_PREFIX}${scopeKey}`, JSON.stringify(next));
  } catch {
    // ignore
  }
  return next;
}

const DISMISSED_REQUEST_PREFIX = "stm_dismissed_requests_v1_";

export function getDismissedRequestIds(scopeKey: string): string[] {
  try {
    const raw = localStorage.getItem(`${DISMISSED_REQUEST_PREFIX}${scopeKey}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

export function dismissRequestId(scopeKey: string, reqId: string): string[] {
  const next = Array.from(new Set([reqId, ...getDismissedRequestIds(scopeKey)])).slice(0, 150);
  try {
    localStorage.setItem(`${DISMISSED_REQUEST_PREFIX}${scopeKey}`, JSON.stringify(next));
  } catch {
    // ignore
  }
  return next;
}

export function dismissMultipleRequestIds(scopeKey: string, reqIds: string[]): string[] {
  const next = Array.from(new Set([...reqIds, ...getDismissedRequestIds(scopeKey)])).slice(0, 200);
  try {
    localStorage.setItem(`${DISMISSED_REQUEST_PREFIX}${scopeKey}`, JSON.stringify(next));
  } catch {
    // ignore
  }
  return next;
}

function appendAlertHistory(entry: AlertLogEntry) {
  const existing = getAlertHistory();
  const next = [entry, ...existing].slice(0, 40);
  try {
    localStorage.setItem(ALERT_HISTORY_KEY, JSON.stringify(next));
  } catch {
    // ignore
  }
  window.dispatchEvent(new CustomEvent(ALERT_EVENT_NAME, { detail: entry }));
}

export function playAlertTone(
  severity: AlertSeverity = "info",
  profile?: AlertSoundProfile
): void {
  if (typeof window === "undefined") return;
  const chosenProfile = profile ?? getAlertAudioPrefs().soundProfile;
  if (chosenProfile === "silent") return;

  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    let notes: number[] = [659.25, 783.99];
    let oscType: OscillatorType = "sine";
    let step = 0.12;

    if (severity === "urgent" || chosenProfile === "urgent") {
      notes = [880, 659.25, 880, 659.25, 987.77];
      oscType = "triangle";
      step = 0.11;
    } else if (chosenProfile === "bell") {
      notes = severity === "warning" ? [698.46, 523.25, 698.46] : [783.99, 1046.5];
      oscType = "triangle";
      step = 0.14;
    } else if (severity === "success") {
      notes = [587.33, 880, 1046.5];
    } else if (severity === "warning") {
      notes = [523.25, 440, 523.25];
    }

    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = oscType;
      osc.frequency.setValueAtTime(freq, now + i * step);
      gain.gain.setValueAtTime(0.001, now + i * step);
      gain.gain.exponentialRampToValueAtTime(severity === "urgent" ? 0.16 : 0.11, now + i * step + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, now + i * step + 0.22);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + i * step);
      osc.stop(now + i * step + 0.24);
    });
    window.setTimeout(() => ctx.close().catch(() => {}), 1400);
  } catch {
    // Audio playback blocked before user gesture; fail silently
  }
}

export function getLocalizedReminderCopy(
  type: NotificationType,
  lang: LanguageCode
): { title: string; body: string; severity: AlertSeverity } {
  const map: Record<
    NotificationType,
    { bnTitle: string; bnBody: string; enTitle: string; enBody: string; severity: AlertSeverity }
  > = {
    SHOP_OPENING_REMINDER: {
      bnTitle: "দোকান খোলার সময় হয়েছে",
      bnBody: "দোকানে প্রবেশ করে Check In চাপুন যেন আজকের কর্মঘণ্টা সঠিকভাবে হিসাব হয়।",
      enTitle: "Time to Open Shop",
      enBody: "Tap Check In when you arrive so today's shop hours are tracked accurately.",
      severity: "info",
    },
    DAILY_TARGET_PROGRESS: {
      bnTitle: "দৈনিক কর্মঘণ্টা অগ্রগতি",
      bnBody: "আজকের কর্মঘণ্টার অগ্রগতি দেখে নিন এবং লক্ষ্য পূরণে এগিয়ে থাকুন।",
      enTitle: "Daily Target Check-In",
      enBody: "Review today's logged working hours and stay on track for your goal.",
      severity: "info",
    },
    CHECKOUT_REMINDER: {
      bnTitle: "দোকান বন্ধ / Check Out রিমাইন্ডার",
      bnBody: "দোকান বন্ধ করলে Check Out করতে ভুলবেন না।",
      enTitle: "Shop Closing Check-Out Reminder",
      enBody: "Remember to tap Check Out before leaving the shop.",
      severity: "warning",
    },
    GPS_ARRIVAL: {
      bnTitle: "দোকানের জিওফেন্সে প্রবেশ",
      bnBody: "আপনি দোকানের সীমানায় পৌঁছেছেন।",
      enTitle: "Arrived at Shop Geofence",
      enBody: "Your device entered the shop perimeter.",
      severity: "success",
    },
    GPS_DEPARTURE: {
      bnTitle: "দোকানের সীমানা থেকে প্রস্থান",
      bnBody: "আপনি দোকানের সীমানা অতিক্রম করেছেন।",
      enTitle: "Left Shop Geofence",
      enBody: "Your device moved outside the shop perimeter.",
      severity: "warning",
    },
    MISSING_SESSION_WARNING: {
      bnTitle: "আজকের কোনো সেশন রেকর্ড হয়নি",
      bnBody: "আজ এখনও Check In রেকর্ড দেখা যাচ্ছে না। প্রয়োজনে ম্যানুয়াল এন্ট্রি যোগ করুন।",
      enTitle: "No Shop Session Logged Today",
      enBody: "No active or completed session today. Add a manual entry if you opened the shop.",
      severity: "warning",
    },
    DAILY_SUMMARY: {
      bnTitle: "আজকের কাজের সারসংক্ষেপ প্রস্তুত",
      bnBody: "আজকের মোট উপস্থিতি, বাইরের সময় এবং উৎপাদনশীলতা স্কোর দেখে নিন।",
      enTitle: "Daily Summary Ready",
      enBody: "Check today's shop hours, outside breakdown, and productivity score.",
      severity: "info",
    },
    WEEKLY_REPORT: {
      bnTitle: "সাপ্তাহিক রিপোর্ট ও বিশ্লেষণ",
      bnBody: "গত ৭ দিনের কর্মঘণ্টা ও ঘণ্টাপ্রতি লাভের হিসাব বিশ্লেষণ ট্যাবে দেখুন।",
      enTitle: "Weekly Report & Analytics",
      enBody: "Review your past 7 days of working hours and hourly profit breakdown.",
      severity: "info",
    },
    GOAL_ACHIEVEMENT: {
      bnTitle: "অভিনন্দন! দৈনিক লক্ষ্য অর্জিত",
      bnBody: "আপনি আজকের নির্ধারিত ব্যবসায়িক কর্মঘণ্টা পূর্ণ করেছেন!",
      enTitle: "Congratulations! Daily Goal Achieved",
      enBody: "You completed today's target business working hours!",
      severity: "success",
    },
  };
  const item = map[type];
  return {
    title: lang === "bn" ? item.bnTitle : item.enTitle,
    body: lang === "bn" ? item.bnBody : item.enBody,
    severity: item.severity,
  };
}

interface NativeAndroidBridge {
  isNativeApp?: () => boolean;
  hasNativeBackgroundService?: () => boolean;
  hasNativeInsetsApplied?: () => boolean;
  hasNotificationPermission?: () => boolean;
  requestNotificationPermission?: () => void;
  hasBackgroundLocationPermission?: () => boolean;
  requestBackgroundLocationPermission?: () => void;
  isIgnoringBatteryOptimizations?: () => boolean;
  requestIgnoreBatteryOptimizations?: () => void;
  isLocationEnabled?: () => boolean;
  isNetworkAvailable?: () => boolean;
  isLastLocationMocked?: () => boolean;
  openLocationSettings?: () => void;
  openAppSettings?: () => void;
  showNotification?: (title: string, body: string, severity: string, isUrgent: boolean) => boolean;
  startDutyForegroundService?: (
    shopName: string,
    employeeName: string,
    checkInMs: number,
    shopLat: number,
    shopLng: number,
    radiusMeters: number
  ) => boolean;
  setAutoReentryWatch?: (enabled: boolean) => void;
  startGeofenceStandbyService?: (
    shopName: string,
    employeeName: string,
    shopLat: number,
    shopLng: number,
    radiusMeters: number
  ) => boolean;
  updateDutyForegroundStatus?: (statusText: string) => void;
  stopDutyForegroundService?: () => void;
  recordFaceVerified?: (timestampMs: number) => void;
  getLastFaceVerifiedMs?: () => number;
  consumePendingNativeEventsJson?: () => string;
}

export function notifyNativeFaceVerified(timestampMs = Date.now()): void {
  const bridge = getAndroidBridge();
  try {
    bridge?.recordFaceVerified?.(timestampMs);
  } catch {
    // ignore
  }
}

export interface NativeBackgroundGpsEvent {
  action: "AUTO_CHECKIN" | "AUTO_CHECKOUT";
  reason?: string;
  latitude: number;
  longitude: number;
  accuracy: number;
  distanceMeters: number;
  timestampMs: number;
}

function getAndroidBridge(): NativeAndroidBridge | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { AndroidBridge?: NativeAndroidBridge };
  return w.AndroidBridge ?? null;
}

export function hasNativeDutyService(): boolean {
  const bridge = getAndroidBridge();
  try {
    return Boolean(bridge?.hasNativeBackgroundService?.());
  } catch {
    return false;
  }
}

export function getNativeBackgroundStatus(): {
  hasService: boolean;
  hasBgLocation: boolean;
  batteryUnrestricted: boolean;
} {
  const bridge = getAndroidBridge();
  if (!bridge) {
    return { hasService: false, hasBgLocation: false, batteryUnrestricted: false };
  }
  try {
    return {
      hasService: Boolean(bridge.hasNativeBackgroundService?.()),
      hasBgLocation: Boolean(bridge.hasBackgroundLocationPermission?.()),
      batteryUnrestricted: Boolean(bridge.isIgnoringBatteryOptimizations?.()),
    };
  } catch {
    return { hasService: false, hasBgLocation: false, batteryUnrestricted: false };
  }
}

export function requestNativeBackgroundSetup(): void {
  const bridge = getAndroidBridge();
  if (!bridge) return;
  try {
    if (!bridge.hasBackgroundLocationPermission?.()) {
      bridge.requestBackgroundLocationPermission?.();
    }
    if (!bridge.isIgnoringBatteryOptimizations?.()) {
      bridge.requestIgnoreBatteryOptimizations?.();
    }
  } catch {
    // ignore
  }
}

export function syncDutyForegroundService(params: {
  active: boolean;
  standbyWatch?: boolean;
  shopName: string;
  employeeName: string;
  checkInMs?: number;
  shopLat?: number | null;
  shopLng?: number | null;
  radiusMeters?: number;
  statusText?: string;
}): void {
  const bridge = getAndroidBridge();
  if (!bridge) return;
  try {
    const lat = typeof params.shopLat === "number" ? params.shopLat : 0;
    const lng = typeof params.shopLng === "number" ? params.shopLng : 0;
    const radius = Math.max(5, Math.round(params.radiusMeters || 15));

    if (!params.active) {
      if (params.standbyWatch && lat !== 0 && lng !== 0 && typeof bridge.startGeofenceStandbyService === "function") {
        bridge.startGeofenceStandbyService(params.shopName, params.employeeName, lat, lng, radius);
      } else {
        bridge.stopDutyForegroundService?.();
      }
      return;
    }

    bridge.setAutoReentryWatch?.(Boolean(params.standbyWatch));

    if (typeof bridge.startDutyForegroundService === "function") {
      bridge.startDutyForegroundService(
        params.shopName,
        params.employeeName,
        params.checkInMs || Date.now(),
        lat,
        lng,
        radius
      );
      if (params.statusText && typeof bridge.updateDutyForegroundStatus === "function") {
        bridge.updateDutyForegroundStatus(params.statusText);
      }
    }
  } catch {
    // ignore
  }
}

export function consumeNativeBackgroundEvents(): NativeBackgroundGpsEvent[] {
  const bridge = getAndroidBridge();
  if (!bridge || typeof bridge.consumePendingNativeEventsJson !== "function") {
    return [];
  }
  try {
    const raw = bridge.consumePendingNativeEventsJson();
    if (!raw) return [];
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return [];
    return arr.filter(
      (ev) =>
        ev &&
        (ev.action === "AUTO_CHECKOUT" || ev.action === "AUTO_CHECKIN") &&
        typeof ev.latitude === "number" &&
        typeof ev.longitude === "number"
    );
  } catch {
    return [];
  }
}

export async function requestSystemNotificationPermission(): Promise<NotificationPermission | "unsupported"> {
  const bridge = getAndroidBridge();
  if (bridge) {
    try {
      bridge.requestNotificationPermission?.();
      if (bridge.hasNotificationPermission?.()) {
        return "granted";
      }
      return "default";
    } catch {
      // fall through
    }
  }
  if (typeof window === "undefined" || !("Notification" in window)) {
    return "unsupported";
  }
  try {
    return await Notification.requestPermission();
  } catch {
    return Notification.permission;
  }
}

export function getSystemNotificationPermission(): NotificationPermission | "unsupported" {
  const bridge = getAndroidBridge();
  if (bridge) {
    try {
      return bridge.hasNotificationPermission?.() ? "granted" : "default";
    } catch {
      return "granted";
    }
  }
  if (typeof window === "undefined" || !("Notification" in window)) {
    return "unsupported";
  }
  return Notification.permission;
}

export function vibrateDevice(pattern: number[]): void {
  try {
    if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
      navigator.vibrate(pattern);
    }
  } catch {
    // ignore
  }
}

function getVibrationPattern(severity: AlertSeverity): number[] {
  if (severity === "urgent") return [450, 140, 450, 140, 450, 140, 450];
  if (severity === "warning") return [280, 100, 280];
  return [150, 70, 150];
}

/**
 * Dispatches an OS / Chrome Top Notification Bar notification via ServiceWorkerRegistration.showNotification
 * (required on Chrome Android) or AndroidBridge (inside APK), plus in-app alert banner & optional sound/vibrate.
 */
export async function triggerSystemNotification(params: {
  title: string;
  body: string;
  type: NotificationType | "SYSTEM" | "CLOUD_ALERT";
  settings?: NotificationSetting[];
  tag?: string;
  severity?: AlertSeverity;
  requireInteraction?: boolean;
  force?: boolean;
  senderName?: string;
}): Promise<{ osShown: boolean; reason?: string }> {
  const {
    title,
    body,
    type,
    settings,
    tag,
    severity = "info",
    requireInteraction = false,
    force = false,
    senderName,
  } = params;

  if (!force && settings && type !== "SYSTEM" && type !== "CLOUD_ALERT") {
    const cfg = settings.find((s) => s.type === type);
    if (cfg && !cfg.enabled) {
      return { osShown: false, reason: "disabled_in_settings" };
    }
  }

  const entry: AlertLogEntry = {
    id: `alert_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    type,
    title,
    body,
    timestamp: Date.now(),
    read: false,
    severity,
    senderName,
  };
  appendAlertHistory(entry);

  const audioPrefs = getAlertAudioPrefs();
  const quietNow = isWithinQuietHours(audioPrefs);
  const bypassQuiet = severity === "urgent" || force;
  const vibPattern = getVibrationPattern(severity);

  const bridge = getAndroidBridge();
  if (bridge && typeof bridge.showNotification === "function") {
    try {
      const shown = bridge.showNotification(
        title,
        body,
        severity,
        Boolean(requireInteraction || severity === "urgent")
      );
      if (audioPrefs.soundEnabled && (!quietNow || bypassQuiet)) {
        playAlertTone(severity, audioPrefs.soundProfile);
      }
      if (audioPrefs.vibrationEnabled && (!quietNow || bypassQuiet)) {
        vibrateDevice(vibPattern);
      }
      if (shown) {
        return { osShown: true };
      }
    } catch {
      // fall through to Web Notification API
    }
  }

  if (audioPrefs.soundEnabled && (!quietNow || bypassQuiet)) {
    playAlertTone(severity, audioPrefs.soundProfile);
  }
  if (audioPrefs.vibrationEnabled && (!quietNow || bypassQuiet)) {
    vibrateDevice(vibPattern);
  }

  if (typeof window === "undefined" || !("Notification" in window)) {
    return { osShown: false, reason: "unsupported" };
  }

  if (Notification.permission !== "granted") {
    return { osShown: false, reason: Notification.permission };
  }

  const notifOptions: NotificationOptions & { vibrate?: number[]; renotify?: boolean } = {
    body,
    icon: "/pwa-192x192.png",
    badge: "/pwa-192x192.png",
    tag: tag || `stm-${type}`,
    renotify: true,
    requireInteraction: requireInteraction || severity === "urgent",
    vibrate: audioPrefs.vibrationEnabled && (!quietNow || bypassQuiet) ? vibPattern : undefined,
    data: { url: "/" },
  };

  if ("serviceWorker" in navigator) {
    try {
      const reg = await Promise.race([
        navigator.serviceWorker.ready,
        new Promise<null>((resolve) => window.setTimeout(() => resolve(null), 1200)),
      ]);
      if (reg && typeof reg.showNotification === "function") {
        await reg.showNotification(title, notifOptions);
        return { osShown: true };
      }
    } catch {
      // Fall through
    }
  }

  try {
    new Notification(title, {
      body,
      icon: "/pwa-192x192.png",
      tag: tag || `stm-${type}`,
    });
    return { osShown: true };
  } catch (err) {
    return {
      osShown: false,
      reason: err instanceof Error ? err.message : "notification_failed",
    };
  }
}
