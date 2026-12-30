import React, { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  Calendar,
  Check,
  ChevronLeft,
  ChevronRight,
  LogIn,
  LogOut,
  Moon,
  Palette,
  RefreshCw,
  Sparkles,
  Sun,
  X,
} from "lucide-react";
import { LanguageCode, NumberFormatMode } from "../types/domain";
import { TeamAttendanceLog } from "../types/team";
import {
  formatDurationCompact,
  formatNumber,
  formatTimeDhaka,
  getDhakaDateParts,
} from "../utils/dhakaTime";
import {
  COLOR_PALETTES,
  ColorPaletteId,
  getStoredColorPalette,
  setColorPalette,
} from "../utils/themePalette";

/* ============================================================================
 * 1. EmployeeAvatar — circular initials avatar with live status ring
 * ============================================================================ */
export type AvatarStatus = "live" | "warning" | "offline";

const AVATAR_TONES = [
  "from-indigo-600 to-blue-500",
  "from-emerald-600 to-teal-500",
  "from-amber-600 to-orange-500",
  "from-sky-600 to-cyan-500",
  "from-violet-600 to-fuchsia-500",
  "from-rose-600 to-pink-500",
];

function getInitials(name: string): string {
  const cleaned = name.trim();
  if (!cleaned) return "S";
  const parts = cleaned.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return (Array.from(parts[0])[0] || "") + (Array.from(parts[parts.length - 1])[0] || "");
  }
  return Array.from(cleaned).slice(0, 2).join("");
}

function getToneIndex(seed: string): number {
  let h = 0;
  for (let i = 0; i < seed.length; i++) {
    h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return h % AVATAR_TONES.length;
}

export const EmployeeAvatar: React.FC<{
  name: string;
  seed?: string;
  status?: AvatarStatus;
  size?: "sm" | "md" | "lg";
  title?: string;
}> = ({ name, seed, status = "offline", size = "md", title }) => {
  const initials = getInitials(name);
  const grad = AVATAR_TONES[getToneIndex(seed || name)];
  const dim =
    size === "sm"
      ? "w-9 h-9 text-xs"
      : size === "lg"
        ? "w-12 h-12 text-base"
        : "w-10 h-10 text-sm";
  const ringClass =
    status === "live"
      ? "ring-2 ring-emerald-400 ring-offset-2 ring-offset-white dark:ring-offset-[#0E1E38]"
      : status === "warning"
        ? "ring-2 ring-amber-400 ring-offset-2 ring-offset-white dark:ring-offset-[#0E1E38]"
        : "ring-1 ring-slate-300 dark:ring-white/20";

  const dotColor =
    status === "live"
      ? "bg-emerald-400"
      : status === "warning"
        ? "bg-amber-400"
        : "bg-slate-400";

  return (
    <motion.div
      whileHover={{ scale: 1.05 }}
      whileTap={{ scale: 0.94 }}
      className={`relative shrink-0 rounded-full ${dim} ${ringClass} bg-gradient-to-br ${grad} text-white font-extrabold flex items-center justify-center select-none shadow-sm`}
      title={title}
      aria-label={name}
    >
      <span className="leading-none">{initials.toUpperCase()}</span>
      <span
        className={`absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full border-2 border-white dark:border-[#0E1E38] ${dotColor}`}
        aria-hidden="true"
      />
    </motion.div>
  );
};

/* ============================================================================
 * 2. SlideToClockButton — tactile accidental-tap-proof Check In / Check Out
 * ============================================================================ */
export const SlideToClockButton: React.FC<{
  checkedIn: boolean;
  busy?: boolean;
  lang: LanguageCode;
  onConfirm: () => void;
}> = ({ checkedIn, busy = false, lang, onConfirm }) => {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const startXRef = useRef(0);
  const maxTravelRef = useRef(180);
  const draggingRef = useRef(false);
  const [dragX, setDragX] = useState(0);
  const [completed, setCompleted] = useState(false);

  useEffect(() => {
    setCompleted(false);
    setDragX(0);
  }, [checkedIn]);

  const handlePointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (busy || completed) return;
    const trackWidth = trackRef.current?.clientWidth ?? 260;
    maxTravelRef.current = Math.max(80, trackWidth - 56);
    startXRef.current = e.clientX - dragX;
    draggingRef.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (!draggingRef.current) return;
    const next = Math.max(0, Math.min(maxTravelRef.current, e.clientX - startXRef.current));
    setDragX(next);
  };

  const finishDrag = () => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    const threshold = maxTravelRef.current * 0.78;
    if (dragX >= threshold) {
      setDragX(maxTravelRef.current);
      setCompleted(true);
      try {
        navigator.vibrate?.([20, 30, 20]);
      } catch {
        // ignore
      }
      onConfirm();
      window.setTimeout(() => {
        setCompleted(false);
        setDragX(0);
      }, 650);
    } else {
      setDragX(0);
    }
  };

  const progress = maxTravelRef.current > 0 ? Math.min(1, dragX / maxTravelRef.current) : 0;

  return (
    <motion.div
      ref={trackRef}
      whileTap={{ scale: 0.99 }}
      className={`relative h-[52px] rounded-2xl overflow-hidden select-none border transition-colors ${
        checkedIn
          ? "border-amber-500/45 bg-amber-500/10 dark:bg-amber-500/12"
          : "border-[var(--stm-hero-border)] bg-[var(--stm-accent-soft)]"
      }`}
    >
      {/* Dynamic progress fill */}
      <div
        className={`absolute inset-y-0 left-0 transition-opacity ${
          checkedIn ? "bg-gradient-to-r from-amber-500/35 to-orange-500/40" : ""
        }`}
        style={{
          width: `${Math.min(100, progress * 100 + 18)}%`,
          opacity: progress > 0.02 ? 1 : 0.25,
          ...(checkedIn ? {} : { backgroundImage: "var(--stm-btn-grad)" }),
        }}
      />

      {/* Subtle guiding shimmer */}
      {!busy && progress === 0 && (
        <div className="pointer-events-none absolute inset-0 overflow-hidden opacity-30">
          <div className="h-full w-1/3 bg-gradient-to-r from-transparent via-white/40 to-transparent animate-stm-shimmer" />
        </div>
      )}

      {/* Instructional label */}
      <div
        className={`absolute inset-0 flex items-center justify-center pl-11 pr-3 text-xs font-bold tracking-tight pointer-events-none transition-opacity ${
          checkedIn ? "text-amber-700 dark:text-amber-200" : "stm-accent-text"
        }`}
        style={{ opacity: Math.max(0.15, 1 - progress * 1.1) }}
      >
        {busy
          ? lang === "bn"
            ? "যাচাই হচ্ছে..."
            : "Verifying..."
          : checkedIn
            ? lang === "bn"
              ? "স্লাইড করে Check Out করুন →"
              : "Slide to Check Out →"
            : lang === "bn"
              ? "স্লাইড করে Check In করুন →"
              : "Slide to Check In →"}
      </div>

      {/* Draggable handle */}
      <button
        type="button"
        disabled={busy}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishDrag}
        onPointerCancel={finishDrag}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onConfirm();
          }
        }}
        aria-label={
          checkedIn
            ? lang === "bn"
              ? "Check Out নিশ্চিত করতে ডানে স্লাইড করুন"
              : "Slide right to Check Out"
            : lang === "bn"
              ? "Check In নিশ্চিত করতে ডানে স্লাইড করুন"
              : "Slide right to Check In"
        }
        style={{
          transform: `translateX(${dragX}px)`,
          transition: draggingRef.current ? "none" : "transform 220ms cubic-bezier(0.16, 1, 0.3, 1)",
          touchAction: "none",
        }}
        className={`absolute top-1 left-1 w-[44px] h-[42px] rounded-xl text-white flex items-center justify-center shadow-md cursor-grab active:cursor-grabbing ${
          checkedIn
            ? "bg-gradient-to-br from-amber-500 to-orange-600"
            : "stm-btn-primary"
        }`}
      >
        {busy ? (
          <span className="w-4 h-4 rounded-full border-2 border-white border-t-transparent animate-spin" />
        ) : completed ? (
          <Check className="w-5 h-5" />
        ) : checkedIn ? (
          <LogOut className="w-4 h-4" />
        ) : (
          <LogIn className="w-4 h-4" />
        )}
      </button>
    </motion.div>
  );
};

/* ============================================================================
 * 3. ColorPalettePicker & ThemeStudioModal — 6 Distinct Interactive Color Themes
 * ============================================================================ */
export function useColorPalette(): [ColorPaletteId, (next: ColorPaletteId) => void] {
  const [palette, setPaletteState] = useState<ColorPaletteId>(() => getStoredColorPalette());

  useEffect(() => {
    const handler = (e: Event) => {
      const custom = e as CustomEvent<ColorPaletteId>;
      if (custom.detail) setPaletteState(custom.detail);
    };
    window.addEventListener("stm-palette-change", handler);
    return () => window.removeEventListener("stm-palette-change", handler);
  }, []);

  const update = (next: ColorPaletteId) => {
    setColorPalette(next);
    setPaletteState(next);
  };

  return [palette, update];
}

export const ColorPalettePicker: React.FC<{
  lang: LanguageCode;
  compact?: boolean;
  onToast?: (msg: string) => void;
}> = ({ lang, compact = false, onToast }) => {
  const [palette, setPalette] = useColorPalette();

  const handleSelect = (id: ColorPaletteId, label: string) => {
    setPalette(id);
    if (onToast) {
      onToast(
        lang === "bn"
          ? `কালার থিম চালু হয়েছে: ${label}`
          : `Color theme applied: ${label}`
      );
    }
  };

  if (compact) {
    return (
      <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={lang === "bn" ? "রঙের থিম" : "Color theme"}>
        {COLOR_PALETTES.map((opt) => {
          const active = palette === opt.id;
          return (
            <motion.button
              key={opt.id}
              type="button"
              whileHover={{ scale: 1.12 }}
              whileTap={{ scale: 0.9 }}
              onClick={() => handleSelect(opt.id, lang === "bn" ? opt.labelBn : opt.labelEn)}
              title={lang === "bn" ? opt.labelBn : opt.labelEn}
              aria-label={lang === "bn" ? opt.labelBn : opt.labelEn}
              className={`w-7 h-7 rounded-full flex items-center justify-center transition-shadow ${
                active
                  ? "ring-2 ring-offset-2 ring-offset-white dark:ring-offset-[#0E1E38] ring-slate-900 dark:ring-white shadow-md"
                  : "opacity-80 hover:opacity-100"
              }`}
              style={{
                background: `linear-gradient(135deg, ${opt.swatchPrimary} 0%, ${opt.swatchSecondary} 100%)`,
              }}
            >
              {active && <Check className="w-3.5 h-3.5 text-white drop-shadow" />}
            </motion.button>
          );
        })}
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <Palette className="w-4 h-4 stm-accent-text" />
        <h3 className="text-sm font-bold">
          {lang === "bn" ? "পছন্দের কালার থিম বেছে নিন (৬টি থিম)" : "Choose Color Theme (6 Distinct Styles)"}
        </h3>
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
        {COLOR_PALETTES.map((opt) => {
          const active = palette === opt.id;
          return (
            <motion.button
              key={opt.id}
              type="button"
              whileHover={{ y: -2 }}
              whileTap={{ scale: 0.97 }}
              onClick={() => handleSelect(opt.id, lang === "bn" ? opt.labelBn : opt.labelEn)}
              className={`text-left rounded-2xl border p-3 transition-colors ${
                active
                  ? "border-[var(--stm-accent)] bg-[var(--stm-accent-soft)] shadow-sm"
                  : "border-slate-200 dark:border-white/10 hover:bg-slate-50 dark:hover:bg-white/5"
              }`}
            >
              {/* Live Mini Theme Preview Strip */}
              <div
                className="h-11 rounded-xl p-1.5 flex items-center justify-between mb-2 border border-white/10"
                style={{
                  background: `linear-gradient(135deg, ${opt.swatchDarkBg} 0%, ${opt.swatchPrimary} 140%)`,
                }}
              >
                <div className="flex items-center gap-1.5">
                  <span
                    className="w-4 h-4 rounded-full shadow"
                    style={{ background: opt.swatchPrimary }}
                  />
                  <span
                    className="w-4 h-4 rounded-full -ml-2 border border-white/50"
                    style={{ background: opt.swatchSecondary }}
                  />
                </div>
                <span
                  className="px-2 py-0.5 rounded-md text-[9px] font-bold text-white shadow-xs"
                  style={{
                    background: `linear-gradient(135deg, ${opt.swatchPrimary} 0%, ${opt.swatchSecondary} 100%)`,
                  }}
                >
                  {active ? "✓" : "UI"}
                </span>
              </div>
              <div className="flex items-center justify-between gap-1">
                <span className="text-xs font-extrabold truncate">
                  {lang === "bn" ? opt.labelBn : opt.labelEn}
                </span>
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 leading-snug line-clamp-2">
                {lang === "bn" ? opt.descBn : opt.descEn}
              </div>
            </motion.button>
          );
        })}
      </div>
    </div>
  );
};

/* ============================================================================
 * 3B. ThemeStudioModal — Mobile-friendly Personal Theme & Quick Preferences Sheet
 * ============================================================================ */
export const ThemeStudioModal: React.FC<{
  open: boolean;
  onClose: () => void;
  lang: LanguageCode;
  isDarkTheme: boolean;
  onToggleTheme: () => void;
  onToggleLanguage: () => void;
  onRefresh?: () => void;
  onToast?: (msg: string) => void;
  extraControls?: React.ReactNode;
}> = ({
  open,
  onClose,
  lang,
  isDarkTheme,
  onToggleTheme,
  onToggleLanguage,
  onRefresh,
  onToast,
  extraControls,
}) => {
  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          className="fixed inset-0 z-50 bg-black/65 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 no-print"
          onClick={onClose}
        >
          <motion.div
            initial={{ opacity: 0, y: 40, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 32, scale: 0.97 }}
            transition={{ type: "spring", stiffness: 380, damping: 30 }}
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-lg rounded-t-3xl sm:rounded-3xl stm-card p-5 sm:p-6 space-y-5 max-h-[88vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl stm-btn-primary text-white flex items-center justify-center shrink-0">
                  <Sparkles className="w-4 h-4" />
                </div>
                <div>
                  <h2 className="text-sm sm:text-base font-extrabold">
                    {lang === "bn" ? "থিম কালার ও পছন্দসমূহ" : "Theme Studio & Quick Controls"}
                  </h2>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    {lang === "bn"
                      ? "আপনার পছন্দের রঙ ও ডার্ক/লাইট মোড বেছে নিন"
                      : "Customize colors, light/dark look, and quick settings"}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label={lang === "bn" ? "বন্ধ করুন" : "Close"}
                className="min-h-[40px] min-w-[40px] rounded-xl border border-slate-200 dark:border-white/15 flex items-center justify-center hover:bg-slate-100 dark:hover:bg-white/10"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Quick Dark/Light + Language + Refresh Row */}
            <div className="grid grid-cols-3 gap-2">
              <motion.button
                type="button"
                whileTap={{ scale: 0.96 }}
                onClick={onToggleTheme}
                className="min-h-[44px] px-3 rounded-2xl border border-slate-200 dark:border-white/15 bg-slate-50 dark:bg-white/5 text-xs font-bold flex items-center justify-center gap-1.5"
              >
                {isDarkTheme ? (
                  <>
                    <Sun className="w-4 h-4 text-amber-400 shrink-0" />
                    <span className="truncate">{lang === "bn" ? "লাইট মোড" : "Light Mode"}</span>
                  </>
                ) : (
                  <>
                    <Moon className="w-4 h-4 text-indigo-600 shrink-0" />
                    <span className="truncate">{lang === "bn" ? "ডার্ক মোড" : "Dark Mode"}</span>
                  </>
                )}
              </motion.button>

              <motion.button
                type="button"
                whileTap={{ scale: 0.96 }}
                onClick={onToggleLanguage}
                className="min-h-[44px] px-3 rounded-2xl border border-slate-200 dark:border-white/15 bg-slate-50 dark:bg-white/5 text-xs font-bold flex items-center justify-center gap-1.5"
              >
                <span className="truncate">{lang === "bn" ? "Switch to EN" : "বাংলা ভাষা"}</span>
              </motion.button>

              {onRefresh && (
                <motion.button
                  type="button"
                  whileTap={{ scale: 0.96 }}
                  onClick={() => {
                    onRefresh();
                    onClose();
                  }}
                  className="min-h-[44px] px-3 rounded-2xl border border-slate-200 dark:border-white/15 bg-slate-50 dark:bg-white/5 text-xs font-bold flex items-center justify-center gap-1.5"
                >
                  <RefreshCw className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{lang === "bn" ? "রিফ্রেশ" : "Refresh"}</span>
                </motion.button>
              )}
            </div>

            {extraControls && <div className="flex flex-wrap items-center gap-2">{extraControls}</div>}

            <ColorPalettePicker lang={lang} onToast={onToast} />
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};

/* ============================================================================
 * 3C. CelebrationBurst — Joyful lightweight spring sparkle burst
 * ============================================================================ */
const BURST_PARTICLES = [
  { x: -64, y: -56, color: "#34D399", size: 8, delay: 0 },
  { x: 68, y: -52, color: "#38BDF8", size: 9, delay: 0.03 },
  { x: -42, y: -82, color: "#FBBF24", size: 7, delay: 0.05 },
  { x: 46, y: -78, color: "#F472B6", size: 8, delay: 0.04 },
  { x: -82, y: -14, color: "#A78BFA", size: 7, delay: 0.06 },
  { x: 84, y: -16, color: "#FB923C", size: 8, delay: 0.02 },
  { x: -24, y: -96, color: "#2DD4BF", size: 6, delay: 0.07 },
  { x: 22, y: -92, color: "#FACC15", size: 7, delay: 0.05 },
];

export const CelebrationBurst: React.FC<{ triggerKey: number }> = ({ triggerKey }) => {
  if (triggerKey <= 0) return null;
  return (
    <div
      key={triggerKey}
      aria-hidden="true"
      className="fixed inset-x-0 bottom-28 z-50 flex justify-center pointer-events-none"
    >
      <div className="relative">
        {BURST_PARTICLES.map((p, idx) => (
          <motion.span
            key={idx}
            initial={{ opacity: 1, x: 0, y: 0, scale: 0.4, rotate: 0 }}
            animate={{ opacity: 0, x: p.x, y: p.y, scale: 1.15, rotate: 180 }}
            transition={{ duration: 0.72, delay: p.delay, ease: [0.16, 1, 0.3, 1] }}
            className="absolute rounded-full"
            style={{
              width: p.size,
              height: p.size,
              backgroundColor: p.color,
              boxShadow: `0 0 8px ${p.color}`,
            }}
          />
        ))}
      </div>
    </div>
  );
};

/* ============================================================================
 * 4. AttendanceHeatmapCalendar — Monthly Color-Coded Attendance Overview
 * ============================================================================ */
const WEEKDAY_SHORT_BN = ["রবি", "সোম", "মঙ্গল", "বুধ", "বৃহঃ", "শুক্র", "শনি"];
const WEEKDAY_SHORT_EN = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];

export const AttendanceHeatmapCalendar: React.FC<{
  attendanceLogs: TeamAttendanceLog[];
  weeklyHoliday?: number;
  nowMs: number;
  lang: LanguageCode;
  nf: NumberFormatMode;
  title?: string;
}> = ({ attendanceLogs, weeklyHoliday = 5, nowMs, lang, nf, title }) => {
  const todayParts = useMemo(() => getDhakaDateParts(nowMs), [nowMs]);
  const [selectedMonth, setSelectedMonth] = useState(() => todayParts.dateStr.slice(0, 7));
  const [selectedDay, setSelectedDay] = useState<string | null>(todayParts.dateStr);

  const shiftMonth = (delta: number) => {
    const [y, m] = selectedMonth.split("-").map(Number);
    const d = new Date(Date.UTC(y, m - 1 + delta, 1));
    const ny = d.getUTCFullYear();
    const nm = String(d.getUTCMonth() + 1).padStart(2, "0");
    setSelectedMonth(`${ny}-${nm}`);
    setSelectedDay(null);
  };

  const monthData = useMemo(() => {
    const [y, m] = selectedMonth.split("-").map(Number);
    const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const firstWeekday = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();

    const byDate = new Map<
      string,
      { minutes: number; lateMins: number; sessions: number; hasLive: boolean; firstIn: number; lastOut: number | null }
    >();
    for (const log of attendanceLogs) {
      const ds = getDhakaDateParts(log.checkInMs).dateStr;
      if (!ds.startsWith(selectedMonth)) continue;
      const dur = Math.max(
        0,
        Math.round(((log.checkOutMs ?? nowMs) - log.checkInMs) / 60000 - (log.checkOutMs ? log.breakMinutes || 0 : 0))
      );
      const prev = byDate.get(ds);
      if (prev) {
        prev.minutes += dur;
        prev.lateMins += log.lateMinutes || 0;
        prev.sessions += 1;
        prev.hasLive = prev.hasLive || !log.checkOutMs;
        prev.firstIn = Math.min(prev.firstIn, log.checkInMs);
        prev.lastOut =
          !log.checkOutMs || prev.lastOut === null
            ? null
            : Math.max(prev.lastOut, log.checkOutMs);
      } else {
        byDate.set(ds, {
          minutes: dur,
          lateMins: log.lateMinutes || 0,
          sessions: 1,
          hasLive: !log.checkOutMs,
          firstIn: log.checkInMs,
          lastOut: log.checkOutMs ?? null,
        });
      }
    }

    const cells: Array<{
      dateStr: string;
      dayNum: number;
      weekday: number;
      state: "PRESENT" | "LATE" | "LIVE" | "ABSENT" | "OFF" | "FUTURE";
      info: ReturnType<typeof byDate.get>;
    }> = [];

    let presentCount = 0;
    let lateCount = 0;
    let absentCount = 0;

    for (let d = 1; d <= daysInMonth; d++) {
      const dateStr = `${selectedMonth}-${String(d).padStart(2, "0")}`;
      const weekday = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
      const info = byDate.get(dateStr);
      let state: "PRESENT" | "LATE" | "LIVE" | "ABSENT" | "OFF" | "FUTURE" = "FUTURE";
      if (info?.hasLive) {
        state = "LIVE";
        presentCount++;
      } else if (info && info.sessions > 0) {
        if (info.lateMins > 0) {
          state = "LATE";
          lateCount++;
        } else {
          state = "PRESENT";
        }
        presentCount++;
      } else if (dateStr > todayParts.dateStr) {
        state = weekday === weeklyHoliday ? "OFF" : "FUTURE";
      } else if (weekday === weeklyHoliday) {
        state = "OFF";
      } else {
        state = "ABSENT";
        absentCount++;
      }
      cells.push({ dateStr, dayNum: d, weekday, state, info });
    }

    return { firstWeekday, cells, presentCount, lateCount, absentCount };
  }, [selectedMonth, attendanceLogs, nowMs, todayParts.dateStr, weeklyHoliday]);

  const activeCell = monthData.cells.find((c) => c.dateStr === selectedDay) ?? null;

  return (
    <div className="rounded-2xl border border-slate-200/80 dark:border-white/10 bg-slate-50/70 dark:bg-black/20 p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Calendar className="w-4 h-4 stm-accent-text" />
          <h3 className="text-xs sm:text-sm font-bold">
            {title || (lang === "bn" ? "মাসিক উপস্থিতি ক্যালেন্ডার" : "Monthly Attendance Heatmap")}
          </h3>
        </div>
        <div className="flex items-center gap-1.5 font-mono-tabular">
          <button
            type="button"
            onClick={() => shiftMonth(-1)}
            aria-label={lang === "bn" ? "আগের মাস" : "Previous month"}
            className="w-8 h-8 rounded-lg border border-slate-200 dark:border-white/15 bg-white dark:bg-white/5 hover:bg-slate-100 dark:hover:bg-white/10 flex items-center justify-center"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <span className="text-xs font-bold min-w-[74px] text-center">{selectedMonth}</span>
          <button
            type="button"
            onClick={() => shiftMonth(1)}
            aria-label={lang === "bn" ? "পরের মাস" : "Next month"}
            className="w-8 h-8 rounded-lg border border-slate-200 dark:border-white/15 bg-white dark:bg-white/5 hover:bg-slate-100 dark:hover:bg-white/10 flex items-center justify-center"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Weekday headers */}
      <div className="grid grid-cols-7 gap-1 text-center text-[10px] font-semibold text-slate-500">
        {(lang === "bn" ? WEEKDAY_SHORT_BN : WEEKDAY_SHORT_EN).map((w) => (
          <div key={w}>{w}</div>
        ))}
      </div>

      {/* Calendar grid */}
      <div className="grid grid-cols-7 gap-1.5">
        {Array.from({ length: monthData.firstWeekday }).map((_, i) => (
          <div key={`pad-${i}`} className="h-9 sm:h-10" />
        ))}
        {monthData.cells.map((cell) => {
          const isSelected = cell.dateStr === selectedDay;
          const isToday = cell.dateStr === todayParts.dateStr;
          const bg =
            cell.state === "LIVE"
              ? "bg-emerald-500 text-white shadow-sm"
              : cell.state === "PRESENT"
                ? "bg-emerald-500/20 text-emerald-800 dark:text-emerald-200 border border-emerald-500/35"
                : cell.state === "LATE"
                  ? "bg-amber-500/20 text-amber-800 dark:text-amber-200 border border-amber-500/40"
                  : cell.state === "ABSENT"
                    ? "bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-500/25"
                    : cell.state === "OFF"
                      ? "bg-slate-200/70 dark:bg-white/10 text-slate-500 dark:text-slate-300"
                      : "bg-white/60 dark:bg-white/5 text-slate-400";

          return (
            <motion.button
              key={cell.dateStr}
              type="button"
              whileTap={{ scale: 0.92 }}
              onClick={() => setSelectedDay(cell.dateStr)}
              className={`h-9 sm:h-10 rounded-xl text-xs font-mono-tabular font-bold flex flex-col items-center justify-center transition-colors ${bg} ${
                isSelected ? "ring-2 ring-[var(--stm-accent)] ring-offset-1 ring-offset-transparent" : ""
              } ${isToday && !isSelected ? "underline decoration-2 underline-offset-2" : ""}`}
            >
              <span>{formatNumber(cell.dayNum, nf)}</span>
            </motion.button>
          );
        })}
      </div>

      {/* Compact color-blind friendly legend with explicit counts */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200 dark:border-white/10 text-[11px] text-slate-600 dark:text-slate-300">
        <div className="flex flex-wrap items-center gap-3">
          <span>
            <span className="inline-block w-2.5 h-2.5 rounded-sm bg-emerald-500/60 mr-1 align-middle" />
            {lang === "bn" ? "উপস্থিত" : "Present"}: <strong className="font-mono-tabular">{formatNumber(monthData.presentCount, nf)}</strong>
          </span>
          <span>
            <span className="inline-block w-2.5 h-2.5 rounded-sm bg-amber-500/60 mr-1 align-middle" />
            {lang === "bn" ? "দেরি" : "Late"}: <strong className="font-mono-tabular">{formatNumber(monthData.lateCount, nf)}</strong>
          </span>
          <span>
            <span className="inline-block w-2.5 h-2.5 rounded-sm bg-rose-500/50 mr-1 align-middle" />
            {lang === "bn" ? "অনুপস্থিত" : "Absent"}: <strong className="font-mono-tabular">{formatNumber(monthData.absentCount, nf)}</strong>
          </span>
          <span>
            <span className="inline-block w-2.5 h-2.5 rounded-sm bg-slate-400/50 mr-1 align-middle" />
            {lang === "bn" ? "ছুটি" : "Off"}
          </span>
        </div>
      </div>

      {/* Selected Day Inline Summary */}
      {activeCell && (
        <div className="text-xs rounded-xl stm-card px-3 py-2 flex flex-wrap items-center justify-between gap-2">
          <span className="font-mono-tabular font-bold">{activeCell.dateStr}</span>
          {activeCell.info ? (
            <span className="font-mono-tabular text-slate-600 dark:text-slate-300">
              {formatTimeDhaka(activeCell.info.firstIn, lang, nf)} →{" "}
              {activeCell.info.hasLive
                ? lang === "bn"
                  ? "চলছে (LIVE)"
                  : "LIVE"
                : activeCell.info.lastOut
                  ? formatTimeDhaka(activeCell.info.lastOut, lang, nf)
                  : "—"}{" "}
              · <strong className="text-emerald-600 dark:text-emerald-400">{formatDurationCompact(activeCell.info.minutes, lang, nf)}</strong>
              {activeCell.info.lateMins > 0 && (
                <span className="text-amber-500 ml-1.5">
                  ({lang === "bn" ? "দেরি" : "Late"} {formatNumber(activeCell.info.lateMins, nf)}m)
                </span>
              )}
            </span>
          ) : (
            <span className="text-slate-500">
              {activeCell.state === "OFF"
                ? lang === "bn"
                  ? "সাপ্তাহিক ছুটি"
                  : "Weekly Holiday"
                : activeCell.state === "ABSENT"
                  ? lang === "bn"
                    ? "কোনো উপস্থিতি নেই (অনুপস্থিত)"
                    : "No attendance recorded"
                  : lang === "bn"
                    ? "আগামী দিন"
                    : "Upcoming day"}
            </span>
          )}
        </div>
      )}
    </div>
  );
};

/* ============================================================================
 * 5. DashboardSkeleton — Smooth shimmer placeholder while workspace loads
 * ============================================================================ */
export const DashboardSkeleton: React.FC<{ lang: LanguageCode }> = ({ lang }) => (
  <div className="min-h-screen bg-transparent text-[#0F172A] dark:text-slate-100 p-4 sm:p-8 max-w-6xl mx-auto space-y-5">
    <div className="flex items-center justify-between gap-4">
      <div className="flex items-center gap-3">
        <div className="w-11 h-11 rounded-2xl stm-skeleton" />
        <div className="space-y-2">
          <div className="h-4 w-40 rounded-lg stm-skeleton" />
          <div className="h-3 w-28 rounded-lg stm-skeleton" />
        </div>
      </div>
      <div className="flex items-center gap-2">
        <div className="h-9 w-9 rounded-xl stm-skeleton" />
        <div className="h-9 w-16 rounded-xl stm-skeleton" />
      </div>
    </div>

    <div className="rounded-2xl stm-card p-6 space-y-4">
      <div className="h-32 w-full rounded-xl stm-skeleton" />
      <div className="h-5 w-2/3 rounded-lg stm-skeleton" />
    </div>

    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
      <div className="rounded-2xl stm-card p-6 space-y-3">
        <div className="h-3.5 w-32 rounded stm-skeleton" />
        <div className="h-10 w-44 rounded-lg stm-skeleton" />
        <div className="grid grid-cols-2 gap-2.5 pt-2">
          <div className="h-14 rounded-xl stm-skeleton" />
          <div className="h-14 rounded-xl stm-skeleton" />
        </div>
      </div>
      <div className="rounded-2xl stm-card p-6 space-y-3">
        <div className="h-3.5 w-36 rounded stm-skeleton" />
        <div className="h-12 w-full rounded-2xl stm-skeleton" />
        <div className="h-10 w-full rounded-xl stm-skeleton" />
      </div>
    </div>

    <p className="text-center text-xs font-medium text-slate-500 pt-1">
      {lang === "bn" ? "ড্যাশবোর্ড প্রস্তুত হচ্ছে..." : "Preparing your workspace..."}
    </p>
  </div>
);

/* ============================================================================
 * 6. EmptyStateCard — Clean empty state with optional action CTA
 * ============================================================================ */
export const EmptyStateCard: React.FC<{
  icon: React.ReactNode;
  title: string;
  subtitle?: string;
  actionLabel?: string;
  onAction?: () => void;
}> = ({ icon, title, subtitle, actionLabel, onAction }) => (
  <div className="py-10 px-4 text-center flex flex-col items-center gap-2.5">
    <div className="w-12 h-12 rounded-2xl bg-[var(--stm-accent-soft)] stm-accent-text flex items-center justify-center">
      {icon}
    </div>
    <div className="text-sm font-bold">{title}</div>
    {subtitle && <p className="text-xs text-slate-500 max-w-xs leading-relaxed">{subtitle}</p>}
    {actionLabel && onAction && (
      <button
        type="button"
        onClick={onAction}
        className="mt-1 min-h-[38px] px-4 rounded-xl stm-btn-primary text-white text-xs font-bold"
      >
        {actionLabel}
      </button>
    )}
  </div>
);
