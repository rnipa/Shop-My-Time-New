import React, { useEffect, useState } from "react";
import { Download, RefreshCw, Sparkles, X } from "lucide-react";
import { LanguageCode } from "../types/domain";

export const APP_CURRENT_VERSION = "3.0.0";
export const APP_CURRENT_BUILD_CODE = 300;

interface ServerVersionInfo {
  version: string;
  buildCode: number;
  releaseNotesBn?: string;
  releaseNotesEn?: string;
  apkAvailable?: boolean;
  apkUrl?: string;
}

export const AppUpdateBanner: React.FC<{ lang: LanguageCode }> = ({ lang }) => {
  const [swWaiting, setSwWaiting] = useState<ServiceWorker | null>(null);
  const [remoteUpdate, setRemoteUpdate] = useState<ServerVersionInfo | null>(null);
  const [dismissed, setDismissed] = useState(false);

  const isNativeApk =
    typeof window !== "undefined" &&
    Boolean(
      (window as unknown as { AndroidBridge?: { isNativeApp?: () => boolean } }).AndroidBridge?.isNativeApp?.()
    );

  // 1) Detect PWA Service Worker updates (web app live updates)
  useEffect(() => {
    if (typeof window === "undefined" || !("serviceWorker" in navigator)) return;

    let refreshing = false;
    const onControllerChange = () => {
      if (!refreshing) {
        refreshing = true;
        window.location.reload();
      }
    };
    navigator.serviceWorker.addEventListener("controllerchange", onControllerChange);

    navigator.serviceWorker
      .getRegistration()
      .then((reg) => {
        if (!reg) return;
        if (reg.waiting) {
          setSwWaiting(reg.waiting);
        }
        reg.addEventListener("updatefound", () => {
          const nw = reg.installing;
          if (!nw) return;
          nw.addEventListener("statechange", () => {
            if (nw.state === "installed" && navigator.serviceWorker.controller) {
              setSwWaiting(nw);
            }
          });
        });
      })
      .catch(() => undefined);

    return () => {
      navigator.serviceWorker.removeEventListener("controllerchange", onControllerChange);
    };
  }, []);

  // 2) Check server version endpoint (shows APK update prompt if newer buildCode exists)
  useEffect(() => {
    if (typeof window === "undefined" || !navigator.onLine) return;
    let active = true;
    const check = () => {
      fetch(`/api/app-version?t=${Date.now()}`, { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .then((d: ServerVersionInfo | null) => {
          if (!active || !d) return;
          if (typeof d.buildCode === "number" && d.buildCode > APP_CURRENT_BUILD_CODE) {
            setRemoteUpdate(d);
            setDismissed(false);
          }
        })
        .catch(() => undefined);
    };
    check();
    const timer = window.setInterval(check, 30 * 60_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, []);

  if (dismissed || (!swWaiting && !remoteUpdate)) return null;

  const handleApplySwUpdate = () => {
    if (swWaiting) {
      swWaiting.postMessage({ type: "SKIP_WAITING" });
    } else {
      window.location.reload();
    }
  };

  return (
    <div className="fixed bottom-4 left-4 right-4 sm:left-auto sm:right-5 sm:max-w-sm z-[65] rounded-2xl border border-emerald-500/45 bg-[#131C31] text-white p-4 shadow-2xl space-y-3 no-print animate-stm-fade-up">
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-start gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-emerald-500/20 text-emerald-400 flex items-center justify-center shrink-0">
            <Sparkles className="w-4 h-4" />
          </div>
          <div className="space-y-0.5">
            <div className="text-xs font-extrabold text-emerald-300">
              {remoteUpdate
                ? lang === "bn"
                  ? `নতুন আপডেট প্রস্তুত (v${remoteUpdate.version})`
                  : `New Update Ready (v${remoteUpdate.version})`
                : lang === "bn"
                  ? "অ্যাপের নতুন ভার্সন পাওয়া গেছে!"
                  : "App Update Available!"}
            </div>
            <p className="text-[11px] text-slate-300 leading-snug">
              {remoteUpdate
                ? lang === "bn"
                  ? remoteUpdate.releaseNotesBn || "উন্নত স্পিড, নিরাপত্তা ও নতুন ফিচার পেতে আপডেট করুন।"
                  : remoteUpdate.releaseNotesEn || "Update now for improved speed and features."
                : lang === "bn"
                  ? "নতুন ফিচার ও ফিক্স পেতে একবার রিফ্রেশ করুন।"
                  : "Reload once to apply the latest improvements."}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setDismissed(true)}
          aria-label="Dismiss"
          className="p-1 text-slate-400 hover:text-white"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="flex items-center gap-2">
        {remoteUpdate?.apkAvailable && isNativeApk ? (
          <a
            href={remoteUpdate.apkUrl || "/api/android-project/apk"}
            download={`SHOP-TIME-MASTER-v${remoteUpdate.version}.apk`}
            className="flex-1 min-h-[38px] px-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{lang === "bn" ? "এখনই আপডেট করুন" : "Update Now"}</span>
          </a>
        ) : (
          <button
            type="button"
            onClick={handleApplySwUpdate}
            className="flex-1 min-h-[38px] px-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>{lang === "bn" ? "রিলোড ও আপডেট করুন" : "Reload & Update"}</span>
          </button>
        )}
      </div>
    </div>
  );
};
