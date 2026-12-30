import React from "react";
import { motion } from "motion/react";
import { NumberFormatMode } from "../types/domain";
import { formatDurationCompact, formatNumber } from "../utils/dhakaTime";

interface AnimatedWorkTimerProps {
  elapsedMs: number;
  totalMinutes?: number;
  isActive: boolean;
  isOutside?: boolean;
  alwaysShowClock?: boolean;
  progressPct?: number;
  nf: NumberFormatMode;
  lang: "bn" | "en";
  size?: "md" | "lg";
}

function padTwo(n: number): string {
  return String(Math.max(0, Math.floor(n))).padStart(2, "0");
}

function localizeDigits(str: string, nf: NumberFormatMode): string {
  if (nf !== "bn") return str;
  const map = ["০", "১", "২", "৩", "৪", "৫", "৬", "৭", "৮", "৯"];
  return str.replace(/\d/g, (d) => map[Number(d)] ?? d);
}

export const AnimatedWorkTimer: React.FC<AnimatedWorkTimerProps> = ({
  elapsedMs,
  totalMinutes,
  isActive,
  isOutside = false,
  alwaysShowClock = false,
  progressPct = 0,
  nf,
  lang,
  size = "lg",
}) => {
  const safeMs = Math.max(0, elapsedMs);
  const totalSec = Math.floor(safeMs / 1000);
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;

  const hh = localizeDigits(padTwo(hrs), nf);
  const mm = localizeDigits(padTwo(mins), nf);
  const ss = localizeDigits(padTwo(secs), nf);

  const clampedPct = Math.min(100, Math.max(0, progressPct));
  const ringRadius = 26;
  const ringCirc = 2 * Math.PI * ringRadius;
  const ringOffset = ringCirc * (1 - clampedPct / 100);
  const secAngle = (secs / 60) * 360;

  const accentStroke = isOutside
    ? "#F59E0B"
    : isActive
      ? "var(--stm-accent-2)"
      : "var(--stm-accent)";
  const accentText = isOutside
    ? "text-amber-500"
    : isActive
      ? "stm-accent-text"
      : "text-slate-800 dark:text-slate-100";

  const showClockDigits = isActive || isOutside || alwaysShowClock;

  return (
    <div className="flex items-center gap-3.5 min-w-0">
      {/* Animated Orbital Chronometer Ring */}
      <div className="relative w-14 h-14 sm:w-16 sm:h-16 shrink-0 flex items-center justify-center">
        {/* Breathing aura when live */}
        {(isActive || isOutside) && (
          <motion.span
            aria-hidden="true"
            animate={{ scale: [0.96, 1.09, 0.96], opacity: [0.28, 0.55, 0.28] }}
            transition={{ duration: 2.4, repeat: Infinity, ease: "easeInOut" }}
            className="absolute inset-0.5 rounded-full pointer-events-none"
            style={{
              background: isOutside ? "rgba(245,158,11,0.22)" : "var(--stm-accent-soft)",
              boxShadow: isOutside
                ? "0 0 16px rgba(245,158,11,0.35)"
                : "0 0 18px var(--stm-accent-glow)",
            }}
          />
        )}

        <svg viewBox="0 0 64 64" className="w-full h-full -rotate-90 relative z-10" aria-hidden="true">
          <circle
            cx="32"
            cy="32"
            r={ringRadius}
            fill="none"
            stroke="currentColor"
            className="text-slate-300/80 dark:text-white/15"
            strokeWidth="4.5"
          />
          <circle
            cx="32"
            cy="32"
            r={ringRadius}
            fill="none"
            stroke={accentStroke}
            strokeWidth="4.5"
            strokeLinecap="round"
            strokeDasharray={ringCirc}
            strokeDashoffset={clampedPct > 0 ? ringOffset : ringCirc - 4}
            strokeOpacity={clampedPct > 0 ? 1 : 0.45}
            style={
              isActive || isOutside
                ? {
                    filter: `drop-shadow(0 0 4px ${isOutside ? "rgba(245,158,11,0.55)" : "var(--stm-accent-glow)"})`,
                  }
                : undefined
            }
            className="transition-[stroke-dashoffset] duration-500 ease-out"
          />
        </svg>

        {/* Continuous smooth orbital sweep + live second-hand dot while active */}
        {(isActive || isOutside) && (
          <>
            <svg
              viewBox="0 0 64 64"
              className="absolute inset-0 w-full h-full animate-stm-orbit pointer-events-none z-10"
              aria-hidden="true"
            >
              <path
                d="M 32 3 A 29 29 0 0 1 61 32"
                fill="none"
                stroke={isOutside ? "#FBBF24" : "var(--stm-accent-2)"}
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeOpacity="0.9"
              />
            </svg>
            <svg
              viewBox="0 0 64 64"
              className="absolute inset-0 w-full h-full pointer-events-none z-10"
              aria-hidden="true"
            >
              <g transform={`rotate(${secAngle} 32 32)`}>
                <circle
                  cx="32"
                  cy="3"
                  r="2.6"
                  fill={isOutside ? "#FBBF24" : "var(--stm-accent-2)"}
                />
              </g>
            </svg>
          </>
        )}

        <span className="relative z-10 text-[11px] font-mono-tabular font-extrabold stm-accent-text">
          {formatNumber(clampedPct, nf)}%
        </span>
      </div>

      {/* Live Animated Chronometer Digits */}
      <div className="min-w-0">
        {showClockDigits ? (
          <div
            className={`font-mono-tabular font-extrabold tracking-tight flex items-baseline whitespace-nowrap ${
              size === "lg" ? "text-2xl sm:text-3xl" : "text-xl sm:text-2xl"
            } ${accentText}`}
          >
            <span>{hh}</span>
            <span className={`mx-0.5 ${isActive || isOutside ? "animate-stm-colon" : "opacity-60"}`}>:</span>
            <span>{mm}</span>
            <span className={`mx-0.5 ${isActive || isOutside ? "animate-stm-colon" : "opacity-60"}`}>:</span>
            <span
              key={isActive || isOutside ? secs : "idle"}
              className={isActive || isOutside ? "inline-block animate-stm-digit" : "inline-block"}
            >
              {ss}
            </span>
          </div>
        ) : (
          <div
            className={`font-mono-tabular font-extrabold tracking-tight whitespace-nowrap ${
              size === "lg" ? "text-2xl sm:text-3xl" : "text-xl sm:text-2xl"
            } ${accentText}`}
          >
            {formatDurationCompact(totalMinutes ?? Math.round(safeMs / 60000), lang, nf)}
          </div>
        )}
      </div>
    </div>
  );
};
