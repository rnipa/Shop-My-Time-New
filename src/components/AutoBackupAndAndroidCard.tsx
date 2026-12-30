import React, { useEffect, useState } from "react";
import {
  CheckCircle2,
  Database,
  Download,
  FolderArchive,
  RotateCcw,
  Smartphone,
  Trash2,
  Volume2,
  VolumeX,
} from "lucide-react";
import { LanguageCode, NumberFormatMode } from "../types/domain";
import {
  AutoBackupEntry,
  deleteAutoBackupSnapshot,
  formatBytesCompact,
  listAutoBackups,
  saveAutoBackupSnapshot,
} from "../utils/autoBackup";
import { formatDateDhaka, formatNumber, formatTimeDhaka, getDhakaDateParts } from "../utils/dhakaTime";
import { triggerVoiceAlert, useVoiceAlertsEnabled } from "../utils/voiceAlerts";
import { downloadTextFile } from "../engine/exporter";

export const VoiceAlertToggleButton: React.FC<{
  lang: LanguageCode;
  compact?: boolean;
  onToast?: (msg: string) => void;
}> = ({ lang, compact = false, onToast }) => {
  const [enabled, setEnabled] = useVoiceAlertsEnabled();

  const toggle = () => {
    const next = !enabled;
    setEnabled(next);
    if (next) {
      triggerVoiceAlert(
        "checkin",
        lang === "bn" ? "ভয়েস অ্যালার্ট চালু হয়েছে" : "Voice alerts enabled",
        lang,
        true
      );
    }
    onToast?.(
      next
        ? lang === "bn"
          ? "সাউন্ড ও বাংলা ভয়েস অ্যালার্ট চালু হয়েছে।"
          : "Sound & voice alerts enabled."
        : lang === "bn"
          ? "সাউন্ড ও ভয়েস অ্যালার্ট বন্ধ করা হয়েছে।"
          : "Sound & voice alerts muted."
    );
  };

  if (compact) {
    return (
      <button
        type="button"
        onClick={toggle}
        title={
          enabled
            ? lang === "bn"
              ? "ভয়েস অ্যালার্ট চালু (বন্ধ করতে ট্যাপ করুন)"
              : "Voice alerts ON (tap to mute)"
            : lang === "bn"
              ? "ভয়েস অ্যালার্ট বন্ধ (চালু করতে ট্যাপ করুন)"
              : "Voice alerts muted (tap to enable)"
        }
        aria-label={lang === "bn" ? "ভয়েস অ্যালার্ট" : "Voice alerts"}
        className={`min-h-[38px] min-w-[38px] rounded-xl border flex items-center justify-center transition-colors ${
          enabled
            ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
            : "border-[#DDE4F0] dark:border-slate-700 text-slate-400"
        }`}
      >
        {enabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
      </button>
    );
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex items-center gap-2.5">
        <div
          className={`w-9 h-9 rounded-xl flex items-center justify-center ${
            enabled
              ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-300"
              : "bg-slate-200 dark:bg-slate-800 text-slate-500"
          }`}
        >
          {enabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
        </div>
        <div>
          <div className="text-xs font-bold">
            {lang === "bn" ? "সাউন্ড ও বাংলা ভয়েস অ্যালার্ট" : "Sound & Voice Alerts"}
          </div>
          <div className="text-[11px] text-slate-500">
            {lang === "bn"
              ? "চেক-ইন/আউট, আবেদন ও ৩ ঘণ্টার ফেস অ্যালার্মে শব্দ ও ভয়েস"
              : "Chime & voice on check-in/out, requests, and 3h face alerts"}
          </div>
        </div>
      </div>
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() =>
            triggerVoiceAlert(
              "urgent",
              lang === "bn"
                ? "দয়া করে এখনই ফেস ভেরিফিকেশন সম্পন্ন করুন"
                : "Please complete live face verification now",
              lang,
              true
            )
          }
          className="min-h-[36px] px-3 rounded-xl border border-[#DDE4F0] dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-white/5 text-[11px] font-semibold"
        >
          {lang === "bn" ? "টেস্ট ভয়েস" : "Test Voice"}
        </button>
        <button
          type="button"
          onClick={toggle}
          className={`min-h-[36px] px-3.5 rounded-xl text-xs font-bold ${
            enabled
              ? "stm-btn-primary text-white"
              : "border border-slate-300 dark:border-slate-700 text-slate-500"
          }`}
        >
          {enabled ? (lang === "bn" ? "চালু" : "ON") : lang === "bn" ? "বন্ধ" : "OFF"}
        </button>
      </div>
    </div>
  );
};

interface AutoBackupAndAndroidCardProps {
  shopId: string;
  lang: LanguageCode;
  nf: NumberFormatMode;
  busy: boolean;
  onExportBackupData: () => Promise<Record<string, unknown>>;
  onRestoreBackupData: (payload: Record<string, unknown>) => Promise<void>;
  onToast: (msg: string) => void;
}

export const AutoBackupAndAndroidCard: React.FC<AutoBackupAndAndroidCardProps> = ({
  shopId,
  lang,
  nf,
  busy,
  onExportBackupData,
  onRestoreBackupData,
  onToast,
}) => {
  const [snapshots, setSnapshots] = useState<AutoBackupEntry[]>(() => listAutoBackups(shopId));
  const [savingSnap, setSavingSnap] = useState(false);
  const [apkInfo, setApkInfo] = useState<{
    available: boolean;
    sizeBytes: number;
    filename: string;
  } | null>(null);

  useEffect(() => {
    setSnapshots(listAutoBackups(shopId));
    fetch("/api/android-project/apk-info")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d) setApkInfo(d);
      })
      .catch(() => undefined);
  }, [shopId]);

  const handleCreateSnapshot = async () => {
    setSavingSnap(true);
    try {
      const payload = await onExportBackupData();
      const saved = saveAutoBackupSnapshot(
        shopId,
        payload,
        lang === "bn" ? "ম্যানুয়াল স্ন্যাপশট" : "Manual Snapshot",
        0
      );
      if (saved) {
        setSnapshots(listAutoBackups(shopId));
        onToast(
          lang === "bn"
            ? "নিরাপদ অটো-ব্যাকআপ স্ন্যাপশট সংরক্ষিত হয়েছে!"
            : "Recovery snapshot saved!"
        );
      } else {
        onToast(
          lang === "bn"
            ? "ডেটার সাইজ বেশি হওয়ায় সরাসরি JSON ডাউনলোড ব্যবহার করুন।"
            : "Snapshot too large for local storage; download JSON instead."
        );
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Snapshot failed");
    } finally {
      setSavingSnap(false);
    }
  };

  const handleRestoreSnap = async (snap: AutoBackupEntry) => {
    try {
      const parsed = JSON.parse(snap.payloadJson) as Record<string, unknown>;
      await onRestoreBackupData(parsed);
      onToast(
        lang === "bn"
          ? "স্ন্যাপশট থেকে ডেটা পুনরুদ্ধার সম্পন্ন হয়েছে!"
          : "Data restored from snapshot!"
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Restore failed");
    }
  };

  return (
    <div className="space-y-5">
      {/* Voice Alert Controls */}
      <div className="rounded-2xl stm-card p-5">
        <VoiceAlertToggleButton lang={lang} onToast={onToast} />
      </div>

      {/* Rolling Auto-Backup Snapshots */}
      <div className="rounded-2xl stm-card p-5 space-y-3.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Database className="w-4 h-4 text-[var(--stm-accent)]" />
            <h3 className="text-sm font-bold">
              {lang === "bn" ? "স্বয়ংক্রিয় রিকভারি স্ন্যাপশট" : "Auto-Backup Snapshots"}
            </h3>
          </div>
          <button
            type="button"
            disabled={busy || savingSnap}
            onClick={() => void handleCreateSnapshot()}
            className="min-h-[34px] px-3 rounded-xl stm-btn-primary text-white text-[11px] font-bold"
          >
            {savingSnap
              ? lang === "bn"
                ? "সেভ হচ্ছে..."
                : "Saving..."
              : lang === "bn"
                ? "এখনই সেভ করুন"
                : "Save Now"}
          </button>
        </div>

        <p className="text-[11px] text-slate-500 leading-relaxed">
          {lang === "bn"
            ? "এই ডিভাইসে সর্বশেষ ৭টি ব্যাকআপ স্ন্যাপশট স্বয়ংক্রিয়ভাবে সংরক্ষিত থাকে।"
            : "Keeps up to 7 rolling local recovery snapshots on this device."}
        </p>

        {snapshots.length === 0 ? (
          <p className="py-4 text-center text-xs text-slate-500 border border-dashed border-[#DDE4F0] dark:border-[#22304D] rounded-xl">
            {lang === "bn"
              ? "এখনো কোনো স্ন্যাপশট নেই — 'এখনই সেভ করুন' বাটনে চাপ দিন।"
              : "No snapshots yet — tap Save Now."}
          </p>
        ) : (
          <div className="divide-y divide-slate-200 dark:divide-[#22304D] max-h-56 overflow-y-auto">
            {snapshots.map((snap) => (
              <div key={snap.id} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                <div className="min-w-0">
                  <div className="font-mono-tabular font-semibold truncate">
                    {formatDateDhaka(getDhakaDateParts(snap.createdAt).dateStr, lang, nf)} ·{" "}
                    {formatTimeDhaka(snap.createdAt, lang, nf)}
                  </div>
                  <div className="text-[10px] text-slate-500 font-mono-tabular">
                    {snap.label} · {formatNumber(snap.employeeCount, nf)} staff ·{" "}
                    {formatNumber(snap.attendanceCount, nf)} logs · {formatBytesCompact(snap.sizeBytes)}
                  </div>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    disabled={busy}
                    title={lang === "bn" ? "রিস্টোর করুন" : "Restore"}
                    onClick={() => void handleRestoreSnap(snap)}
                    className="w-8 h-8 rounded-lg border border-emerald-500/35 text-emerald-600 dark:text-emerald-300 hover:bg-emerald-500/10 flex items-center justify-center"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    title={lang === "bn" ? "ডাউনলোড করুন" : "Download JSON"}
                    onClick={() =>
                      downloadTextFile(
                        `stm-snapshot-${getDhakaDateParts(snap.createdAt).dateStr}.json`,
                        snap.payloadJson,
                        "application/json"
                      )
                    }
                    className="w-8 h-8 rounded-lg border border-[#DDE4F0] dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-white/5 flex items-center justify-center"
                  >
                    <Download className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    title={lang === "bn" ? "মুছে ফেলুন" : "Delete"}
                    onClick={() => setSnapshots(deleteAutoBackupSnapshot(shopId, snap.id))}
                    className="w-8 h-8 rounded-lg border border-rose-500/35 text-rose-500 hover:bg-rose-500/10 flex items-center justify-center"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Native Android Studio Rebuild & APK Package */}
      <div className="rounded-2xl stm-card p-5 space-y-3.5">
        <div className="flex items-center gap-2">
          <Smartphone className="w-4 h-4 text-[var(--stm-accent)]" />
          <h3 className="text-sm font-bold">
            {lang === "bn"
              ? "Android APK ও নেটিভ রিবিল্ড গাইড"
              : "Android APK & Native Rebuild Guide"}
          </h3>
        </div>

        <ol className="space-y-1.5 text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
          <li className="flex items-start gap-2">
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0 mt-0.5" />
            <span>
              {lang === "bn"
                ? "নিচের বাটন থেকে Android Project ZIP ডাউনলোড করে আনজিপ করুন।"
                : "Download and extract the Android Project ZIP below."}
            </span>
          </li>
          <li className="flex items-start gap-2">
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0 mt-0.5" />
            <span>
              {lang === "bn"
                ? "Android Studio-তে ওপেন করে Build → Build APK(s) ক্লিক করুন।"
                : "Open in Android Studio and run Build → Build APK(s)."}
            </span>
          </li>
          <li className="flex items-start gap-2">
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0 mt-0.5" />
            <span>
              {lang === "bn"
                ? "এতে স্ক্রিন বন্ধ থাকলেও ৩ ঘণ্টার ফেস অ্যালার্ম ও জোরালো ভাইব্রেশন নেটিভভাবে চলবে।"
                : "Enables native locked-screen 3h face alarms and strong vibration."}
            </span>
          </li>
        </ol>

        <div className="grid grid-cols-1 gap-2 pt-1">
          {apkInfo?.available && (
            <a
              href="/api/android-project/apk"
              download={apkInfo.filename}
              className="w-full min-h-[42px] rounded-xl stm-btn-primary text-white text-xs font-bold inline-flex items-center justify-center gap-2"
            >
              <Download className="w-4 h-4" />
              <span>
                {lang === "bn"
                  ? `APK ডাউনলোড (${formatBytesCompact(apkInfo.sizeBytes)})`
                  : `Download APK (${formatBytesCompact(apkInfo.sizeBytes)})`}
              </span>
            </a>
          )}
          <a
            href="/api/android-project/download"
            download="SHOP-TIME-MASTER-Android-Project.zip"
            className="w-full min-h-[40px] rounded-xl border border-[#DDE4F0] dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-white/5 text-xs font-semibold inline-flex items-center justify-center gap-2"
          >
            <FolderArchive className="w-4 h-4" />
            <span>
              {lang === "bn"
                ? "Android Studio সোর্স ZIP ডাউনলোড"
                : "Download Android Studio Source ZIP"}
            </span>
          </a>
        </div>
      </div>
    </div>
  );
};
