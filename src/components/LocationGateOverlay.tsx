import React, { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, MapPin, RefreshCw, Settings, ShieldAlert } from "lucide-react";
import { LanguageCode } from "../types/domain";
import {
  isNativeLocationEnabled,
  isNativeLocationMocked,
  validateGpsSample,
} from "../utils/antiCheat";

type GateState =
  | "CHECKING"
  | "GRANTED"
  | "PERMISSION_REQUIRED"
  | "PERMISSION_DENIED"
  | "GPS_OFF"
  | "MOCK_DETECTED"
  | "UNSUPPORTED";

interface LocationGateOverlayProps {
  lang: LanguageCode;
  children: React.ReactNode;
}

export const LocationGateOverlay: React.FC<LocationGateOverlayProps> = ({
  lang,
  children,
}) => {
  const [gateState, setGateState] = useState<GateState>("CHECKING");
  const [detailMsg, setDetailMsg] = useState<string>("");
  const [verifying, setVerifying] = useState(false);
  const checkingRef = useRef(false);

  const hasNativeBridge =
    typeof window !== "undefined" &&
    Boolean((window as unknown as { AndroidBridge?: unknown }).AndroidBridge);

  const openNativeLocationSettings = () => {
    try {
      const w = window as unknown as {
        AndroidBridge?: {
          openLocationSettings?: () => void;
          openAppSettings?: () => void;
        };
      };
      if (typeof w.AndroidBridge?.openLocationSettings === "function") {
        w.AndroidBridge.openLocationSettings();
        return;
      }
      if (typeof w.AndroidBridge?.openAppSettings === "function") {
        w.AndroidBridge.openAppSettings();
      }
    } catch {
      // ignore
    }
  };

  const openNativeAppSettings = () => {
    try {
      const w = window as unknown as {
        AndroidBridge?: {
          openAppSettings?: () => void;
        };
      };
      w.AndroidBridge?.openAppSettings?.();
    } catch {
      // ignore
    }
  };

  const verifyLocationAccess = useCallback(async (userInitiated = false) => {
    if (checkingRef.current && !userInitiated) return;
    checkingRef.current = true;
    if (userInitiated) setVerifying(true);

    try {
      if (typeof navigator === "undefined" || !("geolocation" in navigator)) {
        setGateState("UNSUPPORTED");
        setDetailMsg(
          lang === "bn"
            ? "এই ডিভাইস বা ব্রাউজারে লোকেশন (GPS) সাপোর্ট পাওয়া যায়নি।"
            : "Geolocation is not supported on this device/browser."
        );
        return;
      }

      if (isNativeLocationMocked()) {
        setGateState("MOCK_DETECTED");
        setDetailMsg(
          lang === "bn"
            ? "ফেক বা মক GPS অ্যাপ চালু আছে! আসল লোকেশন ছাড়া অ্যাপ ব্যবহার করা যাবে না।"
            : "Fake/Mock GPS detected! Disable any spoofing apps to continue."
        );
        return;
      }

      const nativeGpsEnabled = isNativeLocationEnabled();
      if (nativeGpsEnabled === false) {
        setGateState("GPS_OFF");
        setDetailMsg(
          lang === "bn"
            ? "ফোনের Location (GPS) সুইচ বন্ধ আছে। অ্যাপ চালাতে ফোনের লোকেশন অন করুন।"
            : "Device Location (GPS) is turned off. Enable Location in phone settings."
        );
        return;
      }

      if ("permissions" in navigator && typeof navigator.permissions.query === "function") {
        try {
          const perm = await navigator.permissions.query({
            name: "geolocation" as PermissionName,
          });
          if (perm.state === "denied") {
            setGateState("PERMISSION_DENIED");
            setDetailMsg(
              lang === "bn"
                ? "লোকেশন পারমিশন ব্লক করা আছে। অনুমতি না দেওয়া পর্যন্ত অ্যাপ চালু হবে না।"
                : "Location permission is blocked. Allow Location access to open the app."
            );
            return;
          }
        } catch {
          // Permissions API might not support geolocation query in some WebViews
        }
      }

      const pos = await new Promise<GeolocationPosition>((resolve, reject) => {
        navigator.geolocation.getCurrentPosition(resolve, reject, {
          enableHighAccuracy: true,
          timeout: userInitiated ? 15000 : 12000,
          maximumAge: 10000,
        });
      });

      const validation = validateGpsSample(
        pos.coords.latitude,
        pos.coords.longitude,
        pos.coords.accuracy,
        pos.timestamp || Date.now(),
        pos.coords.speed
      );

      if (!validation.valid && validation.reason === "MOCK_GPS") {
        setGateState("MOCK_DETECTED");
        setDetailMsg(
          validation.message ||
            (lang === "bn"
              ? "ফেক GPS শনাক্ত হয়েছে।"
              : "Fake/Mock GPS detected.")
        );
        return;
      }

      setGateState("GRANTED");
      setDetailMsg("");
    } catch (err) {
      const geoErr = err as GeolocationPositionError | undefined;
      if (geoErr && geoErr.code === 1) {
        setGateState("PERMISSION_DENIED");
        setDetailMsg(
          lang === "bn"
            ? "লোকেশন পারমিশন অনুমতি দেওয়া হয়নি। লোকেশন ছাড়া এই অ্যাপ ব্যবহার করা যাবে না।"
            : "Location permission was denied. Location access is mandatory to use this app."
        );
      } else if (geoErr && geoErr.code === 2) {
        setGateState("GPS_OFF");
        setDetailMsg(
          lang === "bn"
            ? "ফোনের GPS/লোকেশন সার্ভিস বন্ধ বা সিগন্যাল পাওয়া যাচ্ছে না। লোকেশন চালু করুন।"
            : "GPS / Location service is unavailable or disabled. Please enable Location."
        );
      } else {
        setGateState((prev) => (prev === "GRANTED" ? "GRANTED" : "PERMISSION_REQUIRED"));
        setDetailMsg(
          lang === "bn"
            ? "লোকেশন যাচাই করতে নিচের বাটনে চাপ দিয়ে অনুমতি দিন।"
            : "Tap below to allow and verify active device Location."
        );
      }
    } finally {
      checkingRef.current = false;
      setVerifying(false);
    }
  }, [lang]);

  useEffect(() => {
    void verifyLocationAccess(false);

    let permStatus: PermissionStatus | null = null;
    const handlePermChange = () => {
      if (permStatus?.state === "denied") {
        setGateState("PERMISSION_DENIED");
      } else {
        void verifyLocationAccess(false);
      }
    };

    if ("permissions" in navigator && typeof navigator.permissions.query === "function") {
      navigator.permissions
        .query({ name: "geolocation" as PermissionName })
        .then((status) => {
          permStatus = status;
          status.addEventListener("change", handlePermChange);
        })
        .catch(() => {});
    }

    const handleVisibility = () => {
      if (document.visibilityState === "visible") {
        void verifyLocationAccess(false);
      }
    };
    document.addEventListener("visibilitychange", handleVisibility);

    // Continuous hardware GPS + mock guard polling every 4 seconds
    const interval = window.setInterval(() => {
      if (isNativeLocationMocked()) {
        setGateState("MOCK_DETECTED");
        return;
      }
      if (isNativeLocationEnabled() === false) {
        setGateState("GPS_OFF");
        return;
      }
      if (gateState !== "GRANTED") {
        void verifyLocationAccess(false);
      }
    }, 4000);

    return () => {
      document.removeEventListener("visibilitychange", handleVisibility);
      window.clearInterval(interval);
      if (permStatus) {
        permStatus.removeEventListener("change", handlePermChange);
      }
    };
  }, [gateState, verifyLocationAccess]);

  if (gateState === "GRANTED") {
    return <>{children}</>;
  }

  return (
    <div className="min-h-screen bg-[#070B0E] text-slate-100 flex items-center justify-center p-5 pt-[calc(1.25rem+var(--stm-safe-top))]">
      <div className="w-full max-w-md rounded-3xl border border-rose-500/35 bg-[#0E1419] p-6 sm:p-7 space-y-5 shadow-2xl">
        <div className="flex items-center gap-3.5">
          <div className="w-12 h-12 rounded-2xl bg-rose-500/15 border border-rose-500/40 text-rose-400 flex items-center justify-center shrink-0">
            {gateState === "MOCK_DETECTED" ? (
              <ShieldAlert className="w-6 h-6" />
            ) : gateState === "GPS_OFF" ? (
              <AlertTriangle className="w-6 h-6" />
            ) : (
              <MapPin className="w-6 h-6" />
            )}
          </div>
          <div>
            <h1 className="text-lg font-extrabold tracking-tight text-white">
              {gateState === "MOCK_DETECTED"
                ? lang === "bn"
                  ? "ফেক GPS শনাক্ত হয়েছে"
                  : "Mock / Fake GPS Detected"
                : lang === "bn"
                  ? "লোকেশন পারমিশন আবশ্যক"
                  : "Location Permission Required"}
            </h1>
            <p className="text-xs text-slate-400 mt-0.5">
              {lang === "bn"
                ? "সঠিক হাজিরা নিশ্চিত করতে GPS চালু থাকা বাধ্যতামূলক"
                : "Active GPS is mandatory for verified attendance"}
            </p>
          </div>
        </div>

        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4 text-xs sm:text-sm text-slate-300 leading-relaxed space-y-2">
          <p>
            {detailMsg ||
              (lang === "bn"
                ? "লোকেশন (GPS) যাচাই হচ্ছে..."
                : "Verifying your device location...")}
          </p>
          {gateState === "PERMISSION_DENIED" && !hasNativeBridge && (
            <p className="text-[11px] text-amber-300">
              {lang === "bn"
                ? "ব্রাউজারের উপরের তালা/সাইট সেটিংস (ⓘ) আইকনে ট্যাপ করে Permissions → Location → Allow নির্বাচন করুন, তারপর নিচে রিলোড/যাচাই চাপুন।"
                : "Tap the site info / lock icon in your browser address bar → Permissions → Location → Allow, then tap Verify below."}
            </p>
          )}
        </div>

        <div className="space-y-2.5">
          <button
            type="button"
            disabled={verifying}
            onClick={() => void verifyLocationAccess(true)}
            className="w-full min-h-[48px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors"
          >
            <RefreshCw className={`w-4 h-4 ${verifying ? "animate-spin" : ""}`} />
            <span>
              {verifying
                ? lang === "bn"
                  ? "লোকেশন যাচাই হচ্ছে..."
                  : "Verifying Location..."
                : lang === "bn"
                  ? "লোকেশন চালু ও যাচাই করুন"
                  : "Verify & Allow Location"}
            </span>
          </button>

          {hasNativeBridge && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <button
                type="button"
                onClick={openNativeLocationSettings}
                className="min-h-[44px] px-3 rounded-xl border border-slate-700 bg-slate-800/80 hover:bg-slate-800 text-slate-100 text-xs font-semibold inline-flex items-center justify-center gap-1.5"
              >
                <MapPin className="w-3.5 h-3.5 text-emerald-400" />
                <span>
                  {lang === "bn" ? "ফোনের GPS সেটিংস" : "Phone GPS Settings"}
                </span>
              </button>
              <button
                type="button"
                onClick={openNativeAppSettings}
                className="min-h-[44px] px-3 rounded-xl border border-slate-700 bg-slate-800/80 hover:bg-slate-800 text-slate-100 text-xs font-semibold inline-flex items-center justify-center gap-1.5"
              >
                <Settings className="w-3.5 h-3.5 text-amber-400" />
                <span>
                  {lang === "bn" ? "অ্যাপ পারমিশন সেটিংস" : "App Permissions"}
                </span>
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
