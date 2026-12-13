import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Camera,
  CheckCircle2,
  MapPin,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  X,
} from "lucide-react";
import { NumberFormatMode } from "../types/domain";
import { formatNumber, haversineDistanceMeters } from "../utils/dhakaTime";
import { validateGpsSample } from "../utils/antiCheat";

interface LiveFaceVerifyModalProps {
  open: boolean;
  lang: "bn" | "en";
  nf: NumberFormatMode;
  employeeName: string;
  shopLat: number | null;
  shopLng: number | null;
  geofenceRadius: number;
  isMandatoryChallenge: boolean;
  remainingGraceSec: number;
  onVerified: (result: {
    method: "LIVE_FACE_GPS" | "FALLBACK_GPS";
    latitude: number;
    longitude: number;
    accuracy: number;
    distanceMeters: number | null;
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

export const LiveFaceVerifyModal: React.FC<LiveFaceVerifyModalProps> = ({
  open,
  lang,
  nf,
  employeeName,
  shopLat,
  shopLng,
  geofenceRadius,
  isMandatoryChallenge,
  remainingGraceSec,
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
  const submittingRef = useRef(false);

  const [camPhase, setCamPhase] = useState<CameraPhase>("STARTING");
  const [camError, setCamError] = useState("");
  const [livenessPct, setLivenessPct] = useState(0);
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

  // Fallback numeric challenge ONLY if device genuinely has no camera hardware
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
    setLivenessPct(0);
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
        lang === "bn"
          ? "বৃত্তের ভেতরে মুখ রাখুন এবং একটু মাথা নাড়ুন"
          : "Center your face in the circle and blink or move slightly"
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
  }, [lang, stopCamera]);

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

  // Real frame-by-frame live face & liveness check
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
    const detector = FaceDetectorCtor ? new FaceDetectorCtor({ fastMode: true, maxDetectedFaces: 2 }) : null;

    const timer = window.setInterval(async () => {
      if (cancelled) return;
      const video = videoRef.current;
      const canvas = canvasRef.current;
      if (!video || !canvas || video.readyState < 2 || video.videoWidth === 0) return;

      const W = 120;
      const H = 120;
      if (canvas.width !== W) canvas.width = W;
      if (canvas.height !== H) canvas.height = H;
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      if (!ctx) return;

      ctx.drawImage(video, 0, 0, W, H);
      const frame = ctx.getImageData(0, 0, W, H).data;

      // 1) Luminance, contrast, and center skin-tone check
      let lumaSum = 0;
      let lumaSqSum = 0;
      let centerSkinCount = 0;
      let centerTotal = 0;
      let motionDiffSum = 0;
      const prev = prevFrameRef.current;

      for (let y = 0; y < H; y += 2) {
        for (let x = 0; x < W; x += 2) {
          const i = (y * W + x) * 4;
          const r = frame[i];
          const g = frame[i + 1];
          const b = frame[i + 2];
          const luma = 0.299 * r + 0.587 * g + 0.114 * b;
          lumaSum += luma;
          lumaSqSum += luma * luma;

          if (prev) {
            const pLuma = 0.299 * prev[i] + 0.587 * prev[i + 1] + 0.114 * prev[i + 2];
            motionDiffSum += Math.abs(luma - pLuma);
          }

          if (x >= 28 && x <= 92 && y >= 22 && y <= 98) {
            centerTotal++;
            // Broad human skin-tone range across diverse complexions under indoor lighting
            const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
            const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
            if (luma > 35 && cr >= 131 && cr <= 176 && cb >= 76 && cb <= 130) {
              centerSkinCount++;
            }
          }
        }
      }

      const samples = (W / 2) * (H / 2);
      const avgLuma = lumaSum / samples;
      const variance = Math.max(0, lumaSqSum / samples - avgLuma * avgLuma);
      const stdDev = Math.sqrt(variance);
      const avgMotion = prev ? motionDiffSum / samples : 0;
      prevFrameRef.current = new Uint8ClampedArray(frame);

      if (avgLuma < 24) {
        passStreakRef.current = Math.max(0, passStreakRef.current - 1);
        setFaceHint(
          lang === "bn"
            ? "ক্যামেরা অন্ধকার! পর্যাপ্ত আলোতে মুখ ধরুন"
            : "Too dark! Face a light source"
        );
        setLivenessPct(Math.round((passStreakRef.current / 6) * 100));
        return;
      }

      if (stdDev < 11) {
        passStreakRef.current = Math.max(0, passStreakRef.current - 1);
        setFaceHint(
          lang === "bn"
            ? "স্পষ্ট মুখ দেখা যাচ্ছে না — ক্যামেরার সামনে আসুন"
            : "No clear face visible — look into the camera"
        );
        setLivenessPct(Math.round((passStreakRef.current / 6) * 100));
        return;
      }

      if (avgMotion > 1.3) {
        motionSeenRef.current = true;
      }

      let faceDetected = centerTotal > 0 && centerSkinCount / centerTotal >= 0.14;
      if (detector) {
        try {
          const faces = await detector.detect(canvas);
          faceDetected = faces.length > 0 && faces[0].boundingBox.width >= 20;
        } catch {
          // Keep skin-chroma fallback if FaceDetector throws on device
        }
      }

      if (!faceDetected) {
        passStreakRef.current = Math.max(0, passStreakRef.current - 1);
        setFaceHint(
          lang === "bn"
            ? "আপনার মুখমণ্ডল গোলাকার ফ্রেমের মাঝে রাখুন"
            : "Keep your face centered inside the oval"
        );
        setLivenessPct(Math.round((passStreakRef.current / 6) * 100));
        return;
      }

      passStreakRef.current += 1;
      if (passStreakRef.current >= 4 && !motionSeenRef.current) {
        setFaceHint(
          lang === "bn"
            ? "লাইভ যাচাইয়ের জন্য সামান্য মাথা নাড়ুন বা পলক ফেলুন..."
            : "Blink or move your head slightly for liveness..."
        );
        setLivenessPct(75);
        return;
      }

      const pct = Math.min(100, Math.round((passStreakRef.current / 6) * 100));
      setLivenessPct(pct);

      if (passStreakRef.current >= 6 && motionSeenRef.current) {
        setCamPhase("VERIFIED");
        setFaceHint(
          lang === "bn"
            ? "লাইভ মুখমণ্ডল যাচাই সম্পন্ন!"
            : "Live face presence verified!"
        );
      } else {
        setFaceHint(
          lang === "bn"
            ? "মুখ শনাক্ত হয়েছে — স্থির থাকুন..."
            : "Face detected — hold steady..."
        );
      }
    }, 200);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [open, camPhase, lang]);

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
    }).finally(() => {
      setSubmitting(false);
    });
  }, [open, camPhase, gpsState, onVerified]);

  if (!open) return null;

  const graceMins = Math.floor(Math.max(0, remainingGraceSec) / 60);
  const graceSecs = Math.max(0, remainingGraceSec) % 60;

  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center p-4 pt-[calc(1rem+var(--stm-safe-top))] bg-black/75 backdrop-blur-sm animate-stm-backdrop">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F1722] p-5 sm:p-6 space-y-4 shadow-2xl animate-stm-modal">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-xl bg-emerald-600/15 text-emerald-600 dark:text-[#34D399] flex items-center justify-center shrink-0">
              <Camera className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-sm sm:text-base font-extrabold text-slate-900 dark:text-white">
                {lang === "bn"
                  ? "লাইভ ফেস ও লোকেশন যাচাই"
                  : "Live Face & Location Verification"}
              </h2>
              <p className="text-[11px] text-slate-500">
                {isMandatoryChallenge
                  ? lang === "bn"
                    ? `${employeeName} · ৩ ঘণ্টা নিষ্ক্রিয়তা প্রতিরোধ চেক`
                    : `${employeeName} · 3-Hour Presence Check`
                  : lang === "bn"
                    ? `${employeeName} · তাৎক্ষণিক উপস্থিতি প্রমাণ`
                    : `${employeeName} · Instant Presence Check`}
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

        {isMandatoryChallenge && (
          <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-300 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 shrink-0 text-amber-500" />
              <span>
                {lang === "bn"
                  ? "একটানা ৩ ঘণ্টা কোনো সক্রিয়তা না থাকায় টাইমার থামানো হয়েছে।"
                  : "Shift paused after 3h of inactivity."}
              </span>
            </div>
            <span className="font-mono-tabular font-extrabold shrink-0">
              {formatNumber(graceMins, nf)}:{String(graceSecs).padStart(2, "0")}
            </span>
          </div>
        )}

        {/* Camera Viewfinder */}
        <div className="flex flex-col items-center space-y-2.5">
          <div className="relative w-48 h-48 rounded-full overflow-hidden border-4 border-emerald-500/50 bg-slate-950 flex items-center justify-center shadow-inner">
            <video
              ref={videoRef}
              playsInline
              muted
              autoPlay
              className="w-full h-full object-cover scale-x-[-1]"
            />
            <canvas ref={canvasRef} className="hidden" />

            {/* Circular Progress Overlay */}
            <svg viewBox="0 0 100 100" className="absolute inset-0 w-full h-full -rotate-90 pointer-events-none">
              <circle
                cx="50"
                cy="50"
                r="47"
                fill="none"
                stroke="#10B981"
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
            <div className="text-xs font-bold text-slate-800 dark:text-slate-100">
              {camError || faceHint}
            </div>
            <div className="text-[11px] font-mono-tabular text-slate-500">
              {lang === "bn" ? "ফেস স্ক্যান:" : "Liveness:"} {formatNumber(livenessPct, nf)}%
            </div>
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

        {/* Hardware-absent device fallback ONLY when NO camera hardware exists */}
        {camPhase === "NO_CAMERA" && gpsState.status === "OK" && (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#090D12] p-3.5 space-y-2.5">
            <div className="text-[11px] text-slate-600 dark:text-slate-300">
              {lang === "bn"
                ? `ক্যামেরাহীন ডিভাইস: উপস্থিতি নিশ্চিত করতে কোডটি (${fallbackCode}) লিখুন:`
                : `No camera detected: enter code ${fallbackCode} with verified GPS:`}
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
