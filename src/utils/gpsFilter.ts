/**
 * Indoor-resilient GPS smoothing & accuracy-aware geofence evaluation.
 * Filters single-fix indoor multipath jitter and prevents false check-outs.
 */

export type GpsSignalQuality = "GOOD" | "FAIR" | "POOR";

export interface GpsFixSample {
  latitude: number;
  longitude: number;
  accuracy: number;
  timestampMs: number;
}

export interface GeofenceEvaluation {
  signalQuality: GpsSignalQuality;
  /** True when the fix is accurate enough and within shop radius (+ modest indoor accuracy allowance). */
  insideForCheckIn: boolean;
  /** True only when the fix is accurate enough AND clearly outside even after subtracting GPS uncertainty. */
  outsideForCheckOut: boolean;
  /** Effective check-in radius in meters including indoor accuracy allowance. */
  checkInAllowedMeters: number;
  /** Minimum distance above which a high-confidence exit is counted. */
  checkOutThresholdMeters: number;
}

export const CHECKIN_MAX_ACCURACY_M = 65;
export const PASSIVE_CHECKOUT_MAX_ACCURACY_M = 60;
export const CONSECUTIVE_OUTSIDE_REQUIRED = 2;
export const OUTSIDE_CONFIRM_WINDOW_MS = 18_000;

export function classifyGpsSignal(accuracyMeters: number): GpsSignalQuality {
  if (!Number.isFinite(accuracyMeters) || accuracyMeters <= 0) return "POOR";
  if (accuracyMeters <= 20) return "GOOD";
  if (accuracyMeters <= 50) return "FAIR";
  return "POOR";
}

/**
 * Computes indoor accuracy allowance for check-in without letting bad >65m tower fixes
 * falsely check in from far away.
 */
export function getCheckInToleranceMeters(accuracyMeters: number): number {
  if (!Number.isFinite(accuracyMeters) || accuracyMeters <= 0) return 0;
  return Math.min(20, Math.round(accuracyMeters * 0.4));
}

export function evaluateShopGeofence(
  distanceMeters: number,
  accuracyMeters: number,
  shopRadiusMeters: number
): GeofenceEvaluation {
  const effRadius = Math.max(5, shopRadiusMeters || 15);
  const acc = Number.isFinite(accuracyMeters) && accuracyMeters > 0 ? accuracyMeters : 999;
  const exitBuf = Math.min(12, Math.max(5, Math.round(effRadius * 0.45)));
  const checkInAllowance = acc <= CHECKIN_MAX_ACCURACY_M ? getCheckInToleranceMeters(acc) : 0;
  const checkInAllowedMeters = effRadius + checkInAllowance;
  // Balanced uncertainty margin so budget Android phones (25-45m acc) reliably auto check-out when leaving
  const exitUncertaintyMargin = Math.min(18, Math.round(acc * 0.4));
  const checkOutThresholdMeters = effRadius + exitBuf;

  return {
    signalQuality: classifyGpsSignal(acc),
    insideForCheckIn: acc <= CHECKIN_MAX_ACCURACY_M && distanceMeters <= checkInAllowedMeters,
    outsideForCheckOut:
      acc <= PASSIVE_CHECKOUT_MAX_ACCURACY_M &&
      distanceMeters - exitUncertaintyMargin > checkOutThresholdMeters,
    checkInAllowedMeters,
    checkOutThresholdMeters,
  };
}

/**
 * Maintains a rolling buffer of recent valid GPS fixes and returns an
 * inverse-variance weighted average (weight = 1 / accuracy^2) to smooth indoor drift.
 */
export class GpsSmoother {
  private samples: GpsFixSample[] = [];
  private readonly maxSamples: number;
  private readonly maxAgeMs: number;

  constructor(maxSamples = 4, maxAgeMs = 45_000) {
    this.maxSamples = maxSamples;
    this.maxAgeMs = maxAgeMs;
  }

  reset(): void {
    this.samples = [];
  }

  addSample(sample: GpsFixSample): GpsFixSample {
    const now = sample.timestampMs || Date.now();
    // Prune stale fixes so moving workers aren't pulled back to old locations
    this.samples = this.samples.filter((s) => now - s.timestampMs <= this.maxAgeMs);

    // Ignore absurdly weak fixes when we already have better recent samples
    if (sample.accuracy > 100 && this.samples.some((s) => s.accuracy <= 60)) {
      return this.getSmoothed() ?? sample;
    }

    this.samples.push({
      latitude: sample.latitude,
      longitude: sample.longitude,
      accuracy: Math.max(3, Math.round(sample.accuracy)),
      timestampMs: now,
    });

    if (this.samples.length > this.maxSamples) {
      this.samples = this.samples.slice(-this.maxSamples);
    }

    return this.getSmoothed() ?? sample;
  }

  getSmoothed(): GpsFixSample | null {
    if (this.samples.length === 0) return null;
    if (this.samples.length === 1) return { ...this.samples[0] };

    let weightSum = 0;
    let latSum = 0;
    let lngSum = 0;
    let bestAcc = Infinity;
    let latestTs = 0;

    for (const s of this.samples) {
      const clampedAcc = Math.max(4, s.accuracy);
      // Stronger recency boost so leaving/entering the shop updates promptly while stationary jitter averages out
      const ageSec = Math.max(0, (Date.now() - s.timestampMs) / 1000);
      const recency = 1 / (1 + ageSec / 25);
      const w = recency / (clampedAcc * clampedAcc);
      weightSum += w;
      latSum += s.latitude * w;
      lngSum += s.longitude * w;
      if (s.accuracy < bestAcc) bestAcc = s.accuracy;
      if (s.timestampMs > latestTs) latestTs = s.timestampMs;
    }

    if (weightSum <= 0) return { ...this.samples[this.samples.length - 1] };

    // Conservative combined accuracy: slightly better than worst, never below best sample
    const avgAcc =
      this.samples.reduce((sum, s) => sum + s.accuracy, 0) / this.samples.length;
    const smoothedAcc = Math.round(Math.max(bestAcc, Math.min(avgAcc, bestAcc * 1.15)));

    return {
      latitude: latSum / weightSum,
      longitude: lngSum / weightSum,
      accuracy: smoothedAcc,
      timestampMs: latestTs,
    };
  }
}

/**
 * Tracks consecutive outside-shop confirmations so a single noisy indoor GPS jump
 * cannot falsely trigger AUTO_CHECKOUT, while clear departures confirm promptly.
 */
export class ExitConfirmationTracker {
  private count = 0;
  private firstOutsideAtMs: number | null = null;

  reset(): void {
    this.count = 0;
    this.firstOutsideAtMs = null;
  }

  recordInside(): void {
    this.reset();
  }

  recordOutside(
    nowMs = Date.now(),
    isClearlyFar = false
  ): {
    confirmed: boolean;
    count: number;
    elapsedMs: number;
  } {
    if (this.firstOutsideAtMs === null) {
      this.firstOutsideAtMs = nowMs;
      this.count = 1;
    } else if (nowMs - this.firstOutsideAtMs > 5 * 60_000) {
      // Too far apart — start a fresh confirmation window
      this.firstOutsideAtMs = nowMs;
      this.count = 1;
    } else {
      this.count += 1;
    }
    const elapsedMs = Math.max(0, nowMs - this.firstOutsideAtMs);
    const confirmed =
      (isClearlyFar && this.count >= 2) ||
      (this.count >= CONSECUTIVE_OUTSIDE_REQUIRED &&
        elapsedMs >= OUTSIDE_CONFIRM_WINDOW_MS);
    return { confirmed, count: this.count, elapsedMs };
  }
}
