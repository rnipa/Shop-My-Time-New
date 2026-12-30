import React, { useCallback, useEffect, useState } from "react";
import { Delete, Lock, LogOut, ShieldCheck, Unlock, X } from "lucide-react";
import { LanguageCode } from "../types/domain";

const ADMIN_PIN_STORAGE_PREFIX = "stm_admin_pin_hash_v1_";
const ADMIN_PIN_LOCKOUT_PREFIX = "stm_admin_pin_lockout_v1_";

export async function hashAdminPin(pin: string, shopId: string): Promise<string> {
  const salted = `stm-v3:${shopId}:${pin}:guard`;
  if (typeof crypto !== "undefined" && crypto.subtle) {
    const buf = new TextEncoder().encode(salted);
    const digest = await crypto.subtle.digest("SHA-256", buf);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  }
  // Safe deterministic fallback if subtle crypto is unavailable in legacy HTTP WebView
  let h1 = 0x811c9dc5;
  for (let i = 0; i < salted.length; i++) {
    h1 ^= salted.charCodeAt(i);
    h1 = Math.imul(h1, 0x01000193);
  }
  return `fb_${(h1 >>> 0).toString(16)}`;
}

export function hasAdminPinConfigured(shopId: string): boolean {
  try {
    return Boolean(localStorage.getItem(`${ADMIN_PIN_STORAGE_PREFIX}${shopId}`));
  } catch {
    return false;
  }
}

export function clearAdminPin(shopId: string): void {
  try {
    localStorage.removeItem(`${ADMIN_PIN_STORAGE_PREFIX}${shopId}`);
    localStorage.removeItem(`${ADMIN_PIN_LOCKOUT_PREFIX}${shopId}`);
  } catch {
    // ignore
  }
}

export async function saveAdminPin(shopId: string, pin: string): Promise<void> {
  const hashed = await hashAdminPin(pin, shopId);
  try {
    localStorage.setItem(`${ADMIN_PIN_STORAGE_PREFIX}${shopId}`, hashed);
  } catch {
    // ignore
  }
}

interface AdminPinOverlayProps {
  shopId: string;
  shopName: string;
  lang: LanguageCode;
  onUnlock: () => void;
  onForgotReset: () => void;
}

export const AdminPinOverlay: React.FC<AdminPinOverlayProps> = ({
  shopId,
  shopName,
  lang,
  onUnlock,
  onForgotReset,
}) => {
  const [digits, setDigits] = useState("");
  const [error, setError] = useState("");
  const [attempts, setAttempts] = useState(0);
  const [cooldownSec, setCooldownSec] = useState(0);

  useEffect(() => {
    try {
      const until = Number(localStorage.getItem(`${ADMIN_PIN_LOCKOUT_PREFIX}${shopId}`) || 0);
      if (until > Date.now()) {
        setCooldownSec(Math.ceil((until - Date.now()) / 1000));
      }
    } catch {
      // ignore
    }
  }, [shopId]);

  useEffect(() => {
    if (cooldownSec <= 0) return;
    const t = window.setInterval(() => {
      setCooldownSec((s) => Math.max(0, s - 1));
    }, 1000);
    return () => window.clearInterval(t);
  }, [cooldownSec]);

  const verify = useCallback(
    async (candidate: string) => {
      const stored = localStorage.getItem(`${ADMIN_PIN_STORAGE_PREFIX}${shopId}`);
      if (!stored) {
        onUnlock();
        return;
      }
      const hashed = await hashAdminPin(candidate, shopId);
      if (hashed === stored) {
        try {
          localStorage.removeItem(`${ADMIN_PIN_LOCKOUT_PREFIX}${shopId}`);
        } catch {
          // ignore
        }
        onUnlock();
      } else {
        const nextAttempts = attempts + 1;
        setAttempts(nextAttempts);
        setDigits("");
        if (nextAttempts >= 5) {
          const until = Date.now() + 30_000;
          try {
            localStorage.setItem(`${ADMIN_PIN_LOCKOUT_PREFIX}${shopId}`, String(until));
          } catch {
            // ignore
          }
          setCooldownSec(30);
          setAttempts(0);
          setError(
            lang === "bn"
              ? "অনেকবার ভুল PIN! ৩০ সেকেন্ড পর আবার চেষ্টা করুন।"
              : "Too many wrong attempts! Wait 30 seconds."
          );
        } else {
          setError(
            lang === "bn"
              ? `ভুল PIN (${5 - nextAttempts} বার বাকি)`
              : `Wrong PIN (${5 - nextAttempts} tries left)`
          );
        }
      }
    },
    [attempts, lang, onUnlock, shopId]
  );

  const handleTap = (d: string) => {
    if (cooldownSec > 0 || digits.length >= 4) return;
    setError("");
    const next = digits + d;
    setDigits(next);
    if (next.length === 4) {
      void verify(next);
    }
  };

  return (
    <div className="fixed inset-0 z-[80] bg-[#0B1120] text-slate-100 flex items-center justify-center p-5">
      <div className="w-full max-w-xs space-y-6 text-center">
        <div className="space-y-2">
          <div className="w-14 h-14 mx-auto rounded-2xl bg-emerald-500/15 border border-emerald-500/35 text-emerald-400 flex items-center justify-center">
            <Lock className="w-7 h-7" />
          </div>
          <h1 className="text-xl font-extrabold tracking-tight">{shopName}</h1>
          <p className="text-xs text-slate-400">
            {lang === "bn"
              ? "অ্যাডমিন প্যানেল খুলতে ৪ সংখ্যার PIN দিন"
              : "Enter 4-digit Admin PIN to unlock"}
          </p>
        </div>

        {/* Dots */}
        <div className="flex items-center justify-center gap-4">
          {[0, 1, 2, 3].map((i) => (
            <span
              key={i}
              className={`w-4 h-4 rounded-full border-2 transition-all ${
                i < digits.length
                  ? "bg-emerald-400 border-emerald-400 scale-110"
                  : "border-slate-600"
              }`}
            />
          ))}
        </div>

        {cooldownSec > 0 ? (
          <div className="text-xs font-bold text-rose-400">
            {lang === "bn"
              ? `৩০ সেকেন্ড লক — ${cooldownSec}s বাকি`
              : `Locked — retry in ${cooldownSec}s`}
          </div>
        ) : error ? (
          <div className="text-xs font-bold text-rose-400">{error}</div>
        ) : (
          <div className="h-4" />
        )}

        {/* Numeric Keypad */}
        <div className="grid grid-cols-3 gap-3 max-w-[260px] mx-auto">
          {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((num) => (
            <button
              key={num}
              type="button"
              disabled={cooldownSec > 0}
              onClick={() => handleTap(num)}
              className="h-14 rounded-2xl border border-slate-700 bg-[#131C31] hover:bg-slate-800 active:scale-95 text-lg font-bold transition-all disabled:opacity-40"
            >
              {num}
            </button>
          ))}
          <div />
          <button
            type="button"
            disabled={cooldownSec > 0}
            onClick={() => handleTap("0")}
            className="h-14 rounded-2xl border border-slate-700 bg-[#131C31] hover:bg-slate-800 active:scale-95 text-lg font-bold transition-all disabled:opacity-40"
          >
            0
          </button>
          <button
            type="button"
            onClick={() => setDigits((d) => d.slice(0, -1))}
            aria-label="Delete"
            className="h-14 rounded-2xl border border-slate-700 bg-[#131C31] hover:bg-slate-800 active:scale-95 flex items-center justify-center text-slate-300"
          >
            <Delete className="w-5 h-5" />
          </button>
        </div>

        <button
          type="button"
          onClick={() => {
            clearAdminPin(shopId);
            onForgotReset();
          }}
          className="text-xs text-slate-400 hover:text-amber-300 inline-flex items-center gap-1.5 pt-2"
        >
          <LogOut className="w-3.5 h-3.5" />
          <span>
            {lang === "bn"
              ? "PIN ভুলে গেছেন? পুনরায় সাইন-ইন করুন"
              : "Forgot PIN? Sign in again to reset"}
          </span>
        </button>
      </div>
    </div>
  );
};

interface AdminPinSettingsModalProps {
  open: boolean;
  onClose: () => void;
  shopId: string;
  lang: LanguageCode;
  onUpdated: (enabled: boolean) => void;
  onToast: (msg: string) => void;
}

export const AdminPinSettingsModal: React.FC<AdminPinSettingsModalProps> = ({
  open,
  onClose,
  shopId,
  lang,
  onUpdated,
  onToast,
}) => {
  const [pin1, setPin1] = useState("");
  const [pin2, setPin2] = useState("");
  const [err, setErr] = useState("");
  const configured = hasAdminPinConfigured(shopId);

  if (!open) return null;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr("");
    if (!/^\d{4}$/.test(pin1)) {
      setErr(lang === "bn" ? "ঠিক ৪ সংখ্যার PIN দিন (0-9)।" : "Enter exactly 4 digits.");
      return;
    }
    if (pin1 !== pin2) {
      setErr(lang === "bn" ? "দুটি PIN মেলেনি।" : "PINs do not match.");
      return;
    }
    await saveAdminPin(shopId, pin1);
    onUpdated(true);
    setPin1("");
    setPin2("");
    onToast(
      lang === "bn"
        ? "অ্যাডমিন PIN লক সফলভাবে চালু হয়েছে!"
        : "Admin PIN lock enabled!"
    );
    onClose();
  };

  const handleDisable = () => {
    clearAdminPin(shopId);
    onUpdated(false);
    onToast(
      lang === "bn"
        ? "অ্যাডমিন PIN লক বন্ধ করা হয়েছে।"
        : "Admin PIN lock disabled."
    );
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-sm rounded-2xl border border-[#D5DFEC] dark:border-[#24334F] bg-white dark:bg-[#131C31] p-5 space-y-4 shadow-2xl">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 font-extrabold text-sm">
            <ShieldCheck className="w-4 h-4 text-emerald-500" />
            <span>{lang === "bn" ? "অ্যাডমিন PIN লক" : "Admin PIN Lock"}</span>
          </div>
          <button type="button" onClick={onClose} className="p-1 text-slate-400">
            <X className="w-4 h-4" />
          </button>
        </div>

        <p className="text-xs text-slate-500 leading-relaxed">
          {lang === "bn"
            ? "মালিকের প্যানেল, বেতন ও সেটিংস সুরক্ষিত রাখতে ৪ সংখ্যার PIN সেট করুন।"
            : "Protect Owner dashboard, salaries, and settings with a 4-digit PIN."}
        </p>

        <form onSubmit={(e) => void handleSave(e)} className="space-y-3">
          <input
            type="password"
            inputMode="numeric"
            maxLength={4}
            value={pin1}
            onChange={(e) => setPin1(e.target.value.replace(/\D/g, "").slice(0, 4))}
            placeholder={lang === "bn" ? "নতুন ৪ সংখ্যার PIN" : "New 4-digit PIN"}
            className="w-full h-11 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-sm font-mono-tabular tracking-[0.4em] text-center"
          />
          <input
            type="password"
            inputMode="numeric"
            maxLength={4}
            value={pin2}
            onChange={(e) => setPin2(e.target.value.replace(/\D/g, "").slice(0, 4))}
            placeholder={lang === "bn" ? "PIN আবার লিখুন" : "Confirm 4-digit PIN"}
            className="w-full h-11 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-sm font-mono-tabular tracking-[0.4em] text-center"
          />
          {err && <div className="text-xs font-semibold text-rose-500">{err}</div>}
          <button
            type="submit"
            className="w-full min-h-[44px] rounded-xl stm-btn-primary text-white text-xs font-bold"
          >
            {configured
              ? lang === "bn" ? "PIN পরিবর্তন করুন" : "Update PIN"
              : lang === "bn" ? "PIN লক চালু করুন" : "Enable PIN Lock"}
          </button>
        </form>

        {configured && (
          <button
            type="button"
            onClick={handleDisable}
            className="w-full min-h-[40px] rounded-xl border border-rose-500/40 text-rose-500 hover:bg-rose-500/10 text-xs font-bold inline-flex items-center justify-center gap-1.5"
          >
            <Unlock className="w-3.5 h-3.5" />
            <span>{lang === "bn" ? "PIN লক বন্ধ করুন" : "Disable PIN Lock"}</span>
          </button>
        )}
      </div>
    </div>
  );
};
