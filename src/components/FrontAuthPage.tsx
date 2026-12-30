import React, { useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Clock,
  Download,
  Eye,
  EyeOff,
  HelpCircle,
  KeyRound,
  Lock,
  LogIn,
  MapPin,
  Moon,
  Share2,
  Shield,
  Store,
  Sun,
  Upload,
  UserPlus,
  Users,
  Wallet,
} from "lucide-react";
import { forgotPasswordApi, importShopSyncApi, loginPortalApi, registerShopApi } from "../services/teamApi";
import { AppPreferences } from "../types/domain";
import { PortalRole, ShopProfile, TeamMember } from "../types/team";

interface FrontAuthPageProps {
  prefs: AppPreferences;
  onToggleLanguage: () => void;
  onToggleTheme: () => void;
  onAuthenticated: (auth: { token: string; shop: ShopProfile; user: TeamMember }) => void;
  onGoogleAdminFallback?: () => Promise<void>;
  onToast: (msg: string) => void;
}

export const FrontAuthPage: React.FC<FrontAuthPageProps> = ({
  prefs,
  onToggleLanguage,
  onToggleTheme,
  onAuthenticated,
  onGoogleAdminFallback,
  onToast,
}) => {
  const lang = prefs.language;
  const [portal, setPortal] = useState<PortalRole>("ADMIN");
  const [adminMode, setAdminMode] = useState<"LOGIN" | "REGISTER" | "FORGOT">("LOGIN");
  const [empMode, setEmpMode] = useState<"LOGIN" | "FORGOT">("LOGIN");

  // Shared Login state
  const [loginUserId, setLoginUserId] = useState("");
  const [loginPassword, setLoginPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);

  // Shop Registration state
  const [regShopName, setRegShopName] = useState("");
  const [regAddress, setRegAddress] = useState("");
  const [regOwnerName, setRegOwnerName] = useState("");
  const [regPhone, setRegPhone] = useState("");
  const [regEmail, setRegEmail] = useState("");
  const [regUserId, setRegUserId] = useState("");
  const [regPassword, setRegPassword] = useState("");
  const [regConfirmPass, setRegConfirmPass] = useState("");
  const [regStart, setRegStart] = useState("09:00");
  const [regEnd, setRegEnd] = useState("21:00");
  const [regHours, setRegHours] = useState("10");
  const [regLat, setRegLat] = useState<number | null>(null);
  const [regLng, setRegLng] = useState<number | null>(null);
  const [capturingGps, setCapturingGps] = useState(false);

  // Forgot Password state
  const [fpUserId, setFpUserId] = useState("");
  const [fpVerify, setFpVerify] = useState("");
  const [fpNewPass, setFpNewPass] = useState("");
  const [fpSuccessMsg, setFpSuccessMsg] = useState("");

  const [showRegPass, setShowRegPass] = useState(false);
  const [syncOpen, setSyncOpen] = useState(false);
  const [syncCodeInput, setSyncCodeInput] = useState("");
  const [syncSuccessMsg, setSyncSuccessMsg] = useState("");

  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");

  const normalizedRegUserId = regUserId.trim().toLowerCase().replace(/[^a-z0-9_.-]/g, "").slice(0, 48);

  const isNativeApk = Boolean(
    (window as unknown as { AndroidBridge?: { isNativeApp?: () => boolean } }).AndroidBridge?.isNativeApp?.() ||
      (typeof window !== "undefined" &&
        window.matchMedia?.("(display-mode: standalone)").matches)
  );

  const handleCaptureGps = () => {
    if (!navigator.geolocation) {
      setErrorMsg(lang === "bn" ? "জিপিএস এই ডিভাইসে সমর্থিত নয়।" : "GPS is not available on this device.");
      return;
    }
    setCapturingGps(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setRegLat(Number(pos.coords.latitude.toFixed(6)));
        setRegLng(Number(pos.coords.longitude.toFixed(6)));
        setCapturingGps(false);
        onToast(lang === "bn" ? "দোকানের জিপিএস অবস্থান সংযুক্ত হয়েছে।" : "Shop GPS coordinates captured.");
      },
      () => {
        setCapturingGps(false);
        setErrorMsg(lang === "bn" ? "জিপিএস অবস্থান নেওয়া যায়নি।" : "Could not capture GPS location.");
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  };

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg("");
    if (!loginUserId.trim() || !loginPassword) {
      setErrorMsg(lang === "bn" ? "ইউজার আইডি ও পাসওয়ার্ড দিন।" : "Please enter User ID and Password.");
      return;
    }
    setBusy(true);
    try {
      const res = await loginPortalApi({
        portal,
        userId: loginUserId.trim(),
        password: loginPassword,
      });
      onAuthenticated(res);
      onToast(lang === "bn" ? `স্বাগতম, ${res.user.name}!` : `Welcome back, ${res.user.name}!`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Sign-in failed.");
    } finally {
      setBusy(false);
    }
  };

  const handleRegisterSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg("");
    if (
      !regShopName.trim() ||
      !regOwnerName.trim() ||
      !regPhone.trim() ||
      regUserId.trim().length < 3 ||
      regPassword.length < 4
    ) {
      setErrorMsg(
        lang === "bn"
          ? "দোকানের নাম, মালিকের নাম, মোবাইল নম্বর, ৩+ অক্ষরের ইউজার আইডি ও ৪+ অক্ষরের পাসওয়ার্ড দিন।"
          : "Shop name, owner name, mobile number, User ID (3+ chars), and Password (4+ chars) are required."
      );
      return;
    }
    if (regPassword !== regConfirmPass) {
      setErrorMsg(lang === "bn" ? "পাসওয়ার্ড দুটি মেলেনি।" : "Passwords do not match.");
      return;
    }

    setBusy(true);
    try {
      const res = await registerShopApi({
        shopName: regShopName.trim(),
        address: regAddress.trim(),
        ownerName: regOwnerName.trim(),
        phone: regPhone.trim(),
        email: regEmail.trim() || undefined,
        userId: regUserId.trim(),
        password: regPassword,
        preferredStart: regStart,
        preferredEnd: regEnd,
        dailyTargetHours: Number(regHours) || 10,
        latitude: regLat,
        longitude: regLng,
      });
      onAuthenticated(res);
      onToast(
        lang === "bn"
          ? `অভিনন্দন! "${res.shop.name}" নিবন্ধিত হয়েছে।`
          : `Shop "${res.shop.name}" registered successfully!`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Shop registration failed.");
    } finally {
      setBusy(false);
    }
  };

  const handleForgotSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg("");
    setFpSuccessMsg("");
    if (!fpUserId.trim() || !fpVerify.trim()) {
      setErrorMsg(
        lang === "bn"
          ? "ইউজার আইডি এবং মোবাইল নম্বর বা কোড দিন।"
          : "Enter your User ID and registered phone or shop/employee code."
      );
      return;
    }
    if (portal === "ADMIN" && fpNewPass.trim().length < 4) {
      setErrorMsg(
        lang === "bn"
          ? "নতুন পাসওয়ার্ড কমপক্ষে ৪ অক্ষরের হতে হবে।"
          : "New password must be at least 4 characters."
      );
      return;
    }

    setBusy(true);
    try {
      const res = await forgotPasswordApi({
        portal,
        userId: fpUserId.trim(),
        verifyPhoneOrCode: fpVerify.trim(),
        newPassword: portal === "ADMIN" ? fpNewPass.trim() : undefined,
      });
      setFpSuccessMsg(res.message);
      setFpNewPass("");
      onToast(res.message);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Password recovery failed.");
    } finally {
      setBusy(false);
    }
  };

  const handleSyncImportText = async (rawText: string) => {
    setErrorMsg("");
    setSyncSuccessMsg("");
    if (!rawText.trim()) {
      setErrorMsg(lang === "bn" ? "মালিকের দেওয়া Sync Code বা JSON দিন।" : "Paste the Shop Sync Code or JSON backup.");
      return;
    }
    setBusy(true);
    try {
      const res = await importShopSyncApi(rawText);
      const msg =
        lang === "bn"
          ? `"${res.shopName}" (${res.userCount} জন ব্যবহারকারী) যুক্ত হয়েছে! এখন ইউজার আইডি ও পাসওয়ার্ড দিয়ে লগইন করুন।`
          : `Synced "${res.shopName}" (${res.userCount} users)! You can now sign in with your User ID & Password.`;
      setSyncSuccessMsg(msg);
      setSyncCodeInput("");
      onToast(msg);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Sync import failed.");
    } finally {
      setBusy(false);
    }
  };

  const handleSyncFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      await handleSyncImportText(text);
    } finally {
      e.target.value = "";
    }
  };

  return (
    <div className="min-h-screen bg-transparent text-[#0F172A] dark:text-slate-100 flex flex-col">
      {/* Clean Top Bar */}
      <header className="w-full pt-[var(--stm-safe-top)] border-b border-[#D5DFEC] dark:border-[#24334F] bg-white/90 dark:bg-[#0F172A]/88 backdrop-blur-md">
        <div className="max-w-7xl mx-auto px-4 sm:px-8 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl stm-btn-primary flex items-center justify-center shrink-0 animate-stm-float">
              <Store className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="text-base font-extrabold tracking-tight whitespace-nowrap truncate">
                SHOP TIME MASTER
              </div>
              <div className="text-[11px] text-teal-700 dark:text-teal-300 font-semibold hidden sm:block">
                {lang === "bn" ? "স্মার্ট শপ, উপস্থিতি ও পে-রোল সিস্টেম · v3.0" : "Smart Shop, Attendance & Payroll · v3.0"}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onToggleLanguage}
              className="min-h-[40px] px-3 rounded-xl border border-[#D5DFEC] dark:border-[#2A3B5C] bg-white/80 dark:bg-[#131C31] hover:bg-slate-100 dark:hover:bg-[#1B2844] text-xs font-semibold whitespace-nowrap shrink-0 transition-colors"
            >
              {lang === "bn" ? "English" : "বাংলা"}
            </button>
            <button
              type="button"
              onClick={onToggleTheme}
              aria-label="Toggle theme"
              className="min-h-[40px] min-w-[40px] rounded-xl border border-[#D5DFEC] dark:border-[#2A3B5C] bg-white/80 dark:bg-[#131C31] hover:bg-slate-100 dark:hover:bg-[#1B2844] flex items-center justify-center shrink-0 transition-colors"
            >
              {prefs.theme === "dark" ? (
                <Sun className="w-4 h-4 text-amber-400" />
              ) : (
                <Moon className="w-4 h-4 text-slate-700" />
              )}
            </button>
          </div>
        </div>
      </header>

      {/* Main Split Portal */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-8 py-6 sm:py-10 grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
        {/* Left Architectural Vector Showcase (7 cols, strictly NO human images) */}
        <div className="lg:col-span-7 flex flex-col justify-between gap-6">
          <div className="space-y-5">
            <div className="relative rounded-2xl overflow-hidden border border-teal-400/30 bg-gradient-to-br from-[#0F1E3A] via-[#0F2A3E] to-[#0B3B3A] p-6 sm:p-8 min-h-[260px] flex flex-col justify-between shadow-xl shadow-slate-900/20 animate-stm-fade-up">
              {/* Sleek Geometric Architectural SVG Pattern */}
              <svg
                aria-hidden="true"
                viewBox="0 0 800 360"
                className="absolute inset-0 w-full h-full object-cover opacity-45 pointer-events-none"
                preserveAspectRatio="xMidYMid slice"
              >
                <defs>
                  <linearGradient id="stmGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                    <stop offset="0%" stopColor="#10B981" stopOpacity="0.6" />
                    <stop offset="60%" stopColor="#0EA5E9" stopOpacity="0.35" />
                    <stop offset="100%" stopColor="#0F1E3A" stopOpacity="0.05" />
                  </linearGradient>
                  <linearGradient id="stmStroke" x1="0%" y1="0%" x2="100%" y2="0%">
                    <stop offset="0%" stopColor="#38BDF8" />
                    <stop offset="50%" stopColor="#2DD4BF" />
                    <stop offset="100%" stopColor="#34D399" />
                  </linearGradient>
                  <pattern id="stmGrid" width="40" height="40" patternUnits="userSpaceOnUse">
                    <path d="M 40 0 L 0 0 0 40" fill="none" stroke="#38BDF8" strokeWidth="0.6" strokeOpacity="0.22" />
                  </pattern>
                </defs>
                <rect width="800" height="360" fill="url(#stmGrid)" />
                <circle cx="640" cy="110" r="155" fill="url(#stmGrad)" />
                <circle cx="640" cy="110" r="95" fill="none" stroke="#2DD4BF" strokeWidth="1.5" strokeOpacity="0.5" />
                <circle cx="640" cy="110" r="48" fill="none" stroke="#38BDF8" strokeWidth="1.5" strokeDasharray="6 6" />
                <path
                  d="M 40 290 L 160 220 L 290 245 L 430 155 L 580 180 L 740 85"
                  fill="none"
                  stroke="url(#stmStroke)"
                  strokeWidth="3.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <circle cx="430" cy="155" r="6" fill="#38BDF8" />
                <circle cx="740" cy="85" r="7" fill="#34D399" />
              </svg>

              <div className="relative z-10 flex flex-wrap items-center justify-between gap-2 text-xs font-mono-tabular text-[#6EE7B7]">
                <div className="flex items-center gap-2">
                  <span>Asia/Dhaka</span>
                  <span aria-hidden="true">·</span>
                  <span>BDT (৳)</span>
                  <span aria-hidden="true">·</span>
                  <span>{lang === "bn" ? "মালিক ও কর্মী পোর্টাল" : "Isolated Multi-Shop Suite"}</span>
                </div>
                <span>APK v3.0.0</span>
              </div>

              <div className="relative z-10 space-y-3 my-6">
                <h1 className="text-2xl sm:text-4xl font-extrabold text-white tracking-tight leading-tight text-balance max-w-2xl">
                  {lang === "bn"
                    ? "দোকান পরিচালনা, জিপিএস অটো-উপস্থিতি, কর্মী ওয়ালেট ও পে-রোল কমান্ড"
                    : "Intelligent Shop Control, GPS Attendance, Staff Wallets & Payroll"}
                </h1>
                <p className="text-xs sm:text-sm text-slate-300 max-w-xl leading-relaxed">
                  {lang === "bn"
                    ? "প্রতিটি দোকানের তথ্য সম্পূর্ণ আলাদা ও সুরক্ষিত। জিপিএস জিওফেন্সিং, শিফট হিসাব, বোনাস-জরিমানা, ওয়ালেট ব্যালেন্স এবং প্রিন্টযোগ্য রিপোর্ট সব এক জায়গায়।"
                    : "Complete per-shop data isolation with GPS geofencing, overnight shift logic, salary & fine ledgers, owner-approved shop closing, and CSV/Excel/PDF reporting."}
                </p>
              </div>

              <div className="relative z-10 grid grid-cols-3 gap-3 pt-4 border-t border-white/10 font-mono-tabular text-white">
                <div>
                  <div className="text-[11px] font-sans text-slate-400">
                    {lang === "bn" ? "উপস্থিতি ইঞ্জিন" : "Attendance Engine"}
                  </div>
                  <div className="text-sm font-bold text-[#34D399]">
                    {lang === "bn" ? "জিপিএস + ম্যানুয়াল" : "GPS + Manual"}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] font-sans text-slate-400">
                    {lang === "bn" ? "বেতন মডেল" : "Salary Types"}
                  </div>
                  <div className="text-sm font-bold text-white">
                    {lang === "bn" ? "মাসিক · দৈনিক · ঘণ্টা" : "Monthly · Daily · Hourly"}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] font-sans text-slate-400">
                    {lang === "bn" ? "দোকান সুরক্ষা" : "Access Isolation"}
                  </div>
                  <div className="text-sm font-bold text-[#34D399]">
                    {lang === "bn" ? "১০০% আলাদা রেকর্ড" : "Strict RBAC"}
                  </div>
                </div>
              </div>
            </div>

            {/* 3 Crisp Operational Pillars */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="rounded-2xl border border-[#D5DFEC] dark:border-[#24334F] bg-white dark:bg-[#131C31] p-4 space-y-2 animate-stm-fade-up-d1 transition-all duration-200 hover:-translate-y-0.5 hover:border-emerald-600/40">
                <div className="w-9 h-9 rounded-xl bg-emerald-600/15 text-emerald-600 dark:text-[#34D399] flex items-center justify-center">
                  <Shield className="w-4 h-4" />
                </div>
                <h2 className="text-sm font-bold">
                  {lang === "bn" ? "অ্যাডমিন পূর্ণ নিয়ন্ত্রণ" : "Admin Full Command"}
                </h2>
                <p className="text-xs text-slate-600 dark:text-slate-300/90 leading-relaxed">
                  {lang === "bn"
                    ? "দোকান নিবন্ধন, কর্মী যোগ, শিফট, বেতন, জরিমানা, রিপোর্ট ও JSON ব্যাকআপ।"
                    : "Manage staff, overnight shifts, payroll, fines, attendance edits, analytics charts & backups."}
                </p>
              </div>

              <div className="rounded-2xl border border-[#D5DFEC] dark:border-[#24334F] bg-white dark:bg-[#131C31] p-4 space-y-2 animate-stm-fade-up-d2 transition-all duration-200 hover:-translate-y-0.5 hover:border-emerald-600/40">
                <div className="w-9 h-9 rounded-xl bg-[#0F172A]/10 dark:bg-[#34D399]/15 text-[#0F172A] dark:text-[#34D399] flex items-center justify-center">
                  <Wallet className="w-4 h-4" />
                </div>
                <h2 className="text-sm font-bold">
                  {lang === "bn" ? "কর্মচারী ডিজিটাল ওয়ালেট" : "Employee Live Wallet"}
                </h2>
                <p className="text-xs text-slate-600 dark:text-slate-300/90 leading-relaxed">
                  {lang === "bn"
                    ? "বকেয়া বেতন, আজকের আয়, বোনাস, কর্তন, সাপ্তাহিক উপস্থিতি ও অনুপ্রেরণার বার্তা।"
                    : "View net balance, today & monthly earnings, bonuses, deductions, 7-day grid & requests."}
                </p>
              </div>

              <div className="rounded-2xl border border-[#D5DFEC] dark:border-[#24334F] bg-white dark:bg-[#131C31] p-4 space-y-2 animate-stm-fade-up-d3 transition-all duration-200 hover:-translate-y-0.5 hover:border-emerald-600/40">
                <div className="w-9 h-9 rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-400 flex items-center justify-center">
                  <Lock className="w-4 h-4" />
                </div>
                <h2 className="text-sm font-bold">
                  {lang === "bn" ? "মালিকের অনুমতিতে দোকান বন্ধ" : "Owner-Gated Shop Close"}
                </h2>
                <p className="text-xs text-slate-600 dark:text-slate-300/90 leading-relaxed">
                  {lang === "bn"
                    ? "দোকান বন্ধ করতে মালিকের সরাসরি অনুমোদন বাধ্যতামূলক এবং প্রতিটি ধাপের অডিট থাকে।"
                    : "Shop close requires explicit Owner approval with full open/close audit history."}
                </p>
              </div>
            </div>
          </div>

          {/* Direct Android APK Banner */}
          {!isNativeApk && (
            <div className="rounded-2xl border border-teal-500/35 bg-gradient-to-r from-emerald-500/12 via-teal-500/10 to-sky-500/10 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-sm shadow-emerald-950/10">
              <div className="space-y-0.5">
                <div className="text-sm font-bold text-emerald-700 dark:text-teal-300">
                  {lang === "bn" ? "Android মোবাইল অ্যাপ (APK v3.0.0)" : "Install Android App (APK v3.0.0)"}
                </div>
                <div className="text-xs text-slate-600 dark:text-slate-300/90">
                  {lang === "bn"
                    ? "সরাসরি অ্যান্ড্রয়েড ফোনে ইনস্টল করতে স্বাক্ষরিত v3.0.0 APK ডাউনলোড করুন।"
                    : "Download the verified signed v3.0.0 APK package directly to your Android phone."}
                </div>
              </div>
              <a
                href="/api/android-project/apk"
                download="SHOP-TIME-MASTER-v3.0.0.apk"
                className="min-h-[44px] px-4 rounded-xl stm-btn-primary text-white text-xs font-bold inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 transition-colors"
              >
                <Download className="w-4 h-4" />
                <span>{lang === "bn" ? "APK v3.0 ডাউনলোড" : "Download APK v3.0"}</span>
              </a>
            </div>
          )}
        </div>

        {/* Right Authentication Portal Card (5 cols) */}
        <div className="lg:col-span-5 flex flex-col animate-stm-fade-up-d1">
          <div className="flex-1 rounded-2xl stm-card p-6 sm:p-7 flex flex-col justify-between space-y-6">
            <div className="space-y-5">
              {/* Portal Selector: ADMIN vs EMPLOYEE */}
              <div className="grid grid-cols-2 gap-1.5 p-1.5 rounded-xl bg-slate-100/90 dark:bg-[#0B1120] border border-[#D5DFEC] dark:border-[#24334F]">
                <button
                  type="button"
                  onClick={() => {
                    setPortal("ADMIN");
                    setErrorMsg("");
                    setFpSuccessMsg("");
                  }}
                  className={`min-h-[44px] px-3 rounded-lg text-xs font-bold inline-flex items-center justify-center gap-2 whitespace-nowrap transition-all ${
                    portal === "ADMIN"
                      ? "stm-btn-primary text-white shadow-sm"
                      : "text-slate-600 dark:text-slate-300/90 hover:text-slate-900 dark:hover:text-white hover:bg-white/60 dark:hover:bg-white/5"
                  }`}
                >
                  <Shield className="w-4 h-4 shrink-0" />
                  <span>{lang === "bn" ? "অ্যাডমিন / মালিক" : "Admin / Owner"}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPortal("EMPLOYEE");
                    setErrorMsg("");
                    setFpSuccessMsg("");
                  }}
                  className={`min-h-[44px] px-3 rounded-lg text-xs font-bold inline-flex items-center justify-center gap-2 whitespace-nowrap transition-all ${
                    portal === "EMPLOYEE"
                      ? "bg-gradient-to-r from-blue-600 to-sky-500 text-white shadow-md shadow-sky-900/25"
                      : "text-slate-600 dark:text-slate-300/90 hover:text-slate-900 dark:hover:text-white hover:bg-white/60 dark:hover:bg-white/5"
                  }`}
                >
                  <Users className="w-4 h-4 shrink-0" />
                  <span>{lang === "bn" ? "কর্মচারী লগইন" : "Employee Login"}</span>
                </button>
              </div>

              {/* ADMIN PORTAL */}
              {portal === "ADMIN" && (
                <div key={`ADMIN-${adminMode}`} className="space-y-4 animate-stm-fade-up">
                  <div className="flex items-center justify-between gap-2 border-b border-[#D5DFEC] dark:border-[#24334F] pb-3">
                    <div>
                      <h2 className="text-lg font-extrabold tracking-tight">
                        {adminMode === "LOGIN"
                          ? lang === "bn"
                            ? "অ্যাডমিন অ্যাকাউন্টে লগইন"
                            : "Admin Sign In"
                          : adminMode === "REGISTER"
                            ? lang === "bn"
                              ? "নতুন দোকান নিবন্ধন করুন"
                              : "Register New Shop"
                            : lang === "bn"
                              ? "অ্যাডমিন পাসওয়ার্ড পুনরুদ্ধার"
                              : "Recover Admin Password"}
                      </h2>
                      <p className="text-xs text-slate-500 dark:text-slate-300/90">
                        {adminMode === "LOGIN"
                          ? lang === "bn"
                            ? "নিবন্ধিত ইউজার আইডি ও পাসওয়ার্ড দিন"
                            : "Sign in with your registered User ID & Password"
                          : adminMode === "REGISTER"
                            ? lang === "bn"
                              ? "আপনার দোকান ও মালিক অ্যাকাউন্ট তৈরি করুন"
                              : "Create an isolated shop workspace & owner account"
                            : lang === "bn"
                              ? "দোকানের নিবন্ধিত মোবাইল নম্বর বা ইমেইল যাচাই করে নতুন পাসওয়ার্ড দিন"
                              : "Verify Registered Phone or Email to set a new password"}
                      </p>
                    </div>
                  </div>

                  {adminMode !== "FORGOT" && (
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setAdminMode("LOGIN");
                          setErrorMsg("");
                        }}
                        className={`min-h-[40px] rounded-xl border text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap ${
                          adminMode === "LOGIN"
                            ? "border-emerald-600 bg-emerald-600/10 text-emerald-700 dark:text-[#34D399]"
                            : "border-[#D5DFEC] dark:border-slate-700 text-slate-500"
                        }`}
                      >
                        <LogIn className="w-3.5 h-3.5" />
                        <span>{lang === "bn" ? "অ্যাডমিন লগইন" : "Admin Login"}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setAdminMode("REGISTER");
                          setErrorMsg("");
                        }}
                        className={`min-h-[40px] rounded-xl border text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap ${
                          adminMode === "REGISTER"
                            ? "border-emerald-600 bg-emerald-600/10 text-emerald-700 dark:text-[#34D399]"
                            : "border-[#D5DFEC] dark:border-slate-700 text-slate-500"
                        }`}
                      >
                        <UserPlus className="w-3.5 h-3.5" />
                        <span>{lang === "bn" ? "দোকান নিবন্ধন" : "Register Shop"}</span>
                      </button>
                    </div>
                  )}

                  {adminMode === "LOGIN" && (
                    <form onSubmit={handleLoginSubmit} className="space-y-3.5">
                      <div>
                        <label className="block text-xs font-medium text-slate-600 dark:text-slate-300/90 mb-1">
                          {lang === "bn" ? "অ্যাডমিন ইউজার আইডি" : "Admin User ID"}
                        </label>
                        <input
                          type="text"
                          required
                          autoComplete="username"
                          value={loginUserId}
                          onChange={(e) => setLoginUserId(e.target.value)}
                          placeholder="e.g. rahim_owner"
                          className="w-full h-11 px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-sm font-mono-tabular focus:outline-none focus:ring-2 focus:ring-emerald-600"
                        />
                      </div>

                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <label className="block text-xs font-medium text-slate-600 dark:text-slate-300/90">
                            {lang === "bn" ? "পাসওয়ার্ড" : "Password"}
                          </label>
                          <button
                            type="button"
                            onClick={() => {
                              setAdminMode("FORGOT");
                              setErrorMsg("");
                              setFpSuccessMsg("");
                              setFpUserId(loginUserId);
                            }}
                            className="text-xs font-semibold text-emerald-600 dark:text-[#34D399] hover:underline"
                          >
                            {lang === "bn" ? "পাসওয়ার্ড ভুলে গেছেন?" : "Forgot Password?"}
                          </button>
                        </div>
                        <div className="relative">
                          <input
                            type={showPassword ? "text" : "password"}
                            required
                            autoComplete="current-password"
                            value={loginPassword}
                            onChange={(e) => setLoginPassword(e.target.value)}
                            placeholder="••••••••"
                            className="w-full h-11 pl-3.5 pr-11 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-sm focus:outline-none focus:ring-2 focus:ring-emerald-600"
                          />
                          <button
                            type="button"
                            onClick={() => setShowPassword((v) => !v)}
                            className="absolute right-2 top-1/2 -translate-y-1/2 p-2 text-slate-400 hover:text-slate-200"
                            aria-label="Toggle password"
                          >
                            {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                          </button>
                        </div>
                      </div>

                      {errorMsg && (
                        <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-500">
                          {errorMsg}
                        </div>
                      )}

                      <button
                        type="submit"
                        disabled={busy}
                        className="w-full min-h-[48px] rounded-xl stm-btn-primary text-white text-sm font-bold inline-flex items-center justify-center gap-2 transition-all active:scale-[0.98] disabled:opacity-60"
                      >
                        <span>
                          {busy
                            ? lang === "bn"
                              ? "যাচাই হচ্ছে..."
                              : "Signing in..."
                            : lang === "bn"
                              ? "অ্যাডমিন ড্যাশবোর্ডে প্রবেশ করুন"
                              : "Login to Admin Dashboard"}
                        </span>
                        <ArrowRight className="w-4 h-4" />
                      </button>

                      {onGoogleAdminFallback && (
                        <div className="pt-1">
                          <button
                            type="button"
                            onClick={() => void onGoogleAdminFallback()}
                            className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800/60 text-xs font-semibold inline-flex items-center justify-center gap-2 text-slate-600 dark:text-slate-300"
                          >
                            <KeyRound className="w-3.5 h-3.5 text-emerald-600 dark:text-[#34D399]" />
                            <span>
                              {lang === "bn"
                                ? "অথবা ক্লাসিক ব্যক্তিগত টাইম ট্র্যাকার খুলুন"
                                : "Or Open Classic Personal Tracker"}
                            </span>
                          </button>
                        </div>
                      )}
                    </form>
                  )}

                  {adminMode === "REGISTER" && (
                    <form onSubmit={handleRegisterSubmit} className="space-y-3">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="block text-xs text-slate-600 dark:text-slate-300/90 mb-1">
                            {lang === "bn" ? "দোকানের নাম *" : "Shop Name *"}
                          </label>
                          <input
                            type="text"
                            required
                            value={regShopName}
                            onChange={(e) => setRegShopName(e.target.value)}
                            placeholder="e.g. Dhaka Super Mart"
                            className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-xs"
                          />
                        </div>
                        <div>
                          <label className="block text-xs text-slate-600 dark:text-slate-300/90 mb-1">
                            {lang === "bn" ? "মালিকের নাম *" : "Owner Name *"}
                          </label>
                          <input
                            type="text"
                            required
                            value={regOwnerName}
                            onChange={(e) => setRegOwnerName(e.target.value)}
                            placeholder="e.g. Rahim Uddin"
                            className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-xs"
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="block text-xs text-slate-600 dark:text-slate-300/90 mb-1">
                            {lang === "bn" ? "মোবাইল নম্বর *" : "Mobile Number *"}
                          </label>
                          <input
                            type="tel"
                            required
                            value={regPhone}
                            onChange={(e) => setRegPhone(e.target.value)}
                            placeholder="017XXXXXXXX"
                            className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-xs font-mono-tabular"
                          />
                        </div>
                        <div>
                          <label className="block text-xs text-slate-600 dark:text-slate-300/90 mb-1">
                            {lang === "bn" ? "ইমেইল (ঐচ্ছিক)" : "Email (Optional)"}
                          </label>
                          <input
                            type="email"
                            value={regEmail}
                            onChange={(e) => setRegEmail(e.target.value)}
                            placeholder="owner@shop.com"
                            className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-xs"
                          />
                        </div>
                      </div>

                      <div>
                        <label className="block text-xs text-slate-600 dark:text-slate-300/90 mb-1">
                          {lang === "bn" ? "দোকানের ঠিকানা *" : "Shop Address *"}
                        </label>
                        <input
                          type="text"
                          value={regAddress}
                          onChange={(e) => setRegAddress(e.target.value)}
                          placeholder="e.g. Mirpur-10, Dhaka"
                          className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-xs"
                        />
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="block text-xs text-slate-600 dark:text-slate-300/90 mb-1">
                            {lang === "bn" ? "অ্যাডমিন ইউজার আইডি *" : "Admin User ID *"}
                          </label>
                          <input
                            type="text"
                            required
                            value={regUserId}
                            onChange={(e) => setRegUserId(e.target.value)}
                            placeholder="rahim_admin"
                            className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-xs font-mono-tabular"
                          />
                          {regUserId.trim() && (
                            <div className="mt-1 text-[10px] font-mono-tabular text-emerald-600 dark:text-[#34D399]">
                              {lang === "bn" ? "লগইন আইডি:" : "Login ID:"} {normalizedRegUserId || "(invalid)"}
                            </div>
                          )}
                        </div>
                        <div>
                          <label className="block text-xs text-slate-600 dark:text-slate-300/90 mb-1">
                            {lang === "bn" ? "দৈনিক লক্ষ্য (ঘণ্টা)" : "Daily Hours"}
                          </label>
                          <input
                            type="number"
                            min="1"
                            max="24"
                            value={regHours}
                            onChange={(e) => setRegHours(e.target.value)}
                            className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-xs font-mono-tabular"
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label className="block text-xs text-slate-600 dark:text-slate-300/90 mb-1">
                            {lang === "bn" ? "পাসওয়ার্ড *" : "Password *"}
                          </label>
                          <div className="relative">
                            <input
                              type={showRegPass ? "text" : "password"}
                              required
                              value={regPassword}
                              onChange={(e) => setRegPassword(e.target.value)}
                              placeholder="••••••"
                              className="w-full h-10 pl-3 pr-9 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-xs"
                            />
                            <button
                              type="button"
                              onClick={() => setShowRegPass((v) => !v)}
                              className="absolute right-1.5 top-1/2 -translate-y-1/2 p-1.5 text-slate-400 hover:text-slate-200"
                              aria-label="Toggle register password"
                            >
                              {showRegPass ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                            </button>
                          </div>
                        </div>
                        <div>
                          <label className="block text-xs text-slate-600 dark:text-slate-300/90 mb-1">
                            {lang === "bn" ? "নিশ্চিত পাসওয়ার্ড *" : "Confirm Password *"}
                          </label>
                          <input
                            type={showRegPass ? "text" : "password"}
                            required
                            value={regConfirmPass}
                            onChange={(e) => setRegConfirmPass(e.target.value)}
                            placeholder="••••••"
                            className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-xs"
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-3 items-end">
                        <div>
                          <label className="block text-xs text-slate-600 dark:text-slate-300/90 mb-1">
                            {lang === "bn" ? "দোকান খোলা" : "Open Time"}
                          </label>
                          <input
                            type="time"
                            value={regStart}
                            onChange={(e) => setRegStart(e.target.value)}
                            className="w-full h-10 px-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-xs font-mono-tabular"
                          />
                        </div>
                        <div>
                          <label className="block text-xs text-slate-600 dark:text-slate-300/90 mb-1">
                            {lang === "bn" ? "দোকান বন্ধ" : "Close Time"}
                          </label>
                          <input
                            type="time"
                            value={regEnd}
                            onChange={(e) => setRegEnd(e.target.value)}
                            className="w-full h-10 px-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-xs font-mono-tabular"
                          />
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={handleCaptureGps}
                        disabled={capturingGps}
                        className="w-full min-h-[38px] rounded-xl border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium inline-flex items-center justify-center gap-2"
                      >
                        <MapPin className="w-3.5 h-3.5 text-emerald-600 dark:text-[#34D399]" />
                        <span>
                          {regLat !== null
                            ? `${lang === "bn" ? "জিপিএস সংযুক্ত:" : "GPS Locked:"} ${regLat}, ${regLng}`
                            : capturingGps
                              ? lang === "bn"
                                ? "অবস্থান খুঁজছে..."
                                : "Locating..."
                              : lang === "bn"
                                ? "দোকানের জিপিএস অবস্থান যুক্ত করুন (অটো-হাজিরার জন্য)"
                                : "Capture Shop GPS Location (For Auto Attendance)"}
                        </span>
                      </button>

                      {errorMsg && (
                        <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-500">
                          {errorMsg}
                        </div>
                      )}

                      <button
                        type="submit"
                        disabled={busy}
                        className="w-full min-h-[48px] rounded-xl stm-btn-primary text-white text-sm font-bold inline-flex items-center justify-center gap-2 transition-all active:scale-[0.98] disabled:opacity-60"
                      >
                        <Store className="w-4 h-4" />
                        <span>
                          {busy
                            ? lang === "bn"
                              ? "নিবন্ধন হচ্ছে..."
                              : "Registering Shop..."
                            : lang === "bn"
                              ? "দোকান নিবন্ধন ও লগইন করুন"
                              : "Register Shop & Enter Admin"}
                        </span>
                      </button>
                    </form>
                  )}

                  {adminMode === "FORGOT" && (
                    <form onSubmit={handleForgotSubmit} className="space-y-3.5">
                      <div>
                        <label className="block text-xs text-slate-600 dark:text-slate-300/90 mb-1">
                          {lang === "bn" ? "অ্যাডমিন ইউজার আইডি *" : "Admin User ID *"}
                        </label>
                        <input
                          type="text"
                          required
                          value={fpUserId}
                          onChange={(e) => setFpUserId(e.target.value)}
                          placeholder="e.g. rahim_owner"
                          className="w-full h-11 px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-sm font-mono-tabular"
                        />
                      </div>
                      <div>
                        <label className="block text-xs text-slate-600 dark:text-slate-300/90 mb-1">
                          {lang === "bn" ? "নিবন্ধিত মোবাইল নম্বর বা ইমেইল *" : "Registered Mobile Number or Email *"}
                        </label>
                        <input
                          type="text"
                          required
                          value={fpVerify}
                          onChange={(e) => setFpVerify(e.target.value)}
                          placeholder="e.g. 017XXXXXXXX"
                          className="w-full h-11 px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-sm font-mono-tabular"
                        />
                      </div>
                      <div>
                        <label className="block text-xs text-slate-600 dark:text-slate-300/90 mb-1">
                          {lang === "bn" ? "নতুন পাসওয়ার্ড (৪+ অক্ষর) *" : "New Password (4+ chars) *"}
                        </label>
                        <input
                          type="password"
                          required
                          value={fpNewPass}
                          onChange={(e) => setFpNewPass(e.target.value)}
                          placeholder="••••••"
                          className="w-full h-11 px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-sm"
                        />
                      </div>

                      {errorMsg && (
                        <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-500">
                          {errorMsg}
                        </div>
                      )}
                      {fpSuccessMsg && (
                        <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-600 dark:text-[#34D399]">
                          {fpSuccessMsg}
                        </div>
                      )}

                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setAdminMode("LOGIN");
                            setErrorMsg("");
                            setFpSuccessMsg("");
                          }}
                          className="min-h-[46px] px-4 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold inline-flex items-center gap-1.5"
                        >
                          <ArrowLeft className="w-4 h-4" />
                          <span>{lang === "bn" ? "ফিরুন" : "Back"}</span>
                        </button>
                        <button
                          type="submit"
                          disabled={busy}
                          className="flex-1 min-h-[46px] rounded-xl stm-btn-primary text-white text-xs font-bold"
                        >
                          {lang === "bn" ? "পাসওয়ার্ড রিসেট করুন" : "Reset Admin Password"}
                        </button>
                      </div>
                    </form>
                  )}
                </div>
              )}

              {/* EMPLOYEE PORTAL */}
              {portal === "EMPLOYEE" && (
                <div key={`EMP-${empMode}`} className="space-y-4 animate-stm-fade-up">
                  <div className="border-b border-[#D5DFEC] dark:border-[#24334F] pb-3">
                    <h2 className="text-lg font-extrabold tracking-tight">
                      {empMode === "LOGIN"
                        ? lang === "bn"
                          ? "কর্মচারী পোর্টাল লগইন"
                          : "Employee Sign In"
                        : lang === "bn"
                          ? "পাসওয়ার্ড রিসেট অনুরোধ"
                          : "Employee Password Help"}
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-300/90">
                      {empMode === "LOGIN"
                        ? lang === "bn"
                          ? "আপনার দোকানের মালিক বা অ্যাডমিনের দেওয়া ইউজার আইডি বা এমপ্লয়ি কোড দিন"
                          : "Enter your User ID or Employee ID (EMP-...) and Password provided by Admin"
                        : lang === "bn"
                          ? "যাচাইয়ের পর আপনার মালিককে নতুন পাসওয়ার্ড সেট করার জরুরি বার্তা পাঠানো হবে"
                          : "Send an immediate password reset alert to your Shop Owner"}
                    </p>
                  </div>

                  {empMode === "LOGIN" ? (
                    <form onSubmit={handleLoginSubmit} className="space-y-3.5">
                      <div>
                        <label className="block text-xs font-medium text-slate-600 dark:text-slate-300/90 mb-1">
                          {lang === "bn" ? "কর্মচারী ইউজার আইডি / EMP কোড" : "Employee ID / User ID"}
                        </label>
                        <input
                          type="text"
                          required
                          autoComplete="username"
                          value={loginUserId}
                          onChange={(e) => setLoginUserId(e.target.value)}
                          placeholder="e.g. karim_sales or EMP-101"
                          className="w-full h-11 px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-sm font-mono-tabular focus:outline-none focus:ring-2 focus:ring-emerald-600"
                        />
                      </div>

                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <label className="block text-xs font-medium text-slate-600 dark:text-slate-300/90">
                            {lang === "bn" ? "পাসওয়ার্ড" : "Password"}
                          </label>
                          <button
                            type="button"
                            onClick={() => {
                              setEmpMode("FORGOT");
                              setErrorMsg("");
                              setFpSuccessMsg("");
                              setFpUserId(loginUserId);
                            }}
                            className="text-xs font-semibold text-emerald-600 dark:text-[#34D399] hover:underline"
                          >
                            {lang === "bn" ? "পাসওয়ার্ড ভুলে গেছেন?" : "Forgot Password?"}
                          </button>
                        </div>
                        <div className="relative">
                          <input
                            type={showPassword ? "text" : "password"}
                            required
                            autoComplete="current-password"
                            value={loginPassword}
                            onChange={(e) => setLoginPassword(e.target.value)}
                            placeholder="••••••••"
                            className="w-full h-11 pl-3.5 pr-11 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-sm focus:outline-none focus:ring-2 focus:ring-emerald-600"
                          />
                          <button
                            type="button"
                            onClick={() => setShowPassword((v) => !v)}
                            className="absolute right-2 top-1/2 -translate-y-1/2 p-2 text-slate-400 hover:text-slate-200"
                            aria-label="Toggle password"
                          >
                            {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                          </button>
                        </div>
                      </div>

                      {errorMsg && (
                        <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-500">
                          {errorMsg}
                        </div>
                      )}

                      <button
                        type="submit"
                        disabled={busy}
                        className="w-full min-h-[48px] rounded-xl bg-[#0F172A] hover:bg-slate-800 dark:bg-emerald-700 dark:hover:bg-emerald-600 text-white text-sm font-bold inline-flex items-center justify-center gap-2 transition-all active:scale-[0.98] disabled:opacity-60"
                      >
                        <span>
                          {busy
                            ? lang === "bn"
                              ? "প্রবেশ করছে..."
                              : "Signing in..."
                            : lang === "bn"
                              ? "ওয়ালেট ও কর্মী ড্যাশবোর্ডে প্রবেশ করুন"
                              : "Login to Employee Wallet"}
                        </span>
                        <ArrowRight className="w-4 h-4" />
                      </button>

                      <div className="rounded-xl border border-[#D5DFEC] dark:border-[#24334F] bg-slate-50 dark:bg-[#0B1120] p-3.5 text-xs text-slate-600 dark:text-slate-300/90 space-y-1.5">
                        <div className="font-semibold text-[#0F172A] dark:text-slate-200 flex items-center gap-1.5">
                          <Clock className="w-3.5 h-3.5 text-emerald-600 dark:text-[#34D399]" />
                          <span>{lang === "bn" ? "কর্মচারী প্যানেলের সুবিধা" : "Inside Your Employee View"}</span>
                        </div>
                        <p className="leading-relaxed">
                          {lang === "bn"
                            ? "লগইন করে আপনার ওয়ালেট ব্যালেন্স, দৈনিক/মাসিক আয়, সাপ্তাহিক উপস্থিতি, জিপিএস হাজিরা ও দোকান বন্ধের অনুমতি আবেদন দেখুন।"
                            : "View your live wallet, unpaid earnings, 7-day attendance, GPS check-in status, and raise leave or shop-close requests."}
                        </p>
                      </div>
                    </form>
                  ) : (
                    <form onSubmit={handleForgotSubmit} className="space-y-3.5">
                      <div>
                        <label className="block text-xs text-slate-600 dark:text-slate-300/90 mb-1">
                          {lang === "bn" ? "কর্মচারী ইউজার আইডি বা EMP কোড *" : "Employee User ID or EMP Code *"}
                        </label>
                        <input
                          type="text"
                          required
                          value={fpUserId}
                          onChange={(e) => setFpUserId(e.target.value)}
                          placeholder="e.g. karim_sales"
                          className="w-full h-11 px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-sm font-mono-tabular"
                        />
                      </div>
                      <div>
                        <label className="block text-xs text-slate-600 dark:text-slate-300/90 mb-1">
                          {lang === "bn" ? "নিবন্ধিত মোবাইল নম্বর *" : "Registered Mobile Number *"}
                        </label>
                        <input
                          type="text"
                          required
                          value={fpVerify}
                          onChange={(e) => setFpVerify(e.target.value)}
                          placeholder="017XXXXXXXX"
                          className="w-full h-11 px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-sm font-mono-tabular"
                        />
                      </div>

                      {errorMsg && (
                        <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-500">
                          {errorMsg}
                        </div>
                      )}
                      {fpSuccessMsg && (
                        <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-600 dark:text-[#34D399]">
                          {fpSuccessMsg}
                        </div>
                      )}

                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setEmpMode("LOGIN");
                            setErrorMsg("");
                            setFpSuccessMsg("");
                          }}
                          className="min-h-[46px] px-4 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold inline-flex items-center gap-1.5"
                        >
                          <ArrowLeft className="w-4 h-4" />
                          <span>{lang === "bn" ? "ফিরুন" : "Back"}</span>
                        </button>
                        <button
                          type="submit"
                          disabled={busy}
                          className="flex-1 min-h-[46px] rounded-xl stm-btn-primary text-white text-xs font-bold inline-flex items-center justify-center gap-1.5"
                        >
                          <HelpCircle className="w-4 h-4" />
                          <span>{lang === "bn" ? "মালিককে বার্তা পাঠান" : "Notify Owner to Reset"}</span>
                        </button>
                      </div>
                    </form>
                  )}
                </div>
              )}
            </div>

            <div className="rounded-xl border border-[#D5DFEC] dark:border-[#24334F] bg-slate-50 dark:bg-[#0B1120] p-3 space-y-2.5">
              <button
                type="button"
                onClick={() => {
                  setSyncOpen((v) => !v);
                  setErrorMsg("");
                }}
                className="w-full flex items-center justify-between text-xs font-bold text-emerald-700 dark:text-[#34D399]"
              >
                <span className="inline-flex items-center gap-1.5">
                  <Share2 className="w-3.5 h-3.5" />
                  <span>
                    {lang === "bn"
                      ? "অন্য ফোন বা ওয়েব থেকে দোকান যুক্ত করুন (Sync Code / Backup)"
                      : "Join Shop from Another Phone / Web (Sync Code)"}
                  </span>
                </span>
                <span>{syncOpen ? "▲" : "▼"}</span>
              </button>

              {syncSuccessMsg && (
                <div className="rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-3 py-2 text-[11px] text-emerald-600 dark:text-[#34D399] flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                  <span>{syncSuccessMsg}</span>
                </div>
              )}

              {syncOpen && (
                <div className="space-y-2 pt-1 animate-stm-fade-up">
                  <textarea
                    rows={2}
                    value={syncCodeInput}
                    onChange={(e) => setSyncCodeInput(e.target.value)}
                    placeholder={
                      lang === "bn"
                        ? "মালিকের পাঠানো STM3:... Sync Code পেস্ট করুন"
                        : "Paste STM3:... Shop Sync Code from Owner"
                    }
                    className="w-full p-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#131C31] text-[11px] font-mono-tabular"
                  />
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleSyncImportText(syncCodeInput)}
                      className="flex-1 min-h-[38px] px-3 rounded-lg stm-btn-primary text-white text-xs font-bold"
                    >
                      {lang === "bn" ? "দোকান যুক্ত করুন" : "Import Sync Code"}
                    </button>
                    <label className="min-h-[38px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer">
                      <Upload className="w-3.5 h-3.5" />
                      <span>{lang === "bn" ? "JSON ফাইল" : "JSON Backup"}</span>
                      <input type="file" accept="application/json" onChange={handleSyncFileUpload} className="hidden" />
                    </label>
                  </div>
                </div>
              )}
            </div>

            <div className="pt-4 border-t border-[#D5DFEC] dark:border-[#24334F] flex items-center justify-between text-[11px] text-slate-500 font-mono-tabular">
              <span>SHOP TIME MASTER v3.0</span>
              <span>scrypt + HMAC Isolation</span>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
};
