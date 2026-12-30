import React, { useEffect, useRef, useState } from "react";
import { CheckCircle2, Download, ExternalLink, PackageCheck, RefreshCw, Smartphone, WifiOff, X } from "lucide-react";
import { triggerNetworkRecheck, useOnlineStatus, usePWAInstall } from "../hooks/usePWAInstall";
import { LanguageCode } from "../types/domain";
import { triggerSystemNotification } from "../utils/notifications";

export const OfflineIndicator: React.FC<{ lang: LanguageCode }> = ({ lang }) => {
  const isOnline = useOnlineStatus();
  const prevOnlineRef = useRef<boolean | null>(null);
  const lastOfflineAlertAtRef = useRef<number>(0);
  const [showBackOnline, setShowBackOnline] = useState(false);

  useEffect(() => {
    const prev = prevOnlineRef.current;
    prevOnlineRef.current = isOnline;

    if (!isOnline) {
      setShowBackOnline(false);
      const now = Date.now();
      if (now - lastOfflineAlertAtRef.current > 60_000) {
        lastOfflineAlertAtRef.current = now;
        void triggerSystemNotification({
          title:
            lang === "bn"
              ? "ইন্টারনেট সংযোগ নেই (No Internet)"
              : "No Internet Connection",
          body:
            lang === "bn"
              ? "Wi-Fi বা মোবাইল ডেটা চালু করুন। সংযোগ না থাকায় লাইভ ক্লাউড সিঙ্ক স্থগিত রয়েছে।"
              : "Turn on Wi-Fi or mobile data. Live cloud sync is paused until you reconnect.",
          type: "SYSTEM",
          severity: "warning",
          tag: "stm-no-internet",
          force: true,
        });
      }
      return;
    }

    if (prev === false && isOnline) {
      setShowBackOnline(true);
      void triggerSystemNotification({
        title:
          lang === "bn"
            ? "ইন্টারনেট সংযোগ ফিরে এসেছে"
            : "Internet Connection Restored",
        body:
          lang === "bn"
            ? "লাইভ ক্লাউড সিঙ্ক ও অ্যালার্ট আবার সচল হয়েছে।"
            : "Live cloud sync and notifications are active again.",
        type: "SYSTEM",
        severity: "success",
        tag: "stm-back-online",
        force: true,
      });
      const timer = window.setTimeout(() => setShowBackOnline(false), 3500);
      return () => window.clearTimeout(timer);
    }
  }, [isOnline, lang]);

  if (isOnline && !showBackOnline) return null;

  if (isOnline && showBackOnline) {
    return (
      <div
        role="status"
        className="sticky top-0 z-[70] bg-emerald-600 border-b border-emerald-700 px-4 pb-2.5 pt-[calc(0.625rem+var(--stm-safe-top))] text-xs font-semibold text-white flex items-center justify-center gap-2 shadow-md no-print"
      >
        <CheckCircle2 className="w-4 h-4 shrink-0" />
        <span className="text-center leading-snug">
          {lang === "bn"
            ? "ইন্টারনেট সংযোগ ফিরে এসেছে — লাইভ সিঙ্ক চালু!"
            : "Internet restored — live cloud sync active!"}
        </span>
      </div>
    );
  }

  return (
    <div
      role="alert"
      className="sticky top-0 z-[70] bg-rose-600 border-b border-rose-700 px-4 pb-2.5 pt-[calc(0.625rem+var(--stm-safe-top))] text-xs font-semibold text-white flex flex-wrap items-center justify-center gap-2 shadow-md no-print"
    >
      <WifiOff className="w-4 h-4 shrink-0 animate-pulse" />
      <span className="text-center leading-snug">
        {lang === "bn"
          ? "ইন্টারনেট সংযোগ নেই (No Internet) — Wi-Fi বা মোবাইল ডেটা চালু করুন; লাইভ সিঙ্ক বন্ধ আছে।"
          : "No Internet Connection — Turn on Wi-Fi or mobile data; live cloud sync is paused."}
      </span>
      <button
        type="button"
        onClick={triggerNetworkRecheck}
        className="px-2.5 py-1 rounded-lg bg-white/20 hover:bg-white/30 text-white text-[11px] font-bold inline-flex items-center gap-1 shrink-0 transition-colors"
      >
        <RefreshCw className="w-3 h-3" />
        <span>{lang === "bn" ? "আবার চেষ্টা" : "Retry"}</span>
      </button>
    </div>
  );
};

export const PWAInstallButton: React.FC<{
  lang: LanguageCode;
  variant?: "sidebar" | "compact";
}> = ({ lang, variant = "sidebar" }) => {
  const { canNativeInstall, isInstalled, isIOS, isEmbedded, promptInstall } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);
  const [apkInfo, setApkInfo] = useState<{
    available: boolean;
    sizeBytes: number;
    filename: string;
  } | null>(null);

  const isNativeApk =
    typeof window !== "undefined" &&
    Boolean((window as unknown as { AndroidBridge?: { isNativeApp?: () => boolean } }).AndroidBridge?.isNativeApp?.());

  useEffect(() => {
    if (isInstalled || isIOS || isNativeApk) return;
    let active = true;
    fetch("/api/android-project/apk-info")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (active && d) setApkInfo(d);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [isInstalled, isIOS, isNativeApk]);

  if (isInstalled || isNativeApk) return null;

  const handleClick = async () => {
    if (canNativeInstall) {
      const result = await promptInstall();
      if (result === "manual") setShowGuide(true);
    } else {
      setShowGuide(true);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={handleClick}
        className={
          variant === "compact"
            ? "min-h-[38px] px-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 transition-colors"
            : "w-full min-h-[42px] px-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold inline-flex items-center justify-center gap-2 transition-colors"
        }
      >
        <Download className="w-3.5 h-3.5 shrink-0" />
        <span>
          {variant === "compact"
            ? lang === "bn"
              ? "অ্যাপ / APK"
              : "Install / APK"
            : lang === "bn"
              ? "অ্যাপ / APK ডাউনলোড করুন"
              : "Install App / Get APK"}
        </span>
      </button>

      {showGuide && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/65 backdrop-blur-sm p-0 sm:p-4 no-print">
          <div className="w-full max-w-md rounded-t-3xl sm:rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#131C31] p-6 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-xl bg-emerald-500/15 text-emerald-500 flex items-center justify-center shrink-0">
                  <Smartphone className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-zinc-900 dark:text-zinc-100">
                    {lang === "bn" ? "ফোনে অ্যাপ ইনস্টল করুন" : "Install SHOP TIME MASTER"}
                  </h3>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">
                    {lang === "bn" ? "সরাসরি Android APK অথবা Chrome অ্যাপ" : "Direct Android APK or Chrome App"}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                aria-label="Close"
                className="p-2 rounded-lg text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {!isIOS && apkInfo?.available && (
              <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-4 space-y-2.5">
                <div className="flex items-center gap-2 text-emerald-600 dark:text-emerald-400 text-xs font-bold">
                  <PackageCheck className="w-4 h-4 shrink-0" />
                  <span>
                    {lang === "bn"
                      ? "সরাসরি Android APK ফাইল প্রস্তুত!"
                      : "Direct Android APK Ready for Personal Install"}
                  </span>
                </div>
                <p className="text-[11px] text-zinc-600 dark:text-zinc-300 leading-relaxed">
                  {lang === "bn"
                    ? "কোনো শর্টকাট নয় — এটি সম্পূর্ণ অফলাইন Android অ্যাপ (.apk), যার মধ্যে GPS অটো চেক-ইন/আউট, টপ নোটিফিকেশন বার, কর্মঘণ্টা/রেট হিসাব এবং অ্যাডমিন/কর্মচারী প্যানেল রয়েছে।"
                    : "Standalone Android APK (not a browser shortcut) with native GPS permissions, top-bar OS notifications, working hours & rate analytics, and Admin/Employee panels."}
                </p>
                <a
                  href="/api/android-project/apk"
                  download="SHOP-TIME-MASTER-v3.0.0.apk"
                  className="w-full min-h-[44px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold inline-flex items-center justify-center gap-2"
                >
                  <Download className="w-4 h-4 shrink-0" />
                  <span>
                    {lang === "bn" ? "নতুন Android APK (v3.0.0) ডাউনলোড করুন" : "Download Updated Android APK v3.0.0"}
                  </span>
                </a>
                <p className="text-[10px] text-zinc-500 dark:text-zinc-400">
                  {lang === "bn"
                    ? "ইনস্টলের সময় Android অনুমতি চাইলে 'Install anyway / Allow from this source' চালু করুন।"
                    : "When opening the APK on Android, allow 'Install unknown apps' for Chrome / Files."}
                </p>
              </div>
            )}

            {isEmbedded ? (
              <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 p-3.5 space-y-2.5 text-xs text-zinc-700 dark:text-zinc-200">
                <p className="leading-relaxed">
                  {lang === "bn"
                    ? "আপনি প্রিভিউ ফ্রেমের ভেতর থেকে দেখছেন। Chrome PWA হিসেবে ইনস্টল করতে সরাসরি নতুন ট্যাবে খুলুন, অথবা উপরের APK ফাইলটি ডাউনলোড করুন।"
                    : "You are viewing inside an embedded frame. Open directly in a Chrome tab for PWA install, or download the APK above."}
                </p>
                <a
                  href={window.location.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-h-[40px] px-4 rounded-xl border border-emerald-500/40 text-emerald-500 hover:bg-emerald-500/10 font-semibold inline-flex items-center gap-2"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>{lang === "bn" ? "Chrome-এ নতুন ট্যাবে খুলুন" : "Open Direct App Tab"}</span>
                </a>
              </div>
            ) : isIOS ? (
              <ol className="space-y-2 text-xs text-zinc-600 dark:text-zinc-300 list-decimal pl-4 leading-relaxed">
                <li>
                  {lang === "bn"
                    ? "নিচের বা উপরের Safari Share আইকনে (□↑) ট্যাপ করুন।"
                    : "Tap the Share button (□↑) in Safari."}
                </li>
                <li>
                  {lang === "bn"
                    ? "'Add to Home Screen' নির্বাচন করুন এবং 'Add' চাপুন।"
                    : "Select 'Add to Home Screen' and tap 'Add'."}
                </li>
              </ol>
            ) : (
              <ol className="space-y-2 text-xs text-zinc-600 dark:text-zinc-300 list-decimal pl-4 leading-relaxed">
                <li>
                  {lang === "bn"
                    ? "Chrome ব্রাউজারে অ্যাপ হিসেবে ইনস্টল করতে উপরের ডানে মেনু (⋮) → 'Install app' নির্বাচন করুন (শেয়ার করা সরাসরি লিঙ্কে থাকলে পূর্ণ অ্যাপ হিসেবে ইনস্টল হবে)।"
                    : "For Chrome WebAPK install, open the shared app link directly in Chrome, tap (⋮) → 'Install app'."}
                </li>
                <li>
                  {lang === "bn"
                    ? "অথবা উপরের বোতাম থেকে সরাসরি Android APK ডাউনলোড করে ইনস্টল করুন।"
                    : "Or install directly as a standalone Android app using the Download APK button above."}
                </li>
              </ol>
            )}

            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="w-full min-h-[44px] rounded-xl border border-zinc-300 dark:border-zinc-700 text-xs font-semibold hover:bg-zinc-100 dark:hover:bg-zinc-800"
            >
              {lang === "bn" ? "বুঝেছি" : "Got it"}
            </button>
          </div>
        </div>
      )}
    </>
  );
};
