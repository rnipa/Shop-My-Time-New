import React from "react";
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

  const accentStroke = isOutside ? "#F59E0B" : isActive ? "#10B981" : "#64748B";
  const accentText = isOutside
    ? "text-amber-500"
    : isActive
      ? "text-emerald-700 dark:text-teal-300"
      : "text-slate-700 dark:text-slate-200";

  const showClockDigits = isActive || isOutside || alwaysShowClock;

  return (
    <div className="flex items-center gap-3.5">
      {/* Animated Orbital Chronometer Ring */}
      <div className="relative w-14 h-14 sm:w-16 sm:h-16 shrink-0 flex items-center justify-center">
        <svg viewBox="0 0 64 64" className="w-full h-full -rotate-90" aria-hidden="true">
          <circle
            cx="32"
            cy="32"
            r={ringRadius}
            fill="none"
            stroke="currentColor"
            className="text-slate-200/90 dark:text-[#24334F]"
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
            strokeDashoffset={ringOffset}
            style={isActive || isOutside ? { filter: `drop-shadow(0 0 4px ${isOutside ? "rgba(245,158,11,0.5)" : "rgba(16,185,129,0.5)"})` } : undefined}
            className="transition-[stroke-dashoffset] duration-500 ease-out"
          />
        </svg>

        {/* Continuous smooth orbital sweep + live second-hand dot while active */}
        {(isActive || isOutside) && (
          <>
            <svg
              viewBox="0 0 64 64"
              className="absolute inset-0 w-full h-full animate-stm-orbit pointer-events-none"
              aria-hidden="true"
            >
              <path
                d="M 32 3 A 29 29 0 0 1 61 32"
                fill="none"
                stroke={isOutside ? "#FBBF24" : "#2DD4BF"}
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeOpacity="0.9"
              />
            </svg>
            <svg
              viewBox="0 0 64 64"
              className="absolute inset-0 w-full h-full pointer-events-none"
              aria-hidden="true"
            >
              <g transform={`rotate(${secAngle} 32 32)`}>
                <circle
                  cx="32"
                  cy="3"
                  r="2.6"
                  fill={isOutside ? "#FBBF24" : "#2DD4BF"}
                />
              </g>
            </svg>
          </>
        )}

        <span className={`text-[11px] font-mono-tabular font-extrabold ${accentText}`}>
          {formatNumber(clampedPct, nf)}%
        </span>
      </div>

      {/* Live Animated Chronometer Digits */}
      <div className="min-w-0">
        {showClockDigits ? (
          <div
            className={`font-mono-tabular font-extrabold tracking-tight flex items-baseline ${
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
            className={`font-mono-tabular font-extrabold tracking-tight ${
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
