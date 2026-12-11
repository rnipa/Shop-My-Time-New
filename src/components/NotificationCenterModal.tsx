import React, { useEffect, useState } from "react";
import { Bell, BellRing, CheckCircle2, Trash2, Volume2, VolumeX, Vibrate, X } from "lucide-react";
import { LanguageCode, NumberFormatMode } from "../types/domain";
import { formatNumber, formatTimeDhaka } from "../utils/dhakaTime";
import {
  ALERT_EVENT_NAME,
  AlertAudioPrefs,
  AlertLogEntry,
  clearAlertHistory,
  getAlertAudioPrefs,
  getAlertHistory,
  getSystemNotificationPermission,
  markAllAlertsRead,
  removeAlertHistoryItem,
  requestSystemNotificationPermission,
  setAlertAudioPrefs,
  triggerSystemNotification,
} from "../utils/notifications";

interface NotificationCenterModalProps {
  open: boolean;
  onClose: () => void;
  lang: LanguageCode;
  nf: NumberFormatMode;
  onToast?: (msg: string) => void;
}

export function useAlertCenterState() {
  const [alerts, setAlerts] = useState<AlertLogEntry[]>(() => getAlertHistory());

  useEffect(() => {
    const sync = () => setAlerts(getAlertHistory());
    window.addEventListener(ALERT_EVENT_NAME, sync as EventListener);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(ALERT_EVENT_NAME, sync as EventListener);
      window.removeEventListener("storage", sync);
    };
  }, []);

  const unreadCount = alerts.filter((a) => !a.read).length;
  return { alerts, unreadCount };
}

export const NotificationBellButton: React.FC<{
  unreadCount: number;
  nf: NumberFormatMode;
  onClick: () => void;
  title?: string;
}> = ({ unreadCount, nf, onClick, title }) => {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      className="relative p-2 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
    >
      <Bell className={`w-4 h-4 ${unreadCount > 0 ? "text-emerald-500 animate-pulse" : ""}`} />
      {unreadCount > 0 && (
        <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-rose-500 text-white text-[10px] font-bold flex items-center justify-center font-mono-tabular">
          {formatNumber(Math.min(99, unreadCount), nf)}
        </span>
      )}
    </button>
  );
};

export const NotificationCenterModal: React.FC<NotificationCenterModalProps> = ({
  open,
  onClose,
  lang,
  nf,
  onToast,
}) => {
  const { alerts } = useAlertCenterState();
  const [perm, setPerm] = useState<NotificationPermission | "unsupported">(() =>
    getSystemNotificationPermission()
  );
  const [audioPrefs, setAudioPrefs] = useState<AlertAudioPrefs>(() => getAlertAudioPrefs());

  useEffect(() => {
    if (open) {
      setPerm(getSystemNotificationPermission());
      markAllAlertsRead();
    }
  }, [open]);

  if (!open) return null;

  const handleRequestPermission = async () => {
    const res = await requestSystemNotificationPermission();
    setPerm(res);
    if (res === "granted") {
      onToast?.(
        lang === "bn"
          ? "টপ-বার সিস্টেম নোটিফিকেশন চালু হয়েছে!"
          : "System top-bar notifications enabled!"
      );
      await triggerSystemNotification({
        title: lang === "bn" ? "টপ-বার নোটিফিকেশন চালু" : "Notifications Active",
        body:
          lang === "bn"
            ? "এখন থেকে দোকানে প্রবেশ/বাহির, মালিকের নোটিশ ও আবেদনের সাথে সাথে অ্যালার্ট পাবেন।"
            : "You will now receive live top-bar alerts for geofence, owner notices, and requests.",
        type: "SYSTEM",
        severity: "success",
        force: true,
      });
    } else {
      onToast?.(
        lang === "bn"
          ? "ফোনের Settings → Apps → SHOP TIME MASTER থেকে Notification Allow করে দিন।"
          : "Please allow Notifications in your phone Settings for SHOP TIME MASTER."
      );
    }
  };

  const toggleSound = () => {
    const next: AlertAudioPrefs = { ...audioPrefs, soundEnabled: !audioPrefs.soundEnabled };
    setAudioPrefs(next);
    setAlertAudioPrefs(next);
  };

  const toggleVibrate = () => {
    const next: AlertAudioPrefs = { ...audioPrefs, vibrationEnabled: !audioPrefs.vibrationEnabled };
    setAudioPrefs(next);
    setAlertAudioPrefs(next);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-sm p-0 sm:p-4">
      <div className="w-full max-w-md rounded-t-3xl sm:rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F1722] p-5 space-y-4 max-h-[85vh] flex flex-col shadow-2xl">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <BellRing className="w-4 h-4 text-emerald-500" />
            <h3 className="text-base font-bold">
              {lang === "bn" ? "অ্যালার্ট ও নোটিফিকেশন" : "Alerts & Notifications"}
            </h3>
          </div>
          <div className="flex items-center gap-2">
            {alerts.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  clearAlertHistory();
                  onToast?.(lang === "bn" ? "সব নোটিফিকেশন মুছে ফেলা হয়েছে।" : "All notifications cleared.");
                }}
                className="px-2.5 py-1.5 rounded-lg border border-rose-500/30 text-rose-500 hover:bg-rose-500/10 text-[11px] font-bold inline-flex items-center gap-1"
              >
                <Trash2 className="w-3 h-3" />
                <span>{lang === "bn" ? "সব মুছুন" : "Clear All"}</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Permission + Audio Controls */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#090D12] p-3 space-y-2.5">
          <div className="flex items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-1.5">
              {perm === "granted" ? (
                <>
                  <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
                  <span className="font-semibold text-emerald-600 dark:text-[#34D399]">
                    {lang === "bn" ? "টপ-বার নোটিফিকেশন চালু আছে" : "Top-bar notifications enabled"}
                  </span>
                </>
              ) : (
                <span className="font-semibold text-amber-500">
                  {lang === "bn" ? "টপ-বার নোটিফিকেশন অনুমতি প্রয়োজন" : "Notification permission needed"}
                </span>
              )}
            </div>
            {perm !== "granted" && (
              <button
                type="button"
                onClick={handleRequestPermission}
                className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold shrink-0"
              >
                {lang === "bn" ? "চালু করুন" : "Enable"}
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={toggleSound}
              className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold inline-flex items-center gap-1 ${
                audioPrefs.soundEnabled
                  ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-[#34D399]"
                  : "border-slate-300 dark:border-slate-700 text-slate-500"
              }`}
            >
              {audioPrefs.soundEnabled ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
              <span>{lang === "bn" ? "সাউন্ড" : "Sound"}</span>
            </button>
            <button
              type="button"
              onClick={toggleVibrate}
              className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold inline-flex items-center gap-1 ${
                audioPrefs.vibrationEnabled
                  ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-[#34D399]"
                  : "border-slate-300 dark:border-slate-700 text-slate-500"
              }`}
            >
              <Vibrate className="w-3.5 h-3.5" />
              <span>{lang === "bn" ? "ভাইব্রেশন" : "Vibrate"}</span>
            </button>
            <button
              type="button"
              onClick={async () => {
                await triggerSystemNotification({
                  title: lang === "bn" ? "টেস্ট অ্যালার্ট — SHOP TIME MASTER" : "Test Top-Bar Alert",
                  body:
                    lang === "bn"
                      ? "উপরের নোটিফিকেশন বার, সাউন্ড এবং ভাইব্রেশন সঠিকভাবে কাজ করছে।"
                      : "Top-bar notification, alert tone, and vibration are working properly.",
                  type: "SYSTEM",
                  severity: "urgent",
                  force: true,
                  requireInteraction: true,
                });
                onToast?.(lang === "bn" ? "টেস্ট নোটিফিকেশন পাঠানো হয়েছে।" : "Test alert sent.");
              }}
              className="ml-auto px-2.5 py-1 rounded-lg bg-slate-200 dark:bg-slate-800 hover:bg-slate-300 dark:hover:bg-slate-700 text-[11px] font-bold"
            >
              {lang === "bn" ? "টেস্ট অ্যালার্ট" : "Test Alert"}
            </button>
          </div>
        </div>

        {/* Alert List */}
        <div className="flex-1 overflow-y-auto divide-y divide-slate-200 dark:divide-slate-800 pr-1">
          {alerts.length === 0 ? (
            <p className="text-xs text-slate-500 py-10 text-center">
              {lang === "bn" ? "এখনো কোনো অ্যালার্ট আসেনি।" : "No alerts yet."}
            </p>
          ) : (
            alerts.map((a) => (
              <div key={a.id} className="py-3 space-y-1">
                <div className="flex items-start justify-between gap-2">
                  <span
                    className={`text-xs font-bold leading-snug ${
                      a.severity === "urgent"
                        ? "text-rose-500"
                        : a.severity === "success"
                          ? "text-emerald-600 dark:text-[#34D399]"
                          : a.severity === "warning"
                            ? "text-amber-500"
                            : "text-slate-900 dark:text-slate-100"
                    }`}
                  >
                    {a.title}
                  </span>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <span className="text-[10px] font-mono-tabular text-slate-500">
                      {formatTimeDhaka(a.timestamp, lang, nf)}
                    </span>
                    <button
                      type="button"
                      title={lang === "bn" ? "মুছে ফেলুন" : "Remove notification"}
                      onClick={() => removeAlertHistoryItem(a.id)}
                      className="p-1 rounded-md text-slate-400 hover:text-rose-500 hover:bg-rose-500/10 transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">{a.body}</p>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
