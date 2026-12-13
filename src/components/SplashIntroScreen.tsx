import React, { useEffect, useState } from "react";
import { Store } from "lucide-react";

interface SplashIntroScreenProps {
  dataReady: boolean;
  onComplete: () => void;
}

export const SplashIntroScreen: React.FC<SplashIntroScreenProps> = ({
  dataReady,
  onComplete,
}) => {
  const [stage, setStage] = useState<"LOGO" | "DEVELOPER" | "EXITING">("LOGO");

  useEffect(() => {
    const devTimer = window.setTimeout(() => {
      setStage("DEVELOPER");
    }, 1050);
    return () => window.clearTimeout(devTimer);
  }, []);

  useEffect(() => {
    if (stage !== "DEVELOPER" || !dataReady) return;
    const exitTimer = window.setTimeout(() => {
      setStage("EXITING");
    }, 1550);
    return () => window.clearTimeout(exitTimer);
  }, [stage, dataReady]);

  useEffect(() => {
    if (stage !== "EXITING") return;
    const doneTimer = window.setTimeout(() => {
      onComplete();
    }, 260);
    return () => window.clearTimeout(doneTimer);
  }, [stage, onComplete]);

  return (
    <div
      onClick={() => {
        if (dataReady && stage === "DEVELOPER") {
          setStage("EXITING");
        }
      }}
      className={`fixed inset-0 z-[100] flex flex-col items-center justify-center px-6 pt-[var(--stm-safe-top)] select-none transition-opacity duration-300 ${
        stage === "LOGO" ? "bg-[#070B0E]" : "bg-black"
      } ${stage === "EXITING" ? "opacity-0 pointer-events-none" : "opacity-100"}`}
    >
      {stage === "LOGO" ? (
        <div className="flex flex-col items-center gap-5 animate-stm-logo">
          <div className="relative flex items-center justify-center">
            <svg
              aria-hidden="true"
              viewBox="0 0 100 100"
              className="w-24 h-24 animate-stm-orbit"
            >
              <circle
                cx="50"
                cy="50"
                r="45"
                fill="none"
                stroke="#059669"
                strokeWidth="1.5"
                strokeOpacity="0.25"
              />
              <path
                d="M 50 5 A 45 45 0 0 1 95 50"
                fill="none"
                stroke="#34D399"
                strokeWidth="2.5"
                strokeLinecap="round"
              />
            </svg>
            <div className="absolute w-16 h-16 rounded-2xl bg-emerald-500/15 border border-emerald-500/35 flex items-center justify-center text-[#34D399] shadow-lg shadow-emerald-950/50">
              <Store className="w-8 h-8" />
            </div>
          </div>

          <div className="text-center space-y-1.5">
            <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-white">
              SHOP TIME MASTER
            </h1>
            <p className="text-xs text-slate-400">
              দোকান পরিচালনা, উপস্থিতি ও ওয়ালেট সিস্টেম
            </p>
          </div>

          <div className="w-44 h-1 rounded-full bg-slate-800 overflow-hidden mt-1">
            <div className="h-full w-full bg-gradient-to-r from-emerald-600 via-[#34D399] to-emerald-500 animate-stm-boot-bar" />
          </div>
        </div>
      ) : (
        <div className="flex flex-col items-center text-center max-w-2xl space-y-3">
          <span className="text-xs sm:text-sm font-medium tracking-[0.26em] uppercase text-white/75 animate-stm-subzoom">
            Developed By
          </span>
          <h2 className="text-2xl sm:text-4xl md:text-5xl font-extrabold tracking-wide text-white animate-stm-dev-zoom text-balance">
            MD RASIDUL HASAN
          </h2>
          <div className="w-28 h-[1.5px] bg-white/80 animate-stm-line" />
        </div>
      )}
    </div>
  );
};
