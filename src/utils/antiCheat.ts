import { TeamAttendanceLog } from "../types/team";

export type IntegrityFlag =
  | "GPS_DISABLED"
  | "MOCK_GPS"
  | "TIME_TAMPER"
  | "GPS_TELEPORT"
  | "SIGNAL_LOST"
  | "OUT_OF_ZONE"
  | "INACTIVITY_TIMEOUT";

export interface GpsValidationResult {
  valid: boolean;
  reason?: IntegrityFlag;
  message?: string;
  speedMetersPerSec?: number;
}

export interface ClockCheckResult {
  tampered: boolean;
  reason?: string;
  skewMs?: number;
  jumpType?: "BACKWARD" | "SERVER_SKEW";
}

const STORAGE_LAST_WALL_KEY = "stm_ac_last_wall_ms";
const STORAGE_LAST_GPS_SAMPLE_KEY = "stm_ac_last_gps_sample";
const STORAGE_SERVER_SKEW_KEY = "stm_ac_server_skew_ms";

let monoAnchorWallMs = Date.now();
let monoAnchorPerfMs = typeof performance !== "undefined" ? performance.now() : 0;

function getNativeBridge(): Record<string, unknown> | undefined {
  if (typeof window === "undefined") return undefined;
  return (window as unknown as { AndroidBridge?: Record<string, unknown> }).AndroidBridge;
}

export function isNativeLocationMocked(): boolean {
  try {
    const bridge = getNativeBridge();
    if (bridge && typeof bridge.isLastLocationMocked === "function") {
      return Boolean((bridge.isLastLocationMocked as () => boolean)());
    }
  } catch {
    // Ignore native bridge errors
  }
  return false;
}

export function isNativeLocationEnabled(): boolean | null {
  try {
    const bridge = getNativeBridge();
    if (bridge && typeof bridge.isLocationEnabled === "function") {
      return Boolean((bridge.isLocationEnabled as () => boolean)());
    }
  } catch {
    // Ignore native bridge errors
  }
  return null;
}

export function isNativeNetworkAvailable(): boolean | null {
  try {
    const bridge = getNativeBridge();
    if (bridge && typeof bridge.isNetworkAvailable === "function") {
      return Boolean((bridge.isNetworkAvailable as () => boolean)());
    }
  } catch {
    // Ignore native bridge errors
  }
  return null;
}

export function isStandaloneLoopbackApp(): boolean {
  if (typeof window === "undefined") return false;
  return (
    window.location.hostname === "127.0.0.1" &&
    (window.location.port === "18432" || window.location.protocol === "http:") &&
    Boolean(getNativeBridge())
  );
}

/**
 * Haversine distance in meters between two WGS84 coordinates.
 */
export function haversineDistanceMeters(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

interface StoredGpsSample {
  latitude: number;
  longitude: number;
  accuracy: number;
  timestampMs: number;
}

export function resetAntiCheatGpsBaseline(): void {
  try {
    localStorage.removeItem(STORAGE_LAST_GPS_SAMPLE_KEY);
  } catch {
    // Ignore storage errors
  }
}

/**
 * Validates raw GPS fix against fake/mock providers, invalid ranges, and teleportation jumps.
 */
export function validateGpsSample(
  latitude: number,
  longitude: number,
  accuracy: number,
  sampleTimestampMs = Date.now(),
  speedMps?: number | null
): GpsValidationResult {
  if (isNativeLocationMocked()) {
    return {
      valid: false,
      reason: "MOCK_GPS",
      message: "ফেক / মক GPS অ্যাপ শনাক্ত হয়েছে (Mock Location Detected)।",
    };
  }

  if (
    !Number.isFinite(latitude) ||
    !Number.isFinite(longitude) ||
    latitude < -90 ||
    latitude > 90 ||
    longitude < -180 ||
    longitude > 180
  ) {
    return {
      valid: false,
      reason: "MOCK_GPS",
      message: "অবৈধ GPS স্থানাঙ্ক পাওয়া গেছে।",
    };
  }

  if (Math.abs(latitude) < 0.0001 && Math.abs(longitude) < 0.0001) {
    return {
      valid: false,
      reason: "MOCK_GPS",
      message: "নাল (0,0) GPS স্থানাঙ্ক গ্রহণযোগ্য নয়।",
    };
  }

  if (!Number.isFinite(accuracy) || accuracy <= 0 || accuracy > 2500) {
    return {
      valid: false,
      reason: "SIGNAL_LOST",
      message: `দুর্বল বা অবৈধ GPS নির্ভুলতা (${Math.round(accuracy || 0)}m)।`,
    };
  }

  // Reject stale/cached GPS fixes older than 3 minutes (replay defense)
  if (sampleTimestampMs > 1_600_000_000_000) {
    const ageMs = Date.now() - sampleTimestampMs;
    if (ageMs > 180_000 && ageMs < 86_400_000) {
      return {
        valid: false,
        reason: "SIGNAL_LOST",
        message: "পুরনো বা ক্যাশ করা GPS লোকেশন গ্রহণযোগ্য নয়। লাইভ GPS রিফ্রেশ করুন।",
      };
    }
  }

  // Some mock GPS apps hardcode exact integer or suspiciously high speed jumps
  if (typeof speedMps === "number" && Number.isFinite(speedMps) && speedMps > 65) {
    return {
      valid: false,
      reason: "GPS_TELEPORT",
      speedMetersPerSec: speedMps,
      message: "অস্বাভাবিক দ্রুত গতির GPS পরিবর্তন শনাক্ত হয়েছে।",
    };
  }

  try {
    const rawPrev = localStorage.getItem(STORAGE_LAST_GPS_SAMPLE_KEY);
    if (rawPrev) {
      const prev = JSON.parse(rawPrev) as StoredGpsSample;
      const dtSec = (sampleTimestampMs - prev.timestampMs) / 1000;
      if (
        dtSec > 0 &&
        dtSec <= 900 &&
        prev.accuracy <= 50 &&
        accuracy <= 50
      ) {
        const distMeters = haversineDistanceMeters(
          prev.latitude,
          prev.longitude,
          latitude,
          longitude
        );
        const effectiveDt = Math.max(dtSec, 2);
        const impliedSpeed = distMeters / effectiveDt;
        // Teleport threshold: >350m jump AND >160 km/h (44.4 m/s) between accurate fixes
        if (distMeters > 350 && impliedSpeed > 44.4) {
          return {
            valid: false,
            reason: "GPS_TELEPORT",
            speedMetersPerSec: impliedSpeed,
            message: `অস্বাভাবিক GPS টেলিপোর্ট শনাক্ত হয়েছে (${Math.round(distMeters)}m / ${Math.round(dtSec)}s)।`,
          };
        }
      }
    }

    const nextSample: StoredGpsSample = {
      latitude,
      longitude,
      accuracy,
      timestampMs: sampleTimestampMs,
    };
    localStorage.setItem(STORAGE_LAST_GPS_SAMPLE_KEY, JSON.stringify(nextSample));
  } catch {
    // Ignore storage issues
  }

  return { valid: true };
}

/**
 * Checks for device system clock tampering (backward clock jumps or major server clock skew).
 * Carefully avoids false positives during Android Doze sleep forward jumps.
 */
export function checkClockIntegrity(
  activeCheckInMs?: number,
  serverNowMs?: number
): ClockCheckResult {
  const nowWall = Date.now();
  const nowPerf = typeof performance !== "undefined" ? performance.now() : 0;

  try {
    const lastWallRaw = localStorage.getItem(STORAGE_LAST_WALL_KEY);
    const lastWall = lastWallRaw ? Number(lastWallRaw) : 0;

    // 1) Active check-in is in the future vs phone clock (> 30s tolerance)
    if (activeCheckInMs && nowWall < activeCheckInMs - 30_000) {
      return {
        tampered: true,
        jumpType: "BACKWARD",
        skewMs: nowWall - activeCheckInMs,
        reason: "ফোনের ঘড়ি চেক-ইন সময়ের চেয়ে পিছনে নেওয়া হয়েছে।",
      };
    }

    // 2) Phone clock jumped backward by > 90s relative to stored monotonic wall timestamp
    if (lastWall > 0 && nowWall < lastWall - 90_000) {
      return {
        tampered: true,
        jumpType: "BACKWARD",
        skewMs: nowWall - lastWall,
        reason: "ফোনের সিস্টেম ঘড়ি পিছনে ঘোরানো হয়েছে (Backward Clock Tamper)।",
      };
    }

    // 3) In-session backward check relative to performance.now() anchor
    const perfDelta = nowPerf - monoAnchorPerfMs;
    const wallDelta = nowWall - monoAnchorWallMs;
    if (perfDelta >= 0 && wallDelta < perfDelta - 90_000) {
      return {
        tampered: true,
        jumpType: "BACKWARD",
        skewMs: wallDelta - perfDelta,
        reason: "অ্যাপ চলাকালীন ঘড়ির সময় কমানো হয়েছে।",
      };
    }

    // 4) Optional server clock skew verification when server time was fetched
    if (typeof serverNowMs === "number" && Number.isFinite(serverNowMs)) {
      const skew = nowWall - serverNowMs;
      localStorage.setItem(STORAGE_SERVER_SKEW_KEY, String(skew));
      if (Math.abs(skew) > 180_000) {
        return {
          tampered: true,
          jumpType: "SERVER_SKEW",
          skewMs: skew,
          reason: "ফোনের ঘড়ির সাথে সার্ভারের সময়ের ৩ মিনিটের বেশি অমিল শনাক্ত হয়েছে।",
        };
      }
    }

    if (nowWall > lastWall) {
      localStorage.setItem(STORAGE_LAST_WALL_KEY, String(nowWall));
    }
    if (nowWall > monoAnchorWallMs) {
      monoAnchorWallMs = nowWall;
      monoAnchorPerfMs = nowPerf;
    }
  } catch {
    // Ignore storage issues
  }

  return { tampered: false };
}

export async function verifyServerClockSkew(
  activeCheckInMs?: number
): Promise<ClockCheckResult> {
  if (isStandaloneLoopbackApp() || typeof navigator !== "undefined" && !navigator.onLine) {
    return checkClockIntegrity(activeCheckInMs);
  }
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 3500);
    const res = await fetch("/api/v2/time", {
      method: "GET",
      cache: "no-store",
      signal: controller.signal,
    });
    clearTimeout(timeout);
    if (res.ok) {
      const data = (await res.json()) as { serverNowMs?: number };
      if (typeof data.serverNowMs === "number") {
        return checkClockIntegrity(activeCheckInMs, data.serverNowMs);
      }
    }
  } catch {
    // Fallback to local monotonic checks
  }
  return checkClockIntegrity(activeCheckInMs);
}

const VALID_FLAGS: IntegrityFlag[] = [
  "GPS_DISABLED",
  "MOCK_GPS",
  "TIME_TAMPER",
  "GPS_TELEPORT",
  "SIGNAL_LOST",
  "OUT_OF_ZONE",
  "INACTIVITY_TIMEOUT",
];

export function appendIntegrityFlagToNotes(
  notes: string | undefined,
  flag: IntegrityFlag
): string {
  const token = `[FLAG:${flag}]`;
  const clean = (notes || "").trim();
  if (clean.includes(token)) return clean;
  const combined = clean ? `${clean} ${token}` : token;
  return combined.slice(0, 480);
}

export function extractIntegrityFlagsFromNotes(
  notes?: string,
  existingFlags?: string[]
): IntegrityFlag[] {
  const set = new Set<IntegrityFlag>();
  if (Array.isArray(existingFlags)) {
    for (const f of existingFlags) {
      if (VALID_FLAGS.includes(f as IntegrityFlag)) {
        set.add(f as IntegrityFlag);
      }
    }
  }
  if (notes) {
    for (const flag of VALID_FLAGS) {
      if (notes.includes(`[FLAG:${flag}]`)) {
        set.add(flag);
      }
    }
  }
  return Array.from(set);
}

export function getLogIntegrityFlags(log: Pick<TeamAttendanceLog, "notes" | "integrityFlags">): IntegrityFlag[] {
  return extractIntegrityFlagsFromNotes(log.notes, log.integrityFlags);
}

export function formatIntegrityFlagLabel(flag: string, lang: "en" | "bn" = "bn"): string {
  const bn: Record<string, string> = {
    GPS_DISABLED: "GPS বন্ধ ছিল",
    MOCK_GPS: "ফেক/মক GPS",
    TIME_TAMPER: "ঘড়ি পরিবর্তন",
    GPS_TELEPORT: "GPS টেলিপোর্ট",
    SIGNAL_LOST: "সিগন্যাল বিচ্ছিন্ন",
    OUT_OF_ZONE: "জোনের বাইরে",
    INACTIVITY_TIMEOUT: "৩ ঘণ্টা নিষ্ক্রিয়",
  };
  const en: Record<string, string> = {
    GPS_DISABLED: "GPS Turned Off",
    MOCK_GPS: "Fake/Mock GPS",
    TIME_TAMPER: "Clock Tamper",
    GPS_TELEPORT: "GPS Teleport",
    SIGNAL_LOST: "Signal Lost",
    OUT_OF_ZONE: "Out of Zone",
    INACTIVITY_TIMEOUT: "3h Inactivity",
  };
  return (lang === "bn" ? bn[flag] : en[flag]) || flag;
}
