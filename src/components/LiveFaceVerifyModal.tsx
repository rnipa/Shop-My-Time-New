import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Camera,
  CheckCircle2,
  Cpu,
  MapPin,
  RefreshCw,
  ScanFace,
  ShieldAlert,
  ShieldCheck,
  SwitchCamera,
  UserCheck,
  X,
} from "lucide-react";
import { NumberFormatMode } from "../types/domain";
import {
  formatDateDhaka,
  formatNumber,
  formatTimeDhaka,
  getDhakaDateParts,
  haversineDistanceMeters,
} from "../utils/dhakaTime";
import { validateGpsSample } from "../utils/antiCheat";
import {
  NEURAL_MATCH_MAX_DISTANCE,
  NEURAL_MATCH_THRESHOLD_PCT,
  buildConsistentNeuralDescriptor,
  compareNeuralDescriptors,
  isLegacyFaceDescriptor,
  isNeuralFaceDescriptor,
} from "../utils/faceBiometrics";
import {
  ModelLoadProgress,
  detectNeuralFaceFrame,
  drawFaceOverlay,
  loadNeuralFaceEngine,
} from "../utils/faceNeuralEngine";

export type FaceModalMode = "AUTO" | "ENROLL" | "VERIFY" | "ADMIN_ENROLL" | "ADMIN_VERIFY";
type LivenessChallenge = "BLINK" | "TURN_LEFT" | "TURN_RIGHT";

const LIVENESS_CHALLENGES: LivenessChallenge[] = ["BLINK", "TURN_LEFT", "TURN_RIGHT"];

function pickRandomChallenge(exclude?: LivenessChallenge): LivenessChallenge {
  const pool = exclude
    ? LIVENESS_CHALLENGES.filter((c) => c !== exclude)
    : LIVENESS_CHALLENGES;
  return pool[Math.floor(Math.random() * pool.length)] ?? "BLINK";
}

function getChallengeLabel(challenge: LivenessChallenge, lang: "bn" | "en"): string {
  if (challenge === "BLINK") {
    return lang === "bn" ? "চোখের পলক ফেলুন" : "Blink your eyes once";
  }
  if (challenge === "TURN_LEFT") {
    return lang === "bn" ? "মাথা সামান্য বামে ঘোরান" : "Turn head slightly left";
  }
  return lang === "bn" ? "মাথা সামান্য ডানে ঘোরান" : "Turn head slightly right";
}

interface LiveFaceVerifyModalProps {
  open: boolean;
  mode?: FaceModalMode;
  lang: "bn" | "en";
  nf: NumberFormatMode;
  employeeName: string;
  enrolledDescriptor?: number[] | null;
  faceEnrolledAt?: number | null;
  shopLat?: number | null;
  shopLng?: number | null;
  geofenceRadius?: number;
  requireGps?: boolean;
  isMandatoryChallenge?: boolean;
  remainingGraceSec?: number;
  defaultFacingMode?: "user" | "environment";
  onEnrollFace?: (descriptor: number[]) => Promise<void>;
  onVerified?: (result: {
    method: "LIVE_FACE_GPS" | "FALLBACK_GPS" | "ADMIN_FACE_TEST";
    latitude: number;
    longitude: number;
    accuracy: number;
    distanceMeters: number | null;
    matchScorePct?: number;
    matchDistance?: number;
    justEnrolled?: boolean;
  }) => Promise<void>;
  onClose?: () => void;
  onEndShiftInstead?: () => void;
}

type CameraPhase =
  | "STARTING"
  | "LOADING_AI"
  | "SCANNING"
  | "SAVING"
  | "VERIFIED"
  | "NO_CAMERA"
  | "PERMISSION_DENIED"
  | "ERROR";

type ResolvedMode = "ENROLL" | "VERIFY" | "ADMIN_ENROLL" | "ADMIN_VERIFY";

const ENROLL_TARGET_FRAMES = 5;
const VERIFY_REQUIRED_FRAMES = 4;

async function acquireCameraStream(facing: "user" | "environment"): Promise<MediaStream> {
  const attempts: MediaStreamConstraints[] = [
    {
      video: {
        facingMode: { ideal: facing },
        width: { ideal: 640 },
        height: { ideal: 480 },
      },
      audio: false,
    },
    {
      video: { facingMode: facing },
      audio: false,
    },
    {
      video: true,
      audio: false,
    },
  ];
  let lastErr: unknown = null;
  for (const constraints of attempts) {
    try {
      return await navigator.mediaDevices.getUserMedia(constraints);
    } catch (err) {
      lastErr = err;
      const name = err instanceof Error ? err.name : "";
      // Do not retry if user actively denied permission or no device exists
      if (
        name === "NotAllowedError" ||
        name === "PermissionDeniedError" ||
        name === "NotFoundError" ||
        name === "DevicesNotFoundError"
      ) {
        throw err;
      }
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error("Unable to access camera.");
}

export const LiveFaceVerifyModal: React.FC<LiveFaceVerifyModalProps> = ({
  open,
  mode = "AUTO",
  lang,
  nf,
  employeeName,
  enrolledDescriptor,
  faceEnrolledAt,
  shopLat = null,
  shopLng = null,
  geofenceRadius = 15,
  requireGps = true,
  isMandatoryChallenge = false,
  remainingGraceSec = 300,
  defaultFacingMode = "user",
  onEnrollFace,
  onVerified,
  onClose,
  onEndShiftInstead,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const captureCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  // Lock initial run mode & descriptor when modal opens so state updates mid-run never kill the camera
  const runModeRef = useRef<ResolvedMode>("VERIFY");
  const targetDescriptorRef = useRef<number[] | null>(null);
  const enrolledThisRunRef = useRef(false);
  const submittingRef = useRef(false);
  const savingRef = useRef(false);

  // Tracking refs for smooth detection & real EAR blink / head-turn liveness
  const passStreakRef = useRef(0);
  const enrollSamplesRef = useRef<number[][]>([]);
  const recentDistancesRef = useRef<number[]>([]);
  const livenessPassedRef = useRef(false);
  const eyeOpenSeenRef = useRef(false);
  const eyeClosedSeenRef = useRef(false);
  const baselineYawRef = useRef<number | null>(null);
  const challengeRef = useRef<LivenessChallenge>("BLINK");

  const [resolvedMode, setResolvedMode] = useState<ResolvedMode>("VERIFY");
  const [facingMode, setFacingMode] = useState<"user" | "environment">(defaultFacingMode);
  const [camPhase, setCamPhase] = useState<CameraPhase>("STARTING");
  const [camError, setCamError] = useState("");
  const [aiStatus, setAiStatus] = useState<ModelLoadProgress>({
    ready: false,
    loading: false,
    backend: "",
    stageLabel: "tinyDetector",
  });
  const [progressPct, setProgressPct] = useState(0);
  const [matchPct, setMatchPct] = useState<number | null>(null);
  const [matchDist, setMatchDist] = useState<number | null>(null);
  const [faceVisible, setFaceVisible] = useState(false);
  const [livenessOk, setLivenessOk] = useState(false);
  const [livenessChallenge, setLivenessChallenge] = useState<LivenessChallenge>("BLINK");
  const [faceMismatchAlert, setFaceMismatchAlert] = useState(false);
  const [faceHint, setFaceHint] = useState("");
  const [legacyUpgradeNotice, setLegacyUpgradeNotice] = useState(false);

  const [gpsState, setGpsState] = useState<{
    status: "CHECKING" | "OK" | "FAIL" | "SKIPPED";
    lat: number;
    lng: number;
    accuracy: number;
    distanceMeters: number | null;
    error?: string;
  }>({
    status: requireGps ? "CHECKING" : "SKIPPED",
    lat: 0,
    lng: 0,
    accuracy: 0,
    distanceMeters: null,
  });

  const [fallbackCode, setFallbackCode] = useState(() =>
    String(Math.floor(1000 + Math.random() * 9000))
  );
  const [fallbackInput, setFallbackInput] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    if (overlayCanvasRef.current) {
      const ctx = overlayCanvasRef.current.getContext("2d");
      ctx?.clearRect(0, 0, overlayCanvasRef.current.width, overlayCanvasRef.current.height);
    }
  }, []);

  const checkLiveGps = useCallback(() => {
    if (!requireGps) {
      setGpsState({
        status: "SKIPPED",
        lat: 0,
        lng: 0,
        accuracy: 0,
        distanceMeters: null,
      });
      return;
    }
    setGpsState((prev) => ({ ...prev, status: "CHECKING", error: undefined }));
    if (!navigator.geolocation) {
      setGpsState({
        status: "FAIL",
        lat: 0,
        lng: 0,
        accuracy: 0,
        distanceMeters: null,
        error: lang === "bn" ? "এই ডিভাইসে GPS সাপোর্ট নেই।" : "Geolocation unavailable.",
      });
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = pos.coords.latitude;
        const lng = pos.coords.longitude;
        const acc = Math.round(pos.coords.accuracy);
        const check = validateGpsSample(lat, lng, acc, pos.timestamp || Date.now(), pos.coords.speed);
        if (!check.valid) {
          setGpsState({
            status: "FAIL",
            lat,
            lng,
            accuracy: acc,
            distanceMeters: null,
            error: check.message || "Invalid GPS reading",
          });
          return;
        }
        const dist =
          shopLat !== null && shopLng !== null
            ? Math.round(haversineDistanceMeters(lat, lng, shopLat, shopLng))
            : null;
        const allowedDist = Math.max(20, (geofenceRadius || 15) + 18);
        if (dist !== null && dist > allowedDist) {
          setGpsState({
            status: "FAIL",
            lat,
            lng,
            accuracy: acc,
            distanceMeters: dist,
            error:
              lang === "bn"
                ? `আপনি দোকান থেকে ${dist} মিটার দূরে (সীমা ${allowedDist} মি.)। দোকানের ভেতরে থেকে যাচাই করুন।`
                : `Outside shop perimeter (${dist}m > ${allowedDist}m).`,
          });
          return;
        }
        setGpsState({
          status: "OK",
          lat,
          lng,
          accuracy: acc,
          distanceMeters: dist,
        });
      },
      (err) => {
        setGpsState({
          status: "FAIL",
          lat: 0,
          lng: 0,
          accuracy: 0,
          distanceMeters: null,
          error:
            err.message ||
            (lang === "bn" ? "GPS লোকেশন পাওয়া যায়নি।" : "Could not obtain GPS fix."),
        });
      },
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 5000 }
    );
  }, [requireGps, shopLat, shopLng, geofenceRadius, lang]);

  const resetTrackingCounters = useCallback(() => {
    passStreakRef.current = 0;
    enrollSamplesRef.current = [];
    recentDistancesRef.current = [];
    livenessPassedRef.current = false;
    eyeOpenSeenRef.current = false;
    eyeClosedSeenRef.current = false;
    baselineYawRef.current = null;
    const nextChallenge = pickRandomChallenge();
    challengeRef.current = nextChallenge;
    setLivenessChallenge(nextChallenge);
    enrolledThisRunRef.current = false;
    savingRef.current = false;
    submittingRef.current = false;
    setProgressPct(0);
    setMatchPct(null);
    setMatchDist(null);
    setFaceVisible(false);
    setLivenessOk(false);
    setFaceMismatchAlert(false);
  }, []);

  const handleRerollChallenge = useCallback(() => {
    const next = pickRandomChallenge(challengeRef.current);
    challengeRef.current = next;
    setLivenessChallenge(next);
    livenessPassedRef.current = false;
    eyeOpenSeenRef.current = false;
    eyeClosedSeenRef.current = false;
    baselineYawRef.current = null;
    setLivenessOk(false);
  }, []);

  const startPipeline = useCallback(
    async (desiredFacing: "user" | "environment") => {
      stopCamera();
      resetTrackingCounters();
      setCamError("");
      setCamPhase("STARTING");
      setFaceHint(
        lang === "bn" ? "ক্যামেরা চালু হচ্ছে..." : "Starting camera..."
      );

      if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== "function") {
        setCamPhase("NO_CAMERA");
        setCamError(
          lang === "bn"
            ? "এই ডিভাইস বা ব্রাউজারে লাইভ ক্যামেরা পাওয়া যায়নি।"
            : "Camera API is unavailable on this device."
        );
        return;
      }

      try {
        const stream = await acquireCameraStream(desiredFacing);
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          videoRef.current.setAttribute("playsinline", "true");
          videoRef.current.setAttribute("webkit-playsinline", "true");
          await videoRef.current.play().catch(() => undefined);
        }
      } catch (err) {
        const name = err instanceof Error ? err.name : "";
        if (name === "NotFoundError" || name === "DevicesNotFoundError") {
          setCamPhase("NO_CAMERA");
          setCamError(
            lang === "bn"
              ? "এই ডিভাইসে কোনো ক্যামেরা পাওয়া যায়নি।"
              : "No camera hardware found on this device."
          );
        } else if (name === "NotAllowedError" || name === "PermissionDeniedError") {
          setCamPhase("PERMISSION_DENIED");
          setCamError(
            lang === "bn"
              ? "ফেস ডিটেকশনের জন্য ক্যামেরা অনুমতি (Camera Permission) দিন।"
              : "Camera permission was denied. Allow camera access and retry."
          );
        } else {
          setCamPhase("ERROR");
          setCamError(
            err instanceof Error
              ? err.message
              : lang === "bn"
                ? "ক্যামেরা চালু করা যায়নি।"
                : "Could not start camera."
          );
        }
        return;
      }

      setCamPhase("LOADING_AI");
      setFaceHint(
        lang === "bn"
          ? "AI ফেস রিকগনিশন মডেল লোড হচ্ছে..."
          : "Loading offline AI face models..."
      );

      try {
        await loadNeuralFaceEngine((prog) => {
          setAiStatus(prog);
          if (prog.stageLabel === "tinyDetector") {
            setFaceHint(
              lang === "bn" ? "AI ডিটেক্টর লোড হচ্ছে (১/৩)..." : "Loading face detector (1/3)..."
            );
          } else if (prog.stageLabel === "landmarks") {
            setFaceHint(
              lang === "bn" ? "৬৮-পয়েন্ট ল্যান্ডমার্ক মডেল লোড হচ্ছে (২/৩)..." : "Loading 68-pt landmarks (2/3)..."
            );
          } else if (prog.stageLabel === "recognition") {
            setFaceHint(
              lang === "bn" ? "১২৮-ডি ফেস রিকগনিশন মডেল লোড হচ্ছে (৩/৩)..." : "Loading 128-D recognizer (3/3)..."
            );
          }
        });
      } catch (err) {
        setCamPhase("ERROR");
        setCamError(
          err instanceof Error
            ? err.message
            : lang === "bn"
              ? "AI ফেস মডেল লোড করা যায়নি।"
              : "Could not load offline AI face models."
        );
        return;
      }

      setCamPhase("SCANNING");
      const m = runModeRef.current;
      setFaceHint(
        m === "ENROLL" || m === "ADMIN_ENROLL"
          ? lang === "bn"
            ? "ফ্রেমের মাঝে মুখ রাখুন এবং স্পষ্ট আলোতে সোজা তাকান"
            : "Center face inside frame and look straight in clear light"
          : lang === "bn"
            ? "ক্যামেরার দিকে তাকান এবং একবার পলক ফেলুন বা সামান্য মাথা ঘোরান"
            : "Look at camera and blink or turn head slightly"
      );
    },
    [lang, resetTrackingCounters, stopCamera]
  );

  // Initialize ONCE per open transition (never restarts when parent updates enrolledDescriptor!)
  useEffect(() => {
    if (!open) {
      stopCamera();
      submittingRef.current = false;
      return;
    }

    const hasNeural = isNeuralFaceDescriptor(enrolledDescriptor);
    const hasLegacy = isLegacyFaceDescriptor(enrolledDescriptor);
    let initialMode: ResolvedMode;
    if (mode === "ADMIN_ENROLL") {
      initialMode = "ADMIN_ENROLL";
    } else if (mode === "ADMIN_VERIFY") {
      initialMode = hasNeural ? "ADMIN_VERIFY" : "ADMIN_ENROLL";
    } else if (mode === "ENROLL") {
      initialMode = "ENROLL";
    } else if (mode === "VERIFY") {
      initialMode = hasNeural ? "VERIFY" : "ENROLL";
    } else {
      // AUTO: upgrade legacy 64-D templates smoothly to 128-D neural
      initialMode = hasNeural ? "VERIFY" : "ENROLL";
    }

    runModeRef.current = initialMode;
    targetDescriptorRef.current = hasNeural ? enrolledDescriptor! : null;
    setResolvedMode(initialMode);
    setLegacyUpgradeNotice(hasLegacy && !hasNeural);
    setFacingMode(defaultFacingMode);
    setFallbackCode(String(Math.floor(1000 + Math.random() * 9000)));
    setFallbackInput("");
    checkLiveGps();
    void startPipeline(defaultFacingMode);

    return () => {
      stopCamera();
    };
    // Intentionally depend only on `open` so mid-scan state updates never abort verification!
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const handleSwitchCamera = () => {
    const nextFacing = facingMode === "user" ? "environment" : "user";
    setFacingMode(nextFacing);
    void startPipeline(nextFacing);
  };

  // Real non-overlapping neural face detection + 68-point landmark mesh + EAR blink / head-turn loop
  useEffect(() => {
    if (!open || camPhase !== "SCANNING") return;
    let cancelled = false;
    let timerId: number | null = null;
    const isMirrored = facingMode === "user";

    const tick = async () => {
      if (cancelled || savingRef.current) return;
      const video = videoRef.current;
      const capCanvas = captureCanvasRef.current;
      const overlay = overlayCanvasRef.current;

      if (!video || !capCanvas || !overlay || video.readyState < 2 || video.videoWidth === 0) {
        timerId = window.setTimeout(() => void tick(), 140);
        return;
      }

      const W = 280;
      const H = 280;
      if (capCanvas.width !== W) capCanvas.width = W;
      if (capCanvas.height !== H) capCanvas.height = H;
      if (overlay.width !== W) overlay.width = W;
      if (overlay.height !== H) overlay.height = H;

      const ctx = capCanvas.getContext("2d", { willReadFrequently: true });
      if (!ctx) return;

      // Center square crop matching viewfinder 1:1
      const vw = video.videoWidth;
      const vh = video.videoHeight;
      const side = Math.min(vw, vh);
      const sx = Math.floor((vw - side) / 2);
      const sy = Math.floor((vh - side) / 2);
      ctx.drawImage(video, sx, sy, side, side, 0, 0, W, H);

      try {
        const res = await detectNeuralFaceFrame(capCanvas, true);
        if (cancelled || savingRef.current) return;

        setFaceVisible(res.faceDetected);

        if (res.qualityHint === "DARK") {
          drawFaceOverlay(overlay, null, "warning", isMirrored);
          setFaceHint(
            lang === "bn"
              ? "ক্যামেরা অন্ধকার! একটু আলোতে মুখ ধরুন"
              : "Too dark! Move toward clearer lighting"
          );
          timerId = window.setTimeout(() => void tick(), 220);
          return;
        }

        if (!res.faceDetected || !res.descriptor) {
          drawFaceOverlay(overlay, null, "idle", isMirrored);
          setFaceMismatchAlert(false);
          passStreakRef.current = Math.max(0, passStreakRef.current - 1);
          setFaceHint(
            lang === "bn"
              ? "মুখ শনাক্ত হয়নি — ফ্রেমের মাঝে মুখ রাখুন"
              : "No face detected — position your face in the frame"
          );
          const targetCount =
            runModeRef.current === "ENROLL" || runModeRef.current === "ADMIN_ENROLL"
              ? ENROLL_TARGET_FRAMES
              : VERIFY_REQUIRED_FRAMES;
          setProgressPct(Math.round((passStreakRef.current / targetCount) * 100));
          timerId = window.setTimeout(() => void tick(), 180);
          return;
        }

        // Real randomized liveness challenge (ENROLL accepts blink OR head turn; VERIFY enforces the assigned random action)
        const activeChallenge = challengeRef.current;
        const enforceRandom = runModeRef.current === "VERIFY";
        if (res.ear !== null && (!enforceRandom || activeChallenge === "BLINK")) {
          if (res.ear > 0.242) eyeOpenSeenRef.current = true;
          if (eyeOpenSeenRef.current && res.ear < 0.215) eyeClosedSeenRef.current = true;
          if (eyeClosedSeenRef.current && res.ear > 0.232) {
            livenessPassedRef.current = true;
            setLivenessOk(true);
          }
        }
        if (res.yawRatio !== null) {
          if (baselineYawRef.current === null) {
            baselineYawRef.current = res.yawRatio;
          } else {
            const delta = res.yawRatio - baselineYawRef.current;
            if (!enforceRandom) {
              if (Math.abs(delta) >= 0.08) {
                livenessPassedRef.current = true;
                setLivenessOk(true);
              }
            } else if (activeChallenge === "TURN_LEFT") {
              const passed = isMirrored ? delta >= 0.068 : delta <= -0.068;
              if (passed) {
                livenessPassedRef.current = true;
                setLivenessOk(true);
              }
            } else if (activeChallenge === "TURN_RIGHT") {
              const passed = isMirrored ? delta <= -0.068 : delta >= 0.068;
              if (passed) {
                livenessPassedRef.current = true;
                setLivenessOk(true);
              }
            }
          }
        }

        // Guidance for positioning (keep overlay visible so user sees tracking!)
        if (
          res.qualityHint === "MULTIPLE_FACES" ||
          res.qualityHint === "TOO_FAR" ||
          res.qualityHint === "TOO_CLOSE" ||
          res.qualityHint === "OFF_CENTER"
        ) {
          drawFaceOverlay(overlay, res, "warning", isMirrored);
          const msg =
            res.qualityHint === "MULTIPLE_FACES"
              ? lang === "bn"
                ? "একাধিক মুখ দেখা যাচ্ছে — শুধু একজনের মুখ সামনে রাখুন"
                : "Multiple faces detected — keep only one face centered"
              : res.qualityHint === "TOO_FAR"
                ? lang === "bn"
                  ? "মুখ ক্যামেরার একটু কাছে আনুন"
                  : "Move slightly closer to the camera"
                : res.qualityHint === "TOO_CLOSE"
                  ? lang === "bn"
                    ? "ক্যামেরা থেকে সামান্য দূরে যান"
                    : "Move slightly back from the camera"
                  : lang === "bn"
                    ? "মুখটি ঠিক ফ্রেমের মাঝখানে আনুন"
                    : "Center your face inside the frame";
          setFaceHint(msg);
          timerId = window.setTimeout(() => void tick(), 180);
          return;
        }

        const m = runModeRef.current;

        // MODE A: Enrollment (Employee self-enroll OR Admin enrolling worker)
        if (m === "ENROLL" || m === "ADMIN_ENROLL") {
          drawFaceOverlay(overlay, res, "scanning", isMirrored);
          setFaceMismatchAlert(false);
          enrollSamplesRef.current.push(res.descriptor);
          if (enrollSamplesRef.current.length > ENROLL_TARGET_FRAMES) {
            enrollSamplesRef.current.shift();
          }
          const collected = enrollSamplesRef.current.length;
          passStreakRef.current = collected;

          // Admin enroll doesn't block waiting for worker blink if worker holds still;
          // self-enroll requires gentle blink or slight head turn after sample 3.
          const needLiveness = m === "ENROLL";
          const pct = needLiveness
            ? Math.min(
                100,
                Math.round(
                  (collected / ENROLL_TARGET_FRAMES) * 75 +
                    (livenessPassedRef.current ? 25 : 0)
                )
              )
            : Math.min(100, Math.round((collected / ENROLL_TARGET_FRAMES) * 100));
          setProgressPct(pct);

          if (collected >= ENROLL_TARGET_FRAMES && (!needLiveness || livenessPassedRef.current)) {
            const built = buildConsistentNeuralDescriptor(
              enrollSamplesRef.current,
              3,
              0.46
            );
            if (!built.descriptor) {
              enrollSamplesRef.current = [];
              passStreakRef.current = 0;
              setFaceHint(
                lang === "bn"
                  ? "স্যাম্পল অস্পষ্ট ছিল — মুখ স্থির রেখে আবার চেষ্টা করুন"
                  : "Unstable samples — hold steady and retry"
              );
              timerId = window.setTimeout(() => void tick(), 220);
              return;
            }
            if (!onEnrollFace) {
              setCamPhase("ERROR");
              setCamError("Enrollment handler missing.");
              return;
            }
            savingRef.current = true;
            setCamPhase("SAVING");
            drawFaceOverlay(overlay, res, "matched", isMirrored);
            setFaceHint(
              lang === "bn"
                ? "১২৮-ডি AI ফেস প্রোফাইল সংরক্ষণ হচ্ছে..."
                : "Saving 128-D AI face profile..."
            );
            try {
              await onEnrollFace(built.descriptor);
              if (!cancelled) {
                enrolledThisRunRef.current = true;
                targetDescriptorRef.current = built.descriptor;
                setMatchPct(built.consistencyPct);
                setProgressPct(100);
                setCamPhase("VERIFIED");
                setFaceHint(
                  lang === "bn"
                    ? `${employeeName}-এর AI ফেস সফলভাবে নিবন্ধিত হয়েছে!`
                    : `AI face profile enrolled for ${employeeName}!`
                );
              }
            } catch (err) {
              if (!cancelled) {
                savingRef.current = false;
                enrollSamplesRef.current = [];
                passStreakRef.current = 0;
                setCamPhase("ERROR");
                setCamError(
                  err instanceof Error
                    ? err.message
                    : lang === "bn"
                      ? "ফেস এনরোল ব্যর্থ হয়েছে।"
                      : "Face enrollment failed."
                );
              }
            }
            return;
          }

          if (collected >= ENROLL_TARGET_FRAMES && needLiveness && !livenessPassedRef.current) {
            setFaceHint(
              lang === "bn"
                ? "লাইভ নিশ্চিত করতে একবার চোখ পলক ফেলুন বা সামান্য মাথা ঘোরান..."
                : "Blink once or gently turn your head to confirm liveness..."
            );
          } else {
            setFaceHint(
              lang === "bn"
                ? `AI ফেস স্ক্যান হচ্ছে (${formatNumber(collected, nf)}/${formatNumber(ENROLL_TARGET_FRAMES, nf)}) — স্থির থাকুন...`
                : `Scanning face (${collected}/${ENROLL_TARGET_FRAMES}) — hold steady...`
            );
          }
          timerId = window.setTimeout(() => void tick(), 200);
          return;
        }

        // MODE B: Identity Matching Verification (Employee OR Admin Test)
        const targetVec = targetDescriptorRef.current;
        if (!targetVec || !isNeuralFaceDescriptor(targetVec)) {
          setCamPhase("ERROR");
          setCamError("Enrolled neural descriptor missing.");
          return;
        }

        const cmp = compareNeuralDescriptors(targetVec, res.descriptor, NEURAL_MATCH_MAX_DISTANCE);
        recentDistancesRef.current.push(cmp.distance);
        if (recentDistancesRef.current.length > 3) {
          recentDistancesRef.current.shift();
        }
        const bestDist = Math.min(...recentDistancesRef.current);
        const bestCmp = compareNeuralDescriptors(targetVec, res.descriptor, NEURAL_MATCH_MAX_DISTANCE);
        const effectivePct = Math.round(
          bestDist <= NEURAL_MATCH_MAX_DISTANCE
            ? Math.max(bestCmp.similarityPct, 100 - (bestDist / NEURAL_MATCH_MAX_DISTANCE) * 22)
            : bestCmp.similarityPct
        );
        const matched = bestDist <= NEURAL_MATCH_MAX_DISTANCE;

        setMatchPct(effectivePct);
        setMatchDist(Math.round(bestDist * 100) / 100);

        if (!matched) {
          passStreakRef.current = Math.max(0, passStreakRef.current - 1);
          setFaceMismatchAlert(true);
          drawFaceOverlay(overlay, res, "mismatch", isMirrored);
          setFaceHint(
            lang === "bn"
              ? `মুখ মিলছে না (${formatNumber(effectivePct, nf)}%) — ${employeeName}-এর মুখ সামনে রাখুন`
              : `Face mismatch (${effectivePct}%) — show ${employeeName}'s face`
          );
          setProgressPct(Math.round((passStreakRef.current / VERIFY_REQUIRED_FRAMES) * 100));
          timerId = window.setTimeout(() => void tick(), 200);
          return;
        }

        setFaceMismatchAlert(false);
        passStreakRef.current = Math.min(VERIFY_REQUIRED_FRAMES, passStreakRef.current + 1);
        drawFaceOverlay(overlay, res, "matched", isMirrored);

        const needLiveness = m === "VERIFY";
        const pct = needLiveness
          ? Math.min(
              100,
              Math.round(
                (passStreakRef.current / VERIFY_REQUIRED_FRAMES) * 75 +
                  (livenessPassedRef.current ? 25 : 0)
              )
            )
          : Math.min(100, Math.round((passStreakRef.current / VERIFY_REQUIRED_FRAMES) * 100));
        setProgressPct(pct);

        if (passStreakRef.current >= VERIFY_REQUIRED_FRAMES && (!needLiveness || livenessPassedRef.current)) {
          setCamPhase("VERIFIED");
          setFaceHint(
            lang === "bn"
              ? `✅ AI ফেস ম্যাচ নিশ্চিত (${formatNumber(effectivePct, nf)}%)!`
              : `✅ AI face matched (${effectivePct}%)!`
          );
          return;
        }

        if (passStreakRef.current >= VERIFY_REQUIRED_FRAMES && needLiveness && !livenessPassedRef.current) {
          const actionText = getChallengeLabel(challengeRef.current, lang);
          setFaceHint(
            lang === "bn"
              ? `মুখ মিলেছে (${formatNumber(effectivePct, nf)}%) — এখন: ${actionText}`
              : `Face matched (${effectivePct}%) — now: ${actionText}`
          );
        } else {
          setFaceHint(
            lang === "bn"
              ? `মুখ মিলেছে (${formatNumber(effectivePct, nf)}%) — নিশ্চিত হচ্ছে...`
              : `Matching (${effectivePct}%) — verifying...`
          );
        }
        timerId = window.setTimeout(() => void tick(), 180);
      } catch {
        if (!cancelled) {
          timerId = window.setTimeout(() => void tick(), 280);
        }
      }
    };

    timerId = window.setTimeout(() => void tick(), 150);

    return () => {
      cancelled = true;
      if (timerId !== null) window.clearTimeout(timerId);
    };
  }, [open, camPhase, facingMode, lang, nf, employeeName, onEnrollFace]);

  // Complete verification automatically once face check passes AND GPS is OK (or skipped for Admin)
  useEffect(() => {
    if (!open || camPhase !== "VERIFIED" || submittingRef.current || !onVerified) {
      return;
    }
    const gpsReady = !requireGps || gpsState.status === "OK";
    if (!gpsReady) return;

    submittingRef.current = true;
    setSubmitting(true);
    const m = runModeRef.current;
    void onVerified({
      method: m === "ADMIN_VERIFY" || m === "ADMIN_ENROLL" ? "ADMIN_FACE_TEST" : "LIVE_FACE_GPS",
      latitude: gpsState.lat,
      longitude: gpsState.lng,
      accuracy: gpsState.accuracy,
      distanceMeters: gpsState.distanceMeters,
      matchScorePct: matchPct ?? undefined,
      matchDistance: matchDist ?? undefined,
      justEnrolled: enrolledThisRunRef.current,
    }).finally(() => {
      setSubmitting(false);
    });
  }, [open, camPhase, requireGps, gpsState, matchPct, matchDist, onVerified]);

  if (!open) return null;

  const isEnrollMode = resolvedMode === "ENROLL" || resolvedMode === "ADMIN_ENROLL";
  const isAdminMode = resolvedMode === "ADMIN_ENROLL" || resolvedMode === "ADMIN_VERIFY";
  const graceMins = Math.floor(Math.max(0, remainingGraceSec) / 60);
  const graceSecs = Math.max(0, remainingGraceSec) % 60;

  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center p-4 pt-[calc(1rem+var(--stm-safe-top))] bg-black/75 backdrop-blur-sm animate-stm-backdrop">
      <div className="w-full max-w-md rounded-2xl stm-card p-5 sm:p-6 space-y-4 shadow-2xl animate-stm-modal max-h-[93vh] overflow-y-auto">
        {/* Header */}
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div
              className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                isEnrollMode
                  ? "bg-sky-500/15 text-sky-600 dark:text-sky-300"
                  : "bg-emerald-500/15 text-emerald-600 dark:text-teal-300"
              }`}
            >
              {isEnrollMode ? <ScanFace className="w-5 h-5" /> : <UserCheck className="w-5 h-5" />}
            </div>
            <div>
              <h2 className="text-sm sm:text-base font-extrabold text-[#0F172A] dark:text-white">
                {resolvedMode === "ADMIN_ENROLL"
                  ? lang === "bn"
                    ? "অ্যাডমিন AI ফেস স্ক্যান ও এনরোল"
                    : "Admin AI Face Scan & Enroll"
                  : resolvedMode === "ADMIN_VERIFY"
                    ? lang === "bn"
                      ? "অ্যাডমিন AI ফেস ম্যাচ টেস্ট"
                      : "Admin AI Face Match Test"
                    : isEnrollMode
                      ? legacyUpgradeNotice
                        ? lang === "bn"
                          ? "AI ফেস আপগ্রেড (১২৮-ডি)"
                          : "Upgrade to AI Face (128-D)"
                        : lang === "bn"
                          ? "প্রথমবার AI ফেস এনরোলমেন্ট"
                          : "First-Time AI Face Enroll"
                      : lang === "bn"
                        ? "লাইভ AI ফেস ম্যাচ ও GPS যাচাই"
                        : "Live AI Face & GPS Check"}
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-300/80">
                {employeeName}
                {isMandatoryChallenge
                  ? lang === "bn"
                    ? " · ৩ ঘণ্টা একটানা শিফট যাচাই"
                    : " · 3h Continuous Shift Check"
                  : isAdminMode
                    ? lang === "bn"
                      ? " · সামনের বা পেছনের ক্যামেরায় স্ক্যান করুন"
                      : " · Use front or rear camera to scan"
                    : lang === "bn"
                      ? " · অফলাইন নিউরাল ১২৮-ডি রিকগনিশন"
                      : " · Offline Neural 128-D Recognition"}
              </p>
            </div>
          </div>

          {!isMandatoryChallenge && onClose && (
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Mode / Upgrade Status Banner */}
        <div
          className={`rounded-xl border px-3 py-2 text-[11px] flex items-center justify-between gap-2 ${
            legacyUpgradeNotice
              ? "border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300"
              : isEnrollMode
                ? "border-sky-500/35 bg-sky-500/10 text-sky-700 dark:text-sky-300"
                : "border-teal-500/35 bg-emerald-500/10 text-emerald-700 dark:text-teal-300"
          }`}
        >
          <span className="font-semibold">
            {legacyUpgradeNotice
              ? lang === "bn"
                ? "পুরনো ৬৪-ডি টেমপ্লেট পাওয়া গেছে — নির্ভুল ম্যাচিংয়ের জন্য এখন ১২৮-ডি AI ফেসে আপগ্রেড হচ্ছে।"
                : "Legacy 64-D template found — upgrading to accurate 128-D AI face profile."
              : isEnrollMode
                ? lang === "bn"
                  ? "১২৮-ডি AI মডেল আপনার মুখের আসল গঠন সংরক্ষণ করবে (আলো বা ব্যাকগ্রাউন্ড বদলালেও নির্ভুল কাজ করে)।"
                  : "128-D AI model stores true facial geometry (works across lighting & backgrounds)."
                : lang === "bn"
                  ? `AI প্রোফাইল সক্রিয় (${
                      faceEnrolledAt
                        ? `${formatDateDhaka(getDhakaDateParts(faceEnrolledAt).dateStr, lang, nf)} · ${formatTimeDhaka(faceEnrolledAt, lang, nf)}`
                        : "১২৮-ডি"
                    })`
                  : `AI Profile Active (${
                      faceEnrolledAt
                        ? `${formatDateDhaka(getDhakaDateParts(faceEnrolledAt).dateStr, lang, nf)} · ${formatTimeDhaka(faceEnrolledAt, lang, nf)}`
                        : "128-D"
                    })`}
          </span>
          {matchPct !== null && !isEnrollMode && (
            <span
              className={`font-mono-tabular font-extrabold shrink-0 ${
                matchPct >= NEURAL_MATCH_THRESHOLD_PCT
                  ? "text-emerald-600 dark:text-teal-300"
                  : "text-rose-500"
              }`}
            >
              {formatNumber(matchPct, nf)}%
            </span>
          )}
        </div>

        {isMandatoryChallenge && (
          <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-300 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 shrink-0 text-amber-500" />
              <span>
                {lang === "bn"
                  ? "একটানা ৩ ঘণ্টা টাইম চালু থাকায় ৫ মিনিটের মধ্যে লাইভ AI ফেস ও GPS যাচাই প্রয়োজন।"
                  : "3 continuous shift hours reached. Verify AI face & GPS within 5 minutes."}
              </span>
            </div>
            <span className="font-mono-tabular font-extrabold shrink-0">
              {formatNumber(graceMins, nf)}:{String(graceSecs).padStart(2, "0")}
            </span>
          </div>
        )}

        {/* Camera Viewfinder with Real 68-Point Landmark Mesh Overlay */}
        <div className="flex flex-col items-center space-y-2.5">
          <div
            className={`relative w-60 h-60 sm:w-64 sm:h-64 rounded-2xl overflow-hidden border-2 bg-slate-950 flex items-center justify-center shadow-lg transition-colors ${
              faceMismatchAlert
                ? "border-rose-500 shadow-rose-900/30"
                : camPhase === "VERIFIED"
                  ? "border-emerald-400 shadow-emerald-900/30"
                  : faceVisible
                    ? "border-teal-400/80 shadow-teal-900/25"
                    : "border-[#24334F]"
            }`}
          >
            <video
              ref={videoRef}
              playsInline
              muted
              autoPlay
              className={`w-full h-full object-cover ${facingMode === "user" ? "scale-x-[-1]" : ""}`}
            />
            <canvas ref={captureCanvasRef} className="hidden" />
            <canvas
              ref={overlayCanvasRef}
              className="absolute inset-0 w-full h-full pointer-events-none"
            />

            {/* Subtle Center Guide Ring when waiting for face */}
            {!faceVisible && camPhase === "SCANNING" && (
              <svg
                viewBox="0 0 100 100"
                className="absolute inset-0 w-full h-full pointer-events-none"
              >
                <ellipse
                  cx="50"
                  cy="49"
                  rx="27"
                  ry="34"
                  fill="none"
                  stroke="#2DD4BF"
                  strokeOpacity="0.55"
                  strokeWidth="1.2"
                  strokeDasharray="3 3"
                />
              </svg>
            )}

            {/* Loading AI Spinner Overlay */}
            {(camPhase === "STARTING" || camPhase === "LOADING_AI" || camPhase === "SAVING") && (
              <div className="absolute inset-0 bg-[#0B1120]/65 backdrop-blur-[2px] flex flex-col items-center justify-center gap-2 text-white p-4 text-center">
                <div className="w-8 h-8 border-2 border-teal-400 border-t-transparent rounded-full animate-spin" />
                <span className="text-[11px] font-semibold leading-snug">{faceHint}</span>
              </div>
            )}

            {/* Verified Success Overlay */}
            {camPhase === "VERIFIED" && (
              <div className="absolute inset-0 bg-emerald-600/40 backdrop-blur-[1px] flex flex-col items-center justify-center gap-1.5 text-white">
                <CheckCircle2 className="w-12 h-12 drop-shadow-md" />
                <span className="text-xs font-extrabold tracking-wide drop-shadow">
                  {isEnrollMode
                    ? lang === "bn"
                      ? "এনরোল সম্পন্ন!"
                      : "Enrolled!"
                    : lang === "bn"
                      ? "মুখ মিলেছে!"
                      : "Verified!"}
                </span>
              </div>
            )}

            {/* Camera Flip Button (Front / Rear) */}
            {(camPhase === "SCANNING" || camPhase === "ERROR" || camPhase === "LOADING_AI") && (
              <button
                type="button"
                onClick={handleSwitchCamera}
                title={lang === "bn" ? "ক্যামেরা পরিবর্তন করুন" : "Switch camera"}
                className="absolute top-2.5 right-2.5 w-9 h-9 rounded-xl bg-black/55 hover:bg-black/75 border border-white/20 text-white flex items-center justify-center backdrop-blur-sm transition-transform active:scale-95"
              >
                <SwitchCamera className="w-4 h-4" />
              </button>
            )}

            {/* AI Engine Status Chip inside frame bottom-left */}
            {aiStatus.ready && camPhase === "SCANNING" && (
              <div className="absolute bottom-2 left-2 px-2 py-0.5 rounded-md bg-black/60 border border-white/15 text-[10px] font-mono-tabular text-teal-300 flex items-center gap-1 backdrop-blur-sm">
                <Cpu className="w-3 h-3" />
                <span>AI {aiStatus.backend.toUpperCase()}</span>
              </div>
            )}
          </div>

          {/* Random Live Liveness Challenge Banner (VERIFY mode) */}
          {resolvedMode === "VERIFY" && (camPhase === "SCANNING" || camPhase === "VERIFIED") && (
            <div
              className={`w-full max-w-[17rem] rounded-xl border px-3 py-2 flex items-center justify-between gap-2 text-xs font-bold transition-colors ${
                livenessOk
                  ? "border-emerald-500/50 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                  : "border-amber-500/50 bg-amber-500/10 text-amber-700 dark:text-amber-300"
              }`}
            >
              <span className="inline-flex items-center gap-1.5 min-w-0">
                <span className="text-sm shrink-0">
                  {livenessOk
                    ? "✅"
                    : livenessChallenge === "BLINK"
                      ? "👁"
                      : livenessChallenge === "TURN_LEFT"
                        ? "⬅️"
                        : "➡️"}
                </span>
                <span className="truncate">
                  {livenessOk
                    ? lang === "bn"
                      ? "লাইভ অ্যাকশন নিশ্চিত হয়েছে"
                      : "Live check passed"
                    : getChallengeLabel(livenessChallenge, lang)}
                </span>
              </span>
              {!livenessOk && camPhase === "SCANNING" && (
                <button
                  type="button"
                  onClick={handleRerollChallenge}
                  title={lang === "bn" ? "অন্য অ্যাকশন নিন" : "Try another action"}
                  className="shrink-0 w-7 h-7 rounded-lg border border-amber-500/40 bg-white/60 dark:bg-slate-900/60 hover:bg-amber-500/20 flex items-center justify-center transition-transform active:scale-95"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          )}

          {/* Progress Bar */}
          <div className="w-60 sm:w-64 h-2 rounded-full bg-slate-200 dark:bg-[#0B1120] overflow-hidden border border-[#D5DFEC] dark:border-[#24334F]">
            <div
              className={`h-full transition-all duration-200 ${
                faceMismatchAlert
                  ? "bg-rose-500"
                  : "bg-gradient-to-r from-emerald-500 via-teal-400 to-sky-400"
              }`}
              style={{ width: `${Math.max(0, Math.min(100, progressPct))}%` }}
            />
          </div>

          {/* Live Status Hint */}
          <div className="text-center space-y-1">
            <div
              className={`text-xs font-bold leading-snug ${
                faceMismatchAlert
                  ? "text-rose-500"
                  : camError
                    ? "text-rose-500"
                    : "text-[#0F172A] dark:text-slate-100"
              }`}
            >
              {camError || faceHint}
            </div>

            {/* Compact Live Diagnostic Chips */}
            <div className="flex flex-wrap items-center justify-center gap-1.5 pt-0.5 text-[10px] font-semibold">
              <span
                className={`px-2 py-0.5 rounded-md border ${
                  faceVisible
                    ? "border-teal-500/40 bg-teal-500/10 text-teal-700 dark:text-teal-300"
                    : "border-[#D5DFEC] dark:border-[#24334F] text-slate-500"
                }`}
              >
                {faceVisible
                  ? lang === "bn"
                    ? "মুখ লকড"
                    : "Face Locked"
                  : lang === "bn"
                    ? "মুখ খুঁজছে"
                    : "Searching"}
              </span>
              {!isAdminMode && (
                <span
                  className={`px-2 py-0.5 rounded-md border ${
                    livenessOk
                      ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                      : "border-[#D5DFEC] dark:border-[#24334F] text-slate-500"
                  }`}
                >
                  {livenessOk
                    ? lang === "bn"
                      ? "লাইভ OK"
                      : "Liveness OK"
                    : lang === "bn"
                      ? "পলক/ঘোরান"
                      : "Blink/Turn"}
                </span>
              )}
              <span className="px-2 py-0.5 rounded-md border border-[#D5DFEC] dark:border-[#24334F] font-mono-tabular text-slate-600 dark:text-slate-300">
                {formatNumber(progressPct, nf)}%
              </span>
              {matchPct !== null && !isEnrollMode && (
                <span
                  className={`px-2 py-0.5 rounded-md border font-mono-tabular ${
                    matchPct >= NEURAL_MATCH_THRESHOLD_PCT
                      ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                      : "border-rose-500/40 bg-rose-500/10 text-rose-500"
                  }`}
                >
                  {lang === "bn" ? "মিল" : "Match"} {formatNumber(matchPct, nf)}%
                  {matchDist !== null ? ` (d=${matchDist.toFixed(2)})` : ""}
                </span>
              )}
            </div>
          </div>

          {/* Retry Camera / Rescan Actions */}
          {(camPhase === "PERMISSION_DENIED" || camPhase === "ERROR" || faceMismatchAlert) && (
            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => void startPipeline(facingMode)}
                className="min-h-[38px] px-4 rounded-xl stm-btn-primary text-white text-xs font-bold inline-flex items-center gap-1.5"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>{lang === "bn" ? "পুনরায় স্ক্যান করুন" : "Retry Scan"}</span>
              </button>
              <button
                type="button"
                onClick={handleSwitchCamera}
                className="min-h-[38px] px-3 rounded-xl border border-[#D5DFEC] dark:border-[#24334F] text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <SwitchCamera className="w-3.5 h-3.5" />
                <span>
                  {facingMode === "user"
                    ? lang === "bn"
                      ? "পিছনের ক্যামেরা"
                      : "Rear Cam"
                    : lang === "bn"
                      ? "সামনের ক্যামেরা"
                      : "Front Cam"}
                </span>
              </button>
            </div>
          )}
        </div>

        {/* GPS Status Row (Employee mode only) */}
        {requireGps && (
          <div
            className={`rounded-xl border p-3 text-xs flex items-center justify-between gap-2 ${
              gpsState.status === "OK"
                ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                : gpsState.status === "FAIL"
                  ? "border-rose-500/40 bg-rose-500/10 text-rose-500"
                  : "border-[#D5DFEC] dark:border-[#24334F] bg-slate-50 dark:bg-[#0B1120] text-slate-500"
            }`}
          >
            <div className="flex items-center gap-2 min-w-0">
              <MapPin className="w-4 h-4 shrink-0" />
              <span className="truncate">
                {gpsState.status === "OK"
                  ? lang === "bn"
                    ? `দোকানের GPS যাচাই সম্পন্ন${
                        gpsState.distanceMeters !== null ? ` (${gpsState.distanceMeters}m)` : ""
                      }`
                    : `Shop GPS Verified${
                        gpsState.distanceMeters !== null ? ` (${gpsState.distanceMeters}m)` : ""
                      }`
                  : gpsState.status === "FAIL"
                    ? gpsState.error
                    : lang === "bn"
                      ? "দোকানের লাইভ GPS যাচাই হচ্ছে..."
                      : "Verifying live shop GPS..."}
              </span>
            </div>
            {gpsState.status === "FAIL" && (
              <button
                type="button"
                onClick={checkLiveGps}
                className="px-2.5 py-1 rounded-lg bg-rose-600 text-white text-[11px] font-bold shrink-0"
              >
                {lang === "bn" ? "রিফ্রেশ" : "Retry"}
              </button>
            )}
          </div>
        )}

        {/* Done Button when Admin completes enroll/verify (if parent keeps modal open) */}
        {camPhase === "VERIFIED" && isAdminMode && onClose && (
          <button
            type="button"
            onClick={onClose}
            className="w-full min-h-[42px] rounded-xl stm-btn-primary text-white text-xs font-bold inline-flex items-center justify-center gap-1.5"
          >
            <CheckCircle2 className="w-4 h-4" />
            <span>{lang === "bn" ? "সম্পন্ন — বন্ধ করুন" : "Done — Close"}</span>
          </button>
        )}

        {/* Hardware-absent fallback ONLY when device genuinely has NO camera hardware */}
        {camPhase === "NO_CAMERA" && (!requireGps || gpsState.status === "OK") && onVerified && (
          <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-3.5 space-y-2.5">
            <div className="text-[11px] text-amber-700 dark:text-amber-300 font-medium">
              {lang === "bn"
                ? `ক্যামেরাবিহীন ডিভাইস শনাক্ত: জরুরি GPS কোড (${fallbackCode}) লিখে নিশ্চিত করুন:`
                : `No camera hardware detected: enter fallback code ${fallbackCode}:`}
            </div>
            <div className="flex gap-2">
              <input
                type="text"
                inputMode="numeric"
                value={fallbackInput}
                onChange={(e) => setFallbackInput(e.target.value)}
                placeholder={fallbackCode}
                className="flex-1 h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#131C31] text-xs font-mono-tabular"
              />
              <button
                type="button"
                disabled={submitting || fallbackInput.trim() !== fallbackCode}
                onClick={() => {
                  if (submittingRef.current) return;
                  submittingRef.current = true;
                  setSubmitting(true);
                  void onVerified({
                    method: "FALLBACK_GPS",
                    latitude: gpsState.lat,
                    longitude: gpsState.lng,
                    accuracy: gpsState.accuracy,
                    distanceMeters: gpsState.distanceMeters,
                  }).finally(() => setSubmitting(false));
                }}
                className="h-10 px-4 rounded-xl stm-btn-primary disabled:opacity-50 text-white text-xs font-bold inline-flex items-center gap-1.5"
              >
                <ShieldCheck className="w-4 h-4" />
                <span>{lang === "bn" ? "নিশ্চিত" : "Confirm"}</span>
              </button>
            </div>
          </div>
        )}

        {isMandatoryChallenge && onEndShiftInstead && (
          <button
            type="button"
            onClick={onEndShiftInstead}
            className="w-full min-h-[40px] rounded-xl border border-[#D5DFEC] dark:border-[#24334F] text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            {lang === "bn"
              ? "আমি দোকানে নেই — এখনই শিফট Check-Out করুন"
              : "Not at shop — Check Out shift now"}
          </button>
        )}
      </div>
    </div>
  );
};
