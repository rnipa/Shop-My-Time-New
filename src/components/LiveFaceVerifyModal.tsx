import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Camera,
  CheckCircle2,
  MapPin,
  RefreshCw,
  ScanFace,
  ShieldAlert,
  ShieldCheck,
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
  FACE_MATCH_THRESHOLD,
  analyzeLiveFaceFrame,
  buildConsistentEnrollmentDescriptor,
  compareBestCandidate,
  isValidFaceDescriptor,
} from "../utils/faceBiometrics";

interface LiveFaceVerifyModalProps {
  open: boolean;
  lang: "bn" | "en";
  nf: NumberFormatMode;
  employeeName: string;
  enrolledDescriptor?: number[] | null;
  faceEnrolledAt?: number | null;
  shopLat: number | null;
  shopLng: number | null;
  geofenceRadius: number;
  isMandatoryChallenge: boolean;
  remainingGraceSec: number;
  onEnrollFace: (descriptor: number[]) => Promise<void>;
  onVerified: (result: {
    method: "LIVE_FACE_GPS" | "FALLBACK_GPS";
    latitude: number;
    longitude: number;
    accuracy: number;
    distanceMeters: number | null;
    matchScorePct?: number;
    justEnrolled?: boolean;
  }) => Promise<void>;
  onClose?: () => void;
  onEndShiftInstead?: () => void;
}

type CameraPhase =
  | "STARTING"
  | "SCANNING"
  | "VERIFIED"
  | "NO_CAMERA"
  | "PERMISSION_DENIED"
  | "ERROR";

const REQUIRED_FRAMES = 5;
const ENROLL_TARGET_FRAMES = 6;

export const LiveFaceVerifyModal: React.FC<LiveFaceVerifyModalProps> = ({
  open,
  lang,
  nf,
  employeeName,
  enrolledDescriptor,
  faceEnrolledAt,
  shopLat,
  shopLng,
  geofenceRadius,
  isMandatoryChallenge,
  remainingGraceSec,
  onEnrollFace,
  onVerified,
  onClose,
  onEndShiftInstead,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const prevFrameRef = useRef<Uint8ClampedArray | null>(null);
  const passStreakRef = useRef(0);
  const motionSeenRef = useRef(false);
  const enrollSamplesRef = useRef<number[][]>([]);
  const recentMatchScoresRef = useRef<number[]>([]);
  const enrollingInFlightRef = useRef(false);
  const enrolledThisRunRef = useRef(false);
  const submittingRef = useRef(false);

  const isEnrollMode = !isValidFaceDescriptor(enrolledDescriptor);

  const [camPhase, setCamPhase] = useState<CameraPhase>("STARTING");
  const [camError, setCamError] = useState("");
  const [livenessPct, setLivenessPct] = useState(0);
  const [matchPct, setMatchPct] = useState<number | null>(null);
  const [faceMismatchAlert, setFaceMismatchAlert] = useState(false);
  const [faceHint, setFaceHint] = useState("");
  const [gpsState, setGpsState] = useState<{
    status: "CHECKING" | "OK" | "FAIL";
    lat: number;
    lng: number;
    accuracy: number;
    distanceMeters: number | null;
    error?: string;
  }>({
    status: "CHECKING",
    lat: 0,
    lng: 0,
    accuracy: 0,
    distanceMeters: null,
  });

  // Fallback numeric challenge ONLY when no camera hardware exists and not enrolled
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
  }, []);

  const checkLiveGps = useCallback(() => {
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
        const allowedDist = Math.max(15, (geofenceRadius || 15) + 12);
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
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
    );
  }, [shopLat, shopLng, geofenceRadius, lang]);

  const startCamera = useCallback(async () => {
    stopCamera();
    passStreakRef.current = 0;
    motionSeenRef.current = false;
    prevFrameRef.current = null;
    enrollSamplesRef.current = [];
    recentMatchScoresRef.current = [];
    enrollingInFlightRef.current = false;
    enrolledThisRunRef.current = false;
    setLivenessPct(0);
    setMatchPct(null);
    setFaceMismatchAlert(false);
    setCamError("");
    setCamPhase("STARTING");
    setFaceHint(
      lang === "bn" ? "ফ্রন্ট ক্যামেরা চালু হচ্ছে..." : "Starting front camera..."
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
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: "user",
          width: { ideal: 480 },
          height: { ideal: 480 },
        },
        audio: false,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => undefined);
      }
      setCamPhase("SCANNING");
      setFaceHint(
        isEnrollMode
          ? lang === "bn"
            ? "প্রথমবার ফেস এনরোল: বৃত্তের মাঝে মুখ রাখুন ও সামান্য মাথা নাড়ুন"
            : "First-Time Enroll: center face in oval & move head slightly"
          : lang === "bn"
            ? "মুখ মেলানো হচ্ছে: ক্যামেরার দিকে তাকান ও সামান্য পলক ফেলুন"
            : "Face Match: look at camera & blink or move slightly"
      );
    } catch (err) {
      const name = err instanceof Error ? err.name : "";
      if (name === "NotFoundError" || name === "DevicesNotFoundError") {
        setCamPhase("NO_CAMERA");
        setCamError(
          lang === "bn"
            ? "এই ডিভাইসে কোনো ফ্রন্ট ক্যামেরা পাওয়া যায়নি।"
            : "No camera hardware found on this device."
        );
      } else if (name === "NotAllowedError" || name === "PermissionDeniedError") {
        setCamPhase("PERMISSION_DENIED");
        setCamError(
          lang === "bn"
            ? "লাইভ ফেস ভেরিফিকেশনের জন্য ক্যামেরা অনুমতি দিন।"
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
    }
  }, [lang, stopCamera, isEnrollMode]);

  useEffect(() => {
    if (!open) {
      stopCamera();
      submittingRef.current = false;
      return;
    }
    setFallbackCode(String(Math.floor(1000 + Math.random() * 9000)));
    setFallbackInput("");
    checkLiveGps();
    void startCamera();
    return () => {
      stopCamera();
    };
  }, [open, checkLiveGps, startCamera, stopCamera]);

  // Real frame-by-frame live face enrollment OR identity matching + liveness
  useEffect(() => {
    if (!open || camPhase !== "SCANNING") return;
    let cancelled = false;

    const FaceDetectorCtor = (
      window as unknown as {
        FaceDetector?: new (opts?: { fastMode?: boolean; maxDetectedFaces?: number }) => {
          detect: (src: CanvasImageSource) => Promise<Array<{ boundingBox: DOMRectReadOnly }>>;
        };
      }
    ).FaceDetector;
    const detector = FaceDetectorCtor
      ? new FaceDetectorCtor({ fastMode: true, maxDetectedFaces: 2 })
      : null;

    const timer = window.setInterval(async () => {
      if (cancelled || enrollingInFlightRef.current) return;
      const video = videoRef.current;
      const canvas = canvasRef.current;
      if (!video || !canvas || video.readyState < 2 || video.videoWidth === 0) return;

      const W = 120;
      const H = 120;
      if (canvas.width !== W) canvas.width = W;
      if (canvas.height !== H) canvas.height = H;
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      if (!ctx) return;

      // Aspect-preserving centered square crop matching the circular viewfinder 1:1
      // Prevents 16:9 / 4:3 cameras from squashing the face and capturing extra background
      const vw = video.videoWidth;
      const vh = video.videoHeight;
      const side = Math.min(vw, vh);
      const sx = Math.floor((vw - side) / 2);
      const sy = Math.floor((vh - side) / 2);
      ctx.drawImage(video, sx, sy, side, side, 0, 0, W, H);

      let detectedBox: { x: number; y: number; width: number; height: number } | null = null;
      if (detector) {
        try {
          const faces = await detector.detect(canvas);
          if (faces.length > 0 && faces[0].boundingBox.width >= 20) {
            const b = faces[0].boundingBox;
            detectedBox = { x: b.x, y: b.y, width: b.width, height: b.height };
          }
        } catch {
          // Skin-ROI fallback remains active inside analyzeLiveFaceFrame
        }
      }

      const analysis = analyzeLiveFaceFrame(canvas, prevFrameRef.current, detectedBox);
      prevFrameRef.current = analysis.frameCopy;

      if (analysis.avgLuma < 24) {
        passStreakRef.current = Math.max(0, passStreakRef.current - 1);
        setMatchPct(null);
        setFaceMismatchAlert(false);
        setFaceHint(
          lang === "bn"
            ? "ক্যামেরা অন্ধকার! পর্যাপ্ত আলোতে মুখ ধরুন"
            : "Too dark! Face a light source"
        );
        setLivenessPct(Math.round((passStreakRef.current / REQUIRED_FRAMES) * 100));
        return;
      }

      if (analysis.stdDev < 11) {
        passStreakRef.current = Math.max(0, passStreakRef.current - 1);
        setMatchPct(null);
        setFaceMismatchAlert(false);
        setFaceHint(
          lang === "bn"
            ? "স্পষ্ট মুখ দেখা যাচ্ছে না — ক্যামেরার সামনে আসুন"
            : "No clear face visible — look into the camera"
        );
        setLivenessPct(Math.round((passStreakRef.current / REQUIRED_FRAMES) * 100));
        return;
      }

      if (analysis.avgMotion > 1.3) {
        motionSeenRef.current = true;
      }

      if (!analysis.faceDetected || !analysis.descriptor) {
        passStreakRef.current = Math.max(0, passStreakRef.current - 1);
        setMatchPct(null);
        setFaceMismatchAlert(false);
        const hintMsg =
          analysis.qualityHint === "OFF_CENTER"
            ? lang === "bn"
              ? "মুখটি ঠিক ডিম্বাকৃতি ফ্রেমের মাঝে রাখুন"
              : "Center your face inside the oval guide"
            : analysis.qualityHint === "TOO_FAR"
              ? lang === "bn"
                ? "মুখ ক্যামেরার একটু কাছে আনুন"
                : "Move your face slightly closer to camera"
              : lang === "bn"
                ? "আপনার মুখমণ্ডল গোলাকার ফ্রেমের মাঝে রাখুন"
                : "Keep your face centered inside the oval";
        setFaceHint(hintMsg);
        setLivenessPct(
          Math.round(
            (passStreakRef.current / (isEnrollMode ? ENROLL_TARGET_FRAMES : REQUIRED_FRAMES)) * 100
          )
        );
        return;
      }

      if (isEnrollMode) {
        // MODE A: First-time Biometric Face Enrollment (collect 6 consistent moving live samples)
        setFaceMismatchAlert(false);
        if (
          enrollSamplesRef.current.length === 0 ||
          analysis.avgMotion > 0.3 ||
          enrollSamplesRef.current.length < ENROLL_TARGET_FRAMES
        ) {
          enrollSamplesRef.current.push(analysis.descriptor);
          if (enrollSamplesRef.current.length > ENROLL_TARGET_FRAMES) {
            enrollSamplesRef.current.shift();
          }
        }
        passStreakRef.current = Math.min(ENROLL_TARGET_FRAMES, enrollSamplesRef.current.length);

        if (passStreakRef.current >= 3 && !motionSeenRef.current) {
          setFaceHint(
            lang === "bn"
              ? "লাইভ এনরোলমেন্টের জন্য সামান্য মাথা নাড়ুন বা পলক ফেলুন..."
              : "Move head slightly or blink to finish enrollment..."
          );
          setLivenessPct(70);
          return;
        }

        const pct = Math.min(100, Math.round((passStreakRef.current / ENROLL_TARGET_FRAMES) * 100));
        setLivenessPct(pct);

        if (passStreakRef.current >= ENROLL_TARGET_FRAMES && motionSeenRef.current) {
          const built = buildConsistentEnrollmentDescriptor(enrollSamplesRef.current, 4, 0.72);
          if (!built.descriptor) {
            enrollSamplesRef.current = [];
            passStreakRef.current = 0;
            setFaceHint(
              lang === "bn"
                ? "ছবি অস্থির বা পেছনে বেশি নড়াচড়া ছিল — মুখ স্থির রেখে আবার চেষ্টা করুন"
                : "Samples inconsistent — keep face steady inside the oval and retry"
            );
            return;
          }
          enrollingInFlightRef.current = true;
          setFaceHint(
            lang === "bn"
              ? "পরিষ্কার বায়োমেট্রিক টেমপ্লেট সংরক্ষণ হচ্ছে..."
              : "Saving clean biometric face template..."
          );
          try {
            await onEnrollFace(built.descriptor);
            if (!cancelled) {
              enrolledThisRunRef.current = true;
              setMatchPct(100);
              setCamPhase("VERIFIED");
              setFaceHint(
                lang === "bn"
                  ? "প্রথমবার ফেস এনরোল ও লাইভ যাচাই সম্পন্ন!"
                  : "First-time face enrolled & verified!"
              );
            }
          } catch (err) {
            if (!cancelled) {
              enrollSamplesRef.current = [];
              passStreakRef.current = 0;
              setCamError(err instanceof Error ? err.message : "Face enrollment failed.");
            }
          } finally {
            enrollingInFlightRef.current = false;
          }
        } else {
          setFaceHint(
            lang === "bn"
              ? `মুখ স্ক্যান হচ্ছে (${enrollSamplesRef.current.length}/${ENROLL_TARGET_FRAMES}) — সামনে তাকান...`
              : `Capturing face (${enrollSamplesRef.current.length}/${ENROLL_TARGET_FRAMES}) — look straight...`
          );
        }
        return;
      }

      // MODE B: Pose- & Lighting-Tolerant Verification (multi-shift + best-of-3 recent frames)
      const sim = compareBestCandidate(
        enrolledDescriptor || [],
        analysis.candidateDescriptors.length > 0
          ? analysis.candidateDescriptors
          : [analysis.descriptor]
      );
      recentMatchScoresRef.current.push(sim);
      if (recentMatchScoresRef.current.length > 3) {
        recentMatchScoresRef.current.shift();
      }
      const smoothedSim = Math.max(...recentMatchScoresRef.current);
      const scorePct = Math.round(smoothedSim * 100);
      setMatchPct(scorePct);

      if (smoothedSim < FACE_MATCH_THRESHOLD) {
        passStreakRef.current = Math.max(0, passStreakRef.current - 1);
        setFaceMismatchAlert(true);
        setFaceHint(
          lang === "bn"
            ? `মুখ মিলছে না (${scorePct}%) — ফ্রেমের মাঝে ${employeeName}-এর মুখ রাখুন`
            : `Face mismatch (${scorePct}%) — Center ${employeeName}'s face in the oval`
        );
        setLivenessPct(Math.round((passStreakRef.current / REQUIRED_FRAMES) * 100));
        return;
      }

      setFaceMismatchAlert(false);
      passStreakRef.current += 1;

      if (passStreakRef.current >= 3 && !motionSeenRef.current) {
        setFaceHint(
          lang === "bn"
            ? `মুখ মিলেছে (${scorePct}%) — লাইভ নিশ্চিত করতে সামান্য মাথা নাড়ুন বা পলক ফেলুন`
            : `Face matched (${scorePct}%) — blink or move slightly for liveness`
        );
        setLivenessPct(75);
        return;
      }

      const pct = Math.min(100, Math.round((passStreakRef.current / REQUIRED_FRAMES) * 100));
      setLivenessPct(pct);

      if (passStreakRef.current >= REQUIRED_FRAMES && motionSeenRef.current) {
        setCamPhase("VERIFIED");
        setFaceHint(
          lang === "bn"
            ? `মুখ মিলেছে (${scorePct}%) ও লাইভ উপস্থিতি নিশ্চিত!`
            : `Identity matched (${scorePct}%) & live presence verified!`
        );
      } else {
        setFaceHint(
          lang === "bn"
            ? `মুখ মিলেছে (${scorePct}%) — স্থির থাকুন...`
            : `Face matching (${scorePct}%) — hold steady...`
        );
      }
    }, 200);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [open, camPhase, lang, isEnrollMode, enrolledDescriptor, employeeName, onEnrollFace]);

  // Complete verification automatically once BOTH Live Face and GPS are OK
  useEffect(() => {
    if (!open || camPhase !== "VERIFIED" || gpsState.status !== "OK" || submittingRef.current) {
      return;
    }
    submittingRef.current = true;
    setSubmitting(true);
    void onVerified({
      method: "LIVE_FACE_GPS",
      latitude: gpsState.lat,
      longitude: gpsState.lng,
      accuracy: gpsState.accuracy,
      distanceMeters: gpsState.distanceMeters,
      matchScorePct: matchPct ?? undefined,
      justEnrolled: enrolledThisRunRef.current,
    }).finally(() => {
      setSubmitting(false);
    });
  }, [open, camPhase, gpsState, matchPct, onVerified]);

  if (!open) return null;

  const graceMins = Math.floor(Math.max(0, remainingGraceSec) / 60);
  const graceSecs = Math.max(0, remainingGraceSec) % 60;

  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center p-4 pt-[calc(1rem+var(--stm-safe-top))] bg-black/75 backdrop-blur-sm animate-stm-backdrop">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F1722] p-5 sm:p-6 space-y-4 shadow-2xl animate-stm-modal max-h-[92vh] overflow-y-auto">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-xl bg-emerald-600/15 text-emerald-600 dark:text-[#34D399] flex items-center justify-center shrink-0">
              {isEnrollMode ? <ScanFace className="w-5 h-5" /> : <UserCheck className="w-5 h-5" />}
            </div>
            <div>
              <h2 className="text-sm sm:text-base font-extrabold text-slate-900 dark:text-white">
                {isEnrollMode
                  ? lang === "bn"
                    ? "প্রথমবার ফেস বায়োমেট্রিক এনরোলমেন্ট"
                    : "First-Time Face Biometric Enrollment"
                  : lang === "bn"
                    ? "লাইভ ফেস ম্যাচ ও লোকেশন যাচাই"
                    : "Live Face Match & Location Check"}
              </h2>
              <p className="text-[11px] text-slate-500">
                {isMandatoryChallenge
                  ? lang === "bn"
                    ? `${employeeName} · ৩ ঘণ্টা একটানা শিফট যাচাই`
                    : `${employeeName} · 3-Hour Continuous Shift Check`
                  : isEnrollMode
                    ? lang === "bn"
                      ? `${employeeName} · আপনার মুখের ডাটা নিরাপদে সেভ হবে`
                      : `${employeeName} · Registers your biometric face lock`
                    : lang === "bn"
                      ? `${employeeName} · সংরক্ষিত মুখের সাথে মিলানো হচ্ছে`
                      : `${employeeName} · Matching against enrolled profile`}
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

        {/* Biometric Mode Banner */}
        <div
          className={`rounded-xl border px-3 py-2 text-[11px] flex items-center justify-between gap-2 ${
            isEnrollMode
              ? "border-sky-500/35 bg-sky-500/10 text-sky-700 dark:text-sky-300"
              : "border-emerald-600/35 bg-emerald-600/10 text-emerald-700 dark:text-[#34D399]"
          }`}
        >
          <span className="font-semibold">
            {isEnrollMode
              ? lang === "bn"
                ? "প্রথমবার এনরোল সম্পন্ন হলে ভবিষ্যতে অন্য কেউ আপনার হাজিরা দিতে পারবে না।"
                : "Once enrolled, only your registered face can pass future checks."
              : lang === "bn"
                ? `নিবন্ধিত প্রোফাইল সক্রিয় (${
                    faceEnrolledAt
                      ? `${formatDateDhaka(getDhakaDateParts(faceEnrolledAt).dateStr, lang, nf)} · ${formatTimeDhaka(faceEnrolledAt, lang, nf)}`
                      : "লক করা"
                  })`
                : `Enrolled profile active (${
                    faceEnrolledAt
                      ? `${formatDateDhaka(getDhakaDateParts(faceEnrolledAt).dateStr, lang, nf)} · ${formatTimeDhaka(faceEnrolledAt, lang, nf)}`
                      : "Locked"
                  })`}
          </span>
          {matchPct !== null && !isEnrollMode && (
            <span
              className={`font-mono-tabular font-extrabold shrink-0 ${
                matchPct >= Math.round(FACE_MATCH_THRESHOLD * 100)
                  ? "text-emerald-600 dark:text-[#34D399]"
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
                  ? "একটানা ৩ ঘণ্টা টাইম চালু থাকায় ৫ মিনিটের মধ্যে লাইভ ফেস ও GPS যাচাই প্রয়োজন।"
                  : "3 continuous shift hours reached. Verify face & shop GPS within 5 minutes."}
              </span>
            </div>
            <span className="font-mono-tabular font-extrabold shrink-0">
              {formatNumber(graceMins, nf)}:{String(graceSecs).padStart(2, "0")}
            </span>
          </div>
        )}

        {/* Camera Viewfinder */}
        <div className="flex flex-col items-center space-y-2.5">
          <div
            className={`relative w-48 h-48 rounded-full overflow-hidden border-4 bg-slate-950 flex items-center justify-center shadow-inner transition-colors ${
              faceMismatchAlert ? "border-rose-500" : "border-emerald-500/50"
            }`}
          >
            <video
              ref={videoRef}
              playsInline
              muted
              autoPlay
              className="w-full h-full object-cover scale-x-[-1]"
            />
            <canvas ref={canvasRef} className="hidden" />

            {/* Inner Face Alignment Oval Guide (isolates face from background) */}
            <svg viewBox="0 0 100 100" className="absolute inset-0 w-full h-full pointer-events-none">
              <ellipse
                cx="50"
                cy="48"
                rx="26"
                ry="33"
                fill="none"
                stroke={faceMismatchAlert ? "#F43F5E" : "#34D399"}
                strokeOpacity="0.65"
                strokeWidth="1.2"
                strokeDasharray="3 3"
              />
            </svg>

            {/* Circular Progress Overlay */}
            <svg viewBox="0 0 100 100" className="absolute inset-0 w-full h-full -rotate-90 pointer-events-none">
              <circle
                cx="50"
                cy="50"
                r="47"
                fill="none"
                stroke={faceMismatchAlert ? "#F43F5E" : "#10B981"}
                strokeWidth="3.5"
                strokeDasharray={2 * Math.PI * 47}
                strokeDashoffset={2 * Math.PI * 47 * (1 - livenessPct / 100)}
                className="transition-[stroke-dashoffset] duration-200"
              />
            </svg>

            {camPhase === "VERIFIED" && (
              <div className="absolute inset-0 bg-emerald-600/35 flex items-center justify-center">
                <CheckCircle2 className="w-12 h-12 text-white drop-shadow" />
              </div>
            )}
          </div>

          <div className="text-center space-y-1">
            <div
              className={`text-xs font-bold ${
                faceMismatchAlert
                  ? "text-rose-500"
                  : "text-slate-800 dark:text-slate-100"
              }`}
            >
              {camError || faceHint}
            </div>
            <div className="text-[11px] font-mono-tabular text-slate-500">
              {isEnrollMode
                ? `${lang === "bn" ? "এনরোল অগ্রগতি:" : "Enroll progress:"} ${formatNumber(livenessPct, nf)}%`
                : `${lang === "bn" ? "ম্যাচ স্ক্যান:" : "Match scan:"} ${formatNumber(livenessPct, nf)}%${
                    matchPct !== null
                      ? ` · ${lang === "bn" ? "মিল:" : "Score:"} ${formatNumber(matchPct, nf)}%`
                      : ""
                  }`}
            </div>
            {!isEnrollMode && faceMismatchAlert && (
              <p className="text-[10px] text-amber-600 dark:text-amber-300 max-w-xs mx-auto leading-snug pt-0.5">
                {lang === "bn"
                  ? "টিপস: মুখটি ডিম্বাকৃতি ফ্রেমের মাঝে রাখুন। পুরনো ভার্সনে এনরোল করা থাকলে মালিককে একবার 'ফেস রিসেট' করতে বলুন।"
                  : "Tip: Center face in the oval. If enrolled on an older version, ask the Owner to tap 'Reset Face' once."}
              </p>
            )}
          </div>

          {(camPhase === "PERMISSION_DENIED" || camPhase === "ERROR") && (
            <button
              type="button"
              onClick={() => void startCamera()}
              className="min-h-[40px] px-4 rounded-xl bg-emerald-700 hover:bg-emerald-600 text-white text-xs font-bold inline-flex items-center gap-1.5"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>{lang === "bn" ? "ক্যামেরা পুনরায় চালু করুন" : "Retry Camera"}</span>
            </button>
          )}
        </div>

        {/* GPS Status Row */}
        <div
          className={`rounded-xl border p-3 text-xs flex items-center justify-between gap-2 ${
            gpsState.status === "OK"
              ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-[#34D399]"
              : gpsState.status === "FAIL"
                ? "border-rose-500/40 bg-rose-500/10 text-rose-500"
                : "border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#090D12] text-slate-500"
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

        {/* Hardware-absent fallback ONLY when device genuinely has NO camera hardware */}
        {camPhase === "NO_CAMERA" && gpsState.status === "OK" && (
          <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-3.5 space-y-2.5">
            <div className="text-[11px] text-amber-700 dark:text-amber-300 font-medium">
              {lang === "bn"
                ? `ক্যামেরাবিহীন ডিভাইস শনাক্ত: কেবল জরুরি GPS কোড (${fallbackCode}) লিখে উপস্থিতি নিশ্চিত করুন:`
                : `No camera hardware detected: enter fallback code ${fallbackCode} with verified GPS:`}
            </div>
            <div className="flex gap-2">
              <input
                type="text"
                inputMode="numeric"
                value={fallbackInput}
                onChange={(e) => setFallbackInput(e.target.value)}
                placeholder={fallbackCode}
                className="flex-1 h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0F1722] text-xs font-mono-tabular"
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
                className="h-10 px-4 rounded-xl bg-emerald-700 hover:bg-emerald-600 disabled:opacity-50 text-white text-xs font-bold inline-flex items-center gap-1.5"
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
            className="w-full min-h-[40px] rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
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
