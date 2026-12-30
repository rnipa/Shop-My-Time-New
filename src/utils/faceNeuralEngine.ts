/**
 * Real Neural Face Detection, 68-Point Landmarks & 128-D Recognition Engine
 * Powered by @vladmandic/face-api with 100% offline bundled models (/models/*).
 *
 * Dynamically imported so the main app shell loads instantaneously and neural
 * weights load lazily only when the Face Scanner opens.
 */

import {
  FaceBox,
  FaceQualityHint,
  computeFrameBrightness,
  l2Normalize,
} from "./faceBiometrics";

type FaceApiModule = typeof import("@vladmandic/face-api");

export interface LandmarkPoint {
  x: number;
  y: number;
}

export interface NeuralFaceDetectionResult {
  avgLuma: number;
  stdDev: number;
  faceCount: number;
  faceDetected: boolean;
  confidence: number;
  qualityHint: FaceQualityHint;
  faceBox: FaceBox | null;
  landmarks: LandmarkPoint[];
  /** Eye Aspect Ratio (EAR) averaged across both eyes — drops sharply during a real blink */
  ear: number | null;
  /** Horizontal nose offset ratio relative to inter-ocular center (-1 left .. +1 right) */
  yawRatio: number | null;
  /** L2-normalized 128-D neural face embedding */
  descriptor: number[] | null;
}

export interface ModelLoadProgress {
  ready: boolean;
  loading: boolean;
  backend: string;
  stageLabel: "tinyDetector" | "landmarks" | "recognition" | "ready" | "error";
  error?: string;
}

let faceApiRef: FaceApiModule | null = null;
let loadPromise: Promise<FaceApiModule> | null = null;
let activeBackend = "unknown";

function resolveModelsBaseUrl(): string {
  // Always resolves cleanly on web dev, production, AND Android LoopbackAssetServer
  return `${window.location.origin}/models`;
}

export function isNeuralEngineReady(): boolean {
  return faceApiRef !== null;
}

export function getNeuralEngineBackend(): string {
  return activeBackend;
}

/**
 * Lazily imports @vladmandic/face-api and loads the 3 compact offline neural models:
 * - tinyFaceDetector (~189 KB)
 * - faceLandmark68TinyNet (~76 KB)
 * - faceRecognitionNet (~6.2 MB)
 */
export async function loadNeuralFaceEngine(
  onProgress?: (p: ModelLoadProgress) => void
): Promise<FaceApiModule> {
  if (faceApiRef) {
    onProgress?.({
      ready: true,
      loading: false,
      backend: activeBackend,
      stageLabel: "ready",
    });
    return faceApiRef;
  }

  if (loadPromise) {
    return loadPromise;
  }

  loadPromise = (async () => {
    try {
      const api = await import("@vladmandic/face-api");
      const tf = api.tf as unknown as {
        setBackend: (name: string) => Promise<boolean>;
        ready: () => Promise<void>;
        getBackend: () => string;
      };

      // Prefer WebGL for fast mobile GPU inference, gracefully fallback to CPU
      try {
        await tf.setBackend("webgl");
        await tf.ready();
        activeBackend = tf.getBackend() || "webgl";
      } catch {
        await tf.setBackend("cpu");
        await tf.ready();
        activeBackend = tf.getBackend() || "cpu";
      }

      const modelUrl = resolveModelsBaseUrl();

      onProgress?.({
        ready: false,
        loading: true,
        backend: activeBackend,
        stageLabel: "tinyDetector",
      });
      await api.nets.tinyFaceDetector.loadFromUri(modelUrl);

      onProgress?.({
        ready: false,
        loading: true,
        backend: activeBackend,
        stageLabel: "landmarks",
      });
      await api.nets.faceLandmark68TinyNet.loadFromUri(modelUrl);

      onProgress?.({
        ready: false,
        loading: true,
        backend: activeBackend,
        stageLabel: "recognition",
      });
      await api.nets.faceRecognitionNet.loadFromUri(modelUrl);

      faceApiRef = api;
      onProgress?.({
        ready: true,
        loading: false,
        backend: activeBackend,
        stageLabel: "ready",
      });
      return api;
    } catch (err) {
      loadPromise = null;
      const msg = err instanceof Error ? err.message : "Failed to load AI face models.";
      onProgress?.({
        ready: false,
        loading: false,
        backend: activeBackend,
        stageLabel: "error",
        error: msg,
      });
      throw err;
    }
  })();

  return loadPromise;
}

function dist(a: LandmarkPoint, b: LandmarkPoint): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/**
 * Eye Aspect Ratio (Soukupová & Čech):
 * Open eye typically ~0.26–0.36; closed blink typically drops below ~0.21.
 */
function eyeAspectRatio(eyePts: LandmarkPoint[]): number {
  if (eyePts.length < 6) return 0.3;
  const v1 = dist(eyePts[1], eyePts[5]);
  const v2 = dist(eyePts[2], eyePts[4]);
  const h = Math.max(1e-4, dist(eyePts[0], eyePts[3]));
  return (v1 + v2) / (2 * h);
}

/**
 * Estimates horizontal head yaw ratio using nose tip vs eye centers.
 */
function estimateYawRatio(
  leftEye: LandmarkPoint[],
  rightEye: LandmarkPoint[],
  nose: LandmarkPoint[]
): number | null {
  if (leftEye.length < 6 || rightEye.length < 6 || nose.length < 4) return null;
  const leCenter = {
    x: leftEye.reduce((s, p) => s + p.x, 0) / leftEye.length,
    y: leftEye.reduce((s, p) => s + p.y, 0) / leftEye.length,
  };
  const reCenter = {
    x: rightEye.reduce((s, p) => s + p.x, 0) / rightEye.length,
    y: rightEye.reduce((s, p) => s + p.y, 0) / rightEye.length,
  };
  const eyeMidX = (leCenter.x + reCenter.x) * 0.5;
  const eyeSpan = Math.max(1, Math.abs(reCenter.x - leCenter.x));
  const noseTip = nose[3];
  return (noseTip.x - eyeMidX) / eyeSpan;
}

/**
 * Runs a single real neural detection + 68-point landmark alignment + 128-D embedding
 * on a video/canvas frame.
 */
export async function detectNeuralFaceFrame(
  sourceCanvas: HTMLCanvasElement,
  withDescriptor = true
): Promise<NeuralFaceDetectionResult> {
  const api = await loadNeuralFaceEngine();
  const W = sourceCanvas.width;
  const H = sourceCanvas.height;
  const { avgLuma, stdDev } = computeFrameBrightness(sourceCanvas);

  if (avgLuma < 22) {
    return {
      avgLuma,
      stdDev,
      faceCount: 0,
      faceDetected: false,
      confidence: 0,
      qualityHint: "DARK",
      faceBox: null,
      landmarks: [],
      ear: null,
      yawRatio: null,
      descriptor: null,
    };
  }

  if (stdDev < 10) {
    return {
      avgLuma,
      stdDev,
      faceCount: 0,
      faceDetected: false,
      confidence: 0,
      qualityHint: "LOW_CONTRAST",
      faceBox: null,
      landmarks: [],
      ear: null,
      yawRatio: null,
      descriptor: null,
    };
  }

  // inputSize 224 gives great speed + accuracy on mobile Android WebView;
  // scoreThreshold 0.42 works reliably even in dim shops / glasses / beard
  const detectorOptions = new api.TinyFaceDetectorOptions({
    inputSize: 224,
    scoreThreshold: 0.42,
  });

  const detections = withDescriptor
    ? await api
        .detectAllFaces(sourceCanvas, detectorOptions)
        .withFaceLandmarks(true)
        .withFaceDescriptors()
    : await api.detectAllFaces(sourceCanvas, detectorOptions).withFaceLandmarks(true);

  if (!detections || detections.length === 0) {
    return {
      avgLuma,
      stdDev,
      faceCount: 0,
      faceDetected: false,
      confidence: 0,
      qualityHint: "NO_FACE",
      faceBox: null,
      landmarks: [],
      ear: null,
      yawRatio: null,
      descriptor: null,
    };
  }

  // Pick the largest prominent face (if someone walks far behind, don't block unnecessarily)
  const sorted = [...detections].sort(
    (a, b) =>
      b.detection.box.width * b.detection.box.height -
      a.detection.box.width * a.detection.box.height
  );
  const primary = sorted[0];
  const primaryArea = primary.detection.box.width * primary.detection.box.height;
  const secondSignificant =
    sorted.length > 1 &&
    sorted[1].detection.box.width * sorted[1].detection.box.height >= primaryArea * 0.42;

  const b = primary.detection.box;
  const faceBox: FaceBox = {
    x: b.x,
    y: b.y,
    width: b.width,
    height: b.height,
  };
  const pts: LandmarkPoint[] = primary.landmarks.positions.map((p) => ({
    x: p.x,
    y: p.y,
  }));
  const leftEye = primary.landmarks.getLeftEye().map((p) => ({ x: p.x, y: p.y }));
  const rightEye = primary.landmarks.getRightEye().map((p) => ({ x: p.x, y: p.y }));
  const nose = primary.landmarks.getNose().map((p) => ({ x: p.x, y: p.y }));
  const ear = (eyeAspectRatio(leftEye) + eyeAspectRatio(rightEye)) * 0.5;
  const yawRatio = estimateYawRatio(leftEye, rightEye, nose);

  const cx = faceBox.x + faceBox.width * 0.5;
  const cy = faceBox.y + faceBox.height * 0.5;
  let qualityHint: FaceQualityHint = "GOOD";

  if (secondSignificant) {
    qualityHint = "MULTIPLE_FACES";
  } else if (faceBox.width < W * 0.22 || faceBox.height < H * 0.22) {
    qualityHint = "TOO_FAR";
  } else if (faceBox.width > W * 0.88 || faceBox.height > H * 0.88) {
    qualityHint = "TOO_CLOSE";
  } else if (Math.abs(cx - W * 0.5) > W * 0.3 || Math.abs(cy - H * 0.5) > H * 0.3) {
    qualityHint = "OFF_CENTER";
  }

  let descriptor: number[] | null = null;
  if (withDescriptor && "descriptor" in primary && primary.descriptor) {
    descriptor = l2Normalize(Array.from(primary.descriptor as Float32Array));
  }

  return {
    avgLuma,
    stdDev,
    faceCount: detections.length,
    faceDetected: true,
    confidence: primary.detection.score,
    qualityHint,
    faceBox,
    landmarks: pts,
    ear,
    yawRatio,
    descriptor,
  };
}

/**
 * Draws sleek biometric face brackets & 68-point facial landmark dots onto the overlay canvas.
 */
export function drawFaceOverlay(
  overlayCanvas: HTMLCanvasElement,
  result: NeuralFaceDetectionResult | null,
  status: "idle" | "scanning" | "matched" | "mismatch" | "warning",
  mirrored: boolean
): void {
  const ctx = overlayCanvas.getContext("2d");
  if (!ctx) return;
  const W = overlayCanvas.width;
  const H = overlayCanvas.height;
  ctx.clearRect(0, 0, W, H);

  if (!result || !result.faceDetected || !result.faceBox) return;

  const mapX = (x: number) => (mirrored ? W - x : x);
  const strokeColor =
    status === "mismatch"
      ? "#F43F5E"
      : status === "warning"
        ? "#F59E0B"
        : status === "matched"
          ? "#10B981"
          : "#2DD4BF";

  const bx = mirrored
    ? W - result.faceBox.x - result.faceBox.width
    : result.faceBox.x;
  const by = result.faceBox.y;
  const bw = result.faceBox.width;
  const bh = result.faceBox.height;
  const corner = Math.max(10, Math.min(24, Math.min(bw, bh) * 0.22));

  // Crisp HUD corner brackets around detected face
  ctx.save();
  ctx.strokeStyle = strokeColor;
  ctx.lineWidth = 2.6;
  ctx.lineCap = "round";
  ctx.shadowColor = strokeColor;
  ctx.shadowBlur = 8;

  ctx.beginPath();
  // Top-left
  ctx.moveTo(bx, by + corner);
  ctx.lineTo(bx, by);
  ctx.lineTo(bx + corner, by);
  // Top-right
  ctx.moveTo(bx + bw - corner, by);
  ctx.lineTo(bx + bw, by);
  ctx.lineTo(bx + bw, by + corner);
  // Bottom-left
  ctx.moveTo(bx, by + bh - corner);
  ctx.lineTo(bx, by + bh);
  ctx.lineTo(bx + corner, by + bh);
  // Bottom-right
  ctx.moveTo(bx + bw - corner, by + bh);
  ctx.lineTo(bx + bw, by + bh);
  ctx.lineTo(bx + bw, by + bh - corner);
  ctx.stroke();

  // Subtle 68-point facial landmark mesh dots
  ctx.shadowBlur = 0;
  ctx.fillStyle = status === "mismatch" ? "rgba(244,63,94,0.85)" : "rgba(45,212,191,0.85)";
  for (let i = 0; i < result.landmarks.length; i++) {
    const p = result.landmarks[i];
    const r = i >= 36 && i <= 47 ? 1.8 : 1.3; // Slightly highlight eyes
    ctx.beginPath();
    ctx.arc(mapX(p.x), p.y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}
