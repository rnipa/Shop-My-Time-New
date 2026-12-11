import React, { useState } from "react";
import { User } from "firebase/auth";
import { KeyRound, LogIn, Shield, Users } from "lucide-react";
import {
  AdminAuditEntry,
  CloudAlertBroadcast,
  CloudAttendanceSession,
  CloudEmployee,
  CloudShop,
  CloudStaffRequest,
  StaffInvite,
  joinTeamAsEmployee,
  signInWithGoogleTeam,
  signOutTeam,
} from "../firebase/teamService";
import { AppPreferences, GoalSettings, Shop } from "../types/domain";
import { AdminPanelView } from "./AdminPanelView";
import { EmployeePanelView } from "./EmployeePanelView";

interface TeamWorkspaceViewProps {
  authReady: boolean;
  firebaseUser: User | null;
  isAdmin: boolean;
  employee: CloudEmployee | null;
  cloudShop: CloudShop | null;
  allEmployees: CloudEmployee[];
  invites: StaffInvite[];
  cloudSessions: CloudAttendanceSession[];
  cloudRequests: CloudStaffRequest[];
  cloudAlerts: CloudAlertBroadcast[];
  auditLogs: AdminAuditEntry[];
  localShop: Shop | null;
  localGoalSettings: GoalSettings;
  prefs: AppPreferences;
  nowMs: number;
  onRefreshWorkspace: () => Promise<void>;
  onToast: (msg: string) => void;
}

export const TeamWorkspaceView: React.FC<TeamWorkspaceViewProps> = ({
  authReady,
  firebaseUser,
  isAdmin,
  employee,
  cloudShop,
  allEmployees,
  invites,
  cloudSessions,
  cloudRequests,
  cloudAlerts,
  auditLogs,
  localShop,
  localGoalSettings,
  prefs,
  nowMs,
  onRefreshWorkspace,
  onToast,
}) => {
  const lang = prefs.language;
  const [authError, setAuthError] = useState("");
  const [signingIn, setSigningIn] = useState(false);

  // Onboarding / Invite Join Form
  const [joinName, setJoinName] = useState(firebaseUser?.displayName ?? "");
  const [joinDesignation, setJoinDesignation] = useState("Sales Staff");
  const [joinPhone, setJoinPhone] = useState("");
  const [joinInviteCode, setJoinInviteCode] = useState("");
  const [joining, setJoining] = useState(false);
  const [joinError, setJoinError] = useState("");

  const isNativeApk = Boolean(
    (
      window as unknown as {
        AndroidBridge?: {
          isNativeApp?: () => boolean;
          openAuthInBrowser?: (url: string) => boolean;
        };
      }
    ).AndroidBridge?.isNativeApp?.()
  );

  const DEV_BRIDGE_URL =
    "https://ais-dev-synoddodiqcz6tpwn4lbxg-438660352098.asia-east1.run.app/?apk_auth=1";
  const SHARED_BRIDGE_URL =
    "https://ais-pre-synoddodiqcz6tpwn4lbxg-438660352098.asia-east1.run.app/?apk_auth=1";

  const handleGoogleSignIn = async (customBridgeUrl?: string) => {
    setSigningIn(true);
    setAuthError("");
    try {
      if (isNativeApk) {
        const bridge = (
          window as unknown as {
            AndroidBridge?: { openAuthInBrowser?: (url: string) => boolean };
          }
        ).AndroidBridge;
        if (bridge && typeof bridge.openAuthInBrowser === "function") {
          const opened = bridge.openAuthInBrowser(customBridgeUrl || SHARED_BRIDGE_URL);
          if (!opened) {
            setAuthError(
              lang === "bn"
                ? "ফোনে ব্রাউজার খোলা যায়নি। Chrome চালু আছে কিনা দেখুন।"
                : "Could not open Chrome browser on this device."
            );
          }
          return;
        }
      }
      await signInWithGoogleTeam();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Sign-in failed";
      if (msg.includes("network-request-failed") && isNativeApk) {
        setAuthError(
          lang === "bn"
            ? "ইন-অ্যাপ সাইন-ইনে নেটওয়ার্ক ব্লক হয়েছে। অনুগ্রহ করে উপরের Chrome বোতাম ব্যবহার করুন।"
            : "In-app popup blocked by WebView. Use Chrome sign-in above."
        );
      } else {
        setAuthError(msg);
      }
    } finally {
      setSigningIn(false);
    }
  };

  const handleJoinSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser) return;
    setJoining(true);
    setJoinError("");
    try {
      const res = await joinTeamAsEmployee({
        user: firebaseUser,
        displayName: joinName.trim() || firebaseUser.displayName || "Staff",
        designation: joinDesignation.trim(),
        phone: joinPhone.trim(),
        inviteCode: joinInviteCode.trim(),
      });
      if (!res.ok) {
        setJoinError(
          lang === "bn"
            ? "ইনভাইট কোডটি সঠিক নয় বা মেয়াদ শেষ হয়েছে। কোড ছাড়া আবেদন করতে ফাঁকা রাখুন।"
            : "Invite code is invalid or revoked. Leave blank to request Admin approval."
        );
        return;
      }
      await onRefreshWorkspace();
      onToast(
        res.employee.status === "ACTIVE"
          ? lang === "bn"
            ? "স্বাগতম! আপনার কর্মী প্রোফাইল সক্রিয় হয়েছে।"
            : "Welcome! Your staff profile is now active."
          : lang === "bn"
            ? "অনুমোদনের জন্য অ্যাডমিনের কাছে আবেদন পাঠানো হয়েছে।"
            : "Join request submitted for Admin approval."
      );
    } finally {
      setJoining(false);
    }
  };

  if (!authReady) {
    return (
      <div className="py-16 text-center text-xs text-zinc-500">
        {lang === "bn" ? "ক্লাউড ওয়ার্কস্পেস লোড হচ্ছে..." : "Loading team workspace..."}
      </div>
    );
  }

  if (!firebaseUser) {
    return (
      <div className="max-w-3xl mx-auto space-y-6">
        <div className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111714] p-7 space-y-5">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-xl bg-emerald-500/15 text-emerald-500 flex items-center justify-center shrink-0">
              <Shield className="w-6 h-6" />
            </div>
            <div>
              <h1 className="text-xl font-bold">
                {lang === "bn" ? "টিম, অ্যাডমিন ও কর্মী প্যানেল" : "Team Admin & Employee Panel"}
              </h1>
              <p className="text-xs text-zinc-500 mt-0.5">
                {lang === "bn"
                  ? "মালিক / অ্যাডমিন এবং কর্মীদের জন্য নিরাপদ ক্লাউড সিঙ্ক, জরুরি অ্যালার্ট ও রিয়েল-টাইম নিয়ন্ত্রণ।"
                  : "Secure multi-role workspace for Shop Admin control, staff attendance, wage rates, and live urgent alerts."}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
            <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-4 space-y-2">
              <div className="font-bold text-emerald-500 flex items-center gap-1.5">
                <Shield className="w-4 h-4" />
                <span>{lang === "bn" ? "অ্যাডমিন লগইন (দোকানের মালিক)" : "Admin Login (Shop Owner)"}</span>
              </div>
              <p className="text-zinc-600 dark:text-zinc-400 leading-relaxed">
                {lang === "bn"
                  ? "দোকানের সম্পূর্ণ নিয়ন্ত্রণ, কর্মী ব্যবস্থাপনা, বেতন সেটেলমেন্ট, অডিট লগ এবং লাইভ ব্রডকাস্ট।"
                  : "Full control over staff profiles, hourly wage rates, attendance reviews, wage payout settlements, and urgent broadcasts."}
              </p>
              <button
                type="button"
                disabled={signingIn}
                onClick={() => void handleGoogleSignIn()}
                className="w-full min-h-[44px] rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold inline-flex items-center justify-center gap-2"
              >
                <LogIn className="w-4 h-4 shrink-0" />
                <span>{lang === "bn" ? "অ্যাডমিন হিসেবে লগইন করুন" : "Login as Admin"}</span>
              </button>
            </div>

            <div className="rounded-xl border border-sky-500/30 bg-sky-500/5 p-4 space-y-2">
              <div className="font-bold text-sky-400 flex items-center gap-1.5">
                <Users className="w-4 h-4" />
                <span>{lang === "bn" ? "কর্মী লগইন (স্টাফ সদস্য)" : "Employee Login (Staff Member)"}</span>
              </div>
              <p className="text-zinc-600 dark:text-zinc-400 leading-relaxed">
                {lang === "bn"
                  ? "নিজেদের কাজের ঘণ্টা, দৈনিক আয়, ইনভাইট কোড দিয়ে যোগদান, ছুটি বা বাইরে কাজের আবেদন ও SOS।"
                  : "Track daily shift hours, earned wages, join via invite code, submit leave/errand requests, and send SOS alerts."}
              </p>
              <button
                type="button"
                disabled={signingIn}
                onClick={() => void handleGoogleSignIn()}
                className="w-full min-h-[44px] rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold inline-flex items-center justify-center gap-2"
              >
                <LogIn className="w-4 h-4 shrink-0" />
                <span>{lang === "bn" ? "কর্মী হিসেবে লগইন করুন" : "Login as Employee"}</span>
              </button>
            </div>
          </div>

          {authError && <p className="text-xs text-rose-500">{authError}</p>}

          <div className="space-y-2.5 pt-2 border-t border-zinc-200 dark:border-zinc-800">
            <button
              type="button"
              disabled={signingIn}
              onClick={() => void handleGoogleSignIn()}
              className="w-full min-h-[46px] rounded-xl bg-zinc-900 dark:bg-zinc-800 hover:bg-zinc-800 dark:hover:bg-zinc-700 text-zinc-100 text-xs font-semibold inline-flex items-center justify-center gap-2"
            >
              <LogIn className="w-4 h-4 shrink-0 text-emerald-400" />
              <span>
                {signingIn
                  ? lang === "bn"
                    ? "সাইন ইন হচ্ছে..."
                    : "Signing in..."
                  : isNativeApk
                    ? lang === "bn"
                      ? "Chrome দিয়ে Google সাইন-ইন করুন"
                      : "Sign in with Google via Chrome"
                    : lang === "bn"
                      ? "অন্যান্য Google অ্যাকাউন্ট দিয়ে সাইন-ইন করুন"
                      : "Sign in with another Google account"}
              </span>
            </button>

            {isNativeApk && (
              <div className="space-y-2 text-center pt-1">
                <p className="text-[11px] text-zinc-500 leading-relaxed">
                  {lang === "bn"
                    ? "Android নিরাপত্তার জন্য Google সাইন-ইন Chrome-এ খুলবে এবং সফল হলে স্বয়ংক্রিয়ভাবে অ্যাপে ফিরে আসবে।"
                    : "Google Sign-In opens safely in Chrome and returns directly to this app once verified."}
                </p>
                <button
                  type="button"
                  onClick={() => void handleGoogleSignIn(SHARED_BRIDGE_URL)}
                  className="text-[11px] text-emerald-500 hover:underline font-medium"
                >
                  {lang === "bn"
                    ? "অথবা Shared App লিঙ্ক দিয়ে সাইন-ইন করুন"
                    : "Or sign in using Shared App Link"}
                </button>
              </div>
            )}

            {!isNativeApk && (
              <div className="pt-4 border-t border-zinc-200 dark:border-zinc-800 text-center">
                <a
                  href="/api/android-project/apk"
                  download="SHOP-TIME-MASTER-v2.0.0.apk"
                  className="w-full min-h-[46px] rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold inline-flex items-center justify-center gap-2 shadow-md"
                >
                  <span>{lang === "bn" ? "📥 নতুন আপডেট করা Android APK (v2.0.0) ডাউনলোড করুন" : "📥 Download Updated Android APK v2.0.0"}</span>
                </a>
                <p className="text-[11px] text-zinc-500 mt-1.5">
                  {lang === "bn"
                    ? "আপনার ফোনে ইনস্টল করার জন্য নতুন APK ফাইলটি সরাসরি ডাউনলোড করুন।"
                    : "Download the updated APK file to install directly on your Android device."}
                </p>
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  if (!employee) {
    return (
      <div className="max-w-lg mx-auto rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111714] p-6 space-y-4">
        <div className="flex items-center gap-2 text-emerald-500">
          <KeyRound className="w-5 h-5" />
          <h2 className="text-base font-bold">
            {lang === "bn" ? "দোকানের টিমে যোগ দিন" : "Join Shop Workspace"}
          </h2>
        </div>
        <p className="text-xs text-zinc-500">
          {firebaseUser.email} ·{" "}
          {lang === "bn"
            ? "অ্যাডমিনের ইনভাইট কোড থাকলে সাথে সাথে চালু হবে, নতুবা অনুমোদনের আবেদন যাবে।"
            : "Enter an Admin invite code for instant activation, or submit a join request."}
        </p>

        <form onSubmit={handleJoinSubmit} className="space-y-3">
          <div>
            <label className="block text-xs text-zinc-500 mb-1">{lang === "bn" ? "আপনার নাম" : "Full Name"}</label>
            <input
              type="text"
              required
              value={joinName}
              onChange={(e) => setJoinName(e.target.value)}
              placeholder={firebaseUser.displayName || "Name"}
              className="w-full h-11 px-3 rounded-xl border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#090D0B] text-sm"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-zinc-500 mb-1">{lang === "bn" ? "পদবি" : "Designation"}</label>
              <input
                type="text"
                value={joinDesignation}
                onChange={(e) => setJoinDesignation(e.target.value)}
                className="w-full h-11 px-3 rounded-xl border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#090D0B] text-xs"
              />
            </div>
            <div>
              <label className="block text-xs text-zinc-500 mb-1">{lang === "bn" ? "মোবাইল (ঐচ্ছিক)" : "Phone"}</label>
              <input
                type="tel"
                value={joinPhone}
                onChange={(e) => setJoinPhone(e.target.value)}
                className="w-full h-11 px-3 rounded-xl border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#090D0B] text-xs font-mono-tabular"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs text-zinc-500 mb-1">
              {lang === "bn" ? "ইনভাইট কোড (ঐচ্ছিক)" : "Invite Code (Optional)"}
            </label>
            <input
              type="text"
              value={joinInviteCode}
              onChange={(e) => setJoinInviteCode(e.target.value.toUpperCase())}
              placeholder="STM_XXXXX"
              className="w-full h-11 px-3 rounded-xl border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#090D0B] text-sm font-mono-tabular"
            />
          </div>

          {joinError && <p className="text-xs text-rose-500">{joinError}</p>}

          <div className="flex gap-2 pt-1">
            <button
              type="submit"
              disabled={joining}
              className="flex-1 min-h-[46px] rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold"
            >
              {joining
                ? lang === "bn"
                  ? "প্রক্রিয়াকরণ হচ্ছে..."
                  : "Joining..."
                : lang === "bn"
                  ? "টিমে যোগ দিন"
                  : "Join Team"}
            </button>
            <button
              type="button"
              onClick={signOutTeam}
              className="min-h-[46px] px-4 rounded-xl border border-zinc-300 dark:border-zinc-700 text-xs font-medium"
            >
              {lang === "bn" ? "সাইন আউট" : "Sign Out"}
            </button>
          </div>
        </form>
      </div>
    );
  }

  if (isAdmin || employee.role === "ADMIN") {
    return (
      <AdminPanelView
        currentAdmin={employee}
        cloudShop={cloudShop}
        employees={allEmployees}
        invites={invites}
        sessions={cloudSessions}
        requests={cloudRequests}
        alerts={cloudAlerts}
        auditLogs={auditLogs}
        localShop={localShop}
        localGoalSettings={localGoalSettings}
        prefs={prefs}
        nowMs={nowMs}
        onToast={onToast}
        onSignOut={signOutTeam}
      />
    );
  }

  return (
    <EmployeePanelView
      employee={employee}
      cloudShop={cloudShop}
      sessions={cloudSessions}
      requests={cloudRequests}
      alerts={cloudAlerts}
      prefs={prefs}
      nowMs={nowMs}
      onToast={onToast}
      onSignOut={signOutTeam}
    />
  );
};
