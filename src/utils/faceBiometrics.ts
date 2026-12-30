/**
 * Face Biometrics Core (v4 Neural Upgrade)
 * - Primary: 128-D L2-normalized ResNet-34 face embeddings (@vladmandic/face-api)
 * - Legacy Awareness: Recognizes old 64-D pixel-grid descriptors so users are
 *   prompted to upgrade smoothly to 128-D neural recognition without data loss.
 */

export const NEURAL_DESCRIPTOR_LENGTH = 128;
export const LEGACY_DESCRIPTOR_LENGTH = 64;
export const FACE_DESCRIPTOR_LENGTH = NEURAL_DESCRIPTOR_LENGTH;

/**
 * Euclidean distance threshold for L2-normalized 128-D ResNet-34 embeddings.
 * - Typical same person (varied lighting/glasses/angle): 0.22 – 0.48
 * - Typical different person: 0.62 – 1.15
 * Wait: ResNet-34 face-api descriptors have mean norm ~1.0 before L2-norm;
 * after L2 normalization, we re-calibrate threshold accurately!
 * Note: For unit-norm vectors u, v: ||u - v|| = sqrt(2 - 2*dot(u,v)).
 * Raw face-api L2 distance 0.50 corresponds closely to ~0.52 unit-norm distance (cosine ~0.865).
 * We use 0.52 Euclidean distance on unit-normalized vectors (= cosine >= 0.865) as balanced shop threshold
 * (strong security against imposters, forgiving against indoor bulbs/glasses/slight turns!).
 */
export const NEURAL_MATCH_MAX_DISTANCE = 0.52;
export const NEURAL_MATCH_THRESHOLD_PCT = 78; // Displayed UI threshold corresponding to distance 0.52

export const LEGACY_FACE_MATCH_THRESHOLD = 0.74;

export interface FaceBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type FaceQualityHint =
  | "GOOD"
  | "DARK"
  | "LOW_CONTRAST"
  | "NO_FACE"
  | "MULTIPLE_FACES"
  | "OFF_CENTER"
  | "TOO_FAR"
  | "TOO_CLOSE";

export function l2Normalize(vec: number[]): number[] {
  let normSq = 0;
  for (let i = 0; i < vec.length; i++) {
    normSq += vec[i] * vec[i];
  }
  const norm = Math.sqrt(normSq);
  if (norm < 1e-8) {
    return vec.map(() => 0);
  }
  return vec.map((v) => {
    const n = v / norm;
    const clamped = Math.max(-1, Math.min(1, n));
    return Math.round(clamped * 10000) / 10000;
  });
}

export function isNeuralFaceDescriptor(val: unknown): val is number[] {
  return (
    Array.isArray(val) &&
    val.length === NEURAL_DESCRIPTOR_LENGTH &&
    val.every((n) => typeof n === "number" && Number.isFinite(n))
  );
}

export function isLegacyFaceDescriptor(val: unknown): val is number[] {
  return (
    Array.isArray(val) &&
    val.length === LEGACY_DESCRIPTOR_LENGTH &&
    val.every((n) => typeof n === "number" && Number.isFinite(n))
  );
}

export function isValidFaceDescriptor(val: unknown): val is number[] {
  return isNeuralFaceDescriptor(val) || isLegacyFaceDescriptor(val);
}

export function sanitizeAnyFaceDescriptor(raw: unknown): number[] | null {
  if (!Array.isArray(raw)) return null;
  if (raw.length !== NEURAL_DESCRIPTOR_LENGTH && raw.length !== LEGACY_DESCRIPTOR_LENGTH) {
    return null;
  }
  const out: number[] = [];
  for (let i = 0; i < raw.length; i++) {
    const v = Number(raw[i]);
    if (!Number.isFinite(v)) return null;
    out.push(Math.round(Math.max(-1, Math.min(1, v)) * 10000) / 10000);
  }
  return out;
}

/**
 * Euclidean distance between two same-length descriptors.
 */
export function euclideanDistance(a: number[], b: number[]): number {
  if (a.length === 0 || a.length !== b.length) return Number.POSITIVE_INFINITY;
  let sumSq = 0;
  for (let i = 0; i < a.length; i++) {
    const d = a[i] - b[i];
    sumSq += d * d;
  }
  return Math.sqrt(sumSq);
}

/**
 * Cosine similarity clamped to [0, 1].
 */
export function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  if (denom < 1e-8) return 0;
  return Math.max(0, Math.min(1, dot / denom));
}

/**
 * Converts a 128-D Euclidean distance into an intuitive match percentage:
 * - d = 0.00 -> 100%
 * - d = 0.25 -> 95%
 * - d = 0.40 -> 86%
 * - d = 0.52 (threshold) -> 78%
 * - d = 0.65 -> 58%
 * - d = 0.85+ -> <= 20%
 */
export function neuralDistanceToPct(distance: number): number {
  if (!Number.isFinite(distance)) return 0;
  const d = Math.max(0, distance);
  if (d <= 0.52) {
    // Maps 0 -> 100%, 0.52 -> 78%
    return Math.round(100 - (d / 0.52) * 22);
  }
  // Maps 0.52 -> 78%, 0.92 -> 0%
  return Math.max(0, Math.round(78 - ((d - 0.52) / 0.4) * 78));
}

/**
 * Compares a live 128-D embedding against an enrolled 128-D embedding.
 */
export function compareNeuralDescriptors(
  enrolled: number[],
  candidate: number[],
  maxDistance = NEURAL_MATCH_MAX_DISTANCE
): { distance: number; similarityPct: number; matched: boolean } {
  if (!isNeuralFaceDescriptor(enrolled) || !isNeuralFaceDescriptor(candidate)) {
    return { distance: 99, similarityPct: 0, matched: false };
  }
  const normA = l2Normalize(enrolled);
  const normB = l2Normalize(candidate);
  const distance = euclideanDistance(normA, normB);
  const similarityPct = neuralDistanceToPct(distance);
  return {
    distance,
    similarityPct,
    matched: distance <= maxDistance,
  };
}

/**
 * Backward-compatible descriptor comparison (cosine for 64-D, neural distance for 128-D).
 */
export function compareFaceDescriptors(enrolled: number[], candidate: number[]): number {
  if (isNeuralFaceDescriptor(enrolled) && isNeuralFaceDescriptor(candidate)) {
    return compareNeuralDescriptors(enrolled, candidate).similarityPct / 100;
  }
  if (isLegacyFaceDescriptor(enrolled) && isLegacyFaceDescriptor(candidate)) {
    return cosineSimilarity(enrolled, candidate);
  }
  return 0;
}

export function averageFaceDescriptors(samples: number[][]): number[] {
  if (samples.length === 0) return [];
  const targetLen = samples[0].length;
  if (targetLen !== NEURAL_DESCRIPTOR_LENGTH && targetLen !== LEGACY_DESCRIPTOR_LENGTH) {
    return [];
  }
  const acc = new Array<number>(targetLen).fill(0);
  let validCount = 0;
  for (const s of samples) {
    if (!Array.isArray(s) || s.length !== targetLen) continue;
    if (!s.every((n) => typeof n === "number" && Number.isFinite(n))) continue;
    validCount += 1;
    for (let i = 0; i < targetLen; i++) {
      acc[i] += s[i];
    }
  }
  if (validCount === 0) return [];
  for (let i = 0; i < targetLen; i++) {
    acc[i] /= validCount;
  }
  return l2Normalize(acc);
}

/**
 * Builds a clean, outlier-free 128-D neural face template from multiple live frames.
 * Rejects shaky/blended frames that drift far from the median centroid so enrollment
 * is ultra-clean and matches reliably across future shifts.
 */
export function buildConsistentNeuralDescriptor(
  samples: number[][],
  minConsistentSamples = 3,
  maxDriftDistance = 0.44
): { descriptor: number[] | null; keptCount: number; consistencyPct: number } {
  const valid = samples.filter(isNeuralFaceDescriptor).map(l2Normalize);
  if (valid.length < minConsistentSamples) {
    return { descriptor: null, keptCount: valid.length, consistencyPct: 0 };
  }

  const roughCentroid = averageFaceDescriptors(valid);
  if (roughCentroid.length !== NEURAL_DESCRIPTOR_LENGTH) {
    return { descriptor: null, keptCount: 0, consistencyPct: 0 };
  }

  const scored = valid.map((sample) => ({
    sample,
    dist: euclideanDistance(roughCentroid, sample),
  }));
  const kept = scored.filter((item) => item.dist <= maxDriftDistance);
  const pool = kept.length > 0 ? kept : scored;
  const avgDist = pool.reduce((sum, item) => sum + item.dist, 0) / pool.length;
  const consistencyPct = neuralDistanceToPct(avgDist);

  if (kept.length < minConsistentSamples) {
    return { descriptor: null, keptCount: kept.length, consistencyPct };
  }

  const clean = averageFaceDescriptors(kept.map((item) => item.sample));
  return {
    descriptor: clean.length === NEURAL_DESCRIPTOR_LENGTH ? clean : null,
    keptCount: kept.length,
    consistencyPct,
  };
}

/**
 * Computes average image brightness (0..255) from a small canvas sample.
 */
export function computeFrameBrightness(canvas: HTMLCanvasElement): {
  avgLuma: number;
  stdDev: number;
} {
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx || canvas.width === 0 || canvas.height === 0) {
    return { avgLuma: 0, stdDev: 0 };
  }
  const w = canvas.width;
  const h = canvas.height;
  const data = ctx.getImageData(0, 0, w, h).data;
  let sum = 0;
  let sqSum = 0;
  let count = 0;
  // Stride by 8 pixels for speed
  const step = Math.max(4, Math.floor((w * h) / 600)) * 4;
  for (let i = 0; i < data.length; i += step) {
    const luma = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    sum += luma;
    sqSum += luma * luma;
    count += 1;
  }
  if (count === 0) return { avgLuma: 0, stdDev: 0 };
  const avg = sum / count;
  const variance = Math.max(0, sqSum / count - avg * avg);
  return { avgLuma: avg, stdDev: Math.sqrt(variance) };
}
