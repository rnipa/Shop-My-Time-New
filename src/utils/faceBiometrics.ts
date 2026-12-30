export const FACE_DESCRIPTOR_LENGTH = 64;
// Calibrated for illumination-flattened, oval-masked structural descriptors
export const FACE_MATCH_THRESHOLD = 0.74;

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
  | "OFF_CENTER"
  | "TOO_FAR"
  | "TOO_CLOSE";

export interface LiveFaceFrameAnalysis {
  avgLuma: number;
  stdDev: number;
  avgMotion: number;
  faceDetected: boolean;
  centerSkinRatio: number;
  qualityHint: FaceQualityHint;
  faceBox: FaceBox | null;
  descriptor: number[] | null;
  /** Center + micro-shifted descriptors for pose/centering-tolerant matching */
  candidateDescriptors: number[][];
  frameCopy: Uint8ClampedArray;
}

function l2Normalize(vec: number[]): number[] {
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

export function isValidFaceDescriptor(val: unknown): val is number[] {
  return (
    Array.isArray(val) &&
    val.length === FACE_DESCRIPTOR_LENGTH &&
    val.every((n) => typeof n === "number" && Number.isFinite(n))
  );
}

export function averageFaceDescriptors(samples: number[][]): number[] {
  if (samples.length === 0) return [];
  const acc = new Array<number>(FACE_DESCRIPTOR_LENGTH).fill(0);
  let validCount = 0;
  for (const s of samples) {
    if (!isValidFaceDescriptor(s)) continue;
    validCount += 1;
    for (let i = 0; i < FACE_DESCRIPTOR_LENGTH; i++) {
      acc[i] += s[i];
    }
  }
  if (validCount === 0) return [];
  for (let i = 0; i < FACE_DESCRIPTOR_LENGTH; i++) {
    acc[i] /= validCount;
  }
  return l2Normalize(acc);
}

export function compareFaceDescriptors(enrolled: number[], candidate: number[]): number {
  if (!isValidFaceDescriptor(enrolled) || !isValidFaceDescriptor(candidate)) {
    return 0;
  }
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < FACE_DESCRIPTOR_LENGTH; i++) {
    dot += enrolled[i] * candidate[i];
    normA += enrolled[i] * enrolled[i];
    normB += candidate[i] * candidate[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  if (denom < 1e-8) return 0;
  const cos = dot / denom;
  return Math.max(0, Math.min(1, cos));
}

/**
 * Compares an enrolled template against multiple micro-shifted live candidates
 * and returns the best match score.
 */
export function compareBestCandidate(
  enrolled: number[],
  candidates: number[][]
): number {
  let best = 0;
  for (const cand of candidates) {
    const score = compareFaceDescriptors(enrolled, cand);
    if (score > best) best = score;
  }
  return best;
}

/**
 * Filters noisy/shaky enrollment frames by keeping samples consistent with
 * the initial centroid. Returns the clean averaged descriptor if enough consistent
 * samples remain.
 */
export function buildConsistentEnrollmentDescriptor(
  samples: number[][],
  minConsistentSamples = 4,
  minConsistency = 0.72
): { descriptor: number[] | null; keptCount: number; consistency: number } {
  const valid = samples.filter(isValidFaceDescriptor);
  if (valid.length < minConsistentSamples) {
    return { descriptor: null, keptCount: valid.length, consistency: 0 };
  }

  const roughCentroid = averageFaceDescriptors(valid);
  if (roughCentroid.length !== FACE_DESCRIPTOR_LENGTH) {
    return { descriptor: null, keptCount: 0, consistency: 0 };
  }

  const scored = valid.map((s) => ({
    sample: s,
    sim: compareFaceDescriptors(roughCentroid, s),
  }));
  const kept = scored.filter((item) => item.sim >= minConsistency);
  const avgSim =
    kept.length > 0
      ? kept.reduce((sum, item) => sum + item.sim, 0) / kept.length
      : scored.reduce((sum, item) => sum + item.sim, 0) / scored.length;

  if (kept.length < minConsistentSamples) {
    return { descriptor: null, keptCount: kept.length, consistency: avgSim };
  }

  const clean = averageFaceDescriptors(kept.map((item) => item.sample));
  return {
    descriptor: clean.length === FACE_DESCRIPTOR_LENGTH ? clean : null,
    keptCount: kept.length,
    consistency: avgSim,
  };
}

function isSkinPixel(r: number, g: number, b: number, luma: number): boolean {
  // Balanced YCbCr skin detector that rejects dark shadows and blown-out white walls
  if (luma < 32 || luma > 242) return false;
  const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
  const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
  return cr >= 131 && cr <= 176 && cb >= 76 && cb <= 130;
}

function weightedPercentile(
  items: Array<{ v: number; w: number }>,
  p: number
): number {
  if (items.length === 0) return 0;
  items.sort((a, b) => a.v - b.v);
  let totalW = 0;
  for (const it of items) totalW += it.w;
  if (totalW <= 0) return items[Math.floor(items.length * p)].v;
  const target = totalW * p;
  let running = 0;
  for (const it of items) {
    running += it.w;
    if (running >= target) return it.v;
  }
  return items[items.length - 1].v;
}

/**
 * Pure oval-masked, illumination-flattened 64-float inner-face descriptor.
 * - Zero background corners (elliptical mask removes walls/shelves/hair edges)
 * - 2D lighting plane removal (invariant to side windows, tube lights, evening bulbs)
 * - ZERO raw RGB skin chromaticity (prevents color-temperature mismatch across shifts)
 */
export function extractDescriptorFromBox(
  frame: Uint8ClampedArray,
  frameW: number,
  frameH: number,
  box: FaceBox
): number[] | null {
  // Strictly inset to the inner facial oval (brows, eyes, nose bridge, cheeks, mouth)
  const roiX = Math.max(0, Math.floor(box.x + box.width * 0.12));
  const roiY = Math.max(0, Math.floor(box.y + box.height * 0.1));
  const roiW = Math.max(16, Math.min(frameW - roiX, Math.floor(box.width * 0.76)));
  const roiH = Math.max(16, Math.min(frameH - roiY, Math.floor(box.height * 0.8)));

  const G = 12;
  const grid = new Array<number>(G * G).fill(0);
  const mask = new Array<boolean>(G * G).fill(false);

  // Build masked 12x12 grayscale grid strictly inside soft inner ellipse
  for (let gy = 0; gy < G; gy++) {
    const ny = ((gy + 0.5) / G) * 2 - 1;
    for (let gx = 0; gx < G; gx++) {
      const nx = ((gx + 0.5) / G) * 2 - 1;
      const ellipseDist = (nx * nx) / (0.94 * 0.94) + (ny * ny) / (0.96 * 0.96);
      if (ellipseDist > 1.0) {
        mask[gy * G + gx] = false;
        grid[gy * G + gx] = 0;
        continue;
      }

      const x0 = roiX + Math.floor((gx * roiW) / G);
      const x1 = Math.max(x0 + 1, roiX + Math.floor(((gx + 1) * roiW) / G));
      const y0 = roiY + Math.floor((gy * roiH) / G);
      const y1 = Math.max(y0 + 1, roiY + Math.floor(((gy + 1) * roiH) / G));
      let lSum = 0;
      let count = 0;
      for (let py = y0; py < y1; py++) {
        for (let px = x0; px < x1; px++) {
          const idx = (py * frameW + px) * 4;
          const luma = 0.299 * frame[idx] + 0.587 * frame[idx + 1] + 0.114 * frame[idx + 2];
          lSum += luma;
          count += 1;
        }
      }
      mask[gy * G + gx] = count > 0;
      grid[gy * G + gx] = count > 0 ? lSum / count : 0;
    }
  }

  // Fit and subtract linear 2D illumination plane: I_bg(nx, ny) = c0 + c1*nx + c2*ny
  // This cancels side-window brightness, overhead bulb gradient, and global exposure.
  let nValid = 0;
  let sumX = 0;
  let sumY = 0;
  let sumZ = 0;
  let sumXX = 0;
  let sumYY = 0;
  let sumXZ = 0;
  let sumYZ = 0;
  for (let gy = 0; gy < G; gy++) {
    const ny = ((gy + 0.5) / G) * 2 - 1;
    for (let gx = 0; gx < G; gx++) {
      const i = gy * G + gx;
      if (!mask[i]) continue;
      const nx = ((gx + 0.5) / G) * 2 - 1;
      const z = grid[i];
      nValid += 1;
      sumX += nx;
      sumY += ny;
      sumZ += z;
      sumXX += nx * nx;
      sumYY += ny * ny;
      sumXZ += nx * z;
      sumYZ += ny * z;
    }
  }
  if (nValid < 40) return null;

  const meanZ = sumZ / nValid;
  const meanX = sumX / nValid;
  const meanY = sumY / nValid;
  const varX = Math.max(1e-4, sumXX - nValid * meanX * meanX);
  const varY = Math.max(1e-4, sumYY - nValid * meanY * meanY);
  const slopeX = (sumXZ - nValid * meanX * meanZ) / varX;
  const slopeY = (sumYZ - nValid * meanY * meanZ) / varY;

  const flat = new Array<number>(G * G).fill(0);
  let varSum = 0;
  for (let gy = 0; gy < G; gy++) {
    const ny = ((gy + 0.5) / G) * 2 - 1;
    for (let gx = 0; gx < G; gx++) {
      const i = gy * G + gx;
      if (!mask[i]) continue;
      const nx = ((gx + 0.5) / G) * 2 - 1;
      const d = grid[i] - (meanZ + slopeX * (nx - meanX) + slopeY * (ny - meanY));
      flat[i] = d;
      varSum += d * d;
    }
  }

  const std = Math.sqrt(varSum / nValid);
  if (std < 3.5) return null; // Flat wall / uniform surface / featureless frame

  const normGrid = new Array<number>(G * G).fill(0);
  for (let i = 0; i < G * G; i++) {
    normGrid[i] = mask[i] ? Math.max(-3, Math.min(3, flat[i] / std)) : 0;
  }

  const rawVec: number[] = [];

  // 1) 16 floats: 4x4 oval-masked illumination-flattened facial intensity map
  for (let by = 0; by < 4; by++) {
    for (let bx = 0; bx < 4; bx++) {
      let sum = 0;
      let cnt = 0;
      for (let dy = 0; dy < 3; dy++) {
        for (let dx = 0; dx < 3; dx++) {
          const i = (by * 3 + dy) * G + (bx * 3 + dx);
          if (!mask[i]) continue;
          sum += normGrid[i];
          cnt += 1;
        }
      }
      rawVec.push(cnt > 0 ? sum / cnt : 0);
    }
  }

  // 2) 32 floats: 4x4 local interior edge gradients (gx, gy) — stable facial geometry
  for (let by = 0; by < 4; by++) {
    for (let bx = 0; bx < 4; bx++) {
      let gxSum = 0;
      let gySum = 0;
      let cnt = 0;
      for (let dy = 0; dy < 3; dy++) {
        for (let dx = 0; dx < 3; dx++) {
          const y = by * 3 + dy;
          const x = bx * 3 + dx;
          const i = y * G + x;
          if (!mask[i]) continue;
          const xl = Math.max(0, x - 1);
          const xr = Math.min(G - 1, x + 1);
          const yu = Math.max(0, y - 1);
          const yd = Math.min(G - 1, y + 1);
          const left = mask[y * G + xl] ? normGrid[y * G + xl] : normGrid[i];
          const right = mask[y * G + xr] ? normGrid[y * G + xr] : normGrid[i];
          const up = mask[yu * G + x] ? normGrid[yu * G + x] : normGrid[i];
          const down = mask[yd * G + x] ? normGrid[yd * G + x] : normGrid[i];
          gxSum += (right - left) * 0.5;
          gySum += (down - up) * 0.5;
          cnt += 1;
        }
      }
      rawVec.push(cnt > 0 ? (gxSum / cnt) * 1.15 : 0);
      rawVec.push(cnt > 0 ? (gySum / cnt) * 1.15 : 0);
    }
  }

  // Helper to average a normalized sub-region inside the masked oval
  const zoneMean = (y0: number, y1: number, x0: number, x1: number): number => {
    let s = 0;
    let c = 0;
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const i = y * G + x;
        if (!mask[i]) continue;
        s += normGrid[i];
        c += 1;
      }
    }
    return c > 0 ? s / c : 0;
  };

  // 3) 12 floats: anatomical inner-face micro-contrast ratios (zero background!)
  const forehead = zoneMean(0, 2, 3, 8);
  const browRow = zoneMean(2, 3, 2, 9);
  const leftEye = zoneMean(3, 5, 2, 4);
  const rightEye = zoneMean(3, 5, 7, 9);
  const eyeBridge = zoneMean(3, 5, 5, 6);
  const noseTip = zoneMean(5, 7, 5, 6);
  const leftCheek = zoneMean(5, 7, 2, 4);
  const rightCheek = zoneMean(5, 7, 7, 9);
  const mouth = zoneMean(8, 9, 4, 7);
  const chin = zoneMean(10, 11, 4, 7);

  rawVec.push(forehead - browRow);
  rawVec.push(eyeBridge - leftEye);
  rawVec.push(eyeBridge - rightEye);
  rawVec.push(noseTip - (leftCheek + rightCheek) * 0.5);
  rawVec.push(noseTip - mouth);
  rawVec.push(chin - mouth);
  rawVec.push((leftEye + rightEye) * 0.5 - (leftCheek + rightCheek) * 0.5);
  rawVec.push(browRow - (leftEye + rightEye) * 0.5);
  rawVec.push(leftCheek - rightCheek);
  rawVec.push(leftEye - rightEye);
  rawVec.push(zoneMean(2, 5, 3, 8) - zoneMean(6, 9, 3, 8));
  rawVec.push(zoneMean(3, 8, 4, 7) - (zoneMean(3, 8, 1, 3) + zoneMean(3, 8, 8, 10)) * 0.5);

  // 4) 4 floats: global bilateral symmetry & edge orientation balance
  let absSymDiff = 0;
  let symPairs = 0;
  let gxEnergy = 0;
  let gyEnergy = 0;
  for (let y = 1; y < G - 1; y++) {
    for (let x = 1; x < G - 1; x++) {
      const i = y * G + x;
      if (!mask[i]) continue;
      if (x < G / 2) {
        const mirrorIdx = y * G + (G - 1 - x);
        if (mask[mirrorIdx]) {
          absSymDiff += Math.abs(normGrid[i] - normGrid[mirrorIdx]);
          symPairs += 1;
        }
      }
      if (mask[y * G + x - 1] && mask[y * G + x + 1]) {
        gxEnergy += Math.abs(normGrid[y * G + x + 1] - normGrid[y * G + x - 1]);
      }
      if (mask[(y - 1) * G + x] && mask[(y + 1) * G + x]) {
        gyEnergy += Math.abs(normGrid[(y + 1) * G + x] - normGrid[(y - 1) * G + x]);
      }
    }
  }
  const edgeTotal = Math.max(1e-4, gxEnergy + gyEnergy);
  rawVec.push(symPairs > 0 ? 1 - Math.min(2, absSymDiff / symPairs) : 0);
  rawVec.push((gxEnergy - gyEnergy) / edgeTotal);
  rawVec.push((leftEye + rightEye) * 0.5);
  rawVec.push(noseTip - forehead);

  if (rawVec.length !== FACE_DESCRIPTOR_LENGTH) return null;
  return l2Normalize(rawVec);
}

/**
 * Generates center + 4 micro-shifted descriptors (±5% X/Y) so minor head
 * alignment differences during verification don't cause false rejections.
 */
function extractCandidateDescriptors(
  frame: Uint8ClampedArray,
  frameW: number,
  frameH: number,
  box: FaceBox
): number[][] {
  const dx = Math.max(1, Math.round(box.width * 0.05));
  const dy = Math.max(1, Math.round(box.height * 0.05));
  const cx = box.x + box.width * 0.5;
  const cy = box.y + box.height * 0.5;
  const specs: Array<{ ox: number; oy: number; scale: number }> = [
    { ox: 0, oy: 0, scale: 1.0 },
    { ox: -dx, oy: 0, scale: 1.0 },
    { ox: dx, oy: 0, scale: 1.0 },
    { ox: 0, oy: -dy, scale: 1.0 },
    { ox: 0, oy: dy, scale: 1.0 },
    { ox: 0, oy: 0, scale: 0.84 },
    { ox: 0, oy: 0, scale: 1.1 },
  ];
  const out: number[][] = [];
  for (const spec of specs) {
    const sw = Math.max(20, Math.round(box.width * spec.scale));
    const sh = Math.max(20, Math.round(box.height * spec.scale));
    const sx = Math.max(0, Math.min(frameW - sw, Math.round(cx + spec.ox - sw * 0.5)));
    const sy = Math.max(0, Math.min(frameH - sh, Math.round(cy + spec.oy - sh * 0.5)));
    const shifted: FaceBox = {
      x: sx,
      y: sy,
      width: Math.min(frameW - sx, sw),
      height: Math.min(frameH - sy, sh),
    };
    const d = extractDescriptorFromBox(frame, frameW, frameH, shifted);
    if (d) out.push(d);
  }
  return out;
}

/**
 * Detects an isolated face inside a tight central elliptical guide using
 * Gaussian-weighted interquartile (p15..p85) skin bounds so background objects,
 * walls, curtains, shirts, and shop lights CANNOT pollute the face crop.
 */
export function analyzeLiveFaceFrame(
  canvas: HTMLCanvasElement,
  prevFrame: Uint8ClampedArray | null,
  detectedBox?: FaceBox | null
): LiveFaceFrameAnalysis {
  const W = canvas.width;
  const H = canvas.height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx || W === 0 || H === 0) {
    return {
      avgLuma: 0,
      stdDev: 0,
      avgMotion: 0,
      faceDetected: false,
      centerSkinRatio: 0,
      qualityHint: "NO_FACE",
      faceBox: null,
      descriptor: null,
      candidateDescriptors: [],
      frameCopy: new Uint8ClampedArray(0),
    };
  }

  const frame = ctx.getImageData(0, 0, W, H).data;
  return analyzeLiveFacePixels(frame, W, H, prevFrame, detectedBox);
}

/**
 * Pure pixel-buffer analyzer (exported for automated unit/regression testing in Node).
 */
export function analyzeLiveFacePixels(
  frame: Uint8ClampedArray,
  W: number,
  H: number,
  prevFrame: Uint8ClampedArray | null,
  detectedBox?: FaceBox | null
): LiveFaceFrameAnalysis {
  let lumaSum = 0;
  let lumaSqSum = 0;
  let motionDiffSum = 0;
  let centerSkinCount = 0;
  let centerTotal = 0;
  let sampleCount = 0;

  // Tight central elliptical guide prior (matches on-screen oval)
  const guideCx = W * 0.5;
  const guideCy = H * 0.48;
  const guideRx = W * 0.28;
  const guideRy = H * 0.34;

  const xs: Array<{ v: number; w: number }> = [];
  const ys: Array<{ v: number; w: number }> = [];

  for (let y = 0; y < H; y += 2) {
    for (let x = 0; x < W; x += 2) {
      const i = (y * W + x) * 4;
      const r = frame[i];
      const g = frame[i + 1];
      const b = frame[i + 2];
      const luma = 0.299 * r + 0.587 * g + 0.114 * b;
      lumaSum += luma;
      lumaSqSum += luma * luma;
      sampleCount += 1;

      if (prevFrame && prevFrame.length === frame.length) {
        const pLuma = 0.299 * prevFrame[i] + 0.587 * prevFrame[i + 1] + 0.114 * prevFrame[i + 2];
        motionDiffSum += Math.abs(luma - pLuma);
      }

      const dxN = (x - guideCx) / guideRx;
      const dyN = (y - guideCy) / guideRy;
      const rSq = dxN * dxN + dyN * dyN;
      if (rSq <= 1.0) {
        centerTotal += 1;
        if (isSkinPixel(r, g, b, luma)) {
          centerSkinCount += 1;
          // Strongly emphasize center face pixels over edge background clutter
          const w = Math.exp(-rSq * 1.6);
          xs.push({ v: x, w });
          ys.push({ v: y, w });
        }
      }
    }
  }

  const denom = Math.max(1, sampleCount);
  const avgLuma = lumaSum / denom;
  const variance = Math.max(0, lumaSqSum / denom - avgLuma * avgLuma);
  const stdDev = Math.sqrt(variance);
  const avgMotion = prevFrame ? motionDiffSum / denom : 0;
  const centerSkinRatio = centerTotal > 0 ? centerSkinCount / centerTotal : 0;

  let qualityHint: FaceQualityHint = "GOOD";
  let faceBox: FaceBox | null = null;

  if (avgLuma < 24) {
    qualityHint = "DARK";
  } else if (stdDev < 11) {
    qualityHint = "LOW_CONTRAST";
  } else if (detectedBox && detectedBox.width >= 24 && detectedBox.height >= 26) {
    // Reject native detections that are wildly off-center or tiny
    const boxCx = detectedBox.x + detectedBox.width * 0.5;
    const boxCy = detectedBox.y + detectedBox.height * 0.5;
    if (Math.abs(boxCx - W * 0.5) > W * 0.26 || Math.abs(boxCy - H * 0.5) > H * 0.26) {
      qualityHint = "OFF_CENTER";
    } else if (detectedBox.width < W * 0.24) {
      qualityHint = "TOO_FAR";
    } else {
      faceBox = detectedBox;
    }
  } else if (centerSkinRatio >= 0.22 && xs.length >= 40) {
    // Robust interquartile bounds ignore stray warm background blobs at the edges
    const p15x = weightedPercentile(xs, 0.15);
    const p85x = weightedPercentile(xs, 0.85);
    const p15y = weightedPercentile(ys, 0.15);
    const p85y = weightedPercentile(ys, 0.85);

    const coreW = Math.max(1, p85x - p15x);
    const coreH = Math.max(1, p85y - p15y);
    const cx = (p15x + p85x) * 0.5;
    const cy = (p15y + p85y) * 0.5;

    // Expand percentile core symmetrically to capture full inner face
    const rawW = coreW / 0.72;
    const rawH = coreH / 0.72;
    // Clamp aspect ratio to human face proportions so wide walls/backgrounds don't stretch box
    const clampedH = Math.max(rawH, rawW * 1.12);
    const clampedW = Math.min(rawW, clampedH * 0.88);

    // If warm background fills the guide edge, anchor cleanly to the central oval guide
    const useGuideFallback = centerSkinRatio > 0.92;
    const finalW = useGuideFallback ? Math.round(guideRx * 1.95) : Math.min(W, Math.round(clampedW));
    const finalH = useGuideFallback ? Math.round(guideRy * 1.95) : Math.min(H, Math.round(clampedH));
    const finalCx = useGuideFallback ? guideCx : cx;
    const finalCy = useGuideFallback ? guideCy : cy;

    const bx = Math.max(0, Math.min(W - finalW, Math.round(finalCx - finalW * 0.5)));
    const by = Math.max(0, Math.min(H - finalH, Math.round(finalCy - finalH * 0.5)));
    const bw = Math.min(W - bx, finalW);
    const bh = Math.min(H - by, finalH);

    if (Math.abs(finalCx - W * 0.5) > W * 0.24 || Math.abs(finalCy - H * 0.48) > H * 0.24) {
      qualityHint = "OFF_CENTER";
    } else if (bw < W * 0.25 || bh < H * 0.30) {
      qualityHint = "TOO_FAR";
    } else {
      faceBox = { x: bx, y: by, width: bw, height: bh };
    }
  } else {
    qualityHint = "NO_FACE";
  }

  let candidateDescriptors: number[][] = [];
  if (faceBox) {
    candidateDescriptors = extractCandidateDescriptors(frame, W, H, faceBox);
  }
  const descriptor = candidateDescriptors.length > 0 ? candidateDescriptors[0] : null;
  if (faceBox && !descriptor) {
    qualityHint = "LOW_CONTRAST";
  }

  return {
    avgLuma,
    stdDev,
    avgMotion,
    faceDetected: Boolean(faceBox && descriptor),
    centerSkinRatio,
    qualityHint,
    faceBox,
    descriptor,
    candidateDescriptors,
    frameCopy: new Uint8ClampedArray(frame),
  };
}
