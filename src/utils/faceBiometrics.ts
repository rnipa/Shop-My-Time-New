export const FACE_DESCRIPTOR_LENGTH = 64;
export const FACE_MATCH_THRESHOLD = 0.78;

export interface FaceBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface LiveFaceFrameAnalysis {
  avgLuma: number;
  stdDev: number;
  avgMotion: number;
  faceDetected: boolean;
  centerSkinRatio: number;
  descriptor: number[] | null;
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
  return vec.map((v) => Math.round((v / norm) * 10000) / 10000);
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

function isSkinPixel(r: number, g: number, b: number, luma: number): boolean {
  const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
  const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
  return luma > 34 && cr >= 131 && cr <= 176 && cb >= 76 && cb <= 130;
}

function extractDescriptorFromBox(
  frame: Uint8ClampedArray,
  frameW: number,
  frameH: number,
  box: FaceBox
): number[] | null {
  // Inset slightly to isolate inner facial features (brows, eyes, nose, cheeks, mouth)
  const roiX = Math.max(0, Math.floor(box.x + box.width * 0.12));
  const roiY = Math.max(0, Math.floor(box.y + box.height * 0.1));
  const roiW = Math.max(16, Math.min(frameW - roiX, Math.floor(box.width * 0.76)));
  const roiH = Math.max(16, Math.min(frameH - roiY, Math.floor(box.height * 0.8)));

  // 1) Resample inner face onto a 12x12 grayscale grid + accumulate normalized RGB chroma
  const G = 12;
  const grid = new Array<number>(G * G).fill(0);
  let rRatioSum = 0;
  let gRatioSum = 0;
  let chromaSamples = 0;

  for (let gy = 0; gy < G; gy++) {
    for (let gx = 0; gx < G; gx++) {
      const x0 = roiX + Math.floor((gx * roiW) / G);
      const x1 = Math.max(x0 + 1, roiX + Math.floor(((gx + 1) * roiW) / G));
      const y0 = roiY + Math.floor((gy * roiH) / G);
      const y1 = Math.max(y0 + 1, roiY + Math.floor(((gy + 1) * roiH) / G));
      let lSum = 0;
      let count = 0;
      for (let py = y0; py < y1; py++) {
        for (let px = x0; px < x1; px++) {
          const idx = (py * frameW + px) * 4;
          const r = frame[idx];
          const g = frame[idx + 1];
          const b = frame[idx + 2];
          const luma = 0.299 * r + 0.587 * g + 0.114 * b;
          lSum += luma;
          count += 1;
          const rgbSum = r + g + b;
          if (rgbSum > 40) {
            rRatioSum += r / rgbSum;
            gRatioSum += g / rgbSum;
            chromaSamples += 1;
          }
        }
      }
      grid[gy * G + gx] = count > 0 ? lSum / count : 0;
    }
  }

  // Zero-mean, unit-variance normalization for ambient lighting invariance
  let mean = 0;
  for (let i = 0; i < grid.length; i++) mean += grid[i];
  mean /= grid.length;

  let varSum = 0;
  for (let i = 0; i < grid.length; i++) {
    const d = grid[i] - mean;
    varSum += d * d;
  }
  const std = Math.sqrt(varSum / grid.length);
  if (std < 5) return null; // Flat / featureless frame

  const normGrid = grid.map((v) => (v - mean) / std);
  const rawVec: number[] = [];

  // 2) 36 floats: downsampled 6x6 normalized luminance structure
  for (let py = 0; py < 6; py++) {
    for (let px = 0; px < 6; px++) {
      const idx00 = (py * 2) * G + px * 2;
      const idx01 = (py * 2) * G + px * 2 + 1;
      const idx10 = (py * 2 + 1) * G + px * 2;
      const idx11 = (py * 2 + 1) * G + px * 2 + 1;
      const avg = (normGrid[idx00] + normGrid[idx01] + normGrid[idx10] + normGrid[idx11]) * 0.25;
      rawVec.push(avg);
    }
  }

  // 3) 24 floats: 4x3 horizontal & vertical facial edge gradients (structural landmarks)
  for (let by = 0; by < 3; by++) {
    for (let bx = 0; bx < 4; bx++) {
      let gxSum = 0;
      let gySum = 0;
      const yStart = by * 4;
      const xStart = bx * 3;
      for (let dy = 0; dy < 4; dy++) {
        for (let dx = 0; dx < 3; dx++) {
          const y = yStart + dy;
          const x = xStart + dx;
          const left = normGrid[y * G + Math.max(0, x - 1)];
          const right = normGrid[y * G + Math.min(G - 1, x + 1)];
          const up = normGrid[Math.max(0, y - 1) * G + x];
          const down = normGrid[Math.min(G - 1, y + 1) * G + x];
          gxSum += (right - left) * 0.5;
          gySum += (down - up) * 0.5;
        }
      }
      rawVec.push(gxSum / 12);
      rawVec.push(gySum / 12);
    }
  }

  // 4) 4 floats: bilateral symmetry, upper/lower ratio, and normalized skin chromaticity
  let leftSum = 0;
  let rightSum = 0;
  let upperSum = 0;
  let lowerSum = 0;
  for (let y = 0; y < G; y++) {
    for (let x = 0; x < G; x++) {
      const val = normGrid[y * G + x];
      if (x < G / 2) leftSum += val;
      else rightSum += val;
      if (y < G / 2) upperSum += val;
      else lowerSum += val;
    }
  }
  const halfCells = (G * G) / 2;
  rawVec.push((leftSum - rightSum) / halfCells);
  rawVec.push((upperSum - lowerSum) / halfCells);
  rawVec.push(chromaSamples > 0 ? (rRatioSum / chromaSamples - 0.36) * 4 : 0);
  rawVec.push(chromaSamples > 0 ? (gRatioSum / chromaSamples - 0.33) * 4 : 0);

  if (rawVec.length !== FACE_DESCRIPTOR_LENGTH) return null;
  return l2Normalize(rawVec);
}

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
      descriptor: null,
      frameCopy: new Uint8ClampedArray(0),
    };
  }

  const frame = ctx.getImageData(0, 0, W, H).data;
  let lumaSum = 0;
  let lumaSqSum = 0;
  let motionDiffSum = 0;
  let centerSkinCount = 0;
  let centerTotal = 0;
  let skinMinX = W;
  let skinMaxX = 0;
  let skinMinY = H;
  let skinMaxY = 0;

  const ovalXMin = Math.floor(W * 0.2);
  const ovalXMax = Math.ceil(W * 0.8);
  const ovalYMin = Math.floor(H * 0.14);
  const ovalYMax = Math.ceil(H * 0.86);

  for (let y = 0; y < H; y += 2) {
    for (let x = 0; x < W; x += 2) {
      const i = (y * W + x) * 4;
      const r = frame[i];
      const g = frame[i + 1];
      const b = frame[i + 2];
      const luma = 0.299 * r + 0.587 * g + 0.114 * b;
      lumaSum += luma;
      lumaSqSum += luma * luma;

      if (prevFrame && prevFrame.length === frame.length) {
        const pLuma = 0.299 * prevFrame[i] + 0.587 * prevFrame[i + 1] + 0.114 * prevFrame[i + 2];
        motionDiffSum += Math.abs(luma - pLuma);
      }

      if (x >= ovalXMin && x <= ovalXMax && y >= ovalYMin && y <= ovalYMax) {
        centerTotal += 1;
        if (isSkinPixel(r, g, b, luma)) {
          centerSkinCount += 1;
          if (x < skinMinX) skinMinX = x;
          if (x > skinMaxX) skinMaxX = x;
          if (y < skinMinY) skinMinY = y;
          if (y > skinMaxY) skinMaxY = y;
        }
      }
    }
  }

  const samples = Math.max(1, (W / 2) * (H / 2));
  const avgLuma = lumaSum / samples;
  const variance = Math.max(0, lumaSqSum / samples - avgLuma * avgLuma);
  const stdDev = Math.sqrt(variance);
  const avgMotion = prevFrame ? motionDiffSum / samples : 0;
  const centerSkinRatio = centerTotal > 0 ? centerSkinCount / centerTotal : 0;

  let faceBox: FaceBox | null = null;
  if (detectedBox && detectedBox.width >= 20 && detectedBox.height >= 20) {
    faceBox = detectedBox;
  } else if (centerSkinRatio >= 0.15 && skinMaxX - skinMinX >= 24 && skinMaxY - skinMinY >= 26) {
    faceBox = {
      x: skinMinX,
      y: skinMinY,
      width: skinMaxX - skinMinX,
      height: skinMaxY - skinMinY,
    };
  }

  const faceDetected = Boolean(faceBox && avgLuma >= 24 && stdDev >= 11);
  const descriptor =
    faceDetected && faceBox ? extractDescriptorFromBox(frame, W, H, faceBox) : null;

  return {
    avgLuma,
    stdDev,
    avgMotion,
    faceDetected: Boolean(faceDetected && descriptor),
    centerSkinRatio,
    descriptor,
    frameCopy: new Uint8ClampedArray(frame),
  };
}
