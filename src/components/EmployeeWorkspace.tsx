import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  AlertTriangle,
  Bell,
  Camera,
  ChevronRight,
  Clock,
  Cloud,
  Coffee,
  FileText,
  Info,
  Lock,
  LogIn,
  LogOut,
  MapPin,
  Moon,
  Navigation,
  Palette,
  Play,
  RefreshCw,
  ScanFace,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Store,
  Sun,
  Trash2,
  Unlock,
  UserCheck,
  Wallet,
  Wifi,
  WifiOff,
  X,
} from "lucide-react";
import { User, onAuthStateChanged } from "firebase/auth";
import { auth } from "../firebase/firebase";
import {
  createV3Tracker,
  pushEmployeeActionToCloud,
  startV3GoogleSignIn,
  subscribeV3ShopCloud,
  switchV3GoogleAccount,
} from "../firebase/v3CloudSync";
import {
  cancelEmployeeRequestApi,
  closeShopByEmployeeApi,
  employeeAutoAttendanceApi,
  employeeBreakApi,
  employeeClockToggleApi,
  enrollEmployeeFaceApi,
  openShopByEmployeeApi,
  recordEmployeeHeartbeatApi,
  sendSosEmployeeApi,
  submitEmployeeRequestApi,
} from "../services/teamApi";
import { AppPreferences } from "../types/domain";
import { RequestType, WorkspaceSnapshot } from "../types/team";
import {
  formatCurrencyBDT,
  formatDateDhaka,
  formatDurationCompact,
  formatElapsedTimer,
  formatNumber,
  formatTimeDhaka,
  getDhakaDateParts,
  haversineDistanceMeters,
} from "../utils/dhakaTime";
import {
  consumeNativeBackgroundEvents,
  dismissMultipleNoticeIds,
  dismissMultipleRequestIds,
  dismissNoticeId,
  dismissRequestId,
  getDismissedNoticeIds,
  getDismissedRequestIds,
  getNativeBackgroundStatus,
  getSystemNotificationPermission,
  notifyNativeFaceVerified,
  playAlertTone,
  requestNativeBackgroundSetup,
  requestSystemNotificationPermission,
  syncDutyForegroundService,
  triggerSystemNotification,
  vibrateDevice,
} from "../utils/notifications";
import {
  NotificationBellButton,
  NotificationCenterModal,
  useAlertCenterState,
} from "./NotificationCenterModal";
import { AnimatedWorkTimer } from "./AnimatedWorkTimer";
import { KamlaWorkerScene } from "./KamlaWorkerScene";
import { LiveFaceVerifyModal } from "./LiveFaceVerifyModal";
import { SalarySlipModal } from "./SalarySlipModal";
import {
  AttendanceHeatmapCalendar,
  CelebrationBurst,
  ColorPalettePicker,
  EmployeeAvatar,
  EmptyStateCard,
  SlideToClockButton,
  ThemeStudioModal,
} from "./UiEnhancements";
import { VoiceAlertToggleButton } from "./AutoBackupAndAndroidCard";
import { triggerVoiceAlert } from "../utils/voiceAlerts";
import {
  checkClockIntegrity,
  isNativeLocationEnabled,
  isNativeLocationMocked,
  validateGpsSample,
  verifyServerClockSkew,
} from "../utils/antiCheat";
import {
  isLegacyFaceDescriptor,
  isNeuralFaceDescriptor,
} from "../utils/faceBiometrics";
import {
  ExitConfirmationTracker,
  GpsSmoother,
  classifyGpsSignal,
  evaluateShopGeofence,
} from "../utils/gpsFilter";
import { triggerNetworkRecheck, useOnlineStatus } from "../hooks/usePWAInstall";

type EmpTab = "ATTENDANCE" | "WALLET" | "REQUESTS";

const MOTIVATIONAL_QUOTES_BN = [
  "সততা, সময়ানুবর্তিতা ও হাসিমুখে সেবা—এই তিনটিই আপনাকে সবার থেকে আলাদা করে।",
  "প্রতিটি ঘণ্টা নিষ্ঠার সাথে কাজ করলে আপনার আয় ও সম্মান দুটোই বাড়ে।",
  "আজকের ছোট প্রচেষ্টাই আগামী দিনের বড় সাফল্যের ভিত্তি তৈরি করে।",
  "দলের সাথে সুন্দর সমন্বয় দোকানকে আরও এগিয়ে নিয়ে যায়।",
];

const MOTIVATIONAL_QUOTES_EN = [
  "Consistency, punctuality, and warm customer care set professionals apart.",
  "Every focused hour at the shop strengthens both your craft and your wallet.",
  "Small disciplined steps today build extraordinary rewards tomorrow.",
  "Great teamwork turns busy shop hours into shared success.",
];

interface EmployeeWorkspaceProps {
  token: string;
  snapshot: WorkspaceSnapshot;
  prefs: AppPreferences;
  nowMs: number;
  onRefresh: () => Promise<void>;
  onSignOut: () => void;
  onToggleLanguage: () => void;
  onToggleTheme: () => void;
  onToast: (msg: string) => void;
}

export const EmployeeWorkspace: React.FC<EmployeeWorkspaceProps> = ({
  token,
  snapshot,
  prefs,
  nowMs,
  onRefresh,
  onSignOut,
  onToggleLanguage,
  onToggleTheme,
  onToast,
}) => {
  const lang = prefs.language;
  const nf = prefs.numberFormat;
  const { shop, currentUser, attendanceLogs, walletTransactions, requests, notices, statsByEmployee } = snapshot;
  const stats = statsByEmployee[currentUser.id];

  const [empTab, setEmpTab] = useState<EmpTab>("ATTENDANCE");
  const [busy, setBusy] = useState(false);
  const [confirmCloseShop, setConfirmCloseShop] = useState(false);
  const [confirmOpenShop, setConfirmOpenShop] = useState(false);
  const [quoteOffset, setQuoteOffset] = useState(0);
  const [notifOpen, setNotifOpen] = useState(false);
  const [themeStudioOpen, setThemeStudioOpen] = useState(false);
  const [burstKey, setBurstKey] = useState(0);
  const triggerBurst = useCallback(() => setBurstKey((k) => k + 1), []);
  const [salarySlipOpen, setSalarySlipOpen] = useState(false);
  const { unreadCount } = useAlertCenterState();
  const [dismissedNoticeIds, setDismissedNoticeIds] = useState<string[]>(() =>
    getDismissedNoticeIds(currentUser.id)
  );
  const [dismissedRequestIds, setDismissedRequestIds] = useState<string[]>(() =>
    getDismissedRequestIds(currentUser.id)
  );

  // Firebase Cloud Live Sync state
  const [firebaseUser, setFirebaseUser] = useState<User | null>(() => auth.currentUser);
  const [cloudSyncStatus, setCloudSyncStatus] = useState<
    "DISCONNECTED" | "SYNCING" | "LIVE" | "ERROR"
  >(auth.currentUser ? "SYNCING" : "DISCONNECTED");
  const [cloudSyncError, setCloudSyncError] = useState("");
  const cloudTrackerRef = useRef(createV3Tracker());
  const snapshotRef = useRef(snapshot);
  snapshotRef.current = snapshot;
  const [cloudRetryTick, setCloudRetryTick] = useState(0);

  // GPS & Geofence Watch state
  const [gpsStatus, setGpsStatus] = useState<{
    lat: number;
    lng: number;
    accuracy: number;
    distanceMeters: number | null;
    updatedAt: number;
  } | null>(null);
  const [gpsError, setGpsError] = useState("");
  const [autoWatchEnabled, setAutoWatchEnabled] = useState(() =>
    Boolean(shop.autoGeofenceEnabled && shop.latitude !== null && shop.longitude !== null)
  );
  const [nativeBgStatus, setNativeBgStatus] = useState(() => getNativeBackgroundStatus());
  const [gpsLostAlert, setGpsLostAlert] = useState<{
    kind: "GPS_DISABLED" | "MOCK_GPS" | "TIME_TAMPER" | "GPS_TELEPORT";
    message: string;
    remainingSec: number;
  } | null>(null);
  const lastValidGpsAtRef = useRef<number>(Date.now());
  const gpsDisabledSinceRef = useRef<number | null>(null);
  const antiCheatCheckoutLockRef = useRef<boolean>(false);
  const gpsSmootherRef = useRef<GpsSmoother>(new GpsSmoother(4, 45_000));
  const exitTrackerRef = useRef<ExitConfirmationTracker>(new ExitConfirmationTracker());
  const isOnline = useOnlineStatus();
  const [notifPerm, setNotifPerm] = useState<NotificationPermission | "unsupported">(() =>
    getSystemNotificationPermission()
  );
  const lastGpsAlertAtRef = useRef<{ kind: string; atMs: number }>({ kind: "", atMs: 0 });

  // 3-Hour Continuous Shift-ON Guard & Live Face Verification
  const INACTIVITY_LIMIT_MS = 3 * 60 * 60 * 1000;
  const PRESENCE_GRACE_SEC = 300;
  const lastActivityStorageKey = `stm_last_face_check_${shop.id}_${currentUser.id}`;
  const faceChallengeStorageKey = `stm_face_challenge_${shop.id}_${currentUser.id}`;
  const [lastActivityAtMs, setLastActivityAtMs] = useState<number>(() => {
    try {
      const raw = Number(localStorage.getItem(`stm_last_face_check_${shop.id}_${currentUser.id}`) || 0);
      return Number.isFinite(raw) && raw > 0 && raw <= Date.now() ? raw : 0;
    } catch {
      return 0;
    }
  });
  const lastActivityAtRef = useRef<number>(lastActivityAtMs);
  lastActivityAtRef.current = lastActivityAtMs;
  const hasNeuralFace = isNeuralFaceDescriptor(currentUser.faceDescriptor);
  const hasLegacyFace = isLegacyFaceDescriptor(currentUser.faceDescriptor);
  const hasEnrolledFace = hasNeuralFace || hasLegacyFace;
  const [presenceChallenge, setPresenceChallenge] = useState<{
    sessionId: string;
    triggeredAtMs: number;
    remainingSec: number;
  } | null>(null);
  const presenceChallengeRef = useRef<{
    sessionId: string;
    triggeredAtMs: number;
    remainingSec: number;
  } | null>(null);
  presenceChallengeRef.current = presenceChallenge;
  const lastFaceRemindAtRef = useRef<number>(0);
  const [manualFaceModalOpen, setManualFaceModalOpen] = useState(false);
  const presenceCheckoutLockRef = useRef<boolean>(false);
  const manualOutStorageKey = `stm_manual_out_pause_${shop.id}_${currentUser.id}`;
  const manualOutResumeKey = `stm_manual_out_resumed_${shop.id}_${currentUser.id}`;
  const [manualOutResumedAtMs, setManualOutResumedAtMs] = useState<number>(() => {
    try {
      const raw = Number(localStorage.getItem(`stm_manual_out_resumed_${shop.id}_${currentUser.id}`) || 0);
      return Number.isFinite(raw) ? raw : 0;
    } catch {
      return 0;
    }
  });
  const [localManualOutDate, setLocalManualOutDate] = useState<string>(() => {
    try {
      return localStorage.getItem(`stm_manual_out_pause_${shop.id}_${currentUser.id}`) || "";
    } catch {
      return "";
    }
  });

  // Raise Request Form
  const [reqType, setReqType] = useState<RequestType>("LEAVE");
  const [reqTitle, setReqTitle] = useState("");
  const [reqReason, setReqReason] = useState("");
  const [reqMinutes, setReqMinutes] = useState("60");
  const [reqAmount, setReqAmount] = useState("");

  // SOS input
  const [sosMsg, setSosMsg] = useState("");

  useEffect(() => {
    setDismissedNoticeIds(getDismissedNoticeIds(currentUser.id));
    setDismissedRequestIds(getDismissedRequestIds(currentUser.id));
  }, [currentUser.id]);

  useEffect(() => {
    if (shop.autoGeofenceEnabled && shop.latitude !== null && shop.longitude !== null) {
      setAutoWatchEnabled(true);
    }
  }, [shop.autoGeofenceEnabled, shop.latitude, shop.longitude]);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (u) => {
      setFirebaseUser(u);
      if (!u) {
        setCloudSyncStatus("DISCONNECTED");
      }
    });
    return () => unsub();
  }, []);

  useEffect(() => {
    const perm = getSystemNotificationPermission();
    setNotifPerm(perm);
    if (perm === "default") {
      void requestSystemNotificationPermission().then((next) => setNotifPerm(next));
    }
  }, []);

  const syncToCloudNow = useCallback(async () => {
    const u = auth.currentUser;
    if (!u) return;
    await pushEmployeeActionToCloud(u, snapshotRef.current, cloudTrackerRef.current);
    setCloudSyncStatus("LIVE");
    setCloudSyncError("");
  }, []);

  // Cross-device Firestore live subscription: MUST verify/create members/{uid} BEFORE subscribing!
  useEffect(() => {
    if (!firebaseUser) return;
    let active = true;
    const tracker = cloudTrackerRef.current;
    let unsubCloud: (() => void) | null = null;
    let retryTimer: number | null = null;

    const scheduleRetry = () => {
      if (!active || retryTimer !== null) return;
      if (typeof navigator !== "undefined" && navigator.onLine === false) return;
      retryTimer = window.setTimeout(() => {
        retryTimer = null;
        if (active && (typeof navigator === "undefined" || navigator.onLine !== false)) {
          setCloudRetryTick((t) => t + 1);
        }
      }, 15000);
    };

    const handleOnline = () => {
      if (!active) return;
      if (retryTimer !== null) {
        window.clearTimeout(retryTimer);
        retryTimer = null;
      }
      setCloudRetryTick((t) => t + 1);
    };

    const handleOffline = () => {
      if (!active) return;
      unsubCloud?.();
      unsubCloud = null;
      setCloudSyncStatus("ERROR");
      setCloudSyncError("Offline mode — waiting for internet");
    };

    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);

    const startSync = async () => {
      if (typeof navigator !== "undefined" && navigator.onLine === false) {
        if (active) {
          setCloudSyncStatus("ERROR");
          setCloudSyncError("Offline mode — waiting for internet");
        }
        return;
      }
      try {
        setCloudSyncStatus("SYNCING");
        await pushEmployeeActionToCloud(firebaseUser, snapshotRef.current, tracker);
        if (!active) return;

        unsubCloud = subscribeV3ShopCloud({
          shopId: shop.id,
          employeeId: currentUser.id,
          isAdmin: false,
          tracker,
          onMerged: () => {
            if (active) {
              void onRefresh();
            }
          },
          onSyncError: (msg) => {
            if (active) {
              setCloudSyncStatus("ERROR");
              setCloudSyncError(msg);
              unsubCloud?.();
              unsubCloud = null;
              scheduleRetry();
            }
          },
        });

        setCloudSyncStatus("LIVE");
        setCloudSyncError("");
      } catch (err) {
        if (active) {
          setCloudSyncStatus("ERROR");
          setCloudSyncError(err instanceof Error ? err.message : "Sync failed");
          scheduleRetry();
        }
      }
    };

    void startSync();

    return () => {
      active = false;
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
      if (retryTimer !== null) window.clearTimeout(retryTimer);
      unsubCloud?.();
    };
  }, [firebaseUser?.uid, shop.id, currentUser.id, onRefresh, cloudRetryTick]);

  // Push Employee actions automatically whenever local state changes
  const reqSig = useMemo(
    () => requests.map((r) => `${r.id}:${r.status}:${r.updatedAt}`).join(","),
    [requests]
  );
  const attSig = useMemo(
    () => attendanceLogs.slice(0, 20).map((a) => `${a.id}:${a.status}:${a.updatedAt}`).join(","),
    [attendanceLogs]
  );
  const noticeSig = useMemo(
    () =>
      notices
        .filter((n) => n.senderId === currentUser.id && n.targetEmployeeId === "ADMINS")
        .slice(0, 20)
        .map((n) => n.id)
        .join(","),
    [notices, currentUser.id]
  );

  useEffect(() => {
    if (!firebaseUser) return;
    const timer = window.setTimeout(() => {
      void pushEmployeeActionToCloud(firebaseUser, snapshotRef.current, cloudTrackerRef.current)
        .then(() => {
          setCloudSyncStatus("LIVE");
          setCloudSyncError("");
        })
        .catch((err) => {
          setCloudSyncStatus("ERROR");
          setCloudSyncError(err instanceof Error ? err.message : "Sync failed");
        });
    }, 250);
    return () => window.clearTimeout(timer);
  }, [
    firebaseUser?.uid,
    currentUser.updatedAt,
    shop.isOpen,
    shop.updatedAt,
    attSig,
    reqSig,
    noticeSig,
  ]);

  // Real-time Top-Bar Notifications for Employee: Owner Notices, Request Decisions, Wallet Updates, Shop Closed
  const seenEmpNoticesRef = useRef<Set<string> | null>(null);
  const seenReqStatusRef = useRef<Record<string, string> | null>(null);
  const seenWalletTxRef = useRef<Set<string> | null>(null);
  const prevShopOpenRef = useRef<boolean | null>(null);

  useEffect(() => {
    const incomingOwnerNotices = notices.filter(
      (n) =>
        n.senderId !== currentUser.id &&
        (n.targetEmployeeId === "ALL" || n.targetEmployeeId === currentUser.id)
    );
    if (seenEmpNoticesRef.current === null) {
      let raw: string | null = null;
      let persisted: string[] = [];
      try {
        raw = localStorage.getItem(`stm_emp_seen_ntc_${currentUser.id}`);
        persisted = raw ? (JSON.parse(raw) as string[]) : [];
      } catch {
        persisted = [];
      }
      if (raw === null) {
        // First time on this device: seed existing notices without flooding
        seenEmpNoticesRef.current = new Set(incomingOwnerNotices.map((n) => n.id));
        try {
          localStorage.setItem(
            `stm_emp_seen_ntc_${currentUser.id}`,
            JSON.stringify(Array.from(seenEmpNoticesRef.current).slice(-120))
          );
        } catch {
          // ignore
        }
        return;
      }
      // Returning session: preserve previously seen IDs; mark very old (>24h) as seen; let fresh ones notify!
      const cutoff = Date.now() - 24 * 3600 * 1000;
      seenEmpNoticesRef.current = new Set([
        ...persisted,
        ...incomingOwnerNotices.filter((n) => n.createdAt < cutoff).map((n) => n.id),
      ]);
    }

    const fresh = incomingOwnerNotices.filter((n) => !seenEmpNoticesRef.current?.has(n.id));
    if (fresh.length > 0) {
      for (const n of fresh.slice(0, 4)) {
        seenEmpNoticesRef.current.add(n.id);
        const isUrgent = n.category === "URGENT" || n.category === "FINE_NOTICE";
        void triggerSystemNotification({
          title:
            lang === "bn"
              ? `মালিকের নোটিশ: ${n.title}`
              : `Owner Notice: ${n.title}`,
          body: n.body,
          type: "CLOUD_ALERT",
          severity: isUrgent ? "urgent" : n.category === "PAYOUT" ? "success" : "info",
          requireInteraction: isUrgent,
          force: true,
          tag: `emp-ntc-${n.id}`,
          senderName: n.senderName,
        });
        onToast(`${n.title}`);
      }
      try {
        localStorage.setItem(
          `stm_emp_seen_ntc_${currentUser.id}`,
          JSON.stringify(Array.from(seenEmpNoticesRef.current).slice(-120))
        );
      } catch {
        // ignore
      }
    }
  }, [notices, currentUser.id, lang, onToast]);

  useEffect(() => {
    const statusMap: Record<string, string> = {};
    for (const r of requests) {
      statusMap[r.id] = r.status;
    }
    if (seenReqStatusRef.current === null) {
      seenReqStatusRef.current = statusMap;
      return;
    }
    for (const r of requests) {
      const prevStatus = seenReqStatusRef.current[r.id];
      if (prevStatus === "PENDING" && (r.status === "APPROVED" || r.status === "REJECTED")) {
        const approved = r.status === "APPROVED";
        void triggerSystemNotification({
          title: approved
            ? lang === "bn"
              ? `আবেদন অনুমোদিত হয়েছে: ${r.title}`
              : `Request Approved: ${r.title}`
            : lang === "bn"
              ? `আবেদন প্রত্যাখ্যাত হয়েছে: ${r.title}`
              : `Request Rejected: ${r.title}`,
          body:
            r.adminReply ||
            (approved
              ? lang === "bn"
                ? "মালিক আপনার আবেদনটি অনুমোদন করেছেন।"
                : "Owner approved your request."
              : lang === "bn"
                ? "মালিক আপনার আবেদনটি প্রত্যাখ্যান করেছেন।"
                : "Owner rejected your request."),
          type: "CLOUD_ALERT",
          severity: approved ? "success" : "urgent",
          requireInteraction: true,
          force: true,
          tag: `emp-req-${r.id}-${r.status}`,
        });
        onToast(
          approved
            ? lang === "bn"
              ? `অনুমোদিত: ${r.title}`
              : `Approved: ${r.title}`
            : lang === "bn"
              ? `বাতিল/প্রত্যাখ্যাত: ${r.title}`
              : `Rejected: ${r.title}`
        );
      }
    }
    seenReqStatusRef.current = statusMap;
  }, [requests, lang, onToast]);

  useEffect(() => {
    if (seenWalletTxRef.current === null) {
      let persisted: string[] = [];
      try {
        const raw = localStorage.getItem(`stm_emp_seen_tx_${currentUser.id}`);
        persisted = raw ? (JSON.parse(raw) as string[]) : [];
      } catch {
        persisted = [];
      }
      seenWalletTxRef.current = new Set([
        ...persisted,
        ...walletTransactions.map((t) => t.id),
      ]);
      try {
        localStorage.setItem(
          `stm_emp_seen_tx_${currentUser.id}`,
          JSON.stringify(Array.from(seenWalletTxRef.current).slice(-120))
        );
      } catch {
        // ignore
      }
      return;
    }

    const freshTx = walletTransactions.filter((t) => !seenWalletTxRef.current?.has(t.id));
    if (freshTx.length > 0) {
      for (const tx of freshTx.slice(0, 3)) {
        seenWalletTxRef.current.add(tx.id);
        const isFine = tx.type === "FINE_CUT";
        void triggerSystemNotification({
          title: isFine
            ? lang === "bn"
              ? `জরিমানা কর্তন: ${formatCurrencyBDT(tx.amountBdt, nf, 0)}`
              : `Fine Deducted: ${formatCurrencyBDT(tx.amountBdt, nf, 0)}`
            : lang === "bn"
              ? `ওয়ালেট আপডেট: ${formatCurrencyBDT(tx.amountBdt, nf, 0)}`
              : `Wallet Update: ${formatCurrencyBDT(tx.amountBdt, nf, 0)}`,
          body: `${tx.reasonCategory || tx.type} — ${tx.note}`,
          type: "CLOUD_ALERT",
          severity: isFine ? "warning" : "success",
          force: true,
          tag: `emp-tx-${tx.id}`,
        });
      }
      try {
        localStorage.setItem(
          `stm_emp_seen_tx_${currentUser.id}`,
          JSON.stringify(Array.from(seenWalletTxRef.current).slice(-120))
        );
      } catch {
        // ignore
      }
    }
  }, [walletTransactions, currentUser.id, lang, nf]);

  useEffect(() => {
    if (prevShopOpenRef.current === null) {
      prevShopOpenRef.current = shop.isOpen;
      return;
    }
    if (prevShopOpenRef.current && !shop.isOpen) {
      void triggerSystemNotification({
        title: lang === "bn" ? `${shop.name} বন্ধ করা হয়েছে` : `${shop.name} Closed`,
        body:
          lang === "bn"
            ? "আজকের জন্য দোকান বন্ধ (CLOSED) ঘোষণা করা হয়েছে।"
            : "Shop has been marked CLOSED for today.",
        type: "SYSTEM",
        severity: "warning",
        force: true,
        tag: `emp-shop-closed-${shop.updatedAt}`,
      });
    }
    prevShopOpenRef.current = shop.isOpen;
  }, [shop.isOpen, shop.name, shop.updatedAt, lang]);

  const handleConnectGoogleSync = async () => {
    try {
      const mode = await startV3GoogleSignIn();
      if (mode === "popup") {
        onToast(
          lang === "bn"
            ? "Google লাইভ সিঙ্ক চালু হয়েছে! এখন মালিকের নোটিশ ও আবেদনের সাথে সাথেই অ্যালার্ট পাবেন।"
            : "Google Live Sync enabled! You will now receive real-time alerts from Owner."
        );
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Google sign-in failed");
    }
  };

  const handleSwitchGoogleSync = async () => {
    try {
      cloudTrackerRef.current = createV3Tracker();
      const mode = await switchV3GoogleAccount();
      if (mode === "popup") {
        setCloudRetryTick((t) => t + 1);
        onToast(
          lang === "bn"
            ? "Google অ্যাকাউন্ট পরিবর্তন সম্পন্ন হয়েছে!"
            : "Google account switched for Live Sync!"
        );
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Google switch failed");
    }
  };

  const activeSession = useMemo(
    () => attendanceLogs.find((l) => l.status === "ACTIVE") ?? null,
    [attendanceLogs]
  );

  // Sync baseline verified GPS timestamp whenever active session starts/updates
  useEffect(() => {
    if (activeSession) {
      const baseline =
        activeSession.lastVerifiedGpsMs || activeSession.updatedAt || activeSession.checkInMs;
      if (baseline > lastValidGpsAtRef.current || lastValidGpsAtRef.current < activeSession.checkInMs) {
        lastValidGpsAtRef.current = Math.max(activeSession.checkInMs, baseline);
      }
      antiCheatCheckoutLockRef.current = false;
    } else {
      gpsDisabledSinceRef.current = null;
      setGpsLostAlert(null);
      antiCheatCheckoutLockRef.current = false;
    }
  }, [activeSession?.id, activeSession?.checkInMs, activeSession?.lastVerifiedGpsMs]);

  const todayDhakaDate = getDhakaDateParts(nowMs).dateStr;

  // Anti-cheat: Immediately freeze live elapsed clock if GPS is turned off/tampered OR 3h presence check is pending
  const freezeAnchorMs =
    activeSession && gpsLostAlert
      ? Math.min(nowMs, lastValidGpsAtRef.current)
      : activeSession && presenceChallenge
        ? Math.min(nowMs, presenceChallenge.triggeredAtMs)
        : nowMs;
  const effectiveNowMs = activeSession
    ? Math.max(activeSession.checkInMs, freezeAnchorMs)
    : nowMs;

  const todayCheckInLog = useMemo(() => {
    return (
      attendanceLogs.find((l) => getDhakaDateParts(l.checkInMs).dateStr === todayDhakaDate) ?? null
    );
  }, [attendanceLogs, todayDhakaDate]);

  const BREAK_DURATION_MS = 15 * 60 * 1000;
  const activeBreakType = activeSession?.activeBreakType ?? null;
  const activeBreakStartMs = activeSession?.activeBreakStartMs ?? null;
  const isOnBreak = Boolean(activeSession && activeBreakStartMs && activeBreakStartMs > 0);
  const breakElapsedMs =
    isOnBreak && activeBreakStartMs
      ? Math.min(BREAK_DURATION_MS, Math.max(0, effectiveNowMs - activeBreakStartMs))
      : 0;
  const breakRemainingMs = isOnBreak ? Math.max(0, BREAK_DURATION_MS - breakElapsedMs) : 0;

  const liveExtraMs = activeSession
    ? Math.max(
        0,
        effectiveNowMs -
          activeSession.checkInMs -
          (activeSession.breakMinutes || 0) * 60_000 -
          breakElapsedMs
      )
    : 0;

  const todayStats = useMemo(() => {
    let totalMs = 0;
    let completedMs = 0;
    let sessionCount = 0;
    let lateMinutes = 0;
    for (const l of attendanceLogs) {
      if (l.status === "REJECTED") continue;
      if (getDhakaDateParts(l.checkInMs).dateStr !== todayDhakaDate) continue;
      sessionCount += 1;
      lateMinutes += l.lateMinutes || 0;
      const endMs = l.checkOutMs ?? (l.status === "ACTIVE" ? effectiveNowMs : l.checkInMs);
      const rawMs = Math.max(0, endMs - l.checkInMs);
      const activeBreakDeductMs =
        !l.checkOutMs && l.status === "ACTIVE" && l.activeBreakStartMs
          ? Math.min(15 * 60_000, Math.max(0, effectiveNowMs - l.activeBreakStartMs))
          : 0;
      const breakMs = (l.breakMinutes || 0) * 60_000 + activeBreakDeductMs;
      const netMs = Math.max(0, rawMs - breakMs);
      totalMs += netMs;
      if (l.status !== "ACTIVE") {
        completedMs += netMs;
      }
    }
    const totalMinutes = Math.round(totalMs / 60000);
    return {
      totalMs,
      completedMs,
      totalMinutes,
      sessionCount,
      lateMinutes,
    };
  }, [attendanceLogs, todayDhakaDate, effectiveNowMs]);

  const motivationalPool = useMemo(() => {
    const base = lang === "bn" ? MOTIVATIONAL_QUOTES_BN : MOTIVATIONAL_QUOTES_EN;
    if (shop.motivationalMessage?.trim()) {
      return [shop.motivationalMessage.trim(), ...base];
    }
    return base;
  }, [shop.motivationalMessage, lang]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setQuoteOffset((prev) => prev + 1);
    }, 9000);
    return () => window.clearInterval(timer);
  }, []);

  const currentMotivation = motivationalPool[quoteOffset % motivationalPool.length] || "";

  const dailyTargetMins = Math.max(60, (currentUser.workingHours || 10) * 60);
  const todayTotalMinutes = Math.max(todayStats.totalMinutes, stats?.todayMinutes ?? 0);
  const remainingTodayMins = Math.max(0, dailyTargetMins - todayTotalMinutes);
  const todayPct = Math.min(100, Math.round((todayTotalMinutes / dailyTargetMins) * 100));

  const gpsStatusRef = useRef(gpsStatus);
  gpsStatusRef.current = gpsStatus;
  const activeSessionRef = useRef(activeSession);
  activeSessionRef.current = activeSession;
  const latestNonRejectedLog = useMemo(() => {
    return (
      attendanceLogs
        .filter((l) => l.status !== "REJECTED")
        .sort((a, b) => (b.checkOutMs ?? b.checkInMs) - (a.checkOutMs ?? a.checkInMs))[0] ?? null
    );
  }, [attendanceLogs]);

  const latestCompletedTodayManual = useMemo(() => {
    if (!latestNonRejectedLog || latestNonRejectedLog.status === "ACTIVE" || !latestNonRejectedLog.checkOutMs) {
      return null;
    }
    if (latestNonRejectedLog.checkOutSource !== "MANUAL") return null;
    return getDhakaDateParts(latestNonRejectedLog.checkOutMs).dateStr === todayDhakaDate
      ? latestNonRejectedLog
      : null;
  }, [latestNonRejectedLog, todayDhakaDate]);

  const latestCompletedTodayNonManual = Boolean(
    latestNonRejectedLog &&
      latestNonRejectedLog.status !== "ACTIVE" &&
      latestNonRejectedLog.checkOutMs &&
      latestNonRejectedLog.checkOutSource !== "MANUAL" &&
      getDhakaDateParts(latestNonRejectedLog.checkOutMs).dateStr === todayDhakaDate
  );

  // Clear stale manual-out flag whenever active session exists, day rolls over, or latest session ended via GPS/Admin
  useEffect(() => {
    if (
      localManualOutDate &&
      (Boolean(activeSession) || latestCompletedTodayNonManual || localManualOutDate !== todayDhakaDate)
    ) {
      try {
        localStorage.removeItem(manualOutStorageKey);
      } catch {
        // ignore
      }
      setLocalManualOutDate("");
    }
  }, [localManualOutDate, activeSession, latestCompletedTodayNonManual, todayDhakaDate, manualOutStorageKey]);

  const manualCheckoutPaused = Boolean(
    !activeSession &&
      !latestCompletedTodayNonManual &&
      (localManualOutDate === todayDhakaDate ||
        (latestCompletedTodayManual &&
          (latestCompletedTodayManual.checkOutMs ?? 0) > manualOutResumedAtMs))
  );

  const allowAfterManualOutNow = Boolean(
    !manualCheckoutPaused &&
      (!latestCompletedTodayManual ||
        manualOutResumedAtMs > (latestCompletedTodayManual.checkOutMs ?? 0))
  );

  const standbyWatchEnabled = Boolean(
    shop.isOpen &&
      autoWatchEnabled &&
      shop.autoGeofenceEnabled &&
      shop.latitude !== null &&
      shop.longitude !== null &&
      !manualCheckoutPaused
  );

  const triggerAntiCheatAutoCheckout = useCallback(
    async (
      reason: "GPS_DISABLED" | "MOCK_GPS" | "TIME_TAMPER" | "GPS_TELEPORT",
      alertMsg: string
    ) => {
      if (!activeSessionRef.current || antiCheatCheckoutLockRef.current) return;
      antiCheatCheckoutLockRef.current = true;
      const freezeMs = Math.max(activeSessionRef.current.checkInMs + 1000, lastValidGpsAtRef.current);
      try {
        await employeeAutoAttendanceApi(token, {
          action: "AUTO_CHECKOUT",
          reason,
          latitude: 0,
          longitude: 0,
          accuracy: 0,
          eventTimestampMs: freezeMs,
        });
        onToast(alertMsg);
        void triggerSystemNotification({
          title:
            lang === "bn"
              ? `⚠️ অ্যান্টি-চিট অটো চেক-আউট — ${shop.name}`
              : `⚠️ Anti-Cheat Auto Check-Out — ${shop.name}`,
          body: alertMsg,
          type: "GPS_DEPARTURE",
          severity: "urgent",
          requireInteraction: true,
          force: true,
        });
        await onRefresh();
        void syncToCloudNow().catch(() => undefined);
      } catch {
        antiCheatCheckoutLockRef.current = false;
      }
    },
    [token, lang, shop.name, onRefresh, onToast, syncToCloudNow]
  );

  const runGpsCheck = useCallback(
    async (triggerServerAction?: "AUTO_CHECKIN" | "AUTO_CHECKOUT") => {
      if (!navigator.geolocation) {
        setGpsError(lang === "bn" ? "এই ডিভাইসে GPS পাওয়া যায়নি।" : "GPS not available on this device.");
        return;
      }
      setGpsError("");
      if (triggerServerAction) setBusy(true);

      navigator.geolocation.getCurrentPosition(
        async (pos) => {
          const lat = pos.coords.latitude;
          const lng = pos.coords.longitude;
          const acc = Math.round(pos.coords.accuracy);
          const sampleCheck = validateGpsSample(
            lat,
            lng,
            acc,
            pos.timestamp || Date.now(),
            pos.coords.speed
          );
          if (!sampleCheck.valid) {
            if (sampleCheck.reason === "MOCK_GPS") {
              setBusy(false);
              setGpsError(sampleCheck.message || "Mock GPS detected");
              if (activeSessionRef.current) {
                void triggerAntiCheatAutoCheckout(
                  "MOCK_GPS",
                  lang === "bn"
                    ? "ফেক/মক GPS শনাক্ত হওয়ায় আপনার শিফট অটো চেক-আউট করা হয়েছে এবং মালিককে জানানো হয়েছে।"
                    : "Fake/Mock GPS detected — shift auto checked out and Owner notified."
                );
              }
              return;
            }
            if (sampleCheck.reason === "GPS_TELEPORT") {
              setBusy(false);
              setGpsError(sampleCheck.message || "GPS teleport blocked");
              return;
            }
          }

          const smoothed = gpsSmootherRef.current.addSample({
            latitude: lat,
            longitude: lng,
            accuracy: acc,
            timestampMs: Date.now(),
          });
          const sLat = smoothed.latitude;
          const sLng = smoothed.longitude;
          const sAcc = smoothed.accuracy;

          gpsDisabledSinceRef.current = null;
          setGpsLostAlert(null);
          lastValidGpsAtRef.current = Date.now();

          const dist =
            shop.latitude !== null && shop.longitude !== null
              ? Math.round(haversineDistanceMeters(sLat, sLng, shop.latitude, shop.longitude))
              : null;

          setGpsStatus({
            lat: sLat,
            lng: sLng,
            accuracy: sAcc,
            distanceMeters: dist,
            updatedAt: Date.now(),
          });

          const geoEval =
            dist !== null
              ? evaluateShopGeofence(dist, sAcc, shop.geofenceRadius || 15)
              : null;

          let autoAction: "AUTO_CHECKIN" | "AUTO_CHECKOUT" | undefined = triggerServerAction;
          let isPassiveCheckIn = false;

          const onBreakNow = Boolean(
            activeSessionRef.current?.activeBreakStartMs &&
              Date.now() - activeSessionRef.current.activeBreakStartMs < BREAK_DURATION_MS
          );
          if (!autoAction && autoWatchEnabled && shop.autoGeofenceEnabled && dist !== null && geoEval) {
            if (activeSessionRef.current && geoEval.outsideForCheckOut && !onBreakNow) {
              const isClearlyFar = dist > geoEval.checkOutThresholdMeters + Math.max(25, sAcc);
              const exitCheck = exitTrackerRef.current.recordOutside(Date.now(), isClearlyFar);
              if (exitCheck.confirmed) {
                autoAction = "AUTO_CHECKOUT";
                exitTrackerRef.current.reset();
              }
            } else {
              exitTrackerRef.current.recordInside();
              if (
                !activeSessionRef.current &&
                standbyWatchEnabled &&
                geoEval.insideForCheckIn
              ) {
                autoAction = "AUTO_CHECKIN";
                isPassiveCheckIn = true;
              }
            }
          }

          if (autoAction) {
            try {
              const res = await employeeAutoAttendanceApi(token, {
                action: autoAction,
                latitude: gpsStatusRef.current?.lat ?? lat,
                longitude: gpsStatusRef.current?.lng ?? lng,
                accuracy: gpsStatusRef.current?.accuracy ?? acc,
                passive: isPassiveCheckIn ? true : undefined,
                allowAfterManualOut:
                  autoAction === "AUTO_CHECKIN"
                    ? triggerServerAction
                      ? true
                      : allowAfterManualOutNow
                    : undefined,
              });
              if (autoAction === "AUTO_CHECKIN" && triggerServerAction) {
                const ts = Date.now();
                try {
                  localStorage.removeItem(manualOutStorageKey);
                  localStorage.setItem(manualOutResumeKey, String(ts));
                } catch {
                  // ignore
                }
                setLocalManualOutDate("");
                setManualOutResumedAtMs(ts);
              }
              if (autoAction === "AUTO_CHECKOUT") {
                gpsSmootherRef.current.reset();
                exitTrackerRef.current.reset();
              }
              const msg =
                autoAction === "AUTO_CHECKIN"
                  ? lang === "bn"
                    ? `জিওফেন্স (${res.distanceMeters}m) দিয়ে অটো Check-In সম্পন্ন!`
                    : `GPS Check-In recorded (${res.distanceMeters}m from shop)!`
                  : lang === "bn"
                    ? `জিওফেন্স (${res.distanceMeters}m) দিয়ে অটো Check-Out সম্পন্ন!`
                    : `GPS Check-Out recorded (${res.distanceMeters}m)!`;
              onToast(msg);
              void triggerSystemNotification({
                title:
                  autoAction === "AUTO_CHECKIN"
                    ? lang === "bn"
                      ? "দোকানে প্রবেশ — অটো Check-In"
                      : "Entered Shop — Auto Check-In"
                    : lang === "bn"
                      ? "দোকান থেকে প্রস্থান — অটো Check-Out"
                      : "Left Shop — Auto Check-Out",
                body: msg,
                type: autoAction === "AUTO_CHECKIN" ? "GPS_ARRIVAL" : "GPS_DEPARTURE",
                severity: autoAction === "AUTO_CHECKIN" ? "success" : "warning",
                force: true,
              });
              await onRefresh();
              void syncToCloudNow().catch(() => undefined);
            } catch (err) {
              if (triggerServerAction) {
                const msg = err instanceof Error ? err.message : "GPS verification failed";
                setGpsError(msg);
                onToast(msg);
              }
            } finally {
              if (triggerServerAction) setBusy(false);
            }
          }
        },
        (err) => {
          setBusy(false);
          const msg =
            err.code === 1
              ? lang === "bn"
                ? "লোকেশন পারমিশন বন্ধ আছে — সেটিংস থেকে Allow করুন।"
                : "Location permission denied — enable it in settings."
              : err.message ||
                (lang === "bn" ? "লোকেশন পাওয়া যায়নি—অনুমতি পরীক্ষা করুন।" : "Location unavailable—check permissions.");
          setGpsError(msg);
          if (err.code === 1 || err.code === 2) {
            const now = Date.now();
            if (lastGpsAlertAtRef.current.kind !== `ERR_${err.code}` || now - lastGpsAlertAtRef.current.atMs > 60_000) {
              lastGpsAlertAtRef.current = { kind: `ERR_${err.code}`, atMs: now };
              void triggerSystemNotification({
                title:
                  err.code === 1
                    ? lang === "bn"
                      ? "📍 লোকেশন পারমিশন বন্ধ!"
                      : "📍 Location Permission Denied!"
                    : lang === "bn"
                      ? "📍 GPS সিগন্যাল/লোকেশন বন্ধ!"
                      : "📍 GPS Signal / Location Unavailable!",
                body: msg,
                type: "SYSTEM",
                severity: err.code === 1 ? "urgent" : "warning",
                tag: "stm-location-alert",
                requireInteraction: err.code === 1,
                force: true,
              });
            }
          }
        },
        { enableHighAccuracy: true, timeout: 15000, maximumAge: 5000 }
      );
    },
    [
      shop.latitude,
      shop.longitude,
      shop.geofenceRadius,
      shop.autoGeofenceEnabled,
      autoWatchEnabled,
      standbyWatchEnabled,
      allowAfterManualOutNow,
      manualOutStorageKey,
      manualOutResumeKey,
      token,
      lang,
      onRefresh,
      onToast,
      syncToCloudNow,
    ]
  );

  // Foreground geofence + Anti-Cheat continuous watcher (active during standby OR active shift)
  useEffect(() => {
    const hasActiveShift = Boolean(activeSession?.id);
    const shouldWatch =
      hasActiveShift ||
      (autoWatchEnabled && shop.autoGeofenceEnabled && shop.latitude !== null && shop.longitude !== null);
    if (!shouldWatch) {
      return;
    }
    if (!navigator.geolocation) return;

    let geoActionLock = false;
    const handlePosition = async (pos: GeolocationPosition) => {
      const lat = pos.coords.latitude;
      const lng = pos.coords.longitude;
      const acc = Math.round(pos.coords.accuracy);
      const sampleCheck = validateGpsSample(
        lat,
        lng,
        acc,
        pos.timestamp || Date.now(),
        pos.coords.speed
      );

      if (!sampleCheck.valid) {
        if (sampleCheck.reason === "MOCK_GPS") {
          setGpsError(sampleCheck.message || "Mock GPS detected");
          if (activeSessionRef.current) {
            setGpsLostAlert({
              kind: "MOCK_GPS",
              message:
                lang === "bn"
                  ? "ফেক/মক GPS শনাক্ত! শিফট বন্ধ হচ্ছে।"
                  : "Fake/Mock GPS detected! Closing shift.",
              remainingSec: 0,
            });
            void triggerAntiCheatAutoCheckout(
              "MOCK_GPS",
              lang === "bn"
                ? "ফেক/মক GPS ব্যবহার করায় আপনার শিফট অটো চেক-আউট হয়েছে ও মালিককে জানানো হয়েছে।"
                : "Mock GPS detected — shift auto checked out and Owner alerted."
            );
          }
          return;
        }
        if (sampleCheck.reason === "GPS_TELEPORT") {
          setGpsError(sampleCheck.message || "GPS teleport ignored");
          return;
        }
      }

      // If worker jumped cleanly to a much farther/closer accurate location (> 2x radius + 20m),
      // drop stale indoor samples immediately so smoothing never pins them to the old spot.
      const effRadius = Math.max(5, shop.geofenceRadius || 15);
      const rawDist =
        shop.latitude !== null && shop.longitude !== null
          ? Math.round(haversineDistanceMeters(lat, lng, shop.latitude, shop.longitude))
          : null;
      const prevStatus = gpsStatusRef.current;
      if (
        acc <= 50 &&
        rawDist !== null &&
        prevStatus?.distanceMeters !== null &&
        prevStatus?.distanceMeters !== undefined &&
        Math.abs(rawDist - prevStatus.distanceMeters) > Math.max(30, effRadius * 2)
      ) {
        gpsSmootherRef.current.reset();
      }

      const smoothed = gpsSmootherRef.current.addSample({
        latitude: lat,
        longitude: lng,
        accuracy: acc,
        timestampMs: Date.now(),
      });
      const sLat = smoothed.latitude;
      const sLng = smoothed.longitude;
      const sAcc = smoothed.accuracy;

      gpsDisabledSinceRef.current = null;
      setGpsLostAlert(null);
      setGpsError("");
      lastValidGpsAtRef.current = Date.now();
      if (lastGpsAlertAtRef.current.kind === "GPS_OFF" || lastGpsAlertAtRef.current.kind.startsWith("ERR_")) {
        lastGpsAlertAtRef.current = { kind: "OK", atMs: Date.now() };
      }

      const dist =
        shop.latitude !== null && shop.longitude !== null
          ? Math.round(haversineDistanceMeters(sLat, sLng, shop.latitude, shop.longitude))
          : null;
      setGpsStatus({ lat: sLat, lng: sLng, accuracy: sAcc, distanceMeters: dist, updatedAt: Date.now() });

      if (!autoWatchEnabled || !shop.autoGeofenceEnabled || dist === null || geoActionLock) {
        return;
      }

      const geoEval = evaluateShopGeofence(dist, sAcc, effRadius);
      const curSession = activeSessionRef.current;

      if (!curSession && shop.isOpen && !manualCheckoutPaused && geoEval.insideForCheckIn) {
        exitTrackerRef.current.recordInside();
        geoActionLock = true;
        try {
          await employeeAutoAttendanceApi(token, {
            action: "AUTO_CHECKIN",
            latitude: sLat,
            longitude: sLng,
            accuracy: sAcc,
            passive: true,
            allowAfterManualOut: allowAfterManualOutNow,
          });
          const msg =
            lang === "bn"
              ? `দোকানের সীমানায় প্রবেশ (${dist}m) — অটো Check-In সম্পন্ন!`
              : `Entered shop geofence (${dist}m) — Auto Checked In!`;
          onToast(msg);
          void triggerSystemNotification({
            title: lang === "bn" ? "দোকানে প্রবেশ — অটো Check-In" : "Entered Shop Geofence",
            body: msg,
            type: "GPS_ARRIVAL",
            severity: "success",
            force: true,
          });
          await onRefresh();
          void syncToCloudNow().catch(() => undefined);
        } catch {
          // ignore transient throttle/duplicate/manual-out pause
        } finally {
          geoActionLock = false;
        }
      } else if (curSession && geoEval.outsideForCheckOut) {
        const isClearlyFar = dist > geoEval.checkOutThresholdMeters + Math.max(25, sAcc);
        const exitCheck = exitTrackerRef.current.recordOutside(Date.now(), isClearlyFar);
        if (!exitCheck.confirmed) {
          return;
        }
        exitTrackerRef.current.reset();
        geoActionLock = true;
        try {
          await employeeAutoAttendanceApi(token, {
            action: "AUTO_CHECKOUT",
            latitude: sLat,
            longitude: sLng,
            accuracy: sAcc,
          });
          gpsSmootherRef.current.reset();
          const msg =
            lang === "bn"
              ? `দোকান থেকে প্রস্থান (${dist}m) — অটো Check-Out সম্পন্ন!`
              : `Left shop geofence (${dist}m) — Auto Checked Out!`;
          onToast(msg);
          void triggerSystemNotification({
            title: lang === "bn" ? "দোকান থেকে প্রস্থান — অটো Check-Out" : "Left Shop Geofence",
            body: msg,
            type: "GPS_DEPARTURE",
            severity: "warning",
            force: true,
          });
          await onRefresh();
          void syncToCloudNow().catch(() => undefined);
        } catch {
          // ignore
        } finally {
          geoActionLock = false;
        }
      } else if (curSession && !geoEval.outsideForCheckOut) {
        exitTrackerRef.current.recordInside();
      }
    };

    const handleGeoError = (geoErr: GeolocationPositionError) => {
      // Only treat PERMISSION_DENIED (1) or actual hardware GPS OFF as GPS_DISABLED.
      const hwDisabled = isNativeLocationEnabled() === false;
      if (geoErr.code === 1 || hwDisabled) {
        if (activeSessionRef.current && !gpsDisabledSinceRef.current) {
          gpsDisabledSinceRef.current = Date.now();
        }
        const msg =
          geoErr.code === 1
            ? lang === "bn"
              ? "লোকেশন পারমিশন বন্ধ বা ব্লক করা হয়েছে! অটো হাজিরা কাজ করবে না।"
              : "Location permission was denied or revoked! Auto-attendance paused."
            : lang === "bn"
              ? "ফোনের লোকেশন (GPS) বন্ধ আছে! দয়া করে লোকেশন চালু করুন।"
              : "Phone Location (GPS) is OFF! Please enable Location.";
        setGpsError(msg);
        const now = Date.now();
        if (lastGpsAlertAtRef.current.kind !== "GPS_OFF" || now - lastGpsAlertAtRef.current.atMs > 60_000) {
          lastGpsAlertAtRef.current = { kind: "GPS_OFF", atMs: now };
          void triggerSystemNotification({
            title:
              lang === "bn"
                ? "📍 লোকেশন (GPS) সতর্কতা!"
                : "📍 Location (GPS) Alert!",
            body: msg,
            type: "SYSTEM",
            severity: "urgent",
            tag: "stm-location-alert",
            requireInteraction: true,
            force: true,
          });
        }
      } else if (geoErr.code === 2) {
        setGpsError(
          lang === "bn"
            ? "ঘরের ভেতরে GPS সিগন্যাল সাময়িকভাবে দুর্বল — পুনরায় সংযোগ হচ্ছে..."
            : "Weak indoor GPS signal — reacquiring..."
        );
      }
    };

    const watchId = navigator.geolocation.watchPosition(handlePosition, handleGeoError, {
      enableHighAccuracy: true,
      maximumAge: 5000,
    });

    // Polling fallback every 15s because Android WebView watchPosition can silently stall
    const pollTimer = window.setInterval(() => {
      if (document.visibilityState !== "visible") return;
      navigator.geolocation.getCurrentPosition(handlePosition, handleGeoError, {
        enableHighAccuracy: true,
        timeout: 10000,
        maximumAge: 4000,
      });
    }, 15_000);

    return () => {
      navigator.geolocation.clearWatch(watchId);
      window.clearInterval(pollTimer);
    };
  }, [
    autoWatchEnabled,
    shop.isOpen,
    manualCheckoutPaused,
    allowAfterManualOutNow,
    shop.autoGeofenceEnabled,
    shop.latitude,
    shop.longitude,
    shop.geofenceRadius,
    activeSession?.id,
    token,
    lang,
    onRefresh,
    onToast,
    syncToCloudNow,
    triggerAntiCheatAutoCheckout,
  ]);

  // Continuous Anti-Cheat Guard Loop (Every 3s while on active shift):
  // 1) Hardware GPS disabled / permission revoked -> freeze timer + 45s grace -> auto check-out at lastValidGpsAt
  // 2) Mock GPS app -> immediate auto check-out
  // 3) Device backward clock tamper -> immediate auto check-out
  useEffect(() => {
    if (!activeSession) return;
    let lastServerCheck = 0;

    const runGuard = async () => {
      const cur = activeSessionRef.current;
      if (!cur) return;

      if (isNativeLocationMocked()) {
        setGpsLostAlert({
          kind: "MOCK_GPS",
          message:
            lang === "bn"
              ? "ফেক/মক GPS শনাক্ত হয়েছে! শিফট বন্ধ হচ্ছে ও মালিককে জানানো হচ্ছে।"
              : "Fake/Mock GPS detected! Auto-closing shift and alerting Owner.",
          remainingSec: 0,
        });
        void triggerAntiCheatAutoCheckout(
          "MOCK_GPS",
          lang === "bn"
            ? "ফেক/মক GPS ব্যবহার শনাক্ত হওয়ায় শিফট অটো চেক-আউট হয়েছে।"
            : "Mock GPS detected — shift auto checked out."
        );
        return;
      }

      const clockRes =
        Date.now() - lastServerCheck > 60_000
          ? await verifyServerClockSkew(cur.checkInMs).finally(() => {
              lastServerCheck = Date.now();
            })
          : checkClockIntegrity(cur.checkInMs);
      if (clockRes.tampered) {
        setGpsLostAlert({
          kind: "TIME_TAMPER",
          message:
            clockRes.reason ||
            (lang === "bn" ? "ফোনের ঘড়ি পরিবর্তন শনাক্ত হয়েছে!" : "Clock tamper detected!"),
          remainingSec: 0,
        });
        void triggerAntiCheatAutoCheckout(
          "TIME_TAMPER",
          clockRes.reason ||
            (lang === "bn"
              ? "ফোনের ঘড়ি পরিবর্তনের চেষ্টা করায় শিফট অটো চেক-আউট হয়েছে।"
              : "System clock tampering detected — shift auto checked out.")
        );
        return;
      }

      let gpsDisabled = isNativeLocationEnabled() === false;
      if (!gpsDisabled && "permissions" in navigator && typeof navigator.permissions.query === "function") {
        try {
          const p = await navigator.permissions.query({ name: "geolocation" as PermissionName });
          if (p.state === "denied") gpsDisabled = true;
        } catch {
          // ignore
        }
      }

      if (gpsDisabled) {
        if (!gpsDisabledSinceRef.current) {
          gpsDisabledSinceRef.current = Date.now();
        }
        const elapsedSec = Math.floor((Date.now() - gpsDisabledSinceRef.current) / 1000);
        const remainingSec = Math.max(0, 45 - elapsedSec);
        const alertText =
          lang === "bn"
            ? `লোকেশন (GPS) বন্ধ আছে! টাইমার স্থগিত — ${remainingSec} সেকেন্ডের মধ্যে চালু না করলে অটো চেক-আউট হয়ে যাবে।`
            : `Location (GPS) is OFF! Timer paused — enable within ${remainingSec}s or shift will auto check-out.`;
        setGpsLostAlert({
          kind: "GPS_DISABLED",
          message: alertText,
          remainingSec,
        });
        const now = Date.now();
        if (lastGpsAlertAtRef.current.kind !== "GPS_OFF" || now - lastGpsAlertAtRef.current.atMs > 30_000) {
          lastGpsAlertAtRef.current = { kind: "GPS_OFF", atMs: now };
          void triggerSystemNotification({
            title:
              lang === "bn"
                ? "📍 লোকেশন (GPS) বন্ধ — ডিউটি স্থগিত!"
                : "📍 Location (GPS) OFF — Duty Paused!",
            body: alertText,
            type: "SYSTEM",
            severity: "urgent",
            tag: "stm-location-alert",
            requireInteraction: true,
            force: true,
          });
        }
        if (remainingSec <= 0) {
          void triggerAntiCheatAutoCheckout(
            "GPS_DISABLED",
            lang === "bn"
              ? "লোকেশন (GPS) বন্ধ রাখায় শেষ যাচাইকৃত সময়ে অটো চেক-আউট করা হয়েছে এবং মালিককে জানানো হয়েছে।"
              : "Location (GPS) was turned off — auto checked out at last verified time and Owner alerted."
          );
        }
      } else {
        // Hardware GPS is enabled & permission not denied — clear any lingering alert immediately
        if (gpsDisabledSinceRef.current !== null) {
          gpsDisabledSinceRef.current = null;
          lastGpsAlertAtRef.current = { kind: "OK", atMs: Date.now() };
          void triggerSystemNotification({
            title:
              lang === "bn"
                ? "📍 লোকেশন (GPS) আবার চালু হয়েছে"
                : "📍 Location (GPS) Restored",
            body:
              lang === "bn"
                ? "শিফট ট্র্যাকিং ও জিওফেন্স সুরক্ষা আবার স্বাভাবিক হয়েছে।"
                : "Shift tracking and geofence protection are active again.",
            type: "SYSTEM",
            severity: "success",
            tag: "stm-location-restored",
            force: true,
          });
        }
        setGpsLostAlert((prev) => (prev?.kind === "GPS_DISABLED" ? null : prev));
      }
    };

    void runGuard();
    const timer = window.setInterval(() => void runGuard(), 3000);
    return () => window.clearInterval(timer);
  }, [activeSession?.id, lang, triggerAntiCheatAutoCheckout]);

  // Helper: compute strict 3h face verification baseline for a session (NEVER falls back to Date.now())
  const getFaceBaselineMs = useCallback(
    (session: { checkInMs: number; lastFaceVerifiedMs?: number }) => {
      const now = Date.now();
      const stored = lastActivityAtRef.current;
      const validStored =
        Number.isFinite(stored) && stored >= session.checkInMs && stored <= now ? stored : 0;
      const serverFace =
        typeof session.lastFaceVerifiedMs === "number" &&
        session.lastFaceVerifiedMs >= session.checkInMs &&
        session.lastFaceVerifiedMs <= now
          ? session.lastFaceVerifiedMs
          : 0;
      return Math.max(session.checkInMs, serverFace, validStored);
    },
    []
  );

  // 3-Hour Continuous Shift-ON Verification Tracker (persisted across reload/sleep; NEVER reset by GPS/clicks)
  useEffect(() => {
    if (!activeSession) {
      presenceChallengeRef.current = null;
      setPresenceChallenge(null);
      presenceCheckoutLockRef.current = false;
      try {
        localStorage.removeItem(faceChallengeStorageKey);
      } catch {
        // ignore
      }
      return;
    }

    presenceCheckoutLockRef.current = false;
    const baseline = getFaceBaselineMs(activeSession);
    if (lastActivityAtRef.current !== baseline) {
      lastActivityAtRef.current = baseline;
      setLastActivityAtMs(baseline);
      try {
        localStorage.setItem(lastActivityStorageKey, String(baseline));
      } catch {
        // ignore
      }
    }

    // Restore persisted active challenge for this exact session so reopening the app can't reset grace timer
    try {
      const raw = localStorage.getItem(faceChallengeStorageKey);
      if (raw) {
        const parsed = JSON.parse(raw) as { sessionId?: string; triggeredAtMs?: number };
        if (
          parsed &&
          parsed.sessionId === activeSession.id &&
          typeof parsed.triggeredAtMs === "number" &&
          parsed.triggeredAtMs >= activeSession.checkInMs
        ) {
          const remaining = Math.max(
            0,
            PRESENCE_GRACE_SEC - Math.floor((Date.now() - parsed.triggeredAtMs) / 1000)
          );
          const restored = {
            sessionId: activeSession.id,
            triggeredAtMs: parsed.triggeredAtMs,
            remainingSec: remaining,
          };
          presenceChallengeRef.current = restored;
          setPresenceChallenge(restored);
        } else {
          localStorage.removeItem(faceChallengeStorageKey);
        }
      }
    } catch {
      // ignore
    }
  }, [
    activeSession?.id,
    activeSession?.checkInMs,
    activeSession?.lastFaceVerifiedMs,
    lastActivityStorageKey,
    faceChallengeStorageKey,
    getFaceBaselineMs,
  ]);

  const checkContinuousShiftNow = useCallback(() => {
    const cur = activeSessionRef.current;
    if (!cur) return;

    const now = Date.now();
    const baseline = getFaceBaselineMs(cur);
    const totalLimitMs = INACTIVITY_LIMIT_MS + PRESENCE_GRACE_SEC * 1000;
    const elapsedMs = now - baseline;

    const fireAutoCheckout = () => {
      if (presenceCheckoutLockRef.current) return;
      presenceCheckoutLockRef.current = true;
      const freezeCap = Math.max(cur.checkInMs + 1000, Math.min(now, baseline + INACTIVITY_LIMIT_MS));
      try {
        localStorage.removeItem(faceChallengeStorageKey);
      } catch {
        // ignore
      }
      void employeeAutoAttendanceApi(token, {
        action: "AUTO_CHECKOUT",
        reason: "INACTIVITY_TIMEOUT",
        latitude: 0,
        longitude: 0,
        accuracy: 0,
        eventTimestampMs: freezeCap,
      })
        .then(async () => {
          presenceChallengeRef.current = null;
          setPresenceChallenge(null);
          const doneMsg =
            lang === "bn"
              ? "৩ ঘণ্টা পর লাইভ ফেস যাচাই না করায় আপনার ডিউটি টাইম স্বয়ংক্রিয়ভাবে বন্ধ করা হয়েছে।"
              : "Your duty timer was automatically stopped after 3 hours without live face verification.";
          onToast(doneMsg);
          void triggerSystemNotification({
            title:
              lang === "bn"
                ? `⛔ ডিউটি অটো বন্ধ হয়েছে — ${shop.name}`
                : `⛔ Duty Auto-Stopped — ${shop.name}`,
            body: doneMsg,
            type: "SYSTEM",
            severity: "urgent",
            tag: "stm-3h-autostop",
            requireInteraction: true,
            force: true,
          });
          await onRefresh();
          void syncToCloudNow().catch(() => undefined);
        })
        .catch(() => {
          presenceCheckoutLockRef.current = false;
        });
    };

    // Case 1: Already past 3h + 5m grace (even if app slept or reopened at 4+ hours) -> STOP IMMEDIATELY!
    if (elapsedMs >= totalLimitMs) {
      fireAutoCheckout();
      return;
    }

    // Case 2: Reached 3h continuous ON -> freeze timer, persist challenge, alert + vibrate + repeat every 60s
    if (elapsedMs >= INACTIVITY_LIMIT_MS) {
      const existing = presenceChallengeRef.current;
      const triggeredAtMs =
        existing && existing.sessionId === cur.id
          ? existing.triggeredAtMs
          : Math.min(now, baseline + INACTIVITY_LIMIT_MS);
      const remaining = Math.max(
        0,
        PRESENCE_GRACE_SEC - Math.floor((now - triggeredAtMs) / 1000)
      );

      if (remaining <= 0) {
        fireAutoCheckout();
        return;
      }

      const nextChallenge = { sessionId: cur.id, triggeredAtMs, remainingSec: remaining };
      if (!existing || existing.sessionId !== cur.id) {
        try {
          localStorage.setItem(
            faceChallengeStorageKey,
            JSON.stringify({ sessionId: cur.id, triggeredAtMs })
          );
        } catch {
          // ignore
        }
      }
      if (
        !existing ||
        existing.sessionId !== cur.id ||
        existing.remainingSec !== remaining
      ) {
        presenceChallengeRef.current = nextChallenge;
        setPresenceChallenge(nextChallenge);
      }

      // Send urgent top-bar OS alert + strong vibration immediately and remind every 60s
      if (!existing || existing.sessionId !== cur.id || now - lastFaceRemindAtRef.current >= 60_000) {
        lastFaceRemindAtRef.current = now;
        const minsLeft = Math.floor(remaining / 60);
        const secsLeft = String(remaining % 60).padStart(2, "0");
        void triggerSystemNotification({
          title:
            lang === "bn"
              ? `📸 ফেস যাচাই করুন (৩ ঘণ্টা পূর্ণ) — ${minsLeft}:${secsLeft} বাকি`
              : `📸 Verify Face Now (3h Reached) — ${minsLeft}:${secsLeft} left`,
          body:
            lang === "bn"
              ? "একটানা ৩ ঘণ্টা ডিউটি টাইম চালু রয়েছে। সময় শেষ হওয়ার আগে লাইভ ফেস যাচাই না করলে টাইমার অটো বন্ধ হয়ে যাবে!"
              : "Shift has been ON for 3 continuous hours. Verify live face before time runs out or duty auto-stops!",
          type: "SYSTEM",
          severity: "urgent",
          tag: "stm-3h-face-check",
          requireInteraction: true,
          force: true,
        });
        triggerVoiceAlert(
          "urgent",
          lang === "bn"
            ? "সতর্কতা! তিন ঘণ্টা পূর্ণ হয়েছে। দয়া করে এখনই ফেস ভেরিফিকেশন সম্পন্ন করুন!"
            : "Alert! Three hours reached. Please verify your face now!",
          lang
        );
      }
    }
  }, [
    INACTIVITY_LIMIT_MS,
    PRESENCE_GRACE_SEC,
    faceChallengeStorageKey,
    getFaceBaselineMs,
    token,
    lang,
    shop.name,
    onToast,
    onRefresh,
    syncToCloudNow,
  ]);

  useEffect(() => {
    if (!activeSession?.id) return;
    // Run immediately on shift start / reopen, then tick cleanly every 1s (NO state dependency loop!)
    checkContinuousShiftNow();
    const timer = window.setInterval(checkContinuousShiftNow, 1000);
    const onVis = () => {
      if (document.visibilityState === "visible") {
        checkContinuousShiftNow();
      }
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [activeSession?.id, checkContinuousShiftNow]);

  // Native Foreground Service sync + 90s verified GPS heartbeat + minimize/resume protection
  const drainNativeEvents = useCallback(async () => {
    const events = consumeNativeBackgroundEvents();
    if (events.length === 0) return;
    let didCheckIn = false;
    let didCheckOut = false;
    for (const ev of events) {
      // Ignore stale queued AUTO_CHECKOUT events that predate the current active shift
      if (
        ev.action === "AUTO_CHECKOUT" &&
        activeSessionRef.current &&
        typeof ev.timestampMs === "number" &&
        ev.timestampMs < activeSessionRef.current.checkInMs
      ) {
        continue;
      }
      try {
        const mappedReason =
          ev.reason === "GPS_DISABLED_CHECKOUT"
            ? ("GPS_DISABLED" as const)
            : ev.reason === "MOCK_GPS"
              ? ("MOCK_GPS" as const)
              : undefined;
        await employeeAutoAttendanceApi(token, {
          action: ev.action,
          reason: mappedReason,
          latitude: ev.latitude,
          longitude: ev.longitude,
          accuracy: ev.accuracy,
          passive: ev.action === "AUTO_CHECKIN",
          allowAfterManualOut: ev.action === "AUTO_CHECKIN" ? allowAfterManualOutNow : undefined,
          eventTimestampMs: ev.timestampMs,
        });
        if (ev.action === "AUTO_CHECKIN") didCheckIn = true;
        if (ev.action === "AUTO_CHECKOUT") didCheckOut = true;
      } catch {
        // ignore if paused by manual checkout, shop closed, or out of state
      }
    }
    if (didCheckIn || didCheckOut) {
      await onRefresh();
      void syncToCloudNow().catch(() => undefined);
      if (didCheckIn && didCheckOut) {
        onToast(
          lang === "bn"
            ? "ব্যাকগ্রাউন্ড GPS Check-In ও Check-Out সিঙ্ক হয়েছে!"
            : "Background GPS Check-In & Check-Out synced!"
        );
      } else if (didCheckIn) {
        onToast(
          lang === "bn"
            ? "ব্যাকগ্রাউন্ড GPS প্রবেশ শনাক্ত হয়েছে — অটো Check-In সম্পন্ন!"
            : "Background GPS arrival synced — Auto Checked In!"
        );
      } else {
        onToast(
          lang === "bn"
            ? "ব্যাকগ্রাউন্ড GPS প্রস্থান/সুরক্ষা ইভেন্ট সিঙ্ক হয়েছে — অটো Check-Out সম্পন্ন!"
            : "Background GPS exit synced — Auto Checked Out!"
        );
      }
    }
  }, [token, allowAfterManualOutNow, onRefresh, syncToCloudNow, onToast, lang]);

  useEffect(() => {
    void drainNativeEvents();
  }, [drainNativeEvents]);

  useEffect(() => {
    syncDutyForegroundService({
      active: Boolean(activeSession && shop.isOpen),
      standbyWatch: standbyWatchEnabled,
      shopName: shop.name,
      employeeName: currentUser.name,
      checkInMs: activeSession?.checkInMs,
      shopLat: shop.latitude,
      shopLng: shop.longitude,
      radiusMeters: shop.geofenceRadius,
      statusText: activeSession
        ? lang === "bn"
          ? `${currentUser.name} · ডিউটি চলছে (${formatTimeDhaka(activeSession.checkInMs, lang, nf)} থেকে)`
          : `${currentUser.name} · On duty since ${formatTimeDhaka(activeSession.checkInMs, lang, nf)}`
        : undefined,
    });
  }, [
    activeSession?.id,
    activeSession?.checkInMs,
    standbyWatchEnabled,
    shop.isOpen,
    shop.name,
    shop.latitude,
    shop.longitude,
    shop.geofenceRadius,
    currentUser.name,
    lang,
    nf,
  ]);

  const sendVerifiedHeartbeat = useCallback(async () => {
    if (!activeSessionRef.current) return;
    if (isNativeLocationMocked()) {
      void recordEmployeeHeartbeatApi(token, { isMocked: true, clientTimestampMs: Date.now() }).catch(() => undefined);
      return;
    }
    if (isNativeLocationEnabled() === false) {
      return;
    }

    const sendWithCoords = async (lat: number, lng: number, acc: number) => {
      const check = validateGpsSample(lat, lng, acc, Date.now());
      if (!check.valid) {
        if (check.reason === "MOCK_GPS") {
          void recordEmployeeHeartbeatApi(token, { isMocked: true, clientTimestampMs: Date.now() }).catch(() => undefined);
        }
        return;
      }
      lastValidGpsAtRef.current = Date.now();
      const dist =
        shop.latitude !== null && shop.longitude !== null
          ? Math.round(haversineDistanceMeters(lat, lng, shop.latitude, shop.longitude))
          : gpsStatusRef.current?.distanceMeters ?? undefined;
      try {
        const res = await recordEmployeeHeartbeatApi(token, {
          latitude: lat,
          longitude: lng,
          accuracy: acc,
          distanceMeters: dist,
          isMocked: false,
          clientTimestampMs: Date.now(),
        });
        if (res.ok || res.autoCheckedOut) {
          await onRefresh();
        }
      } catch {
        // ignore transient network failure
      }
    };

    const cached = gpsStatusRef.current;
    if (cached && Date.now() - cached.updatedAt < 45_000) {
      await sendWithCoords(cached.lat, cached.lng, cached.accuracy);
      return;
    }

    if (navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          void sendWithCoords(pos.coords.latitude, pos.coords.longitude, Math.round(pos.coords.accuracy));
        },
        () => {
          // Do NOT extend heartbeat without valid GPS
        },
        { enableHighAccuracy: true, timeout: 8000, maximumAge: 15000 }
      );
    }
  }, [token, shop.latitude, shop.longitude, onRefresh]);

  useEffect(() => {
    if (!activeSession) return;
    const heartbeatTimer = window.setInterval(() => {
      void sendVerifiedHeartbeat();
    }, 90_000);
    return () => window.clearInterval(heartbeatTimer);
  }, [activeSession?.id, sendVerifiedHeartbeat]);

  useEffect(() => {
    const onVisibility = () => {
      setNativeBgStatus(getNativeBackgroundStatus());
      const curSession = activeSessionRef.current;
      if (document.visibilityState === "hidden") {
        if (curSession && !getNativeBackgroundStatus().hasService) {
          void triggerSystemNotification({
            title:
              lang === "bn"
                ? `🟢 ডিউটি চলছে — ${shop.name}`
                : `🟢 Duty Active — ${shop.name}`,
            body:
              lang === "bn"
                ? `শুরু: ${formatTimeDhaka(curSession.checkInMs, lang, nf)}। সঠিক হাজিরার জন্য অ্যাপ মিনিমাইজ রাখুন।`
                : `Started ${formatTimeDhaka(curSession.checkInMs, lang, nf)}. Keep app minimized for GPS tracking.`,
            type: "SYSTEM",
            tag: "stm-duty-status",
            severity: "info",
            force: true,
          });
        }
        return;
      }

      // Returned to foreground: drain native background events, pulse verified GPS heartbeat
      void drainNativeEvents();
      if (curSession) {
        void sendVerifiedHeartbeat();
      }
      if (
        autoWatchEnabled &&
        shop.autoGeofenceEnabled &&
        shop.latitude !== null &&
        shop.longitude !== null &&
        (curSession || standbyWatchEnabled)
      ) {
        void runGpsCheck();
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [
    shop.name,
    shop.autoGeofenceEnabled,
    shop.latitude,
    shop.longitude,
    autoWatchEnabled,
    standbyWatchEnabled,
    lang,
    nf,
    drainNativeEvents,
    sendVerifiedHeartbeat,
    runGpsCheck,
  ]);

  const handleClockToggle = async () => {
    setBusy(true);
    try {
      let gpsPayload:
        | {
            latitude?: number;
            longitude?: number;
            accuracy?: number;
            isMocked?: boolean;
            clientTimestampMs?: number;
          }
        | undefined = { clientTimestampMs: Date.now(), isMocked: isNativeLocationMocked() };

      if (!activeSession && shop.latitude !== null && shop.longitude !== null) {
        if (isNativeLocationMocked()) {
          throw new Error(
            lang === "bn"
              ? "ফেক/মক GPS বন্ধ না করলে Check-In করা যাবে না!"
              : "Disable Fake/Mock GPS before Checking In."
          );
        }
        const cached = gpsStatusRef.current;
        if (cached && Date.now() - cached.updatedAt < 20_000) {
          gpsPayload = {
            latitude: cached.lat,
            longitude: cached.lng,
            accuracy: cached.accuracy,
            isMocked: false,
            clientTimestampMs: Date.now(),
          };
        } else if (navigator.geolocation) {
          const pos = await new Promise<GeolocationPosition>((resolve, reject) => {
            navigator.geolocation.getCurrentPosition(resolve, reject, {
              enableHighAccuracy: true,
              timeout: 15000,
              maximumAge: 8000,
            });
          }).catch(() => null);
          if (!pos) {
            throw new Error(
              lang === "bn"
                ? "Check-In করার আগে ফোনের GPS লোকেশন যাচাই করা আবশ্যক। লোকেশন চালু করে আবার চেষ্টা করুন।"
                : "Active GPS verification is required before Check-In."
            );
          }
          const validCheck = validateGpsSample(
            pos.coords.latitude,
            pos.coords.longitude,
            pos.coords.accuracy,
            pos.timestamp || Date.now(),
            pos.coords.speed
          );
          if (!validCheck.valid) {
            throw new Error(validCheck.message || "Invalid GPS sample.");
          }
          gpsPayload = {
            latitude: pos.coords.latitude,
            longitude: pos.coords.longitude,
            accuracy: Math.round(pos.coords.accuracy),
            isMocked: false,
            clientTimestampMs: Date.now(),
          };
          lastValidGpsAtRef.current = Date.now();
        }
      }

      const res = await employeeClockToggleApi(token, gpsPayload);
      if (res.isCheckedIn) {
        const ts = Date.now();
        lastValidGpsAtRef.current = ts;
        lastActivityAtRef.current = ts;
        setLastActivityAtMs(ts);
        notifyNativeFaceVerified(ts);
        presenceChallengeRef.current = null;
        setPresenceChallenge(null);
        lastFaceRemindAtRef.current = 0;
        exitTrackerRef.current.reset();
        try {
          localStorage.removeItem(manualOutStorageKey);
          localStorage.removeItem(faceChallengeStorageKey);
          localStorage.setItem(manualOutResumeKey, String(ts));
          localStorage.setItem(lastActivityStorageKey, String(ts));
        } catch {
          // ignore
        }
        setLocalManualOutDate("");
        setManualOutResumedAtMs(ts);
      } else {
        const dStr = getDhakaDateParts(Date.now()).dateStr;
        presenceChallengeRef.current = null;
        setPresenceChallenge(null);
        gpsSmootherRef.current.reset();
        exitTrackerRef.current.reset();
        try {
          localStorage.setItem(manualOutStorageKey, dStr);
          localStorage.removeItem(manualOutResumeKey);
          localStorage.removeItem(faceChallengeStorageKey);
        } catch {
          // ignore
        }
        setLocalManualOutDate(dStr);
      }
      if (res.isCheckedIn) {
        triggerBurst();
      }
      const msg = res.isCheckedIn
        ? lang === "bn"
          ? "Check In সম্পন্ন হয়েছে!"
          : "Checked In!"
        : lang === "bn"
          ? "ম্যানুয়াল Check Out সম্পন্ন — অটো Check-In সাময়িকভাবে বন্ধ রাখা হয়েছে।"
          : "Checked Out manually — Auto Check-In paused for outside work.";
      onToast(msg);
      void triggerSystemNotification({
        title: res.isCheckedIn
          ? lang === "bn"
            ? `${shop.name} — Check In`
            : `${shop.name} — Checked In`
          : lang === "bn"
            ? `${shop.name} — Check Out`
            : `${shop.name} — Checked Out`,
        body: msg,
        type: res.isCheckedIn ? "GPS_ARRIVAL" : "GPS_DEPARTURE",
        severity: res.isCheckedIn ? "success" : "info",
        force: true,
      });
      triggerVoiceAlert(
        res.isCheckedIn ? "checkin" : "checkout",
        res.isCheckedIn
          ? lang === "bn"
            ? "ডিউটি শুরু হয়েছে। শুভ কাজ!"
            : "Shift started. Checked in."
          : lang === "bn"
            ? "ডিউটি শেষ হয়েছে। চেক আউট সম্পন্ন।"
            : "Shift ended. Checked out.",
        lang
      );
      await onRefresh();
      void syncToCloudNow().catch(() => undefined);
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Action restricted");
    } finally {
      setBusy(false);
    }
  };

  const handleRequestClosePermission = async () => {
    setBusy(true);
    try {
      await submitEmployeeRequestApi(token, {
        type: "CLOSE_SHOP",
        title: lang === "bn" ? "দোকান বন্ধ করার অনুমতি" : "Request Permission to Close Shop",
        reason:
          lang === "bn"
            ? `${currentUser.name} আজকের শিফট শেষে দোকান বন্ধ করার জন্য মালিকের অনুমতি চাইছেন।`
            : `${currentUser.name} requests Owner approval to close the shop for today.`,
      });
      setEmpTab("REQUESTS");
      onToast(
        lang === "bn"
          ? firebaseUser
            ? "মালিকের কাছে দোকান বন্ধের অনুমতির আবেদন পাঠানো হয়েছে।"
            : "আবেদন সেভ হয়েছে — মালিকের ফোনে পাঠাতে 'লাইভ সিঙ্ক' চালু করুন!"
          : firebaseUser
            ? "Shop closing permission request sent to Owner."
            : "Saved locally — enable Live Sync to deliver to Owner's phone!"
      );
      await onRefresh();
      void syncToCloudNow().catch(() => undefined);
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Failed to submit request");
    } finally {
      setBusy(false);
    }
  };

  const handleCloseShopNow = async () => {
    setBusy(true);
    try {
      await closeShopByEmployeeApi(
        token,
        `Closed by ${currentUser.name} (${currentUser.position}) with Owner permission.`
      );
      setConfirmCloseShop(false);
      onToast(lang === "bn" ? "দোকান সফলভাবে বন্ধ (CLOSED) করা হয়েছে।" : "Shop closed for today!");
      await onRefresh();
      void syncToCloudNow().catch(() => undefined);
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Permission required");
    } finally {
      setBusy(false);
    }
  };

  const handleOpenShopNow = async () => {
    setBusy(true);
    try {
      await openShopByEmployeeApi(
        token,
        `Opened by ${currentUser.name} (${currentUser.position}) with Owner permission.`
      );
      setConfirmOpenShop(false);
      playAlertTone("success");
      triggerBurst();
      onToast(lang === "bn" ? "দোকান সফলভাবে খোলা (OPEN) হয়েছে!" : "Shop opened successfully!");
      await onRefresh();
      void syncToCloudNow().catch(() => undefined);
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Permission required");
    } finally {
      setBusy(false);
    }
  };

  const handleStartBreak = async (breakType: "LUNCH" | "PRAYER") => {
    if (!activeSession) return;
    setBusy(true);
    try {
      await employeeBreakApi(token, { action: "START", breakType });
      playAlertTone("info");
      vibrateDevice([140]);
      onToast(
        breakType === "PRAYER"
          ? lang === "bn"
            ? "নামাজের বিরতি শুরু (১৫ মিনিট) — কাজের টাইম পজ আছে।"
            : "15-min Prayer Break started — work timer paused."
          : lang === "bn"
            ? "লাঞ্চ ব্রেক শুরু (১৫ মিনিট) — কাজের টাইম পজ আছে।"
            : "15-min Lunch Break started — work timer paused."
      );
      await onRefresh();
      void syncToCloudNow().catch(() => undefined);
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Failed to start break");
    } finally {
      setBusy(false);
    }
  };

  const handleEndBreak = async () => {
    if (!activeSession) return;
    setBusy(true);
    try {
      await employeeBreakApi(token, { action: "END" });
      playAlertTone("success");
      onToast(
        lang === "bn"
          ? "বিরতি শেষ — আবার কাজের টাইমার চালু হয়েছে!"
          : "Break ended — work timer resumed!"
      );
      await onRefresh();
      void syncToCloudNow().catch(() => undefined);
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Failed to resume shift");
    } finally {
      setBusy(false);
    }
  };

  const breakAutoEndTriggeredRef = useRef<number | null>(null);
  useEffect(() => {
    if (!activeSession?.activeBreakStartMs) {
      breakAutoEndTriggeredRef.current = null;
      return;
    }
    if (breakRemainingMs > 0) return;
    if (breakAutoEndTriggeredRef.current === activeSession.activeBreakStartMs) return;
    breakAutoEndTriggeredRef.current = activeSession.activeBreakStartMs;

    void (async () => {
      try {
        await employeeBreakApi(token, { action: "END" });
        playAlertTone("warning");
        vibrateDevice([220, 120, 220]);
        const msg =
          lang === "bn"
            ? "১৫ মিনিটের বিরতি শেষ! আপনার কাজের টাইমার আবার চালু হয়েছে।"
            : "15-minute break completed! Your work timer has resumed.";
        onToast(msg);
        void triggerSystemNotification({
          title: lang === "bn" ? "১৫ মি. বিরতি শেষ" : "15-Min Break Complete",
          body: msg,
          type: "SYSTEM",
          tag: "stm-break-ended",
          severity: "info",
          force: true,
        });
        await onRefresh();
        void syncToCloudNow().catch(() => undefined);
      } catch {
        // fallback auto-complete handled by backend/local engine
      }
    })();
  }, [activeSession?.activeBreakStartMs, breakRemainingMs, token, lang, onToast, onRefresh, syncToCloudNow]);

  const handleRaiseRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reqTitle.trim() || !reqReason.trim()) return;
    setBusy(true);
    try {
      await submitEmployeeRequestApi(token, {
        type: reqType,
        title: reqTitle.trim(),
        reason: reqReason.trim(),
        requestedMinutes: reqMinutes ? Number(reqMinutes) : undefined,
        requestedAmountBdt: reqAmount ? Number(reqAmount) : undefined,
      });
      setReqTitle("");
      setReqReason("");
      setReqAmount("");
      onToast(
        lang === "bn"
          ? firebaseUser
            ? "আপনার আবেদন মালিকের ফোনে পাঠানো হয়েছে।"
            : "আবেদন সেভ হয়েছে — মালিকের ফোনে পাঠাতে উপরে 'লাইভ সিঙ্ক (Google)' চালু করুন!"
          : firebaseUser
            ? "Request sent to Owner's phone!"
            : "Saved locally — enable Live Sync above to send to Owner!"
      );
      await onRefresh();
      void syncToCloudNow().catch(() => undefined);
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-transparent text-[#0F172A] dark:text-slate-100 flex flex-col">
      {/* Compact Sticky Frosted Glass Top Bar */}
      <header className="sticky top-0 z-30 min-h-[calc(3.85rem+var(--stm-safe-top))] pt-[var(--stm-safe-top)] px-3 sm:px-8 stm-glass-header border-b shadow-sm shadow-slate-900/5 flex items-center justify-between gap-2 sm:gap-3 no-print">
        <div className="flex items-center gap-2.5 flex-1 min-w-0">
          <EmployeeAvatar
            name={currentUser.name}
            seed={currentUser.id}
            size="sm"
            status={
              activeSession
                ? presenceChallenge
                  ? "warning"
                  : "live"
                : "offline"
            }
            title={
              activeSession
                ? presenceChallenge
                  ? lang === "bn"
                    ? "ফেস ভেরিফিকেশন বাকি"
                    : "Verification pending"
                  : lang === "bn"
                    ? "ডিউটি চলছে"
                    : "On active shift"
                : lang === "bn"
                  ? "অফলাইন"
                  : "Off shift"
            }
          />
          <div className="min-w-0 flex-1">
            <div className="text-sm font-extrabold tracking-tight truncate">{shop.name}</div>
            <div className="text-[11px] text-slate-500 dark:text-slate-300/90 truncate font-mono-tabular">
              {currentUser.employeeCode} · {currentUser.name}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          <div className="hidden sm:inline-flex">
            <VoiceAlertToggleButton compact lang={lang} onToast={onToast} />
          </div>
          <NotificationBellButton
            unreadCount={unreadCount}
            nf={nf}
            onClick={() => setNotifOpen(true)}
            title={lang === "bn" ? "অ্যালার্ট ও নোটিফিকেশন" : "Alerts & Notifications"}
          />
          {firebaseUser ? (
            <button
              type="button"
              onClick={() => {
                void syncToCloudNow()
                  .then(() =>
                    onToast(lang === "bn" ? "ক্লাউড সিঙ্ক সম্পন্ন হয়েছে।" : "Synced to cloud.")
                  )
                  .catch((err) => {
                    setCloudSyncStatus("ERROR");
                    const m = err instanceof Error ? err.message : "Sync failed";
                    setCloudSyncError(m);
                    onToast(m);
                  });
              }}
              title={cloudSyncError || firebaseUser.email || "Cloud Live Sync"}
              className={`min-h-[38px] px-2.5 sm:px-3 rounded-xl border text-[11px] font-semibold inline-flex items-center gap-1.5 whitespace-nowrap ${
                cloudSyncStatus === "ERROR"
                  ? "border-rose-500/40 bg-rose-500/10 text-rose-500"
                  : "border-emerald-600/40 bg-emerald-600/10 text-emerald-700 dark:text-[#34D399]"
              }`}
            >
              <Cloud className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden sm:inline">
                {cloudSyncStatus === "SYNCING"
                  ? lang === "bn"
                    ? "সিঙ্ক..."
                    : "Syncing..."
                  : cloudSyncStatus === "ERROR"
                    ? lang === "bn"
                      ? "সিঙ্ক ত্রুটি"
                      : "Sync Error"
                    : lang === "bn"
                      ? "লাইভ সিঙ্ক"
                      : "Live Sync"}
              </span>
              <span className="sm:hidden">
                {cloudSyncStatus === "SYNCING"
                  ? "..."
                  : cloudSyncStatus === "ERROR"
                    ? "!"
                    : lang === "bn"
                      ? "সিঙ্ক"
                      : "Sync"}
              </span>
            </button>
          ) : (
            <button
              type="button"
              onClick={handleConnectGoogleSync}
              className="min-h-[38px] px-2.5 sm:px-3 rounded-xl border border-amber-500/50 bg-amber-500/10 text-amber-600 dark:text-amber-400 hover:bg-amber-500/20 text-[11px] font-bold inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Cloud className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden sm:inline">{lang === "bn" ? "লাইভ সিঙ্ক" : "Live Sync"}</span>
              <span className="sm:hidden">{lang === "bn" ? "সিঙ্ক" : "Sync"}</span>
            </button>
          )}
          <motion.button
            type="button"
            whileTap={{ scale: 0.92 }}
            onClick={() => setThemeStudioOpen(true)}
            aria-label={lang === "bn" ? "থিম ও সেটিংস" : "Theme & Preferences"}
            title={lang === "bn" ? "৬টি কালার থিম ও পছন্দসমূহ" : "6 Color Themes & Quick Controls"}
            className="min-h-[38px] min-w-[38px] px-2.5 rounded-xl border border-[var(--stm-hero-border)] bg-[var(--stm-accent-soft)] stm-accent-text flex items-center justify-center gap-1.5 text-xs font-bold"
          >
            <Palette className="w-4 h-4 shrink-0" />
            <span className="hidden md:inline">{lang === "bn" ? "থিম" : "Theme"}</span>
          </motion.button>
          <button
            type="button"
            onClick={() => void onRefresh()}
            aria-label="Refresh"
            className="hidden sm:flex min-h-[38px] min-w-[38px] rounded-xl border border-[#D5DFEC] dark:border-white/15 items-center justify-center hover:bg-slate-100 dark:hover:bg-white/5"
          >
            <RefreshCw className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={onToggleLanguage}
            className="hidden sm:inline-flex min-h-[38px] px-2.5 sm:px-3 rounded-xl border border-[#D5DFEC] dark:border-white/15 text-xs font-semibold items-center"
          >
            {lang === "bn" ? "EN" : "বাং"}
          </button>
          <button
            type="button"
            onClick={onToggleTheme}
            aria-label="Theme"
            className="hidden sm:flex min-h-[38px] min-w-[38px] rounded-xl border border-[#D5DFEC] dark:border-white/15 items-center justify-center"
          >
            {prefs.theme === "dark" ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4 text-slate-700" />}
          </button>
          <button
            type="button"
            onClick={onSignOut}
            aria-label={lang === "bn" ? "সাইন আউট" : "Sign Out"}
            className="min-h-[38px] min-w-[38px] px-2.5 sm:px-3 rounded-xl border border-[#D5DFEC] dark:border-white/15 hover:bg-rose-500/10 hover:text-rose-500 text-xs font-semibold inline-flex items-center justify-center gap-1.5"
          >
            <LogOut className="w-4 h-4 shrink-0" />
            <span className="hidden sm:inline">{lang === "bn" ? "সাইন আউট" : "Sign Out"}</span>
          </button>
        </div>
      </header>

      <main className="flex-1 max-w-6xl w-full mx-auto px-3.5 sm:px-8 py-5 sm:py-6 space-y-5 sm:space-y-6 pb-28 lg:pb-12">
        {/* URGENT ANTI-CHEAT / 3H INACTIVITY FREEZE ALERTS (ONLY WHEN ACTIVE SHIFT IS FROZEN) */}
        {gpsLostAlert && activeSession && (
          <section className="rounded-2xl border-2 border-rose-500 bg-rose-600/15 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-3">
              <ShieldAlert className="w-5 h-5 text-rose-500 shrink-0 mt-0.5" />
              <div className="space-y-0.5 text-xs">
                <div className="font-extrabold text-rose-500">
                  {lang === "bn" ? "শিফট টাইমার স্থগিত (অ্যান্টি-চিট সুরক্ষা)" : "Shift Timer Frozen (Anti-Cheat Guard)"}
                </div>
                <p className="text-slate-800 dark:text-slate-100 font-medium">{gpsLostAlert.message}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void runGpsCheck()}
              className="min-h-[42px] px-4 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold shrink-0"
            >
              {lang === "bn" ? "এখনই GPS যাচাই করুন" : "Verify GPS Now"}
            </button>
          </section>
        )}

        {presenceChallenge && activeSession && (
          <section className="rounded-2xl border-2 border-amber-500 bg-amber-500/15 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-3">
              <Camera className="w-5 h-5 text-amber-500 shrink-0 mt-0.5" />
              <div className="space-y-0.5 text-xs">
                <div className="font-extrabold text-amber-600 dark:text-amber-400">
                  {lang === "bn"
                    ? `৩ ঘণ্টা একটানা শিফট — লাইভ ফেস যাচাই করুন (${formatNumber(Math.floor(presenceChallenge.remainingSec / 60), nf)}:${String(presenceChallenge.remainingSec % 60).padStart(2, "0")})`
                    : `3h Continuous Shift Check — Verify Live Face (${Math.floor(presenceChallenge.remainingSec / 60)}:${String(presenceChallenge.remainingSec % 60).padStart(2, "0")})`}
                </div>
                <p className="text-slate-800 dark:text-slate-100 font-medium">
                  {lang === "bn"
                    ? "একটানা ৩ ঘণ্টা কাজের টাইম অন থাকায় উপস্থিতি প্রমাণে টাইমার থামানো হয়েছে। সময় শেষ হওয়ার আগেই আপনার নিবন্ধিত মুখ ও দোকানের লোকেশন যাচাই করুন।"
                    : "Shift timer paused after 3 continuous hours ON. Verify your enrolled face & shop GPS before time expires."}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setManualFaceModalOpen(true)}
              className="min-h-[42px] px-4 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-extrabold inline-flex items-center gap-1.5 shrink-0"
            >
              <Camera className="w-4 h-4" />
              <span>{lang === "bn" ? "এখনই লাইভ ফেস যাচাই করুন" : "Verify Face Now"}</span>
            </button>
          </section>
        )}

        {/* #1 TOP: CHARACTER ANIMATION & TODAY'S WORK TIMER */}
        <motion.section
          initial={{ opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.3, ease: [0.16, 1, 0.3, 1] }}
          className="rounded-2xl stm-card-hero p-4 sm:p-6 space-y-4 transition-colors"
        >
          {/* Funny Animated Bangladeshi Lungi-Clad Worker / Kamla Scene (Top Visual) */}
          <KamlaWorkerScene
            isWorking={Boolean(activeSession)}
            isFrozen={Boolean((gpsLostAlert || presenceChallenge || isOnBreak) && activeSession)}
            lang={lang}
          />

          {/* Row 1: Title + Status Pill */}
          <div className="flex items-center justify-between gap-2 pt-1">
            <div className="text-xs font-bold stm-accent-text flex items-center gap-1.5 min-w-0">
              <Clock className="w-4 h-4 shrink-0" />
              <span className="truncate">{lang === "bn" ? "আজকের মোট কাজের সময়" : "Today's Work Time"}</span>
              {activeSession && (
                <span className="px-1.5 py-0.5 rounded-md bg-emerald-500/15 text-emerald-700 dark:text-[#34D399] text-[10px] font-extrabold whitespace-nowrap">
                  {gpsLostAlert || presenceChallenge
                    ? lang === "bn"
                      ? "স্থগিত"
                      : "PAUSED"
                    : isOnBreak
                      ? lang === "bn"
                        ? "বিরতিতে"
                        : "ON BREAK"
                      : lang === "bn"
                        ? "লাইভ"
                        : "LIVE"}
                </span>
              )}
            </div>

            <span
              className={`px-2.5 py-1 rounded-full border text-[11px] font-bold whitespace-nowrap shrink-0 ${
                activeSession
                  ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                  : "border-slate-400/35 bg-slate-500/12 text-slate-700 dark:text-slate-200"
              }`}
            >
              {activeSession ? (lang === "bn" ? "সক্রিয় শিফট" : "CLOCKED IN") : lang === "bn" ? "অফ ডিউটি" : "OFF DUTY"}
            </span>
          </div>

          {/* Row 2: Timer Ring + Right-Aligned Goal/Shift Time */}
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0 space-y-1.5">
              <AnimatedWorkTimer
                elapsedMs={
                  activeSession
                    ? todayStats.totalMs > 0
                      ? todayStats.totalMs
                      : liveExtraMs
                    : todayTotalMinutes * 60000
                }
                totalMinutes={todayTotalMinutes}
                isActive={Boolean(activeSession && !gpsLostAlert && !presenceChallenge && !isOnBreak)}
                progressPct={todayPct}
                nf={nf}
                lang={lang}
                size="lg"
              />
              <div className="text-[11px] text-slate-600 dark:text-slate-300/90 font-mono-tabular truncate">
                {activeSession && todayStats.completedMs > 0 ? (
                  <span>
                    {lang === "bn" ? "চলমান:" : "Shift:"} {formatElapsedTimer(liveExtraMs, nf)} ·{" "}
                    {lang === "bn" ? "আগে:" : "Prev:"}{" "}
                    {formatDurationCompact(Math.round(todayStats.completedMs / 60000), lang, nf)}
                  </span>
                ) : (
                  <span>
                    {lang === "bn" ? "মাস:" : "Mo:"} {formatDurationCompact(stats?.monthMinutes ?? 0, lang, nf)} ·{" "}
                    {lang === "bn" ? "মোট:" : "All:"} {formatDurationCompact(stats?.totalMinutes ?? 0, lang, nf)}
                  </span>
                )}
              </div>
            </div>

            <div className="text-right font-mono-tabular shrink-0 space-y-0.5">
              <div className="text-xs font-extrabold stm-accent-text whitespace-nowrap">
                {formatNumber(todayPct, nf)}%
              </div>
              <div className="text-[11px] text-slate-600 dark:text-slate-300 whitespace-nowrap">
                {todayCheckInLog
                  ? `${formatTimeDhaka(todayCheckInLog.checkInMs, lang, nf)} → ${
                      todayCheckInLog.checkOutMs ? formatTimeDhaka(todayCheckInLog.checkOutMs, lang, nf) : "LIVE"
                    }`
                  : `${lang === "bn" ? "লক্ষ্য" : "Goal"} ${formatNumber(currentUser.workingHours, nf)}h`}
              </div>
            </div>
          </div>

          {/* Animated Daily Progress Bar with Theme Gradient */}
          <div className="w-full h-2.5 rounded-full bg-slate-200/80 dark:bg-white/10 overflow-hidden">
            <motion.div
              className="relative h-full rounded-full overflow-hidden shadow-sm"
              initial={{ width: 0 }}
              animate={{ width: `${Math.max(todayPct, activeSession ? 2 : 0)}%` }}
              transition={{ type: "spring", stiffness: 120, damping: 20 }}
              style={{ backgroundImage: "var(--stm-btn-grad)" }}
            >
              {(activeSession || todayPct > 0) && (
                <div className="absolute inset-0 bg-gradient-to-r from-transparent via-white/35 to-transparent animate-stm-shimmer" />
              )}
            </motion.div>
          </div>

          {/* Dedicated Today Work Breakdown Row */}
          <div className="grid grid-cols-3 gap-2 font-mono-tabular">
            <motion.div
              whileTap={{ scale: 0.97 }}
              className="rounded-xl border border-[var(--stm-hero-border)] bg-[var(--stm-accent-soft)] p-2.5"
            >
              <div className="text-[11px] font-sans stm-accent-text font-bold truncate">
                {lang === "bn" ? "আজ কাজ" : "Today"}
              </div>
              <div className="text-xs sm:text-sm font-extrabold stm-accent-text mt-0.5 whitespace-nowrap">
                {formatDurationCompact(todayTotalMinutes, lang, nf)}
              </div>
              <div className="text-[10px] text-slate-600 dark:text-slate-300 whitespace-nowrap">
                {formatNumber(todayStats.sessionCount, nf)} {lang === "bn" ? "সেশন" : "sess"}
              </div>
            </motion.div>
            <motion.div
              whileTap={{ scale: 0.97 }}
              className="rounded-xl stm-card p-2.5"
            >
              <div className="text-[11px] font-sans text-slate-500 dark:text-slate-300/90 truncate">
                {lang === "bn" ? "বাকি লক্ষ্য" : "Target"}
              </div>
              <div className="text-xs sm:text-sm font-extrabold mt-0.5 whitespace-nowrap">
                {remainingTodayMins === 0
                  ? lang === "bn"
                    ? "লক্ষ্য পূর্ণ!"
                    : "Goal Met!"
                  : lang === "bn"
                    ? `বাকি ${formatDurationCompact(remainingTodayMins, lang, nf)}`
                    : `${formatDurationCompact(remainingTodayMins, lang, nf)}`}
              </div>
              <div className="text-[10px] text-slate-500 dark:text-slate-400 whitespace-nowrap">
                {formatNumber(todayPct, nf)}% · {formatNumber(currentUser.workingHours, nf)}h
              </div>
            </motion.div>
            <motion.div
              whileTap={{ scale: 0.97 }}
              className="rounded-xl stm-card p-2.5"
            >
              <div className="text-[11px] font-sans text-slate-500 dark:text-slate-300/90 truncate">
                {lang === "bn" ? "এই মাস" : "Month"}
              </div>
              <div className="text-xs sm:text-sm font-extrabold mt-0.5 whitespace-nowrap">
                {formatDurationCompact(stats?.monthMinutes ?? 0, lang, nf)}
              </div>
              <div className="text-[10px] text-slate-500 dark:text-slate-400 whitespace-nowrap">
                {lang === "bn" ? "মোট" : "All"} {formatNumber(Math.round(((stats?.totalMinutes ?? 0) / 60) * 10) / 10, nf)}h
              </div>
            </motion.div>
          </div>

          {/* Weekly 7-Day Attendance Strip (Crisp Localized Day & Status) */}
          {stats?.last7Days && stats.last7Days.length > 0 && (
            <div className="grid grid-cols-7 gap-1.5 pt-1">
              {stats.last7Days.map((day, idx) => {
                const boxTone =
                  day.status === "LATE"
                    ? "border-amber-500/40 bg-amber-500/12 text-amber-700 dark:text-amber-300"
                    : day.status === "PRESENT"
                      ? "border-emerald-500/45 bg-emerald-500/12 text-emerald-700 dark:text-[#34D399]"
                      : day.status === "HOLIDAY"
                        ? "border-slate-300 dark:border-white/15 bg-slate-500/5 text-slate-600 dark:text-slate-300"
                        : "border-rose-500/35 bg-rose-500/8 text-rose-600 dark:text-rose-400";
                const [, , ddPart] = day.dateStr.split("-");
                const dayNum = Number(ddPart || "0");
                const wkIdx = new Date(`${day.dateStr}T00:00:00Z`).getUTCDay();
                const wkShortBn = ["রবি", "সোম", "মঙ্গল", "বুধ", "বৃহ", "শুক্র", "শনি"][wkIdx] ?? "";
                const wkShortEn = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"][wkIdx] ?? "";
                const statusLabel =
                  day.status === "HOLIDAY"
                    ? lang === "bn"
                      ? "ছুটি"
                      : "Off"
                    : day.status === "PRESENT"
                      ? lang === "bn"
                        ? "উপ."
                        : "OK"
                      : day.status === "LATE"
                        ? lang === "bn"
                          ? "দেরি"
                          : "Late"
                        : lang === "bn"
                          ? "অব."
                          : "Abs";
                return (
                  <motion.div
                    key={day.dateStr}
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ delay: idx * 0.03, duration: 0.2 }}
                    whileTap={{ scale: 0.94 }}
                    className={`rounded-xl border py-2 px-1 text-center font-mono-tabular ${boxTone}`}
                  >
                    <div className="text-[11px] font-extrabold leading-tight whitespace-nowrap">
                      {formatNumber(dayNum, nf)}
                    </div>
                    <div className="text-[9px] font-sans opacity-75 leading-tight whitespace-nowrap">
                      {lang === "bn" ? wkShortBn : wkShortEn}
                    </div>
                    <div className="text-[10px] font-sans font-bold mt-1 whitespace-nowrap">
                      {statusLabel}
                    </div>
                    <div className="text-[9px] opacity-85 whitespace-nowrap">
                      {formatNumber(Math.round((day.workedMinutes / 60) * 10) / 10, nf)}h
                    </div>
                  </motion.div>
                );
              })}
            </div>
          )}
        </motion.section>

        {/* #2: ROTATING MOTIVATIONAL MESSAGE BANNER */}
        <motion.section
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.32, delay: 0.06, ease: [0.16, 1, 0.3, 1] }}
          className="rounded-2xl stm-banner-card text-white p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-lg"
        >
          <div className="flex items-start gap-3.5 min-w-0">
            <div className="w-10 h-10 rounded-xl stm-btn-primary text-white flex items-center justify-center shrink-0 animate-stm-float">
              <Sparkles className="w-5 h-5" />
            </div>
            <div className="space-y-1 min-w-0">
              <div className="text-xs font-bold text-white/80 truncate">
                {lang === "bn"
                  ? `স্বাগতম ${currentUser.name} (${currentUser.employeeCode}) — আজকের অনুপ্রেরণা`
                  : `Welcome ${currentUser.name} (${currentUser.employeeCode}) · Daily Inspiration`}
              </div>
              <AnimatePresence mode="wait">
                <motion.p
                  key={quoteOffset}
                  initial={{ opacity: 0, y: 5 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -5 }}
                  transition={{ duration: 0.2 }}
                  className="text-sm sm:text-base font-semibold text-white leading-snug"
                >
                  “{currentMotivation}”
                </motion.p>
              </AnimatePresence>
              <div className="text-[11px] text-white/75 font-mono-tabular">
                {currentUser.shiftName} ({currentUser.shiftStart}–{currentUser.shiftEnd}) · {lang === "bn" ? "যোগদান:" : "Joined:"} {currentUser.joiningDate}
              </div>
            </div>
          </div>

          <motion.button
            type="button"
            whileTap={{ scale: 0.94 }}
            onClick={() => setQuoteOffset((v) => v + 1)}
            className="min-h-[38px] px-3.5 rounded-xl border border-white/25 bg-white/10 hover:bg-white/20 text-xs font-semibold inline-flex items-center gap-1 shrink-0 self-start sm:self-center whitespace-nowrap"
          >
            <span>{lang === "bn" ? "পরবর্তী বার্তা" : "Next Quote"}</span>
            <ChevronRight className="w-4 h-4" />
          </motion.button>
        </motion.section>

        {/* LIVE OWNER NOTICE BANNER (IF ANY) */}
        {(() => {
          const visibleIncoming = notices.filter(
            (n) =>
              n.senderId !== currentUser.id &&
              (n.targetEmployeeId === "ALL" || n.targetEmployeeId === currentUser.id) &&
              !dismissedNoticeIds.includes(n.id)
          );
          if (visibleIncoming.length === 0) return null;
          const latest = visibleIncoming[0];
          const isUrgent = latest.category === "URGENT" || latest.category === "FINE_NOTICE";
          return (
            <section
              className={`rounded-2xl border p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                isUrgent
                  ? "border-rose-500/40 bg-rose-500/10"
                  : "border-emerald-500/35 bg-emerald-500/10"
              }`}
            >
              <div className="flex items-start gap-3 min-w-0">
                <Bell
                  className={`w-4 h-4 mt-0.5 shrink-0 ${
                    isUrgent ? "text-rose-500" : "text-emerald-600 dark:text-[#34D399]"
                  }`}
                />
                <div className="min-w-0 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2 text-xs font-bold">
                    <span className={isUrgent ? "text-rose-500" : "text-emerald-700 dark:text-[#34D399]"}>
                      {lang === "bn" ? "মালিকের নোটিশ:" : "Owner Notice:"} {latest.title}
                    </span>
                    <span className="text-[10px] font-mono-tabular text-slate-500">
                      {formatTimeDhaka(latest.createdAt, lang, nf)}
                    </span>
                  </div>
                  <p className="text-xs text-slate-700 dark:text-slate-300">{latest.body}</p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {visibleIncoming.length > 1 && (
                  <button
                    type="button"
                    onClick={() => setEmpTab("REQUESTS")}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-[11px] font-semibold"
                  >
                    {lang === "bn"
                      ? `আরও ${formatNumber(visibleIncoming.length - 1, nf)}টি দেখুন`
                      : `View +${visibleIncoming.length - 1}`}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    const next = dismissNoticeId(currentUser.id, latest.id);
                    setDismissedNoticeIds(next);
                  }}
                  title={lang === "bn" ? "নোটিশ সরান" : "Dismiss notice"}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-rose-500/10 hover:text-rose-500 text-[11px] font-semibold inline-flex items-center gap-1"
                >
                  <X className="w-3.5 h-3.5" />
                  <span>{lang === "bn" ? "সরান" : "Dismiss"}</span>
                </button>
              </div>
            </section>
          );
        })()}

        {/* #3: DIGITAL WALLET BALANCE CARD */}
        <motion.section
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.32, delay: 0.1, ease: [0.16, 1, 0.3, 1] }}
          className="rounded-2xl stm-card p-4 sm:p-6 flex flex-col justify-between space-y-5 transition-colors"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="text-xs font-bold stm-accent-text flex items-center gap-1.5">
                <Wallet className="w-4 h-4 shrink-0" />
                <span>{lang === "bn" ? "বর্তমান নিট ওয়ালেট ব্যালেন্স" : "Current Net Wallet Balance"}</span>
              </div>
              <div className="text-3xl sm:text-5xl font-extrabold font-mono-tabular tracking-tight text-emerald-700 dark:text-[#34D399] mt-2">
                {formatCurrencyBDT(stats?.netWalletBalanceBdt ?? 0, nf, 0)}
              </div>
              <div className="text-xs text-slate-600 dark:text-slate-300 mt-2 font-mono-tabular flex flex-wrap items-center gap-x-2.5 gap-y-2">
                <span>
                  {currentUser.salaryType} · {lang === "bn" ? "মূল বেতন:" : "Base:"}{" "}
                  {currentUser.salaryType === "DAILY"
                    ? `${formatCurrencyBDT(currentUser.dailySalaryBdt, nf, 0)}/day`
                    : currentUser.salaryType === "HOURLY"
                      ? `${formatCurrencyBDT(currentUser.hourlyRateBdt, nf, 0)}/hr`
                      : `${formatCurrencyBDT(currentUser.monthlySalaryBdt, nf, 0)}/mo`}
                </span>
                <ColorPalettePicker
                  compact
                  lang={lang}
                  onToast={(msg) => {
                    triggerBurst();
                    onToast(msg);
                  }}
                />
                <button
                  type="button"
                  onClick={() => setThemeStudioOpen(true)}
                  className="px-2 py-0.5 rounded-lg border border-[var(--stm-hero-border)] bg-[var(--stm-accent-soft)] stm-accent-text font-sans text-[11px] font-bold hover:opacity-90"
                >
                  {lang === "bn" ? "সব থিম" : "All Themes"}
                </button>
              </div>
            </div>

            <div className="text-right font-mono-tabular">
              <div className="text-[11px] text-slate-500">{lang === "bn" ? "বকেয়া (Unpaid)" : "Unpaid Salary"}</div>
              <div className="text-base font-extrabold text-amber-500">
                {formatCurrencyBDT(stats?.unpaidSalaryBdt ?? 0, nf, 0)}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-4 border-t border-[#D5DFEC] dark:border-[#24334F] font-mono-tabular">
            <div className="rounded-xl bg-emerald-500/8 dark:bg-emerald-500/10 border border-emerald-500/20 px-3 py-2">
              <div className="text-[11px] font-sans text-slate-600 dark:text-slate-300/90">{lang === "bn" ? "আজকের আয়" : "Today Earnings"}</div>
              <div className="text-sm font-bold text-emerald-700 dark:text-emerald-300 mt-0.5">
                {formatCurrencyBDT(stats?.todayEarningsBdt ?? 0, nf, 0)}
              </div>
            </div>
            <div className="rounded-xl bg-sky-500/8 dark:bg-sky-500/10 border border-sky-500/20 px-3 py-2">
              <div className="text-[11px] font-sans text-slate-600 dark:text-slate-300/90">{lang === "bn" ? "এই মাসের আয়" : "Month Earnings"}</div>
              <div className="text-sm font-bold text-sky-700 dark:text-sky-300 mt-0.5">
                {formatCurrencyBDT(stats?.monthEarningsBdt ?? 0, nf, 0)}
              </div>
            </div>
            <div className="rounded-xl bg-slate-100/80 dark:bg-[#0B1120]/70 border border-[#D5DFEC] dark:border-[#24334F] px-3 py-2">
              <div className="text-[11px] font-sans text-slate-600 dark:text-slate-300/90">{lang === "bn" ? "সর্বমোট অর্জিত" : "Total Earned"}</div>
              <div className="text-sm font-bold mt-0.5">{formatCurrencyBDT(stats?.earnedWagesBdt ?? 0, nf, 0)}</div>
            </div>
            <div className="rounded-xl bg-teal-500/8 dark:bg-teal-500/10 border border-teal-500/20 px-3 py-2">
              <div className="text-[11px] font-sans text-slate-600 dark:text-slate-300/90">{lang === "bn" ? "গৃহীত বেতন" : "Paid Salary"}</div>
              <div className="text-sm font-bold text-teal-700 dark:text-teal-300 mt-0.5">{formatCurrencyBDT(stats?.paidSalaryBdt ?? 0, nf, 0)}</div>
            </div>
            <div className="rounded-xl bg-emerald-500/8 dark:bg-emerald-500/10 border border-emerald-500/20 px-3 py-2">
              <div className="text-[11px] font-sans text-slate-600 dark:text-slate-300/90">{lang === "bn" ? "বোনাস ও ওভারটাইম" : "Bonuses"}</div>
              <div className="text-sm font-bold text-emerald-700 dark:text-[#34D399] mt-0.5">+{formatCurrencyBDT(stats?.bonusBdt ?? 0, nf, 0)}</div>
            </div>
            <div className="rounded-xl bg-rose-500/8 dark:bg-rose-500/10 border border-rose-500/20 px-3 py-2">
              <div className="text-[11px] font-sans text-slate-600 dark:text-slate-300/90">{lang === "bn" ? "জরিমানা / কর্তন" : "Deductions / Fines"}</div>
              <div className="text-sm font-bold text-rose-600 dark:text-rose-400 mt-0.5">-{formatCurrencyBDT(stats?.finesBdt ?? 0, nf, 0)}</div>
            </div>
            <div className="rounded-xl bg-amber-500/8 dark:bg-amber-500/10 border border-amber-500/20 px-3 py-2">
              <div className="text-[11px] font-sans text-slate-600 dark:text-slate-300/90">{lang === "bn" ? "অগ্রিম বেতন" : "Advance Salary"}</div>
              <div className="text-sm font-bold text-amber-600 dark:text-amber-300 mt-0.5">{formatCurrencyBDT(stats?.advanceSalaryBdt ?? 0, nf, 0)}</div>
            </div>
            <div className="rounded-xl bg-slate-100/80 dark:bg-[#0B1120]/70 border border-[#D5DFEC] dark:border-[#24334F] px-3 py-2">
              <div className="text-[11px] font-sans text-slate-600 dark:text-slate-300/90">{lang === "bn" ? "উপস্থিত দিন (মাস)" : "Present (Month)"}</div>
              <div className="text-sm font-bold mt-0.5">{formatNumber(stats?.presentDaysThisMonth ?? 0, nf)}d</div>
            </div>
          </div>
        </motion.section>

        {/* #4: CHECK-IN / CHECK-OUT, SHOP CLOSE, LIVE FACE VERIFICATION & SMART GPS GEOFENCE */}
        <section className="rounded-2xl stm-card p-4 sm:p-6 space-y-5">
          {/* Primary Check-In / Check-Out & Close Shop Row */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {shop.lockEmployeeManualCheckIn || !currentUser.canManualCheckIn ? (
              <div className="min-h-[48px] px-3 rounded-xl border border-[#D5DFEC] dark:border-[#24334F] bg-slate-50 dark:bg-[#0B1120] text-[11px] text-slate-500 flex items-center gap-2">
                <Lock className="w-3.5 h-3.5 shrink-0 text-amber-500" />
                <span>{lang === "bn" ? "ম্যানুয়াল Check-In মালিক দ্বারা বন্ধ" : "Manual Check-In Locked by Owner"}</span>
              </div>
            ) : (
              <SlideToClockButton
                checkedIn={Boolean(activeSession)}
                busy={busy}
                lang={lang}
                onConfirm={() => void handleClockToggle()}
              />
            )}

            {/* Permission-Gated Open / Close Shop Button */}
            {!shop.isOpen ? (
              currentUser.canCloseShop ? (
                confirmOpenShop ? (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleOpenShopNow}
                    className="min-h-[48px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 shadow-sm"
                  >
                    <Store className="w-4 h-4" />
                    <span>{lang === "bn" ? "নিশ্চিত দোকান খুলুন" : "Confirm Open Shop"}</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setConfirmOpenShop(true)}
                    className="min-h-[48px] px-4 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 shadow-sm"
                  >
                    <Store className="w-4 h-4" />
                    <span>{lang === "bn" ? "দোকান খুলুন (অনুমোদিত)" : "Open Shop (Permitted)"}</span>
                  </button>
                )
              ) : (
                <div className="min-h-[48px] px-3 rounded-xl border border-rose-500/30 bg-rose-500/10 text-xs font-semibold text-rose-500 flex items-center justify-center gap-1.5">
                  <Store className="w-4 h-4" />
                  <span>{lang === "bn" ? "দোকান আজ বন্ধ আছে" : "Shop is Closed"}</span>
                </div>
              )
            ) : currentUser.canCloseShop ? (
              confirmCloseShop ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleCloseShopNow}
                  className="min-h-[48px] px-4 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5"
                >
                  <Unlock className="w-4 h-4" />
                  <span>{lang === "bn" ? "নিশ্চিত দোকান বন্ধ করুন" : "Confirm Close Shop"}</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setConfirmCloseShop(true)}
                  className="min-h-[48px] px-4 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5"
                >
                  <Unlock className="w-4 h-4" />
                  <span>{lang === "bn" ? "দোকান বন্ধ করুন (অনুমোদিত)" : "Close Shop (Permitted)"}</span>
                </button>
              )
            ) : (
              <button
                type="button"
                disabled={busy}
                onClick={handleRequestClosePermission}
                className="min-h-[48px] px-4 rounded-xl border border-amber-500/40 text-amber-600 dark:text-amber-400 hover:bg-amber-500/10 text-xs font-bold inline-flex items-center justify-center gap-1.5"
              >
                <Lock className="w-3.5 h-3.5" />
                <span>{lang === "bn" ? "দোকান বন্ধের অনুমতি চান" : "Request Close Shop Permission"}</span>
              </button>
            )}

            {/* First-Time AI Face Enrollment, Legacy Upgrade, OR Live AI Face Match Button */}
            <button
              type="button"
              disabled={busy}
              onClick={() => setManualFaceModalOpen(true)}
              className={`min-h-[48px] px-4 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-2 transition-all active:scale-[0.98] sm:col-span-2 lg:col-span-1 ${
                presenceChallenge
                  ? "bg-amber-500 hover:bg-amber-400 text-slate-950 shadow-md shadow-amber-900/25"
                  : !hasNeuralFace
                    ? hasLegacyFace
                      ? "bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-400 hover:to-orange-400 text-white shadow-md"
                      : "bg-gradient-to-r from-blue-600 to-sky-500 hover:from-blue-500 hover:to-sky-400 text-white shadow-md shadow-sky-900/25"
                    : "border border-teal-500/40 bg-emerald-500/10 text-emerald-700 dark:text-teal-300 hover:bg-emerald-500/20"
              }`}
            >
              {hasNeuralFace ? <Camera className="w-4 h-4" /> : <ScanFace className="w-4 h-4" />}
              <span>
                {!hasEnrolledFace
                  ? lang === "bn"
                    ? "প্রথমবার AI ফেস এনরোল"
                    : "First-Time AI Face Enroll"
                  : hasLegacyFace
                    ? lang === "bn"
                      ? "AI ফেসে আপগ্রেড করুন"
                      : "Upgrade to AI Face"
                    : lang === "bn"
                      ? "লাইভ AI ফেস যাচাই"
                      : "Live AI Face Check"}
              </span>
            </button>
          </div>

          {/* 15-Minute Anytime Lunch & Prayer Break Control (Active Shift Only) */}
          {activeSession && (
            isOnBreak ? (
              <div className="rounded-2xl border-2 border-amber-500/70 bg-amber-500/12 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-start gap-3">
                  <div className="w-10 h-10 rounded-xl bg-amber-500/20 text-amber-600 dark:text-amber-300 flex items-center justify-center shrink-0">
                    {activeBreakType === "PRAYER" ? <Moon className="w-5 h-5" /> : <Coffee className="w-5 h-5" />}
                  </div>
                  <div className="space-y-0.5">
                    <div className="text-xs font-extrabold text-amber-700 dark:text-amber-300">
                      {activeBreakType === "PRAYER"
                        ? lang === "bn"
                          ? "নামাজের বিরতি চলছে (১৫ মি.)"
                          : "Prayer Break Active (15m)"
                        : lang === "bn"
                          ? "লাঞ্চ ব্রেক চলছে (১৫ মি.)"
                          : "Lunch Break Active (15m)"}
                    </div>
                    <div className="text-xl font-extrabold font-mono-tabular text-slate-900 dark:text-white flex items-baseline gap-2 flex-wrap">
                      <span>
                        {formatNumber(Math.floor(breakRemainingMs / 60000), nf)}:
                        {String(Math.floor((breakRemainingMs % 60000) / 1000)).padStart(2, "0")}
                      </span>
                      <span className="text-[11px] font-sans font-medium text-slate-600 dark:text-slate-300">
                        {lang === "bn" ? "বাকি আছে (কাজের টাইম পজ)" : "remaining (work timer paused)"}
                      </span>
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleEndBreak()}
                  className="min-h-[46px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 shrink-0 shadow-sm"
                >
                  <Play className="w-4 h-4" />
                  <span>{lang === "bn" ? "বিরতি শেষ · কাজে ফিরুন" : "End Break & Resume"}</span>
                </button>
              </div>
            ) : (
              <div className="rounded-2xl border border-[#D5DFEC] dark:border-[#24334F] bg-slate-50/80 dark:bg-[#0B1120]/60 p-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-bold flex items-center gap-1.5 text-slate-800 dark:text-slate-100">
                    <Coffee className="w-4 h-4 text-amber-500" />
                    <span>{lang === "bn" ? "বিরতি (১৫ মিনিট — যেকোনো সময়)" : "15-Min Break (Anytime)"}</span>
                  </span>
                  {(activeSession.breakMinutes || 0) > 0 && (
                    <span className="font-mono-tabular text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                      {lang === "bn"
                        ? `আজ নেওয়া: ${formatNumber(activeSession.breakMinutes, nf)} মি.`
                        : `Taken: ${activeSession.breakMinutes}m`}
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleStartBreak("LUNCH")}
                    className="min-h-[46px] px-4 rounded-xl border border-amber-500/40 bg-amber-500/12 hover:bg-amber-500/20 text-amber-700 dark:text-amber-300 text-xs font-bold inline-flex items-center justify-center gap-2 transition-all active:scale-[0.98]"
                  >
                    <Coffee className="w-4 h-4 shrink-0" />
                    <span>{lang === "bn" ? "লাঞ্চ ব্রেক (১৫ মি.)" : "Lunch Break (15m)"}</span>
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleStartBreak("PRAYER")}
                    className="min-h-[46px] px-4 rounded-xl border border-emerald-500/40 bg-emerald-500/12 hover:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 text-xs font-bold inline-flex items-center justify-center gap-2 transition-all active:scale-[0.98]"
                  >
                    <Moon className="w-4 h-4 shrink-0" />
                    <span>{lang === "bn" ? "নামাজের বিরতি (১৫ মি.)" : "Prayer Break (15m)"}</span>
                  </button>
                </div>
              </div>
            )
          )}

          <div
            className={`rounded-xl border px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px] ${
              hasLegacyFace
                ? "border-amber-500/35 bg-amber-500/10"
                : !hasNeuralFace
                  ? "border-sky-500/30 bg-sky-500/10"
                  : "border-teal-500/25 bg-emerald-500/8"
            }`}
          >
            <div
              className={`flex items-center gap-2 font-semibold ${
                hasLegacyFace
                  ? "text-amber-700 dark:text-amber-300"
                  : !hasNeuralFace
                    ? "text-sky-700 dark:text-sky-300"
                    : "text-emerald-700 dark:text-teal-300"
              }`}
            >
              {hasNeuralFace ? (
                <ShieldCheck className="w-4 h-4 shrink-0" />
              ) : (
                <ScanFace className="w-4 h-4 shrink-0" />
              )}
              <span>
                {!hasEnrolledFace
                  ? lang === "bn"
                    ? "প্রথমবার ১২৮-ডি AI ফেস এনরোল বাকি · নিবন্ধন করলে যেকোনো আলোতে নির্ভুল যাচাই হবে"
                    : "128-D AI face enrollment pending · Register once for accurate matching in any lighting"
                  : hasLegacyFace
                    ? lang === "bn"
                      ? "পুরনো ফেস ডাটা পাওয়া গেছে · নির্ভুল ম্যাচিংয়ের জন্য এখনই ১২৮-ডি AI ফেসে আপগ্রেড করুন"
                      : "Legacy face template found · Tap Upgrade to switch to 128-D AI recognition"
                    : lang === "bn"
                      ? "১২৮-ডি AI ফেস নিবন্ধিত: একটানা ৩ ঘণ্টা কাজ চালু থাকলে লাইভ ফেস ম্যাচ ও GPS যাচাই চাইবে"
                      : "128-D AI Face Ready: 3 continuous shift hours triggers Live Face Match & GPS check"}
              </span>
            </div>
            {activeSession && (
              <span className="font-mono-tabular text-slate-500">
                {(() => {
                  const baseline = getFaceBaselineMs(activeSession);
                  const remainMins = Math.max(
                    0,
                    Math.ceil((INACTIVITY_LIMIT_MS - Math.max(0, nowMs - baseline)) / 60000)
                  );
                  return lang === "bn"
                    ? `পরবর্তী ৩-ঘণ্টা ফেস যাচাই: ${formatDurationCompact(remainMins, lang, nf)}`
                    : `Next 3h face check in ${formatDurationCompact(remainMins, lang, nf)}`;
                })()}
              </span>
            )}
          </div>

          {/* Smart GPS Geofence Details & Controls */}
          <div className="pt-4 border-t border-[#D5DFEC] dark:border-white/10 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-2 text-sm font-bold stm-accent-text">
                <MapPin className="w-4 h-4" />
                <span>{lang === "bn" ? "স্মার্ট GPS জিওফেন্স উপস্থিতি" : "Smart GPS Geofence Attendance"}</span>
                {gpsStatus && gpsStatus.distanceMeters !== null && (() => {
                  const geoEval = evaluateShopGeofence(
                    gpsStatus.distanceMeters,
                    gpsStatus.accuracy,
                    shop.geofenceRadius || 15
                  );
                  const isInside = geoEval.insideForCheckIn || gpsStatus.distanceMeters <= Math.max(5, shop.geofenceRadius || 15);
                  return (
                    <span
                      className={`px-2 py-0.5 rounded-md text-[11px] font-bold ${
                        isInside
                          ? "bg-emerald-500/15 text-emerald-600 dark:text-[#34D399]"
                          : "bg-amber-500/15 text-amber-500"
                      }`}
                    >
                      {isInside
                        ? lang === "bn"
                          ? "দোকানের ভিতরে"
                          : "Inside Shop"
                        : lang === "bn"
                          ? "দোকানের বাইরে"
                          : "Outside Shop"}
                    </span>
                  );
                })()}
                {shop.latitude !== null && shop.longitude !== null && shop.autoGeofenceEnabled && (
                  <span
                    className={`px-2 py-0.5 rounded-md text-[11px] font-bold ${
                      !shop.isOpen
                        ? "bg-slate-500/15 text-slate-600 dark:text-slate-300/90"
                        : manualCheckoutPaused && !activeSession
                          ? "bg-amber-500/15 text-amber-600 dark:text-amber-400"
                          : activeSession || standbyWatchEnabled
                            ? "bg-emerald-500/15 text-emerald-600 dark:text-[#34D399]"
                            : "bg-slate-500/15 text-slate-500"
                    }`}
                  >
                    {!shop.isOpen
                      ? lang === "bn"
                        ? "দোকান বন্ধ — অটো হাজিরা স্থগিত"
                        : "Shop Closed — Auto Paused"
                      : manualCheckoutPaused && !activeSession
                        ? lang === "bn"
                          ? "ম্যানুয়াল Check-Out — অটো Check-In বন্ধ"
                          : "Manual Out — Auto Check-In Paused"
                        : activeSession
                          ? lang === "bn"
                            ? "অটো Check-Out সক্রিয়"
                            : "Auto Check-Out Active"
                          : standbyWatchEnabled
                            ? lang === "bn"
                              ? "অটো Check-In ও Check-Out সক্রিয়"
                              : "Auto Check-In & Out Active"
                            : lang === "bn"
                              ? "অটো-ওয়াচ বন্ধ"
                              : "Auto-Watch OFF"}
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-300/90 max-w-2xl">
                {shop.latitude !== null && shop.longitude !== null
                  ? lang === "bn"
                    ? `দোকানের নির্ধারিত সীমা: ${Math.max(5, shop.geofenceRadius || 15)} মিটার। ইনডোর সিগন্যাল স্মুথিং ও ৩-দফা যাচাই সক্রিয় (Check-In ≤65m, Check-Out ≤45m অ্যাকিউরেসি)।`
                    : `Shop radius: ${Math.max(5, shop.geofenceRadius || 15)}m. Indoor GPS smoothing & 3-sample exit confirmation active (Check-In ≤65m, Exit ≤45m acc).`
                  : lang === "bn"
                    ? "মালিক এখনো দোকানের GPS লোকেশন সেট করেননি—সেট করলে স্বয়ংক্রিয় হাজিরা কাজ করবে।"
                    : "Owner has not configured Shop GPS coordinates yet."}
              </p>
              {gpsStatus && (() => {
                const sig = classifyGpsSignal(gpsStatus.accuracy);
                const sigLabel =
                  sig === "GOOD"
                    ? lang === "bn"
                      ? "ভালো সিগন্যাল"
                      : "Strong"
                    : sig === "FAIR"
                      ? lang === "bn"
                        ? "মাঝারি সিগন্যাল"
                        : "Fair"
                      : lang === "bn"
                        ? "দুর্বল সিগন্যাল"
                        : "Weak";
                const sigColor =
                  sig === "GOOD"
                    ? "text-emerald-600 dark:text-[#34D399]"
                    : sig === "FAIR"
                      ? "text-amber-500"
                      : "text-rose-500";
                return (
                  <div className="text-xs font-mono-tabular text-slate-500">
                    {lang === "bn" ? "দূরত্ব:" : "Distance:"}{" "}
                    <strong>{gpsStatus.distanceMeters !== null ? `${gpsStatus.distanceMeters}m` : "N/A"}</strong> ·{" "}
                    {lang === "bn" ? "অ্যাকিউরেসি:" : "Acc:"} {gpsStatus.accuracy}m (
                    <span className={`font-sans font-bold ${sigColor}`}>{sigLabel}</span>) ·{" "}
                    {formatTimeDhaka(gpsStatus.updatedAt, lang, nf)}
                  </div>
                );
              })()}
              {gpsError && <div className="text-xs text-rose-500 font-semibold">{gpsError}</div>}
              {/* Live Connectivity, GPS & Notification Bar Alert Status Chips */}
              <div className="flex flex-wrap items-center gap-1.5 pt-1">
                <button
                  type="button"
                  onClick={triggerNetworkRecheck}
                  className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold inline-flex items-center gap-1 transition-colors ${
                    isOnline
                      ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-[#34D399]"
                      : "border-rose-500/45 bg-rose-500/15 text-rose-600 dark:text-rose-400 animate-pulse"
                  }`}
                >
                  {isOnline ? <Wifi className="w-3 h-3" /> : <WifiOff className="w-3 h-3" />}
                  <span>
                    {isOnline
                      ? lang === "bn" ? "ইন্টারনেট চালু" : "Online"
                      : lang === "bn" ? "ইন্টারনেট নেই" : "No Internet"}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => void runGpsCheck()}
                  className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold inline-flex items-center gap-1 transition-colors ${
                    !gpsError && !gpsLostAlert
                      ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-[#34D399]"
                      : "border-rose-500/45 bg-rose-500/15 text-rose-600 dark:text-rose-400"
                  }`}
                >
                  <MapPin className="w-3 h-3" />
                  <span>
                    {!gpsError && !gpsLostAlert
                      ? lang === "bn" ? "লোকেশন অ্যালার্ট সক্রিয়" : "GPS Alert Active"
                      : lang === "bn" ? "লোকেশন সমস্যা" : "GPS Issue"}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (notifPerm !== "granted") {
                      void requestSystemNotificationPermission().then((next) => setNotifPerm(next));
                    } else {
                      setNotifOpen(true);
                    }
                  }}
                  className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold inline-flex items-center gap-1 transition-colors ${
                    notifPerm === "granted"
                      ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-[#34D399]"
                      : "border-amber-500/45 bg-amber-500/15 text-amber-700 dark:text-amber-300"
                  }`}
                >
                  <Bell className="w-3 h-3" />
                  <span>
                    {notifPerm === "granted"
                      ? lang === "bn" ? "নোটিফিকেশন বার চালু" : "Alerts ON"
                      : lang === "bn" ? "নোটিফিকেশন চালু করুন" : "Enable Alerts"}
                  </span>
                </button>
              </div>
              <div className="text-[11px] text-slate-500 flex items-center gap-1.5 pt-0.5">
                <Info className="w-3.5 h-3.5 shrink-0" />
                <span>
                  {lang === "bn"
                    ? "অ্যান্ড্রয়েড টিপস: Location 'Allow all the time' ও Battery 'Unrestricted' রাখুন। ছোট দোকানে (৫-১০মি) ছাদের নিচে GPS ±৫-১৫মি নড়তে পারে।"
                    : "Android tip: Keep Location 'Allow all the time' & Battery 'Unrestricted'. Small indoor shops (5-10m) may experience ±5-15m GPS drift."}
                </span>
              </div>
            </div>

            {shop.latitude !== null && shop.longitude !== null && shop.autoGeofenceEnabled && (
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void runGpsCheck(activeSession ? "AUTO_CHECKOUT" : "AUTO_CHECKIN")}
                  className="min-h-[42px] px-4 rounded-xl stm-btn-primary text-white text-xs font-bold inline-flex items-center gap-1.5"
                >
                  <Navigation className="w-3.5 h-3.5" />
                  <span>
                    {activeSession
                      ? lang === "bn" ? "GPS Check-Out যাচাই" : "Verify GPS Check-Out"
                      : lang === "bn" ? "GPS Check-In যাচাই" : "Verify GPS Check-In"}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => setAutoWatchEnabled((v) => !v)}
                  className={`min-h-[42px] px-3.5 rounded-xl border text-xs font-semibold ${
                    autoWatchEnabled
                      ? "border-emerald-600 bg-emerald-600/10 text-emerald-700 dark:text-[#34D399]"
                      : "border-slate-300 dark:border-slate-700 text-slate-500"
                  }`}
                >
                  {autoWatchEnabled
                    ? lang === "bn" ? "অটো-ওয়াচ চালু" : "Auto-Watch ON"
                    : lang === "bn" ? "অটো-ওয়াচ চালু করুন" : "Enable Auto-Watch"}
                </button>

                {manualCheckoutPaused && !activeSession && (
                  <button
                    type="button"
                    onClick={() => {
                      const ts = Date.now();
                      try {
                        localStorage.removeItem(manualOutStorageKey);
                        localStorage.setItem(manualOutResumeKey, String(ts));
                      } catch {
                        // ignore
                      }
                      setLocalManualOutDate("");
                      setManualOutResumedAtMs(ts);
                      onToast(
                        lang === "bn"
                          ? "অটো Check-In আবার সক্রিয় হয়েছে।"
                          : "Auto Check-In re-enabled."
                      );
                    }}
                    className="min-h-[42px] px-3.5 rounded-xl border border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-400 text-xs font-semibold inline-flex items-center gap-1.5"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>
                      {lang === "bn" ? "অটো Check-In পুনরায় চালু" : "Resume Auto Check-In"}
                    </span>
                  </button>
                )}

                {nativeBgStatus.hasService && (!nativeBgStatus.hasBgLocation || !nativeBgStatus.batteryUnrestricted) && (
                  <button
                    type="button"
                    onClick={() => {
                      requestNativeBackgroundSetup();
                      window.setTimeout(() => setNativeBgStatus(getNativeBackgroundStatus()), 1200);
                    }}
                    className="min-h-[42px] px-3.5 rounded-xl border border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-400 text-xs font-semibold inline-flex items-center gap-1.5"
                  >
                    <ShieldAlert className="w-3.5 h-3.5" />
                    <span>
                      {lang === "bn"
                        ? "ব্যাকগ্রাউন্ড ও ব্যাটারি অনুমতি দিন"
                        : "Enable Background & Battery"}
                    </span>
                  </button>
                )}
              </div>
            )}
          </div>
        </section>

        {/* CLOUD SYNC STATUS NOTICE (IF DISCONNECTED OR ERROR) */}
        {!firebaseUser ? (
          <section className="rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-amber-500 shrink-0 mt-0.5" />
              <div className="text-xs space-y-0.5">
                <div className="font-bold text-amber-600 dark:text-amber-400">
                  {lang === "bn"
                    ? "লাইভ ক্লাউড সিঙ্ক বন্ধ আছে — অন্য ফোন থেকে নোটিশ/আবেদন পাওয়া যাচ্ছে না"
                    : "Live Cloud Sync is OFF — Cross-phone notices & alerts paused"}
                </div>
                <p className="text-slate-600 dark:text-slate-300">
                  {lang === "bn"
                    ? "মালিকের পাঠানো নোটিশ, বেতন আপডেট এবং অনুমোদন সাথে সাথে পেতে নিচের বাটনে ট্যাপ করে একবার Google লাইভ সিঙ্ক চালু করুন।"
                    : "Tap the button to connect Google Live Sync once so Owner notices and approvals appear immediately on this phone."}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={handleConnectGoogleSync}
              className="min-h-[40px] px-4 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-extrabold shrink-0"
            >
              {lang === "bn" ? "লাইভ সিঙ্ক চালু করুন" : "Enable Live Sync"}
            </button>
          </section>
        ) : cloudSyncStatus === "ERROR" ? (
          <section className="rounded-2xl border border-rose-500/40 bg-rose-500/10 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-rose-500 shrink-0 mt-0.5" />
              <div className="text-xs space-y-0.5">
                <div className="font-bold text-rose-500">
                  {lang === "bn"
                    ? "লাইভ সিঙ্ক সংযুক্ত হতে পারেনি"
                    : "Live Cloud Sync Connection Issue"}
                  {firebaseUser.email ? ` (${firebaseUser.email})` : ""}
                </div>
                <p className="text-slate-600 dark:text-slate-300">
                  {cloudSyncError.includes("Owner has not enabled") || cloudSyncError.toLowerCase().includes("missing or insufficient permissions")
                    ? lang === "bn"
                      ? "মালিকের ফোনে এখনো 'লাইভ সিঙ্ক (Google)' চালু হয়নি বা দোকানটি সিঙ্ক হয়নি। মালিকের অ্যাপে লাইভ সিঙ্ক অন করার সাথে সাথে এটি ঠিক হয়ে যাবে।"
                      : "Owner has not enabled Google Live Sync on their shop yet. Once Owner enables Live Sync, this phone will connect automatically."
                    : cloudSyncError}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setCloudRetryTick((t) => t + 1)}
                className="min-h-[38px] px-4 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold"
              >
                {lang === "bn" ? "পুনরায় চেষ্টা করুন" : "Retry Sync"}
              </button>
              <button
                type="button"
                onClick={() => void handleSwitchGoogleSync()}
                className="min-h-[38px] px-3 rounded-xl border border-rose-500/40 hover:bg-rose-500/15 text-rose-600 dark:text-rose-300 text-xs font-semibold"
              >
                {lang === "bn" ? "Google অ্যাকাউন্ট বদলান" : "Switch Google"}
              </button>
            </div>
          </section>
        ) : null}

        {/* SUB-NAVIGATION TABS (Desktop & Tablet) */}
        <div className="hidden lg:flex items-center gap-1 p-1 rounded-xl bg-slate-200/70 dark:bg-white/5 border border-[#DDE4F0] dark:border-white/10 w-fit max-w-full overflow-x-auto">
          {(
            [
              ["ATTENDANCE", lang === "bn" ? "উপস্থিতি ইতিহাস (দেখুন)" : "My Attendance (Read-Only)", Clock],
              ["WALLET", lang === "bn" ? "ওয়ালেট ও লেনদেন খতিয়ান" : "Wallet & Fines History", Wallet],
              ["REQUESTS", lang === "bn" ? "আবেদন, ছুটি ও SOS" : "Raise Request & SOS", Send],
            ] as const
          ).map(([k, lbl, Icon]) => {
            const active = empTab === k;
            return (
              <button
                key={k}
                type="button"
                onClick={() => setEmpTab(k)}
                className={`relative min-h-[42px] px-4 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
                  active
                    ? "text-white"
                    : "text-slate-600 dark:text-slate-300/90 hover:text-slate-900 dark:hover:text-white"
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="empDesktopTabPill"
                    transition={{ type: "spring", stiffness: 420, damping: 32 }}
                    className="absolute inset-0 rounded-lg stm-btn-primary"
                  />
                )}
                <Icon className="w-3.5 h-3.5 relative z-10" />
                <span className="relative z-10">{lbl}</span>
              </button>
            );
          })}
        </div>

        <AnimatePresence mode="wait">
          {/* TAB 1: READ-ONLY ATTENDANCE */}
          {empTab === "ATTENDANCE" && (
            <motion.div
              key="ATTENDANCE"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.2 }}
              className="rounded-2xl stm-card p-4 sm:p-5 space-y-4"
            >
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold">
                {lang === "bn" ? "আজকের দিনের কাজ ও উপস্থিতি ইতিহাস" : "Today's Work & Attendance History"}
              </h2>
              <span className="text-xs font-mono-tabular text-slate-500">
                {formatNumber(attendanceLogs.length, nf)} {lang === "bn" ? "টি সেশন" : "sessions"}
              </span>
            </div>

            {/* Dedicated Today Summary Strip */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 font-mono-tabular">
              <div className="rounded-xl border border-emerald-600/35 bg-emerald-600/10 p-3">
                <div className="text-[11px] font-sans text-emerald-700 dark:text-[#34D399] font-semibold">
                  {lang === "bn" ? "আজকের মোট কাজ" : "Worked Today"}
                </div>
                <div className="text-lg font-extrabold text-emerald-700 dark:text-[#34D399]">
                  {formatDurationCompact(todayTotalMinutes, lang, nf)}
                </div>
              </div>
              <div className="rounded-xl border border-[#D5DFEC] dark:border-[#24334F] bg-slate-50 dark:bg-[#0B1120] p-3">
                <div className="text-[11px] font-sans text-slate-500">
                  {lang === "bn" ? "আজকের সেশন" : "Today's Sessions"}
                </div>
                <div className="text-lg font-extrabold">
                  {formatNumber(todayStats.sessionCount, nf)}
                </div>
              </div>
              <div className="rounded-xl border border-[#D5DFEC] dark:border-[#24334F] bg-slate-50 dark:bg-[#0B1120] p-3">
                <div className="text-[11px] font-sans text-slate-500">
                  {lang === "bn" ? "আজকের আয়" : "Today Earnings"}
                </div>
                <div className="text-lg font-extrabold text-emerald-600 dark:text-[#34D399]">
                  {formatCurrencyBDT(stats?.todayEarningsBdt ?? 0, nf, 0)}
                </div>
              </div>
              <div className="rounded-xl border border-[#D5DFEC] dark:border-[#24334F] bg-slate-50 dark:bg-[#0B1120] p-3">
                <div className="text-[11px] font-sans text-slate-500">
                  {lang === "bn" ? "লক্ষ্য অগ্রগতি" : "Daily Goal"}
                </div>
                <div className="text-lg font-extrabold">
                  {formatNumber(todayPct, nf)}%
                </div>
              </div>
            </div>

            {/* Monthly Color-Coded Attendance Heatmap Calendar */}
            <AttendanceHeatmapCalendar
              attendanceLogs={attendanceLogs}
              weeklyHoliday={currentUser.weeklyHoliday ?? 5}
              nowMs={nowMs}
              lang={lang}
              nf={nf}
            />

            {attendanceLogs.length === 0 ? (
              <EmptyStateCard
                icon={<Clock className="w-6 h-6" />}
                title={lang === "bn" ? "এখনো কোনো উপস্থিতি রেকর্ড নেই" : "No attendance sessions yet"}
                subtitle={
                  lang === "bn"
                    ? "Check In করলে আপনার প্রতিদিনের কাজের সময় ও ক্যালেন্ডার এখানে দেখা যাবে।"
                    : "Your daily shift logs and calendar highlights will appear here once you check in."
                }
              />
            ) : (
              <div className="divide-y divide-slate-200 dark:divide-[#24334F]">
                {attendanceLogs.map((l) => {
                  const dateStr = getDhakaDateParts(l.checkInMs).dateStr;
                  const isToday = dateStr === todayDhakaDate;
                  const mins = Math.max(0, Math.round((((l.checkOutMs ?? nowMs) - l.checkInMs) / 60000) - (l.checkOutMs ? (l.breakMinutes || 0) : 0)));
                  return (
                    <div key={l.id} className="py-3 flex items-center justify-between gap-3 text-xs">
                      <div>
                        <div className="font-mono-tabular font-semibold flex flex-wrap items-center gap-1.5">
                          <span>
                            {formatDateDhaka(dateStr, lang, nf)} · {formatTimeDhaka(l.checkInMs, lang, nf)} →{" "}
                            {l.checkOutMs ? formatTimeDhaka(l.checkOutMs, lang, nf) : "LIVE"}
                          </span>
                          {isToday && (
                            <span className="px-1.5 py-0.5 rounded bg-emerald-600/15 text-emerald-700 dark:text-[#34D399] font-sans text-[10px] font-bold">
                              {lang === "bn" ? "আজ" : "TODAY"}
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5">
                          {l.source} · {l.status}
                          {l.lateMinutes > 0 ? ` · Late ${l.lateMinutes}m` : ""}
                          {l.overtimeMinutes > 0 ? ` · OT ${l.overtimeMinutes}m` : ""}
                          {l.distanceMeters !== undefined ? ` · ${l.distanceMeters}m GPS` : ""}
                        </div>
                      </div>
                      <div className="text-right font-mono-tabular">
                        <div className="font-bold">{formatDurationCompact(mins, lang, nf)}</div>
                        <div className="text-[11px] text-emerald-600 dark:text-[#34D399]">{l.status}</div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </motion.div>
        )}

        {/* TAB 2: READ-ONLY WALLET & FINES */}
        {empTab === "WALLET" && (
          <motion.div
            key="WALLET"
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.2 }}
            className="rounded-2xl stm-card p-4 sm:p-5 space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <h2 className="text-sm font-bold">
                {lang === "bn" ? "বেতন প্রাপ্তি, অগ্রিম, বোনাস ও জরিমানার হিসাব" : "Salary Payouts, Advances, Bonuses & Fines Ledger"}
              </h2>
              <button
                type="button"
                onClick={() => setSalarySlipOpen(true)}
                className="min-h-[38px] px-3.5 rounded-xl stm-btn-primary text-white text-xs font-bold inline-flex items-center gap-1.5"
              >
                <FileText className="w-3.5 h-3.5" />
                <span>{lang === "bn" ? "স্যালারি স্লিপ (PDF/WhatsApp)" : "Salary Slip (PDF/Share)"}</span>
              </button>
            </div>
            {walletTransactions.length === 0 ? (
              <EmptyStateCard
                icon={<Wallet className="w-6 h-6" />}
                title={lang === "bn" ? "এখনো কোনো বেতন বা জরিমানা লেনদেন হয়নি" : "No wallet transactions yet"}
                subtitle={
                  lang === "bn"
                    ? "মালিক বেতন, অগ্রিম বা বোনাস দিলে সাথে সাথে এখানে হিসাব যোগ হবে।"
                    : "Salary payouts, advances, bonuses, and deductions will appear here."
                }
              />
            ) : (
              <div className="divide-y divide-slate-200 dark:divide-[#24334F]">
                {walletTransactions.map((tx) => (
                  <div key={tx.id} className="py-3.5 flex items-center justify-between gap-3 text-xs">
                    <div>
                      <div className="font-bold text-sm">
                        <span className="font-mono-tabular text-xs text-slate-500 mr-1.5">{tx.txCode}</span>
                        {tx.reasonCategory}
                      </div>
                      <div className="text-slate-500 mt-0.5">
                        {tx.note} · {formatDateDhaka(getDhakaDateParts(tx.createdAt).dateStr, lang, nf)} · {tx.method} · {tx.paymentStatus}
                      </div>
                    </div>
                    <div
                      className={`text-sm font-extrabold font-mono-tabular ${
                        tx.type === "FINE_CUT"
                          ? "text-rose-500"
                          : tx.type === "BONUS" || tx.type === "OVERTIME" || tx.type === "ADJUSTMENT"
                            ? "text-[#34D399]"
                            : "text-emerald-600 dark:text-[#34D399]"
                      }`}
                    >
                      {tx.type === "FINE_CUT"
                        ? `-${formatCurrencyBDT(tx.amountBdt, nf, 0)}`
                        : tx.type === "BONUS" || tx.type === "OVERTIME" || tx.type === "ADJUSTMENT"
                          ? `+${formatCurrencyBDT(tx.amountBdt, nf, 0)}`
                          : `Paid ${formatCurrencyBDT(tx.amountBdt, nf, 0)}`}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </motion.div>
        )}

        {/* TAB 3: RAISE REQUEST & SOS */}
        {empTab === "REQUESTS" && (
          <motion.div
            key="REQUESTS"
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.2 }}
            className="grid grid-cols-1 lg:grid-cols-2 gap-6"
          >
            <form
              onSubmit={handleRaiseRequest}
              className="rounded-2xl stm-card p-4 sm:p-5 space-y-3.5"
            >
              <div className="flex items-center gap-2">
                <FileText className="w-4 h-4 text-emerald-600 dark:text-[#34D399]" />
                <h2 className="text-sm font-bold">
                  {lang === "bn" ? "মালিকের কাছে আবেদন পাঠান" : "Raise Request to Owner / Admin"}
                </h2>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <select
                  value={reqType}
                  onChange={(e) => setReqType(e.target.value as RequestType)}
                  className="h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-xs"
                >
                  <option value="CLOSE_SHOP">{lang === "bn" ? "দোকান বন্ধের অনুমতি" : "Close Shop Permission"}</option>
                  <option value="LEAVE">{lang === "bn" ? "ছুটির আবেদন" : "Leave Request"}</option>
                  <option value="OUTSIDE_WORK">{lang === "bn" ? "বাইরে কাজের অনুমতি" : "Outside Business Errand"}</option>
                  <option value="TIME_CORRECTION">{lang === "bn" ? "সময় সংশোধন" : "Attendance Time Correction"}</option>
                  <option value="SHIFT_CHANGE">{lang === "bn" ? "শিফট পরিবর্তন" : "Shift Change Request"}</option>
                  <option value="LATE_NOTICE">{lang === "bn" ? "দেরিতে আসার নোটিশ" : "Late Arrival Notice"}</option>
                  <option value="EARLY_LEAVE">{lang === "bn" ? "আগে যাওয়ার অনুমতি" : "Early Leave Request"}</option>
                  <option value="ADVANCE_SALARY">{lang === "bn" ? "অগ্রিম বেতন আবেদন" : "Advance Salary Request"}</option>
                  <option value="PAYMENT_REQUEST">{lang === "bn" ? "বেতন পরিশোধ আবেদন" : "Salary Payment Request"}</option>
                  <option value="OTHER">{lang === "bn" ? "অন্যান্য" : "Other Request"}</option>
                </select>
                {reqType === "ADVANCE_SALARY" || reqType === "PAYMENT_REQUEST" ? (
                  <input
                    type="number"
                    min="1"
                    value={reqAmount}
                    onChange={(e) => setReqAmount(e.target.value)}
                    placeholder={lang === "bn" ? "টাকা (৳)" : "Amount (৳)"}
                    className="h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-xs font-mono-tabular"
                  />
                ) : (
                  <input
                    type="number"
                    min="0"
                    value={reqMinutes}
                    onChange={(e) => setReqMinutes(e.target.value)}
                    placeholder={lang === "bn" ? "সময় (মিনিট)" : "Minutes"}
                    className="h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-xs font-mono-tabular"
                  />
                )}
              </div>

              <input
                type="text"
                required
                value={reqTitle}
                onChange={(e) => setReqTitle(e.target.value)}
                placeholder={lang === "bn" ? "আবেদনের বিষয় লিখুন..." : "Request subject..."}
                className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-xs"
              />
              <textarea
                rows={3}
                required
                value={reqReason}
                onChange={(e) => setReqReason(e.target.value)}
                placeholder={lang === "bn" ? "বিস্তারিত কারণ লিখুন..." : "Explain reason & details..."}
                className="w-full p-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-xs"
              />

              <button
                type="submit"
                disabled={busy}
                className="w-full min-h-[44px] rounded-xl stm-btn-primary text-white text-xs font-bold"
              >
                {lang === "bn" ? "আবেদন জমা দিন" : "Submit Request"}
              </button>

              {(() => {
                const visibleRequests = requests.filter(
                  (r) => !dismissedRequestIds.includes(r.id)
                );
                const handledIds = visibleRequests
                  .filter((r) => r.status !== "PENDING")
                  .map((r) => r.id);
                if (visibleRequests.length === 0) return null;
                return (
                  <div className="pt-3 border-t border-[#D5DFEC] dark:border-[#24334F] space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-bold text-slate-500">
                        {lang === "bn" ? "আপনার আবেদনসমূহ" : "Your Applications"}
                      </span>
                      {handledIds.length > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            const next = dismissMultipleRequestIds(currentUser.id, handledIds);
                            setDismissedRequestIds(next);
                            onToast(
                              lang === "bn"
                                ? "নিষ্পত্তিকৃত আবেদন তালিকা থেকে মুছে ফেলা হয়েছে।"
                                : "Handled requests cleared from list."
                            );
                          }}
                          className="px-2 py-0.5 rounded-lg border border-rose-500/30 text-rose-500 hover:bg-rose-500/10 text-[10px] font-bold inline-flex items-center gap-1"
                        >
                          <Trash2 className="w-3 h-3" />
                          <span>{lang === "bn" ? "পুরনো মুছুন" : "Clear Handled"}</span>
                        </button>
                      )}
                    </div>
                    <div className="space-y-2 max-h-60 overflow-y-auto">
                      {visibleRequests.map((r) => (
                        <div key={r.id} className="text-xs flex items-center justify-between gap-2 py-1.5">
                          <div className="min-w-0">
                            <div className="font-semibold truncate">
                              <span className="font-mono-tabular text-slate-500 mr-1.5">{r.requestCode}</span>
                              {r.title}
                            </div>
                            {r.adminReply && <div className="text-[11px] text-slate-500 truncate">{r.adminReply}</div>}
                            {r.history && r.history.length > 0 && (
                              <div className="text-[10px] font-mono-tabular text-slate-400">
                                {r.history.map((h) => `${h.action} (${h.actorName})`).join(" → ")}
                              </div>
                            )}
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <span
                              className={`font-bold shrink-0 ${
                                r.status === "APPROVED"
                                  ? "text-emerald-600 dark:text-[#34D399]"
                                  : r.status === "REJECTED"
                                    ? "text-rose-500"
                                    : "text-amber-500"
                              }`}
                            >
                              {r.status}
                            </span>
                            {r.status === "PENDING" ? (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={async () => {
                                  setBusy(true);
                                  try {
                                    await cancelEmployeeRequestApi(token, r.id);
                                    onToast(
                                      lang === "bn"
                                        ? "আবেদন সফলভাবে তুলে নেওয়া হয়েছে।"
                                        : "Request withdrawn successfully."
                                    );
                                    await onRefresh();
                                    void syncToCloudNow().catch(() => undefined);
                                  } catch (err) {
                                    onToast(err instanceof Error ? err.message : "Failed to withdraw");
                                  } finally {
                                    setBusy(false);
                                  }
                                }}
                                className="px-2 py-1 rounded-lg border border-rose-500/30 text-rose-500 hover:bg-rose-500/10 text-[11px] font-bold inline-flex items-center gap-1 transition-colors shrink-0"
                              >
                                <Trash2 className="w-3 h-3" />
                                <span>{lang === "bn" ? "তুলে নিন" : "Withdraw"}</span>
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => {
                                  const next = dismissRequestId(currentUser.id, r.id);
                                  setDismissedRequestIds(next);
                                  onToast(
                                    lang === "bn"
                                      ? "আবেদনটি তালিকা থেকে মুছে ফেলা হয়েছে।"
                                      : "Application removed from list."
                                  );
                                }}
                                className="px-2 py-1 rounded-lg border border-rose-500/30 text-rose-500 hover:bg-rose-500/10 text-[11px] font-bold inline-flex items-center gap-1 transition-colors shrink-0"
                              >
                                <Trash2 className="w-3 h-3" />
                                <span>{lang === "bn" ? "মুছুন" : "Remove"}</span>
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })()}
            </form>

            {/* SOS + Notices */}
            <div className="space-y-5">
              <div className="rounded-2xl border border-[#D5DFEC] dark:border-[#24334F] bg-white dark:bg-[#131C31] p-5 space-y-3">
                <div className="flex items-center gap-2 text-rose-500">
                  <ShieldAlert className="w-4 h-4" />
                  <h2 className="text-sm font-bold">
                    {lang === "bn" ? "মালিককে জরুরি SOS / মেসেজ পাঠান" : "Quick SOS / Alert to Owner"}
                  </h2>
                </div>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={sosMsg}
                    onChange={(e) => setSosMsg(e.target.value)}
                    placeholder={lang === "bn" ? "জরুরি বার্তা লিখুন..." : "Write urgent alert..."}
                    className="flex-1 h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-xs"
                  />
                  <button
                    type="button"
                    disabled={busy || !sosMsg.trim()}
                    onClick={async () => {
                      setBusy(true);
                      try {
                        await sendSosEmployeeApi(token, {
                          title: `${currentUser.name} Urgent SOS`,
                          body: sosMsg.trim(),
                        });
                        setSosMsg("");
                        onToast(
                          lang === "bn"
                            ? firebaseUser
                              ? "মালিকের কাছে SOS পাঠানো হয়েছে।"
                              : "SOS সেভ হয়েছে — মালিকের ফোনে পাঠাতে 'লাইভ সিঙ্ক' চালু করুন!"
                            : firebaseUser
                              ? "SOS dispatched!"
                              : "Saved locally — enable Live Sync to send to Owner!"
                        );
                        await onRefresh();
                        void syncToCloudNow().catch(() => undefined);
                      } catch (err) {
                        onToast(err instanceof Error ? err.message : "SOS failed");
                      } finally {
                        setBusy(false);
                      }
                    }}
                    className="h-10 px-4 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold shrink-0"
                  >
                    <Send className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {(() => {
                const visibleNotices = notices.filter(
                  (n) => !dismissedNoticeIds.includes(n.id)
                );
                return (
                  <div className="rounded-2xl border border-[#D5DFEC] dark:border-[#24334F] bg-white dark:bg-[#131C31] p-5 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Bell className="w-4 h-4 text-emerald-600 dark:text-[#34D399]" />
                        <h2 className="text-sm font-bold">
                          {lang === "bn" ? "মালিকের নোটিশ ও ঘোষণা" : "Owner Notices & Alerts"}
                        </h2>
                      </div>
                      {visibleNotices.length > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            const next = dismissMultipleNoticeIds(
                              currentUser.id,
                              visibleNotices.map((n) => n.id)
                            );
                            setDismissedNoticeIds(next);
                            onToast(
                              lang === "bn"
                                ? "সব নোটিশ তালিকা থেকে সরানো হয়েছে।"
                                : "All notices cleared from list."
                            );
                          }}
                          className="px-2.5 py-1 rounded-lg border border-rose-500/30 text-rose-500 hover:bg-rose-500/10 text-[11px] font-bold inline-flex items-center gap-1"
                        >
                          <Trash2 className="w-3 h-3" />
                          <span>{lang === "bn" ? "সব মুছুন" : "Clear All"}</span>
                        </button>
                      )}
                    </div>
                    {visibleNotices.length === 0 ? (
                      <p className="py-8 text-center text-xs text-slate-500">
                        {lang === "bn" ? "কোনো নোটিশ নেই।" : "No notices yet."}
                      </p>
                    ) : (
                      <div className="divide-y divide-slate-200 dark:divide-[#24334F] max-h-64 overflow-y-auto">
                        {visibleNotices.map((n) => (
                          <div key={n.id} className="py-2.5 space-y-1 text-xs">
                            <div className="flex items-center justify-between gap-2">
                              <span
                                className={
                                  n.category === "FINE_NOTICE" || n.category === "URGENT"
                                    ? "font-bold text-rose-500"
                                    : "font-bold text-emerald-600 dark:text-[#34D399]"
                                }
                              >
                                {n.title}
                              </span>
                              <div className="flex items-center gap-1.5 shrink-0">
                                <span className="font-mono-tabular text-[11px] text-slate-500">
                                  {formatTimeDhaka(n.createdAt, lang, nf)}
                                </span>
                                <button
                                  type="button"
                                  title={lang === "bn" ? "নোটিশ মুছুন" : "Remove notice"}
                                  onClick={() => {
                                    const next = dismissNoticeId(currentUser.id, n.id);
                                    setDismissedNoticeIds(next);
                                  }}
                                  className="p-1 rounded-md text-slate-400 hover:text-rose-500 hover:bg-rose-500/10 transition-colors"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>
                            <p className="text-slate-600 dark:text-slate-300/90">{n.body}</p>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })()}
            </div>
          </motion.div>
        )}
        </AnimatePresence>
      </main>

      <NotificationCenterModal
        open={notifOpen}
        onClose={() => setNotifOpen(false)}
        lang={lang}
        nf={nf}
        onToast={onToast}
      />

      <LiveFaceVerifyModal
        open={Boolean((activeSession && presenceChallenge) || manualFaceModalOpen)}
        lang={lang}
        nf={nf}
        employeeName={currentUser.name}
        enrolledDescriptor={currentUser.faceDescriptor}
        faceEnrolledAt={currentUser.faceEnrolledAt}
        shopLat={shop.latitude}
        shopLng={shop.longitude}
        geofenceRadius={shop.geofenceRadius}
        isMandatoryChallenge={Boolean(activeSession && presenceChallenge)}
        remainingGraceSec={presenceChallenge?.remainingSec ?? PRESENCE_GRACE_SEC}
        onEnrollFace={async (descriptor) => {
          await enrollEmployeeFaceApi(token, descriptor);
          await onRefresh();
          void syncToCloudNow().catch(() => undefined);
        }}
        onClose={() => setManualFaceModalOpen(false)}
        onEndShiftInstead={() => {
          setManualFaceModalOpen(false);
          setPresenceChallenge(null);
          void handleClockToggle();
        }}
        onVerified={async (res) => {
          const ts = Date.now();
          lastActivityAtRef.current = ts;
          lastValidGpsAtRef.current = ts;
          lastFaceRemindAtRef.current = 0;
          setLastActivityAtMs(ts);
          notifyNativeFaceVerified(ts);
          presenceChallengeRef.current = null;
          setPresenceChallenge(null);
          setManualFaceModalOpen(false);
          try {
            localStorage.setItem(lastActivityStorageKey, String(ts));
            localStorage.removeItem(faceChallengeStorageKey);
          } catch {
            // ignore
          }
          if (activeSessionRef.current) {
            await recordEmployeeHeartbeatApi(token, {
              latitude: res.latitude,
              longitude: res.longitude,
              accuracy: res.accuracy,
              distanceMeters: res.distanceMeters ?? undefined,
              presenceVerified: true,
              verificationMethod:
                res.method === "FALLBACK_GPS" ? "FALLBACK_GPS" : "LIVE_FACE_GPS",
              clientTimestampMs: ts,
            }).catch(() => undefined);
          }
          triggerBurst();
          onToast(
            res.justEnrolled
              ? lang === "bn"
                ? "✅ আপনার ১২৮-ডি AI ফেস প্রোফাইল সফলভাবে নিবন্ধন ও যাচাই সম্পন্ন হয়েছে!"
                : "✅ 128-D AI face profile enrolled & verified!"
              : lang === "bn"
                ? `✅ লাইভ AI ফেস ম্যাচ${res.matchScorePct ? ` (${res.matchScorePct}%)` : ""} ও লোকেশন যাচাই সম্পন্ন হয়েছে!`
                : `✅ Live AI face match${res.matchScorePct ? ` (${res.matchScorePct}%)` : ""} & GPS verified!`
          );
          await onRefresh();
          void syncToCloudNow().catch(() => undefined);
        }}
      />

      <SalarySlipModal
        open={salarySlipOpen}
        onClose={() => setSalarySlipOpen(false)}
        lang={lang}
        nf={nf}
        shop={shop}
        employee={currentUser}
        stats={stats}
        attendanceLogs={attendanceLogs}
        walletTransactions={walletTransactions}
        onToast={onToast}
      />

      <ThemeStudioModal
        open={themeStudioOpen}
        onClose={() => setThemeStudioOpen(false)}
        lang={lang}
        isDarkTheme={prefs.theme === "dark"}
        onToggleTheme={onToggleTheme}
        onToggleLanguage={onToggleLanguage}
        onRefresh={() => void onRefresh()}
        onToast={(msg) => {
          triggerBurst();
          onToast(msg);
        }}
        extraControls={
          <VoiceAlertToggleButton lang={lang} onToast={onToast} />
        }
      />

      <CelebrationBurst triggerKey={burstKey} />

      {/* Mobile Fixed Thumb-Zone Bottom Navigation Bar (High-Opacity Anti-Overlap Glass) */}
      <nav
        aria-label={lang === "bn" ? "মোবাইল মেনু" : "Mobile navigation"}
        className="lg:hidden fixed bottom-0 left-0 right-0 z-40 min-h-[64px] pb-[env(safe-area-inset-bottom,0px)] stm-glass-nav border-t shadow-[0_-8px_28px_rgba(15,23,42,0.12)] dark:shadow-[0_-8px_32px_rgba(0,0,0,0.65)] grid grid-cols-4 items-center px-2 py-1 no-print"
      >
        {(
          [
            { key: "ATTENDANCE", label: lang === "bn" ? "হাজিরা" : "Home", Icon: Clock },
            { key: "WALLET", label: lang === "bn" ? "ওয়ালেট" : "Wallet", Icon: Wallet },
            { key: "REQUESTS", label: lang === "bn" ? "আবেদন" : "Requests", Icon: Send },
          ] as const
        ).map(({ key, label, Icon }) => {
          const active = empTab === key;
          return (
            <button
              key={key}
              type="button"
              onClick={() => {
                setEmpTab(key);
                window.scrollTo({ top: document.body.scrollHeight * 0.45, behavior: "smooth" });
              }}
              className={`relative min-h-[48px] mx-0.5 rounded-xl flex flex-col items-center justify-center gap-0.5 transition-transform active:scale-95 ${
                active
                  ? "stm-accent-text font-bold"
                  : "text-slate-600 dark:text-slate-400"
              }`}
            >
              {active && (
                <motion.span
                  layoutId="empMobileNavPill"
                  transition={{ type: "spring", stiffness: 420, damping: 32 }}
                  className="absolute inset-0 rounded-xl bg-[var(--stm-accent-soft)] border border-[var(--stm-hero-border)]"
                />
              )}
              <Icon className="w-5 h-5 relative z-10" />
              <span className="text-[11px] leading-tight truncate relative z-10">{label}</span>
            </button>
          );
        })}
        <motion.button
          type="button"
          whileTap={{ scale: 0.94 }}
          onClick={() => setSalarySlipOpen(true)}
          className="min-h-[48px] mx-0.5 rounded-xl flex flex-col items-center justify-center gap-0.5 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/10 font-semibold"
        >
          <FileText className="w-5 h-5" />
          <span className="text-[11px] leading-tight truncate">
            {lang === "bn" ? "স্লিপ" : "Slip"}
          </span>
        </motion.button>
      </nav>
    </div>
  );
};
