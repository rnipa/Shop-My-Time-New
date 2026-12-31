import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  AlertTriangle,
  BarChart3,
  Calculator,
  CalendarClock,
  Camera,
  ClipboardList,
  Clock,
  Cloud,
  Copy,
  Download,
  Edit3,
  Eye,
  EyeOff,
  FileSpreadsheet,
  FileText,
  History,
  Lock,
  LogIn,
  LogOut,
  MapPin,
  Megaphone,
  MinusCircle,
  Moon,
  MoreHorizontal,
  Palette,
  Plus,
  PlusCircle,
  Printer,
  RefreshCw,
  RotateCcw,
  ScanFace,
  Search,
  Send,
  Settings,
  Share2,
  Shield,
  ShieldAlert,
  Store,
  Sun,
  Trash2,
  Unlock,
  Upload,
  UserCog,
  UserPlus,
  Users,
  Wallet,
  X,
} from "lucide-react";
import {
  addEmployeeAdminApi,
  adminEnrollEmployeeFaceApi,
  clearResolvedRequestsAdminApi,
  closeStaleAttendanceAdminApi,
  createWalletTxAdminApi,
  deleteAttendanceAdminApi,
  deleteEmployeeAdminApi,
  deleteNoticeAdminApi,
  deleteRequestAdminApi,
  exportShopBackupApi,
  exportSyncCodeApi,
  restoreShopBackupApi,
  reviewRequestAdminApi,
  sendNoticeAdminApi,
  toggleEmployeeAttendanceAdminApi,
  updateAttendanceAdminApi,
  updateEmployeeAdminApi,
  updateShopAdminApi,
} from "../services/teamApi";
import { AppPreferences } from "../types/domain";
import {
  AttendanceStatus,
  NoticeCategory,
  PaymentMethod,
  PaymentStatus,
  SalaryType,
  ShiftTemplate,
  StaffStatus,
  TeamAttendanceLog,
  TeamMember,
  WalletTxType,
  WorkspaceSnapshot,
} from "../types/team";
import {
  dhakaDateTimeToEpoch,
  formatCurrencyBDT,
  formatDateDhaka,
  formatDurationCompact,
  formatNumber,
  formatTimeDhaka,
  getDhakaDateParts,
} from "../utils/dhakaTime";
import {
  formatIntegrityFlagLabel,
  getLogIntegrityFlags,
} from "../utils/antiCheat";
import {
  isLegacyFaceDescriptor,
  isNeuralFaceDescriptor,
  isValidFaceDescriptor,
} from "../utils/faceBiometrics";
import { User, onAuthStateChanged } from "firebase/auth";
import { auth } from "../firebase/firebase";
import {
  createV3Tracker,
  deleteV3EmployeeFromCloud,
  deleteV3NoticeFromCloud,
  deleteV3RequestFromCloud,
  deleteV3RequestsFromCloud,
  pushAdminSnapshotToCloud,
  startV3GoogleSignIn,
  subscribeV3ShopCloud,
  switchV3GoogleAccount,
} from "../firebase/v3CloudSync";
import { downloadTextFile } from "../engine/exporter";
import {
  getSystemNotificationPermission,
  requestSystemNotificationPermission,
  triggerSystemNotification,
} from "../utils/notifications";
import {
  NotificationBellButton,
  NotificationCenterModal,
  useAlertCenterState,
} from "./NotificationCenterModal";
import { TeamCharts } from "./TeamCharts";
import { LiveFaceVerifyModal } from "./LiveFaceVerifyModal";
import { SalarySlipModal } from "./SalarySlipModal";
import {
  AdminPinOverlay,
  AdminPinSettingsModal,
  hasAdminPinConfigured,
} from "./AdminPinLock";
import {
  AttendanceHeatmapCalendar,
  CelebrationBurst,
  ColorPalettePicker,
  EmployeeAvatar,
  EmptyStateCard,
  ThemeStudioModal,
} from "./UiEnhancements";
import { MonthlyPayrollReportModal } from "./MonthlyPayrollReportModal";
import {
  AutoBackupAndAndroidCard,
  VoiceAlertToggleButton,
} from "./AutoBackupAndAndroidCard";
import { saveAutoBackupSnapshot } from "../utils/autoBackup";
import { triggerVoiceAlert } from "../utils/voiceAlerts";

type AdminNavTab = "OVERVIEW" | "EMPLOYEES" | "REPORTS" | "SHIFTS" | "REQUESTS" | "SETTINGS";

const WEEKDAY_NAMES_EN = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const WEEKDAY_NAMES_BN = ["রবি", "সোম", "মঙ্গল", "বুধ", "বৃহঃ", "শুক্র", "শনি"];

function toDhakaDateInputValue(ms: number): string {
  return getDhakaDateParts(ms).dateStr;
}

function toDhakaTimeInputValue(ms: number): string {
  const { hour, minute } = getDhakaDateParts(ms);
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

interface AdminWorkspaceProps {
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

export const AdminWorkspace: React.FC<AdminWorkspaceProps> = ({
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
  const {
    shop,
    currentUser,
    employees,
    attendanceLogs,
    walletTransactions,
    requests,
    notices,
    shopEvents,
    auditLogs,
    statsByEmployee,
    dailyChart,
  } = snapshot;

  const [tab, setTab] = useState<AdminNavTab>("OVERVIEW");
  const [busy, setBusy] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [themeStudioOpen, setThemeStudioOpen] = useState(false);
  const [burstKey, setBurstKey] = useState(0);
  const triggerBurst = useCallback(() => setBurstKey((k) => k + 1), []);
  const { unreadCount } = useAlertCenterState();
  const [firebaseUser, setFirebaseUser] = useState<User | null>(() => auth.currentUser);
  const [cloudSyncStatus, setCloudSyncStatus] = useState<"DISCONNECTED" | "SYNCING" | "LIVE" | "ERROR">(
    auth.currentUser ? "SYNCING" : "DISCONNECTED"
  );
  const [cloudSyncError, setCloudSyncError] = useState("");
  const cloudTrackerRef = useRef(createV3Tracker());
  const snapshotRef = useRef(snapshot);
  snapshotRef.current = snapshot;
  const [cloudRetryTick, setCloudRetryTick] = useState(0);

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
    if (getSystemNotificationPermission() === "default") {
      void requestSystemNotificationPermission();
    }
  }, []);

  const syncAdminToCloudNow = useCallback(async () => {
    const u = auth.currentUser;
    if (!u) return;
    await pushAdminSnapshotToCloud(u, snapshotRef.current, cloudTrackerRef.current);
    setCloudSyncStatus("LIVE");
    setCloudSyncError("");
  }, []);

  // Cross-device Firestore live subscription: push/verify shop & owner member FIRST, then attach listeners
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
        await pushAdminSnapshotToCloud(firebaseUser, snapshotRef.current, tracker);
        if (!active) return;

        unsubCloud = subscribeV3ShopCloud({
          shopId: shop.id,
          employeeId: currentUser.id,
          isAdmin: true,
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

  // Push Admin edits automatically whenever any entity mutates (not just array length!)
  const empSig = useMemo(
    () => employees.map((e) => `${e.id}:${e.updatedAt}`).join(","),
    [employees]
  );
  const noticeSig = useMemo(
    () => notices.slice(0, 40).map((n) => n.id).join(","),
    [notices]
  );
  const reqSig = useMemo(
    () => requests.slice(0, 60).map((r) => `${r.id}:${r.status}:${r.updatedAt}`).join(","),
    [requests]
  );
  const attSig = useMemo(
    () => attendanceLogs.slice(0, 40).map((a) => `${a.id}:${a.status}:${a.updatedAt}`).join(","),
    [attendanceLogs]
  );
  const walletSig = useMemo(
    () => walletTransactions.slice(0, 40).map((w) => w.id).join(","),
    [walletTransactions]
  );

  useEffect(() => {
    if (!firebaseUser) return;
    const timer = window.setTimeout(() => {
      void pushAdminSnapshotToCloud(firebaseUser, snapshotRef.current, cloudTrackerRef.current)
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
    shop.updatedAt,
    empSig,
    noticeSig,
    reqSig,
    attSig,
    walletSig,
  ]);

  // Real-time Top-Bar Notifications for Incoming Staff Requests, SOS, & GPS Arrivals/Departures
  const seenNoticesRef = useRef<Set<string> | null>(null);
  const seenRequestsRef = useRef<Set<string> | null>(null);
  const prevEmpCheckMapRef = useRef<Record<string, boolean> | null>(null);

  useEffect(() => {
    const adminNotices = notices.filter(
      (n) => n.targetEmployeeId === "ADMINS" || n.category === "SOS"
    );
    if (seenNoticesRef.current === null) {
      let raw: string | null = null;
      let persisted: string[] = [];
      try {
        raw = localStorage.getItem(`stm_admin_seen_ntc_${shop.id}`);
        persisted = raw ? (JSON.parse(raw) as string[]) : [];
      } catch {
        persisted = [];
      }
      if (raw === null) {
        seenNoticesRef.current = new Set(adminNotices.map((n) => n.id));
        try {
          localStorage.setItem(
            `stm_admin_seen_ntc_${shop.id}`,
            JSON.stringify(Array.from(seenNoticesRef.current).slice(-120))
          );
        } catch {
          // ignore
        }
        return;
      }
      const cutoff = Date.now() - 24 * 3600 * 1000;
      seenNoticesRef.current = new Set([
        ...persisted,
        ...adminNotices.filter((n) => n.createdAt < cutoff).map((n) => n.id),
      ]);
    }

    const newAdminNotices = adminNotices.filter((n) => !seenNoticesRef.current?.has(n.id));
    if (newAdminNotices.length > 0) {
      for (const n of newAdminNotices.slice(0, 4)) {
        seenNoticesRef.current.add(n.id);
        const isUrgent = n.category === "SOS" || n.category === "URGENT";
        void triggerSystemNotification({
          title: n.title,
          body: n.body,
          type: "CLOUD_ALERT",
          severity: isUrgent ? "urgent" : "info",
          requireInteraction: isUrgent,
          force: true,
          tag: `adm-ntc-${n.id}`,
          senderName: n.senderName,
        });
        onToast(`${n.title}`);
      }
      try {
        localStorage.setItem(
          `stm_admin_seen_ntc_${shop.id}`,
          JSON.stringify(Array.from(seenNoticesRef.current).slice(-120))
        );
      } catch {
        // ignore
      }
    }
  }, [notices, shop.id, onToast]);

  useEffect(() => {
    const pendingList = requests.filter((r) => r.status === "PENDING");
    if (seenRequestsRef.current === null) {
      let raw: string | null = null;
      let persisted: string[] = [];
      try {
        raw = localStorage.getItem(`stm_admin_seen_req_${shop.id}`);
        persisted = raw ? (JSON.parse(raw) as string[]) : [];
      } catch {
        persisted = [];
      }
      if (raw === null) {
        seenRequestsRef.current = new Set(pendingList.map((r) => r.id));
        try {
          localStorage.setItem(
            `stm_admin_seen_req_${shop.id}`,
            JSON.stringify(Array.from(seenRequestsRef.current).slice(-120))
          );
        } catch {
          // ignore
        }
        return;
      }
      const cutoff = Date.now() - 24 * 3600 * 1000;
      seenRequestsRef.current = new Set([
        ...persisted,
        ...pendingList.filter((r) => r.createdAt < cutoff).map((r) => r.id),
      ]);
    }

    const freshReqs = pendingList.filter((r) => !seenRequestsRef.current?.has(r.id));
    if (freshReqs.length > 0) {
      for (const r of freshReqs.slice(0, 3)) {
        seenRequestsRef.current.add(r.id);
        void triggerSystemNotification({
          title:
            lang === "bn"
              ? `নতুন কর্মী আবেদন: ${r.employeeName}`
              : `New Staff Request: ${r.employeeName}`,
          body: `${r.title} — ${r.reason}`,
          type: "CLOUD_ALERT",
          severity: r.type === "CLOSE_SHOP" ? "urgent" : "warning",
          requireInteraction: r.type === "CLOSE_SHOP",
          force: true,
          tag: `adm-req-${r.id}`,
          senderName: r.employeeName,
        });
        triggerVoiceAlert(
          r.type === "CLOSE_SHOP" ? "urgent" : "request",
          lang === "bn"
            ? `${r.employeeName} একটি নতুন আবেদন পাঠিয়েছেন`
            : `New request from ${r.employeeName}`,
          lang
        );
        onToast(
          lang === "bn"
            ? `${r.employeeName} নতুন আবেদন পাঠিয়েছেন: ${r.title}`
            : `New request from ${r.employeeName}: ${r.title}`
        );
      }
      try {
        localStorage.setItem(
          `stm_admin_seen_req_${shop.id}`,
          JSON.stringify(Array.from(seenRequestsRef.current).slice(-120))
        );
      } catch {
        // ignore
      }
    }
  }, [requests, shop.id, lang, onToast]);

  useEffect(() => {
    const currentMap: Record<string, boolean> = {};
    for (const e of employees) {
      if (e.role === "EMPLOYEE") currentMap[e.id] = e.isCheckedIn;
    }
    if (prevEmpCheckMapRef.current === null) {
      prevEmpCheckMapRef.current = currentMap;
      return;
    }
    for (const e of employees) {
      if (e.role !== "EMPLOYEE") continue;
      const wasIn = prevEmpCheckMapRef.current[e.id];
      if (typeof wasIn === "boolean" && wasIn !== e.isCheckedIn) {
        void triggerSystemNotification({
          title: e.isCheckedIn
            ? lang === "bn"
              ? `${e.name} দোকানে Check-In করেছেন`
              : `${e.name} Checked In`
            : lang === "bn"
              ? `${e.name} দোকান থেকে Check-Out করেছেন`
              : `${e.name} Checked Out`,
          body: `${e.position} (${e.employeeCode})`,
          type: e.isCheckedIn ? "GPS_ARRIVAL" : "GPS_DEPARTURE",
          severity: e.isCheckedIn ? "success" : "warning",
          force: true,
          tag: `adm-chk-${e.id}-${e.isCheckedIn ? "in" : "out"}`,
        });
        triggerVoiceAlert(
          e.isCheckedIn ? "checkin" : "checkout",
          e.isCheckedIn
            ? lang === "bn"
              ? `${e.name} দোকানে প্রবেশ করেছেন`
              : `${e.name} checked in`
            : lang === "bn"
              ? `${e.name} দোকান থেকে বের হয়েছেন`
              : `${e.name} checked out`,
          lang
        );
      }
    }
    prevEmpCheckMapRef.current = currentMap;
  }, [employees, lang]);

  const handleConnectGoogleSync = async () => {
    try {
      const mode = await startV3GoogleSignIn();
      if (mode === "popup") {
        onToast(
          lang === "bn"
            ? "Google লাইভ সিঙ্ক চালু হয়েছে! এখন সব কর্মচারীর ফোনে সাথে সাথে নোটিফিকেশন যাবে।"
            : "Google Live Sync enabled! Staff phones will now sync in real time."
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

  const handleCopyQuickSyncCode = async () => {
    try {
      const res = await exportSyncCodeApi(token);
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(res.code);
      }
      onToast(
        lang === "bn"
          ? "দোকান সিঙ্ক কোড কপি হয়েছে! কর্মচারীর ফোনে লগইন পেজে ইম্পোর্ট করুন।"
          : "Shop Sync Code copied! Paste it on the staff login screen."
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Failed to copy Sync Code");
    }
  };

  // Employee filters
  const [empSearch, setEmpSearch] = useState("");
  const [empStatusFilter, setEmpStatusFilter] = useState<"ALL" | StaffStatus>("ALL");

  // Add / Edit Employee Modal
  const [empModalOpen, setEmpModalOpen] = useState(false);
  const [editingEmp, setEditingEmp] = useState<TeamMember | null>(null);
  const [fName, setFName] = useState("");
  const [fUserId, setFUserId] = useState("");
  const [fPassword, setFPassword] = useState("");
  const [fPosition, setFPosition] = useState("Sales Executive");
  const [fPhone, setFPhone] = useState("");
  const [fJoiningDate, setFJoiningDate] = useState(getDhakaDateParts(nowMs).dateStr);
  const [fResponsibilities, setFResponsibilities] = useState("");
  const [fSalaryType, setFSalaryType] = useState<SalaryType>("MONTHLY");
  const [fShiftId, setFShiftId] = useState(shop.shifts?.[0]?.id ?? "shift-full");
  const [fShiftName, setFShiftName] = useState("Full Day");
  const [fShiftStart, setFShiftStart] = useState(shop.preferredStart || "09:00");
  const [fShiftEnd, setFShiftEnd] = useState(shop.preferredEnd || "21:00");
  const [fWorkingHours, setFWorkingHours] = useState("10");
  const [fBreakMins, setFBreakMins] = useState("60");
  const [fWeeklyHoliday, setFWeeklyHoliday] = useState("5");
  const [fHourlyRate, setFHourlyRate] = useState("120");
  const [fDailySalary, setFDailySalary] = useState("500");
  const [fMonthlySalary, setFMonthlySalary] = useState("15000");
  const [fCanManual, setFCanManual] = useState(true);
  const [fCanCloseShop, setFCanCloseShop] = useState(false);
  const [fStatus, setFStatus] = useState<StaffStatus>("ACTIVE");
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [removingEmpId, setRemovingEmpId] = useState<string | null>(null);
  const [faceScanTarget, setFaceScanTarget] = useState<{
    emp: TeamMember;
    mode: "ADMIN_ENROLL" | "ADMIN_VERIFY";
  } | null>(null);
  const [showEmpPass, setShowEmpPass] = useState(false);
  const [syncModalCode, setSyncModalCode] = useState<string | null>(null);

  // Wallet Transaction Modal
  const [walletModal, setWalletModal] = useState<{
    emp: TeamMember;
    type: WalletTxType;
  } | null>(null);
  const [wType, setWType] = useState<WalletTxType>("SALARY_PAYOUT");
  const [wAmount, setWAmount] = useState("");
  const [wMethod, setWMethod] = useState<PaymentMethod>("CASH");
  const [wPayStatus, setWPayStatus] = useState<PaymentStatus>("COMPLETED");
  const [wReason, setWReason] = useState("");
  const [wNote, setWNote] = useState("");
  const [wTxId, setWTxId] = useState("");

  // Optional Admin 4-Digit PIN Lock
  const [pinEnabled, setPinEnabled] = useState(() => hasAdminPinConfigured(shop.id));
  const [pinLocked, setPinLocked] = useState(() => hasAdminPinConfigured(shop.id));
  const [pinSettingsOpen, setPinSettingsOpen] = useState(false);

  // 1-Click Salary Slip Modal (PNG / Print-PDF / WhatsApp)
  const [salarySlipEmp, setSalarySlipEmp] = useState<TeamMember | null>(null);
  // Monthly Closing & Payroll P&L Report Modal
  const [monthlyReportOpen, setMonthlyReportOpen] = useState(false);
  // Decluttered employee card secondary action dropdown
  const [openActionMenuId, setOpenActionMenuId] = useState<string | null>(null);

  // Silent rolling auto-backup snapshot (every 6 hours while Admin uses the dashboard)
  useEffect(() => {
    const timer = window.setTimeout(() => {
      void exportShopBackupApi(token)
        .then((data) => {
          if (data && typeof data === "object") {
            saveAutoBackupSnapshot(
              shop.id,
              data as Record<string, unknown>,
              lang === "bn" ? "অটো ব্যাকআপ" : "Auto Backup",
              6 * 60 * 60 * 1000
            );
          }
        })
        .catch(() => undefined);
    }, 3500);
    return () => window.clearTimeout(timer);
  }, [shop.id, token, lang]);

  useEffect(() => {
    if (!openActionMenuId) return;
    const close = () => setOpenActionMenuId(null);
    window.addEventListener("click", close);
    return () => window.removeEventListener("click", close);
  }, [openActionMenuId]);

  // Interactive Salary Calculator Modal
  const [calcOpen, setCalcOpen] = useState(false);
  const [calcSalaryType, setCalcSalaryType] = useState<SalaryType>("MONTHLY");
  const [calcBaseAmount, setCalcBaseAmount] = useState("15000");
  const [calcDaysWorked, setCalcDaysWorked] = useState("26");
  const [calcHoursWorked, setCalcHoursWorked] = useState("240");
  const [calcOtHours, setCalcOtHours] = useState("10");
  const [calcBonus, setCalcBonus] = useState("500");
  const [calcDeductions, setCalcDeductions] = useState("0");

  // Full Employee Report Modal
  const [reportEmp, setReportEmp] = useState<TeamMember | null>(null);

  // Attendance Correction Edit Modal
  const [editAttLog, setEditAttLog] = useState<TeamAttendanceLog | null>(null);
  const [editAttInDate, setEditAttInDate] = useState("");
  const [editAttInTime, setEditAttInTime] = useState("");
  const [editAttOutDate, setEditAttOutDate] = useState("");
  const [editAttOutTime, setEditAttOutTime] = useState("");
  const [editAttStatus, setEditAttStatus] = useState<"APPROVED" | "REJECTED">("APPROVED");
  const [editAttNote, setEditAttNote] = useState("");

  // Report Filters
  const [reportSubView, setReportSubView] = useState<"SUMMARY" | "ATTENDANCE" | "LEDGER" | "AUDIT">("SUMMARY");
  const [reportFilterEmpId, setReportFilterEmpId] = useState<string>("ALL");
  const [reportFilterPos, setReportFilterPos] = useState<string>("ALL");
  const [reportFilterTxType, setReportFilterTxType] = useState<"ALL" | WalletTxType>("ALL");
  const [reportFilterAttStatus, setReportFilterAttStatus] = useState<"ALL" | AttendanceStatus>("ALL");
  const [reportFromDate, setReportFromDate] = useState<string>("");
  const [reportToDate, setReportToDate] = useState<string>("");
  const [reportTodayOnly, setReportTodayOnly] = useState<boolean>(false);

  // Shifts Management Modal / Editor
  const [shiftEditor, setShiftEditor] = useState<ShiftTemplate | null>(null);
  const [shName, setShName] = useState("Morning Shift");
  const [shStart, setShStart] = useState("09:00");
  const [shEnd, setShEnd] = useState("17:00");
  const [shBreak, setShBreak] = useState("30");
  const [shLateGrace, setShLateGrace] = useState("15");
  const [shEarlyGrace, setShEarlyGrace] = useState("15");
  const [shOtAfter, setShOtAfter] = useState("480");
  const [shHolidays, setShHolidays] = useState<number[]>([5]);

  // Requests & Notices state
  const [replyByReq, setReplyByReq] = useState<Record<string, string>>({});
  const [reqFilter, setReqFilter] = useState<"ALL" | "PENDING" | "HANDLED">("ALL");
  const [confirmClearRequests, setConfirmClearRequests] = useState(false);
  const [confirmClearNotices, setConfirmClearNotices] = useState(false);
  const [confirmDeleteReqId, setConfirmDeleteReqId] = useState<string | null>(null);
  const [noticeTarget, setNoticeTarget] = useState("ALL");
  const [noticeCat, setNoticeCat] = useState<NoticeCategory>("MOTIVATION");
  const [noticeTitle, setNoticeTitle] = useState("");
  const [noticeBody, setNoticeBody] = useState("");

  // Shop Settings state
  const [sName, setSName] = useState(shop.name);
  const [sPhone, setSPhone] = useState(shop.phone || "");
  const [sEmail, setSEmail] = useState(shop.email || "");
  const [sAddr, setSAddr] = useState(shop.address);
  const [sStart, setSStart] = useState(shop.preferredStart);
  const [sEnd, setSEnd] = useState(shop.preferredEnd);
  const [sHours, setSHours] = useState(String(shop.dailyTargetHours));
  const [sRadius, setSRadius] = useState(String(shop.geofenceRadius));
  const [sLat, setSLat] = useState(shop.latitude !== null ? String(shop.latitude) : "");
  const [sLng, setSLng] = useState(shop.longitude !== null ? String(shop.longitude) : "");
  const [sOtMult, setSOtMult] = useState(String(shop.overtimeMultiplier || 1.5));
  const [sLockManual, setSLockManual] = useState(shop.lockEmployeeManualCheckIn);
  const [sAutoGeo, setSAutoGeo] = useState(shop.autoGeofenceEnabled);
  const [sMotivation, setSMotivation] = useState(shop.motivationalMessage);

  const staffOnly = useMemo(() => employees.filter((e) => e.role === "EMPLOYEE"), [employees]);
  const activeStaff = useMemo(() => staffOnly.filter((e) => e.status === "ACTIVE"), [staffOnly]);
  const checkedInCount = useMemo(() => activeStaff.filter((e) => e.isCheckedIn).length, [activeStaff]);

  const todayDateStr = getDhakaDateParts(nowMs).dateStr;
  const presentTodayCount = useMemo(() => {
    const ids = new Set<string>();
    for (const l of attendanceLogs) {
      if (l.status !== "REJECTED" && getDhakaDateParts(l.checkInMs).dateStr === todayDateStr) {
        ids.add(l.employeeId);
      }
    }
    return ids.size;
  }, [attendanceLogs, todayDateStr]);
  const absentTodayCount = Math.max(0, activeStaff.length - presentTodayCount);

  const recentIntegrityAlerts = useMemo(() => {
    const cutoffMs = nowMs - 48 * 3600_000;
    const items: Array<{ log: TeamAttendanceLog; flags: ReturnType<typeof getLogIntegrityFlags> }> = [];
    for (const l of attendanceLogs) {
      if ((l.checkOutMs ?? l.checkInMs) < cutoffMs) continue;
      const flags = getLogIntegrityFlags(l);
      if (flags.length > 0) {
        items.push({ log: l, flags });
      }
    }
    return items;
  }, [attendanceLogs, nowMs]);

  const pendingRequests = useMemo(() => requests.filter((r) => r.status === "PENDING"), [requests]);
  const handledRequests = useMemo(() => requests.filter((r) => r.status !== "PENDING"), [requests]);
  const filteredRequests = useMemo(() => {
    if (reqFilter === "PENDING") return pendingRequests;
    if (reqFilter === "HANDLED") return handledRequests;
    return requests;
  }, [requests, pendingRequests, handledRequests, reqFilter]);

  const closeShopRequests = useMemo(
    () => pendingRequests.filter((r) => r.type === "CLOSE_SHOP"),
    [pendingRequests]
  );

  const positions = useMemo(() => {
    const set = new Set<string>();
    for (const e of staffOnly) if (e.position) set.add(e.position);
    return Array.from(set);
  }, [staffOnly]);

  const todayStatsByEmp = useMemo(() => {
    const map: Record<string, { minutes: number; sessions: number; hasLive: boolean; lateMins: number }> = {};
    for (const emp of staffOnly) {
      map[emp.id] = { minutes: 0, sessions: 0, hasLive: false, lateMins: 0 };
    }
    for (const l of attendanceLogs) {
      if (l.status === "REJECTED") continue;
      if (getDhakaDateParts(l.checkInMs).dateStr !== todayDateStr) continue;
      if (!map[l.employeeId]) {
        map[l.employeeId] = { minutes: 0, sessions: 0, hasLive: false, lateMins: 0 };
      }
      const endMs = l.checkOutMs ?? (l.status === "ACTIVE" ? nowMs : l.checkInMs);
      const rawMins = Math.max(0, endMs - l.checkInMs) / 60000;
      const breakApplied = l.checkOutMs ? (l.breakMinutes || 0) : 0;
      const netMins = Math.max(0, rawMins - breakApplied);
      map[l.employeeId].minutes += netMins;
      map[l.employeeId].sessions += 1;
      map[l.employeeId].lateMins += l.lateMinutes || 0;
      if (l.status === "ACTIVE") map[l.employeeId].hasLive = true;
    }
    for (const id of Object.keys(map)) {
      map[id].minutes = Math.round(map[id].minutes);
    }
    return map;
  }, [staffOnly, attendanceLogs, todayDateStr, nowMs]);

  const totals = useMemo(() => {
    let todayMinutes = 0;
    let totalHours = 0;
    let monthHours = 0;
    let totalEarned = 0;
    let monthPayrollExpense = 0;
    let totalBonus = 0;
    let totalFines = 0;
    let totalPaid = 0;
    let totalNetBalance = 0;

    for (const emp of staffOnly) {
      todayMinutes += todayStatsByEmp[emp.id]?.minutes ?? 0;
      const st = statsByEmployee[emp.id];
      if (!st) continue;
      totalHours += st.totalMinutes / 60;
      monthHours += st.monthMinutes / 60;
      totalEarned += st.earnedWagesBdt;
      monthPayrollExpense += st.monthEarningsBdt;
      totalBonus += st.bonusBdt;
      totalFines += st.finesBdt;
      totalPaid += st.paidSalaryBdt;
      totalNetBalance += st.netWalletBalanceBdt;
    }
    return {
      todayMinutes,
      totalHours: Math.round(totalHours * 10) / 10,
      monthHours: Math.round(monthHours * 10) / 10,
      totalEarned,
      monthPayrollExpense,
      totalBonus,
      totalFines,
      totalPaid,
      totalNetBalance,
    };
  }, [staffOnly, statsByEmployee, todayStatsByEmp]);

  const filteredStaff = useMemo(() => {
    const q = empSearch.trim().toLowerCase();
    return staffOnly.filter((e) => {
      if (empStatusFilter !== "ALL" && e.status !== empStatusFilter) return false;
      if (!q) return true;
      return (
        e.name.toLowerCase().includes(q) ||
        e.userId.toLowerCase().includes(q) ||
        (e.employeeCode || "").toLowerCase().includes(q) ||
        e.position.toLowerCase().includes(q) ||
        e.shiftName.toLowerCase().includes(q)
      );
    });
  }, [staffOnly, empSearch, empStatusFilter]);

  const staffById = useMemo(() => new Map(staffOnly.map((e) => [e.id, e])), [staffOnly]);

  const filteredLogs = useMemo(() => {
    return attendanceLogs.filter((l) => {
      if (reportFilterEmpId !== "ALL" && l.employeeId !== reportFilterEmpId) return false;
      if (reportFilterAttStatus !== "ALL" && l.status !== reportFilterAttStatus) return false;
      if (reportFilterPos !== "ALL" && staffById.get(l.employeeId)?.position !== reportFilterPos) {
        return false;
      }
      const d = getDhakaDateParts(l.checkInMs).dateStr;
      if (reportTodayOnly && d !== todayDateStr) return false;
      if (reportFromDate && d < reportFromDate) return false;
      if (reportToDate && d > reportToDate) return false;
      return true;
    });
  }, [attendanceLogs, reportFilterEmpId, reportFilterAttStatus, reportFilterPos, reportTodayOnly, todayDateStr, reportFromDate, reportToDate, staffById]);

  const filteredLedger = useMemo(() => {
    return walletTransactions.filter((t) => {
      if (reportFilterEmpId !== "ALL" && t.employeeId !== reportFilterEmpId) return false;
      if (reportFilterTxType !== "ALL" && t.type !== reportFilterTxType) return false;
      if (reportFilterPos !== "ALL" && staffById.get(t.employeeId)?.position !== reportFilterPos) {
        return false;
      }
      const d = getDhakaDateParts(t.createdAt).dateStr;
      if (reportTodayOnly && d !== todayDateStr) return false;
      if (reportFromDate && d < reportFromDate) return false;
      if (reportToDate && d > reportToDate) return false;
      return true;
    });
  }, [walletTransactions, reportFilterEmpId, reportFilterTxType, reportFilterPos, reportTodayOnly, todayDateStr, reportFromDate, reportToDate, staffById]);

  const handleDeleteEmployee = async (emp: TeamMember) => {
    setBusy(true);
    try {
      await deleteEmployeeAdminApi(token, emp.id);
      delete cloudTrackerRef.current.employees[emp.id];
      if (auth.currentUser) {
        await deleteV3EmployeeFromCloud(shop.id, emp.id);
      }
      setConfirmDeleteId(null);
      setRemovingEmpId(null);
      if (editingEmp?.id === emp.id) {
        setEmpModalOpen(false);
        setEditingEmp(null);
      }
      if (reportEmp?.id === emp.id) {
        setReportEmp(null);
      }
      onToast(
        lang === "bn"
          ? `${emp.name}-কে কর্মী তালিকা থেকে স্থায়ীভাবে রিমুভ করা হয়েছে।`
          : `${emp.name} permanently removed from staff list.`
      );
      await onRefresh();
      void syncAdminToCloudNow().catch(() => undefined);
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Failed to remove employee");
    } finally {
      setBusy(false);
    }
  };

  const handleResetEmployeeFace = async (emp: TeamMember) => {
    setBusy(true);
    try {
      const res = await updateEmployeeAdminApi(token, emp.id, { resetFace: true });
      if (editingEmp?.id === emp.id) {
        setEditingEmp(res.employee);
      }
      onToast(
        lang === "bn"
          ? `${emp.name}-এর ফেস এনরোলমেন্ট রিসেট করা হয়েছে — পরবর্তী যাচাইয়ে নতুন মুখ নিবন্ধন করতে হবে।`
          : `Biometric face enrollment reset for ${emp.name}. They will re-enroll on next check.`
      );
      await onRefresh();
      void syncAdminToCloudNow().catch(() => undefined);
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Failed to reset face enrollment");
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteRequest = async (reqId: string) => {
    setBusy(true);
    try {
      await deleteRequestAdminApi(token, reqId);
      delete cloudTrackerRef.current.requests[reqId];
      if (auth.currentUser) {
        await deleteV3RequestFromCloud(shop.id, reqId);
      }
      setConfirmDeleteReqId(null);
      onToast(lang === "bn" ? "আবেদন তালিকা থেকে মুছে ফেলা হয়েছে।" : "Request removed from history.");
      await onRefresh();
      void syncAdminToCloudNow().catch(() => undefined);
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Failed to delete request");
    } finally {
      setBusy(false);
    }
  };

  const handleClearHandledRequests = async () => {
    setBusy(true);
    try {
      const res = await clearResolvedRequestsAdminApi(token);
      for (const rid of res.removedIds) {
        delete cloudTrackerRef.current.requests[rid];
      }
      if (auth.currentUser && res.removedIds.length > 0) {
        await deleteV3RequestsFromCloud(shop.id, res.removedIds);
      }
      setConfirmClearRequests(false);
      onToast(
        lang === "bn"
          ? `নিষ্পত্তিকৃত ${formatNumber(res.removedIds.length, nf)}টি আবেদন মুছে ফেলা হয়েছে।`
          : `Cleared ${res.removedIds.length} handled request(s).`
      );
      await onRefresh();
      void syncAdminToCloudNow().catch(() => undefined);
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Failed to clear handled requests");
    } finally {
      setBusy(false);
    }
  };

  const openAddEmployeeModal = () => {
    const firstShift = shop.shifts?.[0];
    setEditingEmp(null);
    setFName("");
    setFUserId("");
    setFPassword("");
    setFPosition("Sales Executive");
    setFPhone("");
    setFJoiningDate(getDhakaDateParts(nowMs).dateStr);
    setFResponsibilities("");
    setFSalaryType("MONTHLY");
    setFShiftId(firstShift?.id ?? "shift-full");
    setFShiftName(firstShift?.name ?? "Full Day");
    setFShiftStart(firstShift?.startTime ?? (shop.preferredStart || "09:00"));
    setFShiftEnd(firstShift?.endTime ?? (shop.preferredEnd || "21:00"));
    setFWorkingHours(String(shop.dailyTargetHours || 10));
    setFBreakMins(String(firstShift?.breakMinutes ?? 60));
    setFWeeklyHoliday(String(firstShift?.weeklyHolidays?.[0] ?? 5));
    setFHourlyRate("120");
    setFDailySalary("500");
    setFMonthlySalary("15000");
    setFCanManual(true);
    setFCanCloseShop(false);
    setFStatus("ACTIVE");
    setConfirmDeleteId(null);
    setEmpModalOpen(true);
  };

  const openEditEmployeeModal = (emp: TeamMember) => {
    setEditingEmp(emp);
    setFName(emp.name);
    setFUserId(emp.userId);
    setFPassword("");
    setFPosition(emp.position);
    setFPhone(emp.phone);
    setFJoiningDate(emp.joiningDate || getDhakaDateParts(emp.createdAt).dateStr);
    setFResponsibilities(emp.responsibilities || "");
    setFSalaryType(emp.salaryType || "MONTHLY");
    setFShiftId(emp.shiftId || "shift-custom");
    setFShiftName(emp.shiftName);
    setFShiftStart(emp.shiftStart);
    setFShiftEnd(emp.shiftEnd);
    setFWorkingHours(String(emp.workingHours));
    setFBreakMins(String(emp.breakMinutes ?? 60));
    setFWeeklyHoliday(String(emp.weeklyHoliday ?? 5));
    setFHourlyRate(String(emp.hourlyRateBdt));
    setFDailySalary(String(emp.dailySalaryBdt || 500));
    setFMonthlySalary(String(emp.monthlySalaryBdt));
    setFCanManual(emp.canManualCheckIn);
    setFCanCloseShop(emp.canCloseShop);
    setFStatus(emp.status);
    setConfirmDeleteId(null);
    setEmpModalOpen(true);
  };

  const applyShiftPresetToEmp = (shiftId: string) => {
    setFShiftId(shiftId);
    const found = shop.shifts?.find((s) => s.id === shiftId);
    if (!found) return;
    setFShiftName(found.name);
    setFShiftStart(found.startTime);
    setFShiftEnd(found.endTime);
    setFBreakMins(String(found.breakMinutes));
    if (found.weeklyHolidays?.length) {
      setFWeeklyHoliday(String(found.weeklyHolidays[0]));
    }
  };

  const openWalletAction = (emp: TeamMember, initialType: WalletTxType) => {
    const st = statsByEmployee[emp.id];
    const net = Math.max(0, st?.netWalletBalanceBdt ?? 0);
    setWalletModal({ emp, type: initialType });
    setWType(initialType);
    setWPayStatus("COMPLETED");
    setWTxId("");
    if (initialType === "SALARY_PAYOUT") {
      setWAmount(net > 0 ? String(net) : String(emp.monthlySalaryBdt || 1000));
      setWMethod("CASH");
      setWReason("Salary Settlement");
      setWNote("");
    } else if (initialType === "ADVANCE_SALARY") {
      setWAmount("2000");
      setWMethod("CASH");
      setWReason("Advance Salary");
      setWNote("");
    } else if (initialType === "FINE_CUT") {
      setWAmount("200");
      setWMethod("DEDUCTION");
      setWReason("Late Arrival");
      setWNote("");
    } else if (initialType === "ADJUSTMENT") {
      setWAmount("500");
      setWMethod("CASH");
      setWReason("Salary Adjustment");
      setWNote("");
    } else {
      setWAmount("500");
      setWMethod("CASH");
      setWReason(initialType === "OVERTIME" ? "Overtime Pay" : "Performance Bonus");
      setWNote("");
    }
  };

  const handleSaveEmployee = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      if (editingEmp) {
        await updateEmployeeAdminApi(token, editingEmp.id, {
          name: fName.trim(),
          position: fPosition.trim(),
          phone: fPhone.trim(),
          joiningDate: fJoiningDate,
          responsibilities: fResponsibilities.trim(),
          salaryType: fSalaryType,
          shiftId: fShiftId,
          shiftName: fShiftName.trim(),
          shiftStart: fShiftStart,
          shiftEnd: fShiftEnd,
          workingHours: Number(fWorkingHours) || 10,
          breakMinutes: Number(fBreakMins) || 0,
          weeklyHoliday: Number(fWeeklyHoliday) || 5,
          hourlyRateBdt: Number(fHourlyRate) || 0,
          dailySalaryBdt: Number(fDailySalary) || 0,
          monthlySalaryBdt: Number(fMonthlySalary) || 0,
          canManualCheckIn: fCanManual,
          canCloseShop: fCanCloseShop,
          status: fStatus,
          newPassword: fPassword.trim().length >= 4 ? fPassword.trim() : undefined,
        });
        onToast(lang === "bn" ? "কর্মচারীর প্রোফাইল হালনাগাদ হয়েছে।" : "Employee profile updated.");
      } else {
        await addEmployeeAdminApi(token, {
          name: fName.trim(),
          userId: fUserId.trim(),
          password: fPassword,
          position: fPosition.trim(),
          phone: fPhone.trim(),
          joiningDate: fJoiningDate,
          responsibilities: fResponsibilities.trim(),
          salaryType: fSalaryType,
          shiftId: fShiftId,
          shiftName: fShiftName.trim(),
          shiftStart: fShiftStart,
          shiftEnd: fShiftEnd,
          workingHours: Number(fWorkingHours) || 10,
          breakMinutes: Number(fBreakMins) || 0,
          weeklyHoliday: Number(fWeeklyHoliday) || 5,
          hourlyRateBdt: Number(fHourlyRate) || 0,
          dailySalaryBdt: Number(fDailySalary) || 0,
          monthlySalaryBdt: Number(fMonthlySalary) || 0,
          canManualCheckIn: fCanManual,
          canCloseShop: fCanCloseShop,
        });
        onToast(lang === "bn" ? `${fName} কর্মচারী হিসেবে যোগ হয়েছে!` : `${fName} added to team!`);
      }
      setEmpModalOpen(false);
      await onRefresh();
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Operation failed");
    } finally {
      setBusy(false);
    }
  };

  const handleWalletSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!walletModal) return;
    const amt = Math.round(Number(wAmount) || 0);
    if (amt <= 0) return;
    if (wType === "FINE_CUT" && !wNote.trim() && !wReason.trim()) {
      onToast(lang === "bn" ? "জরিমানা / কর্তনের কারণ উল্লেখ করুন।" : "Reason is required for fine/deduction.");
      return;
    }
    setBusy(true);
    try {
      const cleanNote = wNote.trim();
      const cleanTxId = wTxId.trim();
      const composedNote =
        cleanTxId && wType !== "FINE_CUT"
          ? cleanNote
            ? `${cleanNote} · TxID: ${cleanTxId}`
            : `TxID: ${cleanTxId}`
          : cleanNote || wReason.trim() || "-";
      await createWalletTxAdminApi(token, {
        employeeId: walletModal.emp.id,
        type: wType,
        amountBdt: amt,
        method: wType === "FINE_CUT" ? "DEDUCTION" : wMethod,
        paymentStatus: wPayStatus,
        reasonCategory: wReason.trim() || wType,
        note: composedNote,
      });
      onToast(
        wType === "FINE_CUT"
          ? lang === "bn"
            ? `${walletModal.emp.name}-এর ওয়ালেট থেকে ৳${amt} কর্তন করা হয়েছে।`
            : `Deducted ৳${amt} from ${walletModal.emp.name}.`
          : lang === "bn"
            ? `${walletModal.emp.name}-এর ওয়ালেট লেনদেন (৳${amt}) সম্পন্ন হয়েছে!`
            : `Recorded ৳${amt} ${wType} for ${walletModal.emp.name}!`
      );
      setWalletModal(null);
      await onRefresh();
      void syncAdminToCloudNow().catch(() => undefined);
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Failed");
    } finally {
      setBusy(false);
    }
  };

  const handleToggleShopOpen = async () => {
    setBusy(true);
    try {
      await updateShopAdminApi(token, { isOpen: !shop.isOpen });
      onToast(
        !shop.isOpen
          ? lang === "bn"
            ? "দোকান খোলা (OPEN) করা হয়েছে।"
            : "Shop marked as OPEN."
          : lang === "bn"
            ? "দোকান বন্ধ (CLOSED) করা হয়েছে এবং চলমান শিফট অটো Check-Out হয়েছে।"
            : "Shop marked as CLOSED and active shifts checked out."
      );
      await onRefresh();
      void syncAdminToCloudNow().catch(() => undefined);
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Failed");
    } finally {
      setBusy(false);
    }
  };

  const handleToggleEmpShopPower = async (emp: TeamMember) => {
    setBusy(true);
    try {
      const nextVal = !emp.canCloseShop;
      await updateEmployeeAdminApi(token, emp.id, { canCloseShop: nextVal });
      onToast(
        nextVal
          ? lang === "bn"
            ? `${emp.name}-কে দোকান খোলা ও বন্ধের পাওয়ার দেওয়া হয়েছে।`
            : `Granted Shop Open/Close power to ${emp.name}.`
          : lang === "bn"
            ? `${emp.name}-এর দোকান খোলা ও বন্ধের পাওয়ার সরানো হয়েছে।`
            : `Revoked Shop Open/Close power from ${emp.name}.`
      );
      await onRefresh();
      void syncAdminToCloudNow().catch(() => undefined);
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Failed");
    } finally {
      setBusy(false);
    }
  };

  const openAttendanceCorrection = (l: TeamAttendanceLog) => {
    setEditAttLog(l);
    setEditAttInDate(toDhakaDateInputValue(l.checkInMs));
    setEditAttInTime(toDhakaTimeInputValue(l.checkInMs));
    const outMs = l.checkOutMs ?? nowMs;
    setEditAttOutDate(toDhakaDateInputValue(outMs));
    setEditAttOutTime(toDhakaTimeInputValue(outMs));
    setEditAttStatus(l.status === "REJECTED" ? "REJECTED" : "APPROVED");
    setEditAttNote(l.adminNote || "");
  };

  const handleSaveAttendanceCorrection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editAttLog) return;
    setBusy(true);
    try {
      const checkInMs = dhakaDateTimeToEpoch(editAttInDate, editAttInTime);
      const checkOutMs =
        editAttLog.status !== "ACTIVE" && editAttOutDate && editAttOutTime
          ? dhakaDateTimeToEpoch(editAttOutDate, editAttOutTime)
          : undefined;
      await updateAttendanceAdminApi(token, editAttLog.id, {
        status: editAttStatus,
        adminNote: editAttNote.trim() || undefined,
        checkInMs,
        checkOutMs,
      });
      setEditAttLog(null);
      onToast(lang === "bn" ? "উপস্থিতির সময় সংশোধন সংরক্ষিত হয়েছে।" : "Attendance time corrected.");
      await onRefresh();
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Failed to update log");
    } finally {
      setBusy(false);
    }
  };

  const handleSaveShiftTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!shName.trim()) return;
    setBusy(true);
    try {
      const existing = shop.shifts || [];
      const nextShift: ShiftTemplate = {
        id: shiftEditor?.id ?? `shift-${Date.now()}`,
        name: shName.trim(),
        startTime: shStart,
        endTime: shEnd,
        breakMinutes: Math.max(0, Number(shBreak) || 0),
        lateGraceMinutes: Math.max(0, Number(shLateGrace) || 0),
        earlyLeaveGraceMinutes: Math.max(0, Number(shEarlyGrace) || 0),
        overtimeAfterMinutes: Math.max(60, Number(shOtAfter) || 480),
        weeklyHolidays: shHolidays,
      };
      const updated = shiftEditor
        ? existing.map((s) => (s.id === shiftEditor.id ? nextShift : s))
        : [...existing, nextShift];

      await updateShopAdminApi(token, { shifts: updated });
      setShiftEditor(null);
      onToast(lang === "bn" ? "শিফট টেমপ্লেট সংরক্ষিত হয়েছে।" : "Shift template saved.");
      await onRefresh();
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Failed to save shift");
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteShiftTemplate = async (shiftId: string) => {
    setBusy(true);
    try {
      const updated = (shop.shifts || []).filter((s) => s.id !== shiftId);
      await updateShopAdminApi(token, { shifts: updated });
      onToast(lang === "bn" ? "শিফট মুছে ফেলা হয়েছে।" : "Shift deleted.");
      await onRefresh();
    } finally {
      setBusy(false);
    }
  };

  const handleExportReportCsv = (targetEmp?: TeamMember) => {
    const rows = [
      ["Category", "Ref Code", "Employee", "Date/Time (Dhaka)", "Details", "Amount (BDT) / Duration", "Status"].join(","),
    ];
    const logs = targetEmp ? attendanceLogs.filter((l) => l.employeeId === targetEmp.id) : filteredLogs;
    const txs = targetEmp ? walletTransactions.filter((t) => t.employeeId === targetEmp.id) : filteredLedger;

    for (const l of logs) {
      const mins = Math.round(((l.checkOutMs ?? nowMs) - l.checkInMs) / 60000);
      rows.push(
        [
          "ATTENDANCE",
          l.id.slice(0, 8),
          `"${l.employeeName}"`,
          `"${formatDateDhaka(getDhakaDateParts(l.checkInMs).dateStr, "en", "en")} ${formatTimeDhaka(l.checkInMs, "en", "en")}"`,
          `"${l.source} (Late ${l.lateMinutes}m, OT ${l.overtimeMinutes}m)"`,
          `"${mins} min"`,
          l.status,
        ].join(",")
      );
    }
    for (const t of txs) {
      rows.push(
        [
          t.type,
          t.txCode || t.id.slice(0, 8),
          `"${t.employeeName}"`,
          `"${formatDateDhaka(getDhakaDateParts(t.createdAt).dateStr, "en", "en")} ${formatTimeDhaka(t.createdAt, "en", "en")}"`,
          `"${t.reasonCategory} - ${t.note}"`,
          String(t.type === "FINE_CUT" || t.type === "SALARY_PAYOUT" || t.type === "ADVANCE_SALARY" ? -t.amountBdt : t.amountBdt),
          `${t.method} (${t.paymentStatus})`,
        ].join(",")
      );
    }
    const fname = targetEmp
      ? `report-${targetEmp.userId}-${new Date().toISOString().slice(0, 10)}.csv`
      : `shop-full-report-${new Date().toISOString().slice(0, 10)}.csv`;
    downloadTextFile(fname, `\uFEFF${rows.join("\n")}`, "text/csv;charset=utf-8");
    onToast(lang === "bn" ? "রিপোর্ট CSV ডাউনলোড হয়েছে।" : "CSV Report exported.");
  };

  const handleExportExcel = () => {
    const htmlRows = staffOnly
      .map((emp) => {
        const st = statsByEmployee[emp.id];
        return `<tr>
          <td>${emp.employeeCode}</td>
          <td>${emp.name}</td>
          <td>${emp.position}</td>
          <td>${emp.salaryType}</td>
          <td>${emp.shiftName} (${emp.shiftStart}-${emp.shiftEnd})</td>
          <td>${Math.round((st?.totalMinutes ?? 0) / 60 * 10) / 10}</td>
          <td>${st?.earnedWagesBdt ?? 0}</td>
          <td>${st?.bonusBdt ?? 0}</td>
          <td>${st?.finesBdt ?? 0}</td>
          <td>${st?.advanceSalaryBdt ?? 0}</td>
          <td>${st?.paidSalaryBdt ?? 0}</td>
          <td>${st?.netWalletBalanceBdt ?? 0}</td>
        </tr>`;
      })
      .join("");

    const excelDoc = `<!DOCTYPE html>
<html><head><meta charset="UTF-8"/></head><body>
<h2>${shop.name} (${shop.shopCode}) — Payroll & Hours Report</h2>
<table border="1" cellspacing="0" cellpadding="6">
<thead><tr>
<th>Code</th><th>Employee</th><th>Position</th><th>Salary Type</th><th>Shift</th>
<th>Total Hours</th><th>Earned BDT</th><th>Bonus BDT</th><th>Fines BDT</th>
<th>Advance BDT</th><th>Paid BDT</th><th>Net Wallet BDT</th>
</tr></thead>
<tbody>${htmlRows}</tbody>
</table></body></html>`;

    downloadTextFile(
      `payroll-${shop.shopCode}-${new Date().toISOString().slice(0, 10)}.xls`,
      `\uFEFF${excelDoc}`,
      "application/vnd.ms-excel;charset=utf-8"
    );
    onToast(lang === "bn" ? "Excel (.xls) ফাইল ডাউনলোড হয়েছে!" : "Excel (.xls) report downloaded!");
  };

  const handleDownloadJsonBackup = async () => {
    setBusy(true);
    try {
      const backup = await exportShopBackupApi(token);
      downloadTextFile(
        `backup-${shop.shopCode}-${new Date().toISOString().slice(0, 10)}.json`,
        JSON.stringify(backup, null, 2),
        "application/json"
      );
      onToast(lang === "bn" ? "দোকানের JSON ব্যাকআপ ডাউনলোড হয়েছে!" : "Shop JSON backup downloaded!");
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Backup failed");
    } finally {
      setBusy(false);
    }
  };

  const handleRestoreJsonFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setBusy(true);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as unknown;
      await restoreShopBackupApi(token, parsed);
      onToast(lang === "bn" ? "ব্যাকআপ সফলভাবে পুনরুদ্ধার হয়েছে!" : "Backup restored successfully!");
      await onRefresh();
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Invalid backup file");
    } finally {
      setBusy(false);
      e.target.value = "";
    }
  };

  const handleShareSyncCode = async () => {
    setBusy(true);
    try {
      const res = await exportSyncCodeApi(token);
      setSyncModalCode(res.code);
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(res.code).catch(() => undefined);
      }
      onToast(
        lang === "bn"
          ? "Shop Sync Code তৈরি ও কপি হয়েছে! কর্মচারীর ফোনে পেস্ট করুন।"
          : "Shop Sync Code generated & copied! Paste on employee's phone."
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Failed to generate sync code");
    } finally {
      setBusy(false);
    }
  };

  const handleCaptureShopGps = () => {
    if (!navigator.geolocation) {
      onToast(lang === "bn" ? "জিপিএস পাওয়া যায়নি।" : "GPS not available.");
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setSLat(pos.coords.latitude.toFixed(6));
        setSLng(pos.coords.longitude.toFixed(6));
        onToast(lang === "bn" ? "বর্তমান লোকেশন বসানো হয়েছে—Save চাপুন।" : "Coordinates captured — click Save Policy.");
      },
      () => onToast(lang === "bn" ? "লোকেশন অনুমতি দিন।" : "Location permission denied."),
      { enableHighAccuracy: true, timeout: 10000 }
    );
  };

  const calcPreview = useMemo(() => {
    const base = Number(calcBaseAmount) || 0;
    const days = Number(calcDaysWorked) || 0;
    const hrs = Number(calcHoursWorked) || 0;
    const otHrs = Number(calcOtHours) || 0;
    const bonus = Number(calcBonus) || 0;
    const ded = Number(calcDeductions) || 0;
    let gross = 0;
    let otRate = 0;
    if (calcSalaryType === "MONTHLY") {
      gross = Math.round((base / 30) * days);
      otRate = Math.round((base / (30 * (shop.dailyTargetHours || 10))) * (shop.overtimeMultiplier || 1.5));
    } else if (calcSalaryType === "DAILY") {
      gross = Math.round(base * days);
      otRate = Math.round((base / (shop.dailyTargetHours || 10)) * (shop.overtimeMultiplier || 1.5));
    } else {
      gross = Math.round(base * hrs);
      otRate = Math.round(base * (shop.overtimeMultiplier || 1.5));
    }
    const otPay = Math.round(otHrs * otRate);
    const net = Math.max(0, gross + otPay + bonus - ded);
    return { gross, otRate, otPay, net };
  }, [calcSalaryType, calcBaseAmount, calcDaysWorked, calcHoursWorked, calcOtHours, calcBonus, calcDeductions, shop.dailyTargetHours, shop.overtimeMultiplier]);

  const navItems: Array<{ key: AdminNavTab; label: string; Icon: React.FC<{ className?: string }> }> = [
    { key: "OVERVIEW", label: lang === "bn" ? "ড্যাশবোর্ড" : "Overview", Icon: Store },
    { key: "EMPLOYEES", label: lang === "bn" ? "কর্মচারী ও বেতন" : "Employees", Icon: Users },
    { key: "REPORTS", label: lang === "bn" ? "রিপোর্ট ও ইতিহাস" : "Reports", Icon: BarChart3 },
    { key: "SHIFTS", label: lang === "bn" ? "শিফট ও নীতি" : "Shifts", Icon: CalendarClock },
    { key: "REQUESTS", label: lang === "bn" ? "আবেদন ও নোটিশ" : "Requests", Icon: ClipboardList },
    { key: "SETTINGS", label: lang === "bn" ? "দোকান ও ব্যাকআপ" : "Settings", Icon: Settings },
  ];

  const weekdays = lang === "bn" ? WEEKDAY_NAMES_BN : WEEKDAY_NAMES_EN;

  return (
    <div className="min-h-screen bg-transparent text-[#0F172A] dark:text-slate-100 flex flex-col lg:flex-row">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:flex-col lg:w-64 lg:shrink-0 border-r stm-glass-header p-5 pt-[calc(1.25rem+var(--stm-safe-top))] justify-between sticky top-0 h-screen no-print">
        <div className="space-y-6">
          <div className="flex items-center gap-2.5 px-2">
            <div className="w-9 h-9 rounded-xl stm-btn-primary text-white flex items-center justify-center shrink-0">
              <Shield className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="text-sm font-extrabold tracking-tight truncate">{shop.name}</div>
              <div className="text-[11px] text-slate-500 dark:text-slate-300/90 truncate">
                {lang === "bn" ? "মালিক / অ্যাডমিন প্যানেল" : "Owner / Admin Portal"}
              </div>
            </div>
          </div>

          <nav className="space-y-1">
            {navItems.map(({ key, label, Icon }) => {
              const active = tab === key;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => setTab(key)}
                  className={`relative w-full min-h-[44px] px-3.5 rounded-xl text-sm font-medium flex items-center justify-between gap-2 transition-colors ${
                    active
                      ? "text-white font-semibold"
                      : "text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/5"
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="adminSidebarPill"
                      transition={{ type: "spring", stiffness: 400, damping: 32 }}
                      className="absolute inset-0 rounded-xl stm-btn-primary"
                    />
                  )}
                  <span className="flex items-center gap-3 min-w-0 relative z-10">
                    <Icon className="w-4 h-4 shrink-0" />
                    <span className="truncate">{label}</span>
                  </span>
                  {key === "REQUESTS" && pendingRequests.length > 0 && (
                    <span
                      className={`text-xs font-mono-tabular font-bold relative z-10 ${
                        active ? "text-white" : "text-amber-500"
                      }`}
                    >
                      {formatNumber(pendingRequests.length, nf)}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        <div className="space-y-2.5 pt-4 border-t border-[#DDE4F0] dark:border-white/10">
          <div className="flex items-center justify-between gap-2 px-1">
            <button
              type="button"
              onClick={() => setThemeStudioOpen(true)}
              className="text-[11px] font-bold stm-accent-text hover:underline inline-flex items-center gap-1"
            >
              <Palette className="w-3.5 h-3.5" />
              <span>{lang === "bn" ? "থিম স্টুডিও" : "Themes"}</span>
            </button>
            <ColorPalettePicker
              compact
              lang={lang}
              onToast={(msg) => {
                triggerBurst();
                onToast(msg);
              }}
            />
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onToggleLanguage}
              className="flex-1 min-h-[38px] rounded-xl border border-[#DDE4F0] dark:border-white/15 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-white/5"
            >
              {lang === "bn" ? "English" : "বাংলা"}
            </button>
            <button
              type="button"
              onClick={onToggleTheme}
              aria-label="Theme"
              className="min-h-[38px] min-w-[38px] rounded-xl border border-[#DDE4F0] dark:border-white/15 flex items-center justify-center hover:bg-slate-100 dark:hover:bg-white/5"
            >
              {prefs.theme === "dark" ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4 text-slate-700" />}
            </button>
          </div>
          <button
            type="button"
            onClick={onSignOut}
            className="w-full min-h-[42px] rounded-xl border border-[#DDE4F0] dark:border-white/15 hover:bg-rose-500/10 hover:text-rose-500 hover:border-rose-500/30 text-xs font-semibold inline-flex items-center justify-center gap-2"
          >
            <LogOut className="w-4 h-4" />
            <span>{lang === "bn" ? "সাইন আউট" : "Sign Out"}</span>
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Mobile Top Bar (Frosted Glass) */}
        <header className="lg:hidden sticky top-0 z-30 min-h-[calc(3.7rem+var(--stm-safe-top))] pt-[var(--stm-safe-top)] px-3.5 stm-glass-header border-b shadow-sm shadow-slate-900/5 flex items-center justify-between gap-2 no-print">
          <div className="flex items-center gap-2 flex-1 min-w-0">
            <div className="w-8 h-8 rounded-lg stm-btn-primary text-white flex items-center justify-center shrink-0">
              <Shield className="w-4 h-4" />
            </div>
            <span className="text-sm font-extrabold truncate">{shop.name}</span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <NotificationBellButton
              unreadCount={unreadCount}
              nf={nf}
              onClick={() => setNotifOpen(true)}
              title={lang === "bn" ? "অ্যালার্ট ও নোটিফিকেশন" : "Alerts"}
            />
            <motion.button
              type="button"
              whileTap={{ scale: 0.92 }}
              onClick={() => setThemeStudioOpen(true)}
              aria-label={lang === "bn" ? "থিম ও পছন্দসমূহ" : "Theme Studio"}
              className="min-h-[38px] min-w-[38px] px-2 rounded-xl border border-[var(--stm-hero-border)] bg-[var(--stm-accent-soft)] stm-accent-text flex items-center justify-center gap-1 text-xs font-bold"
            >
              <Palette className="w-4 h-4 shrink-0" />
            </motion.button>
            <button
              type="button"
              onClick={onToggleLanguage}
              className="hidden sm:inline-flex min-h-[38px] px-2.5 rounded-xl border border-[#D5DFEC] dark:border-white/15 text-[11px] font-semibold items-center"
            >
              {lang === "bn" ? "EN" : "বাং"}
            </button>
            <button
              type="button"
              onClick={onToggleTheme}
              className="hidden sm:flex min-h-[38px] min-w-[38px] rounded-xl border border-[#D5DFEC] dark:border-white/15 items-center justify-center"
            >
              {prefs.theme === "dark" ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4 text-slate-700" />}
            </button>
            <button
              type="button"
              onClick={onSignOut}
              aria-label="Sign Out"
              className="min-h-[38px] min-w-[38px] rounded-xl border border-[#D5DFEC] dark:border-white/15 text-rose-500 flex items-center justify-center"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </header>

        <main className="flex-1 max-w-7xl w-full mx-auto px-3.5 sm:px-8 py-5 sm:py-6 pb-28 lg:pb-12 space-y-6">
          {/* Top Page Header */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <div className="text-xs font-semibold stm-accent-text flex flex-wrap items-center gap-2">
                <span>{currentUser.name}</span>
                <span aria-hidden="true">·</span>
                <span>{currentUser.position}</span>
                <span aria-hidden="true">·</span>
                <span className={shop.isOpen ? "text-emerald-600 dark:text-[#34D399] font-bold" : "text-rose-500 font-bold"}>
                  {shop.isOpen ? (lang === "bn" ? "দোকান খোলা (OPEN)" : "SHOP OPEN") : lang === "bn" ? "দোকান বন্ধ (CLOSED)" : "SHOP CLOSED"}
                </span>
              </div>
              <h1 className="text-2xl font-extrabold tracking-tight mt-0.5">
                {navItems.find((i) => i.key === tab)?.label}
              </h1>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0 no-print">
              <NotificationBellButton
                unreadCount={unreadCount}
                nf={nf}
                onClick={() => setNotifOpen(true)}
                title={lang === "bn" ? "অ্যালার্ট ও নোটিফিকেশন" : "Alerts & Notifications"}
              />
              <motion.button
                type="button"
                whileTap={{ scale: 0.95 }}
                onClick={() => setThemeStudioOpen(true)}
                className="min-h-[42px] px-3 rounded-xl border border-[var(--stm-hero-border)] bg-[var(--stm-accent-soft)] stm-accent-text text-xs font-bold inline-flex items-center gap-1.5"
              >
                <Palette className="w-3.5 h-3.5" />
                <span>{lang === "bn" ? "থিম কালার" : "Themes"}</span>
              </motion.button>
              {firebaseUser ? (
                <button
                  type="button"
                  onClick={() => {
                    void syncAdminToCloudNow()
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
                  className={`min-h-[42px] px-3 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 ${
                    cloudSyncStatus === "ERROR"
                      ? "border-rose-500/40 bg-rose-500/10 text-rose-500"
                      : "border-emerald-600/40 bg-emerald-600/10 text-emerald-700 dark:text-[#34D399]"
                  }`}
                >
                  <Cloud className="w-3.5 h-3.5" />
                  <span>
                    {cloudSyncStatus === "SYNCING"
                      ? lang === "bn"
                        ? "সিঙ্ক হচ্ছে..."
                        : "Syncing..."
                      : lang === "bn"
                        ? "লাইভ সিঙ্ক চালু"
                        : "Live Sync ON"}
                  </span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleConnectGoogleSync}
                  className="min-h-[42px] px-3 rounded-xl border border-amber-500/50 bg-amber-500/10 text-amber-600 dark:text-amber-400 hover:bg-amber-500/20 text-xs font-bold inline-flex items-center gap-1.5"
                >
                  <Cloud className="w-3.5 h-3.5" />
                  <span>
                    {lang === "bn" ? "লাইভ সিঙ্ক চালু করুন (Google)" : "Enable Live Cloud Sync"}
                  </span>
                </button>
              )}
              <button
                type="button"
                onClick={() => void onRefresh()}
                className="min-h-[42px] px-3.5 rounded-xl border border-[#D5DFEC] dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>{lang === "bn" ? "রিফ্রেশ" : "Refresh"}</span>
              </button>

              <VoiceAlertToggleButton compact lang={lang} onToast={onToast} />

              <button
                type="button"
                onClick={() => setMonthlyReportOpen(true)}
                className="min-h-[42px] px-3.5 rounded-xl border border-indigo-500/40 bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-500/20 text-xs font-bold inline-flex items-center gap-1.5"
              >
                <BarChart3 className="w-3.5 h-3.5" />
                <span>{lang === "bn" ? "মাসিক ক্লোজিং" : "Monthly P&L"}</span>
              </button>

              <button
                type="button"
                onClick={() => setCalcOpen(true)}
                className="min-h-[42px] px-3.5 rounded-xl border border-[#D5DFEC] dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <Calculator className="w-3.5 h-3.5 text-emerald-600 dark:text-[#34D399]" />
                <span>{lang === "bn" ? "বেতন ক্যালকুলেটর" : "Calculator"}</span>
              </button>

              <button
                type="button"
                onClick={() => setPinSettingsOpen(true)}
                title={lang === "bn" ? "অ্যাডমিন PIN লক সেটিংস" : "Admin PIN Lock Settings"}
                className={`min-h-[42px] px-3 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 ${
                  pinEnabled
                    ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-[#34D399]"
                    : "border-[#D5DFEC] dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                }`}
              >
                <Shield className="w-3.5 h-3.5" />
                <span>{pinEnabled ? (lang === "bn" ? "PIN চালু" : "PIN On") : (lang === "bn" ? "PIN লক" : "PIN Lock")}</span>
              </button>

              {pinEnabled && (
                <button
                  type="button"
                  onClick={() => setPinLocked(true)}
                  title={lang === "bn" ? "এখনই ড্যাশবোর্ড লক করুন" : "Lock Admin Dashboard Now"}
                  className="min-h-[42px] px-3 rounded-xl border border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300 hover:bg-amber-500/20 text-xs font-bold inline-flex items-center gap-1.5"
                >
                  <Lock className="w-3.5 h-3.5" />
                  <span>{lang === "bn" ? "লক" : "Lock"}</span>
                </button>
              )}

              <button
                type="button"
                disabled={busy}
                onClick={handleToggleShopOpen}
                className={`min-h-[42px] px-4 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 transition-colors ${
                  shop.isOpen
                    ? "bg-amber-600 hover:bg-amber-500 text-white"
                    : "stm-btn-primary text-white"
                }`}
              >
                {shop.isOpen ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
                <span>
                  {shop.isOpen
                    ? lang === "bn"
                      ? "দোকান বন্ধ করুন"
                      : "Close Shop"
                    : lang === "bn"
                      ? "দোকান খুলুন"
                      : "Open Shop"}
                </span>
              </button>

              <button
                type="button"
                onClick={openAddEmployeeModal}
                className="min-h-[42px] px-4 rounded-xl stm-btn-primary text-white text-xs font-bold inline-flex items-center gap-1.5"
              >
                <UserPlus className="w-4 h-4" />
                <span>{lang === "bn" ? "কর্মচারী যোগ" : "Add Employee"}</span>
              </button>
            </div>
          </div>

          {!firebaseUser ? (
            <section className="rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 no-print">
              <div className="flex items-start gap-3">
                <AlertTriangle className="w-5 h-5 text-amber-500 shrink-0 mt-0.5" />
                <div className="text-xs space-y-0.5">
                  <div className="font-bold text-amber-600 dark:text-amber-400">
                    {lang === "bn"
                      ? "লাইভ ক্লাউড সিঙ্ক বন্ধ আছে — আপনার পাঠানো নোটিশ কর্মীর ফোনে যাবে না"
                      : "Live Cloud Sync is OFF — Notices & updates won't reach staff phones"}
                  </div>
                  <p className="text-slate-600 dark:text-slate-300">
                    {lang === "bn"
                      ? "একই দোকানকে সব কর্মচারীর ফোনের সাথে রিয়েল-টাইম যুক্ত করতে একবার Google দিয়ে 'লাইভ সিঙ্ক চালু করুন'।"
                      : "Connect Google Live Sync once so your notices, approvals, and payroll updates reach employee phones immediately."}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={handleConnectGoogleSync}
                className="min-h-[40px] px-4 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-extrabold shrink-0"
              >
                {lang === "bn" ? "লাইভ সিঙ্ক চালু করুন (Google)" : "Enable Live Cloud Sync"}
              </button>
            </section>
          ) : cloudSyncStatus === "ERROR" ? (
            <section className="rounded-2xl border border-rose-500/40 bg-rose-500/10 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 no-print">
              <div className="flex items-start gap-3">
                <AlertTriangle className="w-5 h-5 text-rose-500 shrink-0 mt-0.5" />
                <div className="text-xs space-y-1">
                  <div className="font-bold text-rose-500">
                    {lang === "bn" ? "লাইভ সিঙ্ক ত্রুটি" : "Live Cloud Sync Error"}
                    {firebaseUser.email ? ` (${firebaseUser.email})` : ""}
                  </div>
                  <p className="text-slate-600 dark:text-slate-300">{cloudSyncError}</p>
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
                <button
                  type="button"
                  onClick={() => void handleCopyQuickSyncCode()}
                  className="min-h-[38px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-white/10 text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <Copy className="w-3.5 h-3.5" />
                  <span>{lang === "bn" ? "সিঙ্ক কোড কপি" : "Copy Sync Code"}</span>
                </button>
              </div>
            </section>
          ) : null}

          {/* Urgent Shop Close Permission Request Banner */}
          {closeShopRequests.length > 0 && (
            <div className="rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-3">
                <AlertTriangle className="w-5 h-5 text-amber-500 shrink-0 mt-0.5" />
                <div>
                  <div className="text-sm font-bold text-amber-600 dark:text-amber-400">
                    {lang === "bn"
                      ? `${closeShopRequests[0].employeeName} দোকান বন্ধ করার অনুমতি চেয়েছেন (${closeShopRequests[0].requestCode})`
                      : `${closeShopRequests[0].employeeName} requested Shop Close permission (${closeShopRequests[0].requestCode})`}
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
                    {closeShopRequests[0].reason}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      await reviewRequestAdminApi(token, closeShopRequests[0].id, {
                        status: "APPROVED",
                        adminReply: "Permission granted to close the shop.",
                        closeImmediately: false,
                      });
                      onToast(
                        lang === "bn"
                          ? "দোকান বন্ধের অনুমতি অনুমোদিত হয়েছে!"
                          : "Shop closing permission granted!"
                      );
                      await onRefresh();
                      void syncAdminToCloudNow().catch(() => undefined);
                    } finally {
                      setBusy(false);
                    }
                  }}
                  className="min-h-[40px] px-4 rounded-xl stm-btn-primary text-white text-xs font-bold"
                >
                  {lang === "bn" ? "অনুমতি দিন" : "Grant Permission"}
                </button>
                <button
                  type="button"
                  onClick={() => setTab("REQUESTS")}
                  className="min-h-[40px] px-3 rounded-xl border border-amber-500/40 text-amber-600 dark:text-amber-400 text-xs font-semibold"
                >
                  {lang === "bn" ? "সব দেখুন" : "View Queue"}
                </button>
              </div>
            </div>
          )}

          <AnimatePresence mode="wait">
          {/* ==================== TAB 1: OVERVIEW ==================== */}
          {tab === "OVERVIEW" && (
            <motion.div
              key="OVERVIEW"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.2 }}
              className="space-y-6"
            >
              {recentIntegrityAlerts.length > 0 && (
                <div className="rounded-2xl border border-rose-500/40 bg-rose-500/10 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-start gap-3 min-w-0">
                    <div className="w-10 h-10 rounded-xl bg-rose-500/20 text-rose-500 flex items-center justify-center shrink-0">
                      <ShieldAlert className="w-5 h-5" />
                    </div>
                    <div className="min-w-0 space-y-1">
                      <div className="text-xs font-extrabold text-rose-600 dark:text-rose-400">
                        {lang === "bn"
                          ? `অ্যান্টি-চিট / GPS সতর্কতা (${formatNumber(recentIntegrityAlerts.length, nf)}টি)`
                          : `Anti-Cheat / Integrity Alerts (${recentIntegrityAlerts.length})`}
                      </div>
                      <div className="text-xs text-slate-700 dark:text-slate-300 flex flex-wrap gap-1.5">
                        {recentIntegrityAlerts.slice(0, 5).map(({ log, flags }) => (
                          <span
                            key={log.id}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-rose-500/15 border border-rose-500/30 text-[11px] font-semibold text-rose-700 dark:text-rose-300"
                          >
                            <span>{log.employeeName}:</span>
                            <span>{flags.map((f) => formatIntegrityFlagLabel(f, lang)).join(", ")}</span>
                          </span>
                        ))}
                        {recentIntegrityAlerts.length > 5 && (
                          <span className="text-[11px] font-semibold text-rose-500">
                            +{formatNumber(recentIntegrityAlerts.length - 5, nf)}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setTab("REPORTS");
                      setReportSubView("ATTENDANCE");
                    }}
                    className="min-h-[44px] px-4 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold shrink-0"
                  >
                    {lang === "bn" ? "উপস্থিতি লগ দেখুন" : "Review Attendance Logs"}
                  </button>
                </div>
              )}

              {/* 8 KPI Strip */}
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3.5">
                <div className="rounded-2xl stm-card border-l-[3px] border-l-sky-500 p-4 space-y-1 transition-all duration-200 hover:-translate-y-0.5">
                  <div className="text-xs font-medium text-slate-500 dark:text-slate-300/90">{lang === "bn" ? "মোট কর্মচারী" : "Total Employees"}</div>
                  <div className="text-2xl font-extrabold font-mono-tabular text-sky-700 dark:text-sky-300">{formatNumber(staffOnly.length, nf)}</div>
                  <div className="text-[11px] font-medium text-emerald-600 dark:text-[#34D399]">
                    {lang === "bn" ? "সক্রিয়:" : "Active:"} {formatNumber(activeStaff.length, nf)}
                  </div>
                </div>

                <div className="rounded-2xl stm-card border-l-[3px] border-l-emerald-500 p-4 space-y-1 transition-all duration-200 hover:-translate-y-0.5">
                  <div className="text-xs font-medium text-slate-500 dark:text-slate-300/90">{lang === "bn" ? "আজ উপস্থিত" : "Present Today"}</div>
                  <div className="text-2xl font-extrabold font-mono-tabular text-emerald-600 dark:text-[#34D399]">
                    {formatNumber(presentTodayCount, nf)}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    {lang === "bn" ? "আজকের লগ থেকে" : "Checked in today"}
                  </div>
                </div>

                <div className="rounded-2xl stm-card border-l-[3px] border-l-rose-500 p-4 space-y-1 transition-all duration-200 hover:-translate-y-0.5">
                  <div className="text-xs font-medium text-slate-500 dark:text-slate-300/90">{lang === "bn" ? "আজ অনুপস্থিত" : "Absent Today"}</div>
                  <div className="text-2xl font-extrabold font-mono-tabular text-rose-600 dark:text-rose-400">
                    {formatNumber(absentTodayCount, nf)}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    {lang === "bn" ? "সক্রিয় কর্মী থেকে" : "Active staff absent"}
                  </div>
                </div>

                <div className="rounded-2xl stm-card border-l-[3px] border-l-teal-400 p-4 space-y-1 transition-all duration-200 hover:-translate-y-0.5">
                  <div className="text-xs font-medium text-slate-500 dark:text-slate-300/90">{lang === "bn" ? "বর্তমানে কর্মরত" : "Currently Working"}</div>
                  <div className="text-2xl font-extrabold font-mono-tabular text-teal-600 dark:text-teal-300">
                    {formatNumber(checkedInCount, nf)}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    {lang === "bn" ? "লাইভ শিফট চলছে" : "Active live session"}
                  </div>
                </div>

                <div className="rounded-2xl stm-card border-l-[3px] border-l-blue-500 p-4 space-y-1 transition-all duration-200 hover:-translate-y-0.5">
                  <div className="text-xs font-medium text-slate-500 dark:text-slate-300/90">{lang === "bn" ? "আজকের মোট কাজ" : "Today's Team Work"}</div>
                  <div className="text-2xl font-extrabold font-mono-tabular text-blue-700 dark:text-sky-300">
                    {formatDurationCompact(totals.todayMinutes, lang, nf)}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono-tabular">
                    {lang === "bn" ? "মাস:" : "Month:"} {formatNumber(totals.monthHours, nf, 1)}h · {lang === "bn" ? "মোট:" : "Total:"} {formatNumber(totals.totalHours, nf, 1)}h
                  </div>
                </div>

                <div className="rounded-2xl stm-card border-l-[3px] border-l-emerald-400 p-4 space-y-1 transition-all duration-200 hover:-translate-y-0.5">
                  <div className="text-xs font-medium text-slate-500 dark:text-slate-300/90">{lang === "bn" ? "মাসিক বেতন ব্যয়" : "Monthly Salary Expense"}</div>
                  <div className="text-2xl font-extrabold font-mono-tabular text-emerald-700 dark:text-emerald-300">
                    {formatCurrencyBDT(totals.monthPayrollExpense, nf, 0)}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    {lang === "bn" ? "মোট বকেয়া:" : "Net due:"} {formatCurrencyBDT(totals.totalNetBalance, nf, 0)}
                  </div>
                </div>

                <div className="rounded-2xl stm-card border-l-[3px] border-l-amber-500 p-4 space-y-1 transition-all duration-200 hover:-translate-y-0.5">
                  <div className="text-xs font-medium text-slate-500 dark:text-slate-300/90">{lang === "bn" ? "অপেক্ষমান আবেদন" : "Pending Requests"}</div>
                  <div className="text-2xl font-extrabold font-mono-tabular text-amber-600 dark:text-amber-300">
                    {formatNumber(pendingRequests.length, nf)}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    {lang === "bn" ? "মোট জরিমানা:" : "Total fines:"} {formatCurrencyBDT(totals.totalFines, nf, 0)}
                  </div>
                </div>

                <div className={`rounded-2xl stm-card border-l-[3px] p-4 space-y-1 transition-all duration-200 hover:-translate-y-0.5 ${shop.isOpen ? "border-l-emerald-500" : "border-l-rose-500"}`}>
                  <div className="text-xs font-medium text-slate-500 dark:text-slate-300/90">{lang === "bn" ? "দোকানের অবস্থা" : "Shop Status"}</div>
                  <div className={`text-2xl font-extrabold font-mono-tabular ${shop.isOpen ? "text-emerald-600 dark:text-[#34D399]" : "text-rose-600 dark:text-rose-400"}`}>
                    {shop.isOpen ? "OPEN" : "CLOSED"}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                    {shop.lastOpenedAt
                      ? formatTimeDhaka(shop.isOpen ? shop.lastOpenedAt : (shop.lastClosedAt ?? shop.lastOpenedAt), lang, nf)
                      : `${shop.preferredStart}–${shop.preferredEnd}`}
                  </div>
                </div>
              </div>

              {/* Real-Data Charts */}
              <TeamCharts
                dailyChart={dailyChart}
                employees={employees}
                statsByEmployee={statsByEmployee}
                lang={lang}
                nf={nf}
              />

              {/* Live Workforce Floor Table + Recent Open/Close Feed */}
              <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
                <div className="xl:col-span-8 rounded-2xl border border-[#D5DFEC] dark:border-[#24334F] bg-white dark:bg-[#131C31] p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h2 className="text-base font-bold">
                        {lang === "bn" ? "লাইভ কর্মচারী উপস্থিতি ও পে-রোল" : "Live Workforce Floor & Quick Payroll"}
                      </h2>
                      <p className="text-xs text-slate-500">
                        {lang === "bn"
                          ? "উপস্থিতি, বেতন প্রদান, অগ্রিম, জরিমানা কর্তন এবং পূর্ণ রিপোর্ট দেখুন।"
                          : "Toggle attendance, issue salary/advance, deduct fines, or view full dossier."}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setTab("EMPLOYEES")}
                      className="text-xs font-semibold text-emerald-600 dark:text-[#34D399] hover:underline"
                    >
                      {lang === "bn" ? "সকল কর্মী →" : "Manage All Staff →"}
                    </button>
                  </div>

                  {staffOnly.length === 0 ? (
                    <div className="py-12 text-center space-y-3">
                      <p className="text-sm text-slate-500">
                        {lang === "bn" ? "এখনো কোনো কর্মচারী যোগ করা হয়নি।" : "No employees added to this shop yet."}
                      </p>
                      <button
                        type="button"
                        onClick={openAddEmployeeModal}
                        className="min-h-[44px] px-5 rounded-xl stm-btn-primary text-white text-xs font-bold inline-flex items-center gap-2"
                      >
                        <UserPlus className="w-4 h-4" />
                        <span>{lang === "bn" ? "প্রথম কর্মচারী যোগ করুন" : "Add First Employee"}</span>
                      </button>
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-200 dark:divide-[#24334F]">
                      {staffOnly.map((emp) => {
                        const st = statsByEmployee[emp.id];
                        const todayEmp = todayStatsByEmp[emp.id] ?? { minutes: 0, sessions: 0, hasLive: false, lateMins: 0 };
                        const activeLog = emp.isCheckedIn
                          ? attendanceLogs.find((l) => l.employeeId === emp.id && l.status === "ACTIVE")
                          : undefined;
                        const lastPingMs = activeLog
                          ? (activeLog.lastVerifiedGpsMs || activeLog.updatedAt || activeLog.checkInMs)
                          : 0;
                        const staleMins = activeLog ? Math.max(0, Math.floor((nowMs - lastPingMs) / 60000)) : 0;
                        const isGpsSignalWarn = Boolean(activeLog && staleMins >= 5 && staleMins < 20);
                        const isOfflineStale = Boolean(activeLog && staleMins >= 20);
                        return (
                          <div
                            key={emp.id}
                            className="py-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3"
                          >
                            <div className="space-y-1 min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-xs font-mono-tabular font-bold text-slate-500">{emp.employeeCode}</span>
                                <span className="text-sm font-bold">{emp.name}</span>
                                <span aria-hidden="true" className="text-slate-400">·</span>
                                <span className="text-xs font-medium text-emerald-600 dark:text-[#34D399]">{emp.position}</span>
                                <span aria-hidden="true" className="text-slate-400">·</span>
                                <span className={`text-xs font-semibold ${emp.isCheckedIn ? "text-emerald-600 dark:text-[#34D399]" : "text-slate-500"}`}>
                                  {emp.isCheckedIn ? (lang === "bn" ? "দোকানে উপস্থিত" : "In Shop") : lang === "bn" ? "চেক-আউট" : "Checked Out"}
                                </span>
                                {activeLog?.activeBreakStartMs && (
                                  <span className="px-2 py-0.5 rounded-md bg-amber-500/15 border border-amber-500/35 text-[11px] font-bold text-amber-700 dark:text-amber-300">
                                    {activeLog.activeBreakType === "PRAYER"
                                      ? lang === "bn"
                                        ? "নামাজের বিরতিতে (১৫ মি.)"
                                        : "Prayer Break"
                                      : lang === "bn"
                                        ? "লাঞ্চ ব্রেকে (১৫ মি.)"
                                        : "Lunch Break"}
                                  </span>
                                )}
                                {emp.canCloseShop && (
                                  <span className="px-2 py-0.5 rounded-md bg-sky-500/15 border border-sky-500/30 text-[11px] font-bold text-sky-700 dark:text-sky-300">
                                    {lang === "bn" ? "দোকান খোলা/বন্ধ" : "Open/Close Power"}
                                  </span>
                                )}
                                <span className={`px-2 py-0.5 rounded-md text-[11px] font-mono-tabular font-bold ${
                                  todayEmp.minutes > 0 || todayEmp.hasLive
                                    ? "bg-emerald-600/15 text-emerald-700 dark:text-[#34D399]"
                                    : "bg-slate-100 dark:bg-slate-800 text-slate-500"
                                }`}>
                                  {lang === "bn" ? "আজ:" : "Today:"} {formatDurationCompact(todayEmp.minutes, lang, nf)}
                                </span>
                                {isGpsSignalWarn && activeLog && (
                                  <span className="px-2 py-0.5 rounded-md bg-amber-500/15 border border-amber-500/30 text-[11px] font-bold text-amber-600 dark:text-amber-400">
                                    {lang === "bn"
                                      ? `GPS সিগন্যাল নেই (${formatNumber(staleMins, nf)} মি.)`
                                      : `No GPS Ping (${staleMins}m)`}
                                  </span>
                                )}
                                {isOfflineStale && activeLog && (
                                  <span className="text-[11px] font-bold text-rose-500">
                                    · {lang === "bn"
                                      ? `অফলাইন/GPS বন্ধ (${formatNumber(staleMins, nf)} মি. আগে: ${formatTimeDhaka(lastPingMs, lang, nf)})`
                                      : `Offline/No GPS (${staleMins}m since ${formatTimeDhaka(lastPingMs, lang, nf)})`}
                                  </span>
                                )}
                              </div>
                              <div className="text-xs text-slate-500 font-mono-tabular flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
                                <span>{emp.shiftName} ({emp.shiftStart}–{emp.shiftEnd})</span>
                                <span aria-hidden="true">·</span>
                                <span>{emp.salaryType}</span>
                                <span aria-hidden="true">·</span>
                                <span>{lang === "bn" ? "মোট কাজ:" : "Total:"} {formatDurationCompact(st?.totalMinutes ?? 0, lang, nf)}</span>
                                <span aria-hidden="true">·</span>
                                <span className="text-emerald-600 dark:text-[#34D399] font-semibold">
                                  {lang === "bn" ? "ব্যালেন্স:" : "Balance:"} {formatCurrencyBDT(st?.netWalletBalanceBdt ?? 0, nf, 0)}
                                </span>
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                              {isOfflineStale && activeLog && (
                                <button
                                  type="button"
                                  onClick={async () => {
                                    await closeStaleAttendanceAdminApi(token, activeLog.id, true);
                                    onToast(
                                      lang === "bn"
                                        ? `${emp.name}-এর শিফট শেষ অ্যাক্টিভ সময় (${formatTimeDhaka(lastPingMs, lang, nf)}) অনুযায়ী ক্লোজ হয়েছে।`
                                        : `Closed ${emp.name}'s shift at last seen time.`
                                    );
                                    await onRefresh();
                                    void syncAdminToCloudNow().catch(() => undefined);
                                  }}
                                  className="min-h-[36px] px-2.5 rounded-lg border border-rose-500/40 bg-rose-500/10 text-rose-500 hover:bg-rose-500/20 text-xs font-semibold inline-flex items-center gap-1"
                                >
                                  <Clock className="w-3.5 h-3.5" />
                                  <span>{lang === "bn" ? "শেষ পিংয়ে ক্লোজ" : "Close @ Last Ping"}</span>
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={async () => {
                                  await toggleEmployeeAttendanceAdminApi(token, emp.id);
                                  await onRefresh();
                                  void syncAdminToCloudNow().catch(() => undefined);
                                }}
                                className={`min-h-[36px] px-2.5 rounded-lg border text-xs font-semibold inline-flex items-center gap-1 ${
                                  emp.isCheckedIn
                                    ? "border-amber-500/40 text-amber-600 dark:text-amber-400 hover:bg-amber-500/10"
                                    : "border-emerald-600/40 text-emerald-600 dark:text-[#34D399] hover:bg-emerald-600/10"
                                }`}
                              >
                                {emp.isCheckedIn ? <LogOut className="w-3.5 h-3.5" /> : <LogIn className="w-3.5 h-3.5" />}
                                <span>{emp.isCheckedIn ? "Out" : "In"}</span>
                              </button>

                              <button
                                type="button"
                                onClick={() => openWalletAction(emp, "SALARY_PAYOUT")}
                                className="min-h-[36px] px-2.5 rounded-lg stm-btn-primary text-white text-xs font-semibold inline-flex items-center gap-1"
                              >
                                <Wallet className="w-3.5 h-3.5" />
                                <span>{lang === "bn" ? "বেতন" : "Pay"}</span>
                              </button>

                              <button
                                type="button"
                                onClick={() => openWalletAction(emp, "FINE_CUT")}
                                className="min-h-[36px] px-2.5 rounded-lg border border-rose-500/40 text-rose-500 hover:bg-rose-500/10 text-xs font-semibold inline-flex items-center gap-1"
                              >
                                <MinusCircle className="w-3.5 h-3.5" />
                                <span>{lang === "bn" ? "কর্তন" : "Fine"}</span>
                              </button>

                              <button
                                type="button"
                                onClick={() => setReportEmp(emp)}
                                className="min-h-[36px] px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold inline-flex items-center gap-1"
                              >
                                <FileText className="w-3.5 h-3.5" />
                                <span>{lang === "bn" ? "রিপোর্ট" : "Dossier"}</span>
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Recent Shop Open/Close & Activity Feed */}
                <div className="xl:col-span-4 rounded-2xl border border-[#D5DFEC] dark:border-[#24334F] bg-white dark:bg-[#131C31] p-5 space-y-4">
                  <div className="flex items-center justify-between">
                    <h2 className="text-base font-bold">
                      {lang === "bn" ? "দোকান খোলা/বন্ধ ও সাম্প্রতিক অডিট" : "Shop Timeline & Recent Activity"}
                    </h2>
                    <button
                      type="button"
                      onClick={() => {
                        setTab("REPORTS");
                        setReportSubView("AUDIT");
                      }}
                      className="text-xs font-semibold text-emerald-600 dark:text-[#34D399] hover:underline"
                    >
                      {lang === "bn" ? "সব অডিট" : "Full Log"}
                    </button>
                  </div>

                  {shopEvents.length === 0 && auditLogs.length === 0 ? (
                    <p className="py-8 text-center text-xs text-slate-500">
                      {lang === "bn" ? "কোনো কার্যক্রম এখনো রেকর্ড হয়নি।" : "No shop activity logged yet."}
                    </p>
                  ) : (
                    <div className="divide-y divide-slate-200 dark:divide-[#24334F] max-h-96 overflow-y-auto text-xs">
                      {shopEvents.slice(0, 5).map((ev) => (
                        <div key={ev.id} className="py-2.5 space-y-0.5">
                          <div className="flex items-center justify-between">
                            <span className={ev.action === "OPENED" ? "font-bold text-emerald-600 dark:text-[#34D399]" : "font-bold text-amber-500"}>
                              {ev.action} · {ev.actorName}
                            </span>
                            <span className="font-mono-tabular text-[11px] text-slate-500">
                              {formatTimeDhaka(ev.timestamp, lang, nf)}
                            </span>
                          </div>
                          {ev.note && <div className="text-slate-500 truncate">{ev.note}</div>}
                        </div>
                      ))}
                      {auditLogs.slice(0, 8).map((a) => (
                        <div key={a.id} className="py-2.5 space-y-0.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-[#0F172A] dark:text-slate-200 truncate">
                              {a.action}
                            </span>
                            <span className="font-mono-tabular text-[11px] text-slate-500 shrink-0">
                              {formatTimeDhaka(a.timestamp, lang, nf)}
                            </span>
                          </div>
                          <div className="text-slate-500 truncate">{a.detail}</div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </motion.div>
          )}

          {/* ==================== TAB 2: EMPLOYEES & PAYROLL ==================== */}
          {tab === "EMPLOYEES" && (
            <motion.div
              key="EMPLOYEES"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.2 }}
              className="rounded-2xl stm-card p-5 space-y-4"
            >
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={empSearch}
                    onChange={(e) => setEmpSearch(e.target.value)}
                    placeholder={
                      lang === "bn" ? "নাম, EMP কোড, ইউজার আইডি বা পদবি দিয়ে খুঁজুন..." : "Search by name, EMP code, User ID, position, shift..."
                    }
                    className="w-full h-11 pl-10 pr-4 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-xs"
                  />
                </div>
                <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-[#0B1120] border border-[#D5DFEC] dark:border-[#24334F] shrink-0">
                  {(["ALL", "ACTIVE", "SUSPENDED"] as const).map((st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => setEmpStatusFilter(st)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold ${
                        empStatusFilter === st
                          ? "bg-white dark:bg-[#131C31] text-emerald-600 dark:text-[#34D399] shadow-xs"
                          : "text-slate-500"
                      }`}
                    >
                      {st}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleShareSyncCode}
                  className="min-h-[40px] px-3.5 rounded-xl border border-emerald-600/40 bg-emerald-600/10 text-emerald-700 dark:text-[#34D399] text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  <Share2 className="w-3.5 h-3.5" />
                  <span>{lang === "bn" ? "কর্মী ফোনের Sync Code" : "Staff Phone Sync Code"}</span>
                </button>
              </div>

              {/* AI Biometric Face Enrollment Overview Strip */}
              {(() => {
                const aiCount = staffOnly.filter((e) => isNeuralFaceDescriptor(e.faceDescriptor)).length;
                const legacyCount = staffOnly.filter((e) => isLegacyFaceDescriptor(e.faceDescriptor)).length;
                const pendingCount = staffOnly.length - aiCount - legacyCount;
                return (
                  <div className="rounded-xl border border-[#D5DFEC] dark:border-[#24334F] bg-slate-50/80 dark:bg-[#0B1120]/70 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2 font-bold text-[#0F172A] dark:text-slate-100">
                      <ScanFace className="w-4 h-4 text-teal-500" />
                      <span>
                        {lang === "bn"
                          ? "AI ফেস রিকগনিশন (১২৮-ডি) স্ট্যাটাস"
                          : "AI Face Recognition (128-D) Status"}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 font-mono-tabular text-[11px] font-bold">
                      <span className="px-2 py-0.5 rounded-md bg-emerald-500/12 text-emerald-700 dark:text-teal-300 border border-emerald-500/25">
                        {lang === "bn" ? "AI নিবন্ধিত:" : "AI Ready:"} {formatNumber(aiCount, nf)}
                      </span>
                      {legacyCount > 0 && (
                        <span className="px-2 py-0.5 rounded-md bg-amber-500/12 text-amber-700 dark:text-amber-300 border border-amber-500/25">
                          {lang === "bn" ? "আপগ্রেড বাকি:" : "Legacy:"} {formatNumber(legacyCount, nf)}
                        </span>
                      )}
                      <span className="px-2 py-0.5 rounded-md bg-sky-500/12 text-sky-700 dark:text-sky-300 border border-sky-500/25">
                        {lang === "bn" ? "এনরোল বাকি:" : "Pending:"} {formatNumber(pendingCount, nf)}
                      </span>
                    </div>
                  </div>
                );
              })()}

              {filteredStaff.length === 0 ? (
                <EmptyStateCard
                  icon={<Users className="w-6 h-6" />}
                  title={lang === "bn" ? "কোনো কর্মচারী পাওয়া যায়নি" : "No matching employees found"}
                  subtitle={
                    lang === "bn"
                      ? "সার্চ পরিবর্তন করুন অথবা নতুন কর্মচারী যোগ করুন।"
                      : "Try clearing your search or add a new employee."
                  }
                  actionLabel={lang === "bn" ? "কর্মচারী যোগ" : "Add Employee"}
                  onAction={openAddEmployeeModal}
                />
              ) : (
                <div className="divide-y divide-slate-200 dark:divide-[#22304D]">
                  {filteredStaff.map((emp) => {
                    const st = statsByEmployee[emp.id];
                    const todayEmp = todayStatsByEmp[emp.id] ?? { minutes: 0, sessions: 0, hasLive: false, lateMins: 0 };
                    const avatarStatus = todayEmp.hasLive
                      ? "live"
                      : !isNeuralFaceDescriptor(emp.faceDescriptor) || todayEmp.lateMins > 0
                        ? "warning"
                        : "offline";
                    const menuOpen = openActionMenuId === emp.id;
                    const activeStaffLog = emp.isCheckedIn
                      ? attendanceLogs.find((l) => l.employeeId === emp.id && l.status === "ACTIVE")
                      : undefined;
                    return (
                      <div key={emp.id} className="py-4 flex flex-col xl:flex-row xl:items-center justify-between gap-4">
                        <div className="flex items-start gap-3.5 min-w-0">
                          <EmployeeAvatar
                            name={emp.name}
                            seed={emp.id}
                            size="lg"
                            status={avatarStatus}
                            title={
                              todayEmp.hasLive
                                ? lang === "bn"
                                  ? "দোকানে ডিউটিতে আছেন"
                                  : "On active shift"
                                : !isNeuralFaceDescriptor(emp.faceDescriptor)
                                  ? lang === "bn"
                                    ? "AI ফেস এনরোল বাকি"
                                    : "AI face enrollment pending"
                                  : lang === "bn"
                                    ? "অফলাইন"
                                    : "Offline"
                            }
                          />
                          <div className="space-y-1.5 min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-base font-bold">{emp.name}</span>
                              <span className="text-xs font-mono-tabular text-slate-500">{emp.employeeCode}</span>
                              <span aria-hidden="true" className="text-slate-400">·</span>
                              <span className="text-xs font-semibold text-emerald-600 dark:text-[#34D399]">{emp.position}</span>
                              <span aria-hidden="true" className="text-slate-400">·</span>
                              <span className={`text-xs font-mono-tabular font-bold ${
                                todayEmp.hasLive
                                  ? "text-emerald-600 dark:text-[#34D399]"
                                  : todayEmp.minutes > 0
                                    ? "text-slate-700 dark:text-slate-200"
                                    : "text-slate-500"
                              }`}>
                                {lang === "bn" ? "আজ:" : "Today:"} {formatDurationCompact(todayEmp.minutes, lang, nf)}
                                {todayEmp.hasLive ? (lang === "bn" ? " (চলছে)" : " (LIVE)") : ""}
                              </span>
                              {activeStaffLog?.activeBreakStartMs && (
                                <span className="px-2 py-0.5 rounded-md bg-amber-500/15 border border-amber-500/35 text-[11px] font-bold text-amber-700 dark:text-amber-300">
                                  {activeStaffLog.activeBreakType === "PRAYER"
                                    ? lang === "bn"
                                      ? "নামাজের বিরতি"
                                      : "Prayer Break"
                                    : lang === "bn"
                                      ? "লাঞ্চ ব্রেক"
                                      : "Lunch Break"}
                                </span>
                              )}
                              {emp.canCloseShop && (
                                <span className="px-2 py-0.5 rounded-md bg-sky-500/15 border border-sky-500/30 text-[11px] font-bold text-sky-700 dark:text-sky-300">
                                  {lang === "bn" ? "দোকান খোলা/বন্ধ পাওয়ার" : "Open/Close Shop"}
                                </span>
                              )}
                            </div>

                            <div className="text-xs text-slate-500 font-mono-tabular flex flex-wrap gap-x-3 gap-y-1">
                              <span>@{emp.userId}</span>
                              <span>{emp.shiftName} ({emp.shiftStart}–{emp.shiftEnd})</span>
                              <span>{emp.salaryType}</span>
                              {emp.salaryType === "MONTHLY" && (
                                <span>{lang === "bn" ? "মাসিক:" : "Monthly:"} {formatCurrencyBDT(emp.monthlySalaryBdt, nf, 0)}</span>
                              )}
                              {emp.salaryType === "DAILY" && (
                                <span>{lang === "bn" ? "দৈনিক:" : "Daily:"} {formatCurrencyBDT(emp.dailySalaryBdt, nf, 0)}</span>
                              )}
                              <span>{lang === "bn" ? "মোট:" : "Total:"} {formatDurationCompact(st?.totalMinutes ?? 0, lang, nf)}</span>
                              <span
                                className={`inline-flex items-center gap-1 font-semibold ${
                                  isNeuralFaceDescriptor(emp.faceDescriptor)
                                    ? "text-emerald-600 dark:text-teal-300"
                                    : isLegacyFaceDescriptor(emp.faceDescriptor)
                                      ? "text-amber-600 dark:text-amber-300"
                                      : "text-sky-600 dark:text-sky-300"
                                }`}
                              >
                                <ScanFace className="w-3.5 h-3.5" />
                                {isNeuralFaceDescriptor(emp.faceDescriptor)
                                  ? lang === "bn"
                                    ? "AI ফেস রেডি"
                                    : "AI Face Ready"
                                  : isLegacyFaceDescriptor(emp.faceDescriptor)
                                    ? lang === "bn"
                                      ? "AI আপগ্রেড বাকি"
                                      : "Upgrade Needed"
                                    : lang === "bn"
                                      ? "ফেস এনরোল বাকি"
                                      : "Face Pending"}
                              </span>
                            </div>

                            <div className="text-xs font-mono-tabular flex flex-wrap gap-x-4 gap-y-1 pt-0.5">
                              <span className="text-emerald-600 dark:text-[#34D399] font-extrabold">
                                {lang === "bn" ? "ওয়ালেট:" : "Net Wallet:"} {formatCurrencyBDT(st?.netWalletBalanceBdt ?? 0, nf, 0)}
                              </span>
                              <span className="text-slate-500">
                                {lang === "bn" ? "আয়:" : "Earned:"} {formatCurrencyBDT(st?.earnedWagesBdt ?? 0, nf, 0)}
                              </span>
                              <span className="text-amber-500">
                                {lang === "bn" ? "অগ্রিম:" : "Advance:"} {formatCurrencyBDT(st?.advanceSalaryBdt ?? 0, nf, 0)}
                              </span>
                              <span className="text-rose-500">
                                {lang === "bn" ? "জরিমানা:" : "Fines:"} -{formatCurrencyBDT(st?.finesBdt ?? 0, nf, 0)}
                              </span>
                              <span>
                                {lang === "bn" ? "পরিশোধ:" : "Paid:"} {formatCurrencyBDT(st?.paidSalaryBdt ?? 0, nf, 0)}
                              </span>
                            </div>
                          </div>
                        </div>

                        {/* Clean Primary Actions + Collapsible Secondary Menu */}
                        <div className="flex items-center gap-2 shrink-0 relative pl-14 xl:pl-0">
                          <button
                            type="button"
                            onClick={() => openWalletAction(emp, "SALARY_PAYOUT")}
                            className="min-h-[40px] px-3.5 rounded-xl stm-btn-primary text-white text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                          >
                            <Wallet className="w-3.5 h-3.5" />
                            <span>{lang === "bn" ? "বেতন দিন" : "Pay Salary"}</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => setSalarySlipEmp(emp)}
                            className="min-h-[40px] px-3.5 rounded-xl border border-sky-500/40 text-sky-600 dark:text-sky-300 hover:bg-sky-500/10 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                          >
                            <Share2 className="w-3.5 h-3.5" />
                            <span>{lang === "bn" ? "স্যালারি স্লিপ" : "Salary Slip"}</span>
                          </button>

                          <div className="relative">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setOpenActionMenuId((prev) => (prev === emp.id ? null : emp.id));
                              }}
                              aria-label={lang === "bn" ? "আরও অপশন" : "More actions"}
                              className="min-h-[40px] px-3 rounded-xl border border-[#DDE4F0] dark:border-[#22304D] hover:bg-slate-100 dark:hover:bg-white/5 text-xs font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0"
                            >
                              <MoreHorizontal className="w-4 h-4" />
                              <span className="hidden sm:inline">{lang === "bn" ? "আরও" : "More"}</span>
                            </button>

                            {menuOpen && (
                              <div
                                onClick={(e) => e.stopPropagation()}
                                className="absolute right-0 mt-2 w-56 z-30 rounded-2xl border border-[#DDE4F0] dark:border-[#22304D] bg-white dark:bg-[#111A2E] shadow-xl p-1.5 space-y-0.5 animate-stm-modal"
                              >
                                <button
                                  type="button"
                                  onClick={() => {
                                    setOpenActionMenuId(null);
                                    openWalletAction(emp, "ADVANCE_SALARY");
                                  }}
                                  className="w-full px-3 py-2.5 rounded-xl hover:bg-amber-500/10 text-amber-600 dark:text-amber-300 text-xs font-semibold flex items-center gap-2.5 text-left"
                                >
                                  <Clock className="w-4 h-4" />
                                  <span>{lang === "bn" ? "অগ্রিম বেতন" : "Advance Salary"}</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setOpenActionMenuId(null);
                                    openWalletAction(emp, "FINE_CUT");
                                  }}
                                  className="w-full px-3 py-2.5 rounded-xl hover:bg-rose-500/10 text-rose-500 text-xs font-semibold flex items-center gap-2.5 text-left"
                                >
                                  <MinusCircle className="w-4 h-4" />
                                  <span>{lang === "bn" ? "কর্তন / জরিমানা" : "Cut / Fine"}</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setOpenActionMenuId(null);
                                    openWalletAction(emp, "BONUS");
                                  }}
                                  className="w-full px-3 py-2.5 rounded-xl hover:bg-emerald-500/10 text-emerald-600 dark:text-[#34D399] text-xs font-semibold flex items-center gap-2.5 text-left"
                                >
                                  <PlusCircle className="w-4 h-4" />
                                  <span>{lang === "bn" ? "বোনাস দিন" : "Add Bonus"}</span>
                                </button>

                                <div className="my-1 border-t border-[#DDE4F0] dark:border-[#22304D]" />

                                <button
                                  type="button"
                                  onClick={() => {
                                    setOpenActionMenuId(null);
                                    setReportEmp(emp);
                                  }}
                                  className="w-full px-3 py-2.5 rounded-xl hover:bg-slate-100 dark:hover:bg-white/5 text-xs font-semibold flex items-center gap-2.5 text-left"
                                >
                                  <FileText className="w-4 h-4" />
                                  <span>{lang === "bn" ? "সম্পূর্ণ রিপোর্ট ও ক্যালেন্ডার" : "Dossier & Calendar"}</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setOpenActionMenuId(null);
                                    openEditEmployeeModal(emp);
                                  }}
                                  className="w-full px-3 py-2.5 rounded-xl hover:bg-slate-100 dark:hover:bg-white/5 text-xs font-semibold flex items-center gap-2.5 text-left"
                                >
                                  <UserCog className="w-4 h-4" />
                                  <span>{lang === "bn" ? "প্রোফাইল এডিট" : "Edit Employee"}</span>
                                </button>
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => {
                                    setOpenActionMenuId(null);
                                    void handleToggleEmpShopPower(emp);
                                  }}
                                  className={`w-full px-3 py-2.5 rounded-xl text-xs font-semibold flex items-center gap-2.5 text-left ${
                                    emp.canCloseShop
                                      ? "hover:bg-amber-500/10 text-amber-600 dark:text-amber-300"
                                      : "hover:bg-sky-500/10 text-sky-600 dark:text-sky-300"
                                  }`}
                                >
                                  <Store className="w-4 h-4" />
                                  <span>
                                    {emp.canCloseShop
                                      ? lang === "bn"
                                        ? "দোকান খোলা/বন্ধ পাওয়ার সরান"
                                        : "Revoke Shop Open/Close"
                                      : lang === "bn"
                                        ? "দোকান খোলা/বন্ধ পাওয়ার দিন"
                                        : "Grant Shop Open/Close"}
                                  </span>
                                </button>

                                <div className="my-1 border-t border-[#DDE4F0] dark:border-[#22304D]" />

                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => {
                                    setOpenActionMenuId(null);
                                    setFaceScanTarget({ emp, mode: "ADMIN_ENROLL" });
                                  }}
                                  className="w-full px-3 py-2.5 rounded-xl hover:bg-blue-500/10 text-blue-600 dark:text-sky-300 text-xs font-semibold flex items-center gap-2.5 text-left"
                                >
                                  <Camera className="w-4 h-4" />
                                  <span>
                                    {isNeuralFaceDescriptor(emp.faceDescriptor)
                                      ? lang === "bn"
                                        ? "পুনরায় AI ফেস স্ক্যান"
                                        : "Re-Scan Face (AI)"
                                      : lang === "bn"
                                        ? "AI ফেস স্ক্যান করুন"
                                        : "Scan Face (AI)"}
                                  </span>
                                </button>
                                {isNeuralFaceDescriptor(emp.faceDescriptor) && (
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => {
                                      setOpenActionMenuId(null);
                                      setFaceScanTarget({ emp, mode: "ADMIN_VERIFY" });
                                    }}
                                    className="w-full px-3 py-2.5 rounded-xl hover:bg-teal-500/10 text-teal-700 dark:text-teal-300 text-xs font-semibold flex items-center gap-2.5 text-left"
                                  >
                                    <ScanFace className="w-4 h-4" />
                                    <span>{lang === "bn" ? "ফেস ম্যাচ টেস্ট" : "Test Face Match"}</span>
                                  </button>
                                )}
                                {isValidFaceDescriptor(emp.faceDescriptor) && (
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => {
                                      setOpenActionMenuId(null);
                                      void handleResetEmployeeFace(emp);
                                    }}
                                    className="w-full px-3 py-2.5 rounded-xl hover:bg-amber-500/10 text-amber-600 dark:text-amber-300 text-xs font-semibold flex items-center gap-2.5 text-left"
                                  >
                                    <RotateCcw className="w-4 h-4" />
                                    <span>{lang === "bn" ? "ফেস রিসেট করুন" : "Reset Face Data"}</span>
                                  </button>
                                )}

                                <div className="my-1 border-t border-[#DDE4F0] dark:border-[#22304D]" />

                                {removingEmpId === emp.id ? (
                                  <div className="flex items-center gap-1 p-1">
                                    <button
                                      type="button"
                                      disabled={busy}
                                      onClick={() => {
                                        setOpenActionMenuId(null);
                                        void handleDeleteEmployee(emp);
                                      }}
                                      className="flex-1 min-h-[34px] px-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold"
                                    >
                                      {lang === "bn" ? "নিশ্চিত ছাঁটাই" : "Confirm"}
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setRemovingEmpId(null)}
                                      className="min-h-[34px] px-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs"
                                    >
                                      {lang === "bn" ? "না" : "No"}
                                    </button>
                                  </div>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => setRemovingEmpId(emp.id)}
                                    className="w-full px-3 py-2.5 rounded-xl hover:bg-rose-500/10 text-rose-500 text-xs font-semibold flex items-center gap-2.5 text-left"
                                  >
                                    <Trash2 className="w-4 h-4" />
                                    <span>{lang === "bn" ? "রিমুভ / ছাঁটাই" : "Remove Employee"}</span>
                                  </button>
                                )}
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </motion.div>
          )}

          {/* ==================== TAB 3: FULL REPORTS & HISTORY ==================== */}
          {tab === "REPORTS" && (
            <motion.div
              key="REPORTS"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.2 }}
              className="space-y-5"
            >
              {/* Sub-view switcher + Export actions */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-200/70 dark:bg-[#131C31] border border-[#D5DFEC] dark:border-[#24334F] overflow-x-auto max-w-full">
                  {(
                    [
                      ["SUMMARY", lang === "bn" ? "সারসংক্ষেপ" : "Payroll Summary"],
                      ["ATTENDANCE", lang === "bn" ? "উপস্থিতি ও সংশোধন" : "Attendance Logs"],
                      ["LEDGER", lang === "bn" ? "বেতন ও জরিমানা" : "Wallet Ledger"],
                      ["AUDIT", lang === "bn" ? "অডিট ও দোকান লগ" : "Shop & Audit History"],
                    ] as const
                  ).map(([k, lbl]) => (
                    <button
                      key={k}
                      type="button"
                      onClick={() => setReportSubView(k)}
                      className={`min-h-[38px] px-3.5 rounded-lg text-xs font-semibold whitespace-nowrap ${
                        reportSubView === k
                          ? "bg-emerald-700 text-white"
                          : "text-slate-600 dark:text-slate-300/90"
                      }`}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>

                <div className="flex flex-wrap items-center gap-2 no-print">
                  <button
                    type="button"
                    onClick={() => setMonthlyReportOpen(true)}
                    className="min-h-[40px] px-3.5 rounded-xl stm-btn-primary text-white text-xs font-bold inline-flex items-center gap-1.5"
                  >
                    <BarChart3 className="w-3.5 h-3.5" />
                    <span>{lang === "bn" ? "মাসিক ক্লোজিং রিপোর্ট" : "Monthly Closing P&L"}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleExportReportCsv()}
                    className="min-h-[40px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold inline-flex items-center gap-1.5"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>CSV</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleExportExcel}
                    className="min-h-[40px] px-3.5 rounded-xl border border-emerald-600/40 text-emerald-700 dark:text-[#34D399] text-xs font-semibold inline-flex items-center gap-1.5"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5" />
                    <span>Excel</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="min-h-[40px] px-3.5 rounded-xl stm-btn-primary text-white text-xs font-semibold inline-flex items-center gap-1.5"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>{lang === "bn" ? "প্রিন্ট / PDF" : "Print / PDF"}</span>
                  </button>
                </div>
              </div>

              {/* Filter Toolbar */}
              <div className="rounded-2xl border border-[#D5DFEC] dark:border-[#24334F] bg-white dark:bg-[#131C31] p-4 space-y-2.5 no-print">
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
                  <input
                    type="date"
                    value={reportFromDate}
                    onChange={(e) => {
                      setReportTodayOnly(false);
                      setReportFromDate(e.target.value);
                    }}
                    className="h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-xs font-mono-tabular"
                    aria-label="From Date"
                  />
                  <input
                    type="date"
                    value={reportToDate}
                    onChange={(e) => {
                      setReportTodayOnly(false);
                      setReportToDate(e.target.value);
                    }}
                    className="h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-xs font-mono-tabular"
                    aria-label="To Date"
                  />
                  <select
                    value={reportFilterEmpId}
                    onChange={(e) => setReportFilterEmpId(e.target.value)}
                    className="h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-xs"
                  >
                    <option value="ALL">{lang === "bn" ? "সকল কর্মচারী" : "All Employees"}</option>
                    {staffOnly.map((e) => (
                      <option key={e.id} value={e.id}>{e.name}</option>
                    ))}
                  </select>
                  <select
                    value={reportFilterPos}
                    onChange={(e) => setReportFilterPos(e.target.value)}
                    className="h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-xs"
                  >
                    <option value="ALL">{lang === "bn" ? "সকল পদবি" : "All Positions"}</option>
                    {positions.map((p) => (
                      <option key={p} value={p}>{p}</option>
                    ))}
                  </select>
                  <select
                    value={reportFilterTxType}
                    onChange={(e) => setReportFilterTxType(e.target.value as "ALL" | WalletTxType)}
                    className="h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-xs"
                  >
                    <option value="ALL">{lang === "bn" ? "সকল লেনদেন" : "All Tx Types"}</option>
                    <option value="SALARY_PAYOUT">SALARY_PAYOUT</option>
                    <option value="ADVANCE_SALARY">ADVANCE_SALARY</option>
                    <option value="BONUS">BONUS</option>
                    <option value="OVERTIME">OVERTIME</option>
                    <option value="FINE_CUT">FINE_CUT</option>
                    <option value="ADJUSTMENT">ADJUSTMENT</option>
                  </select>
                  <select
                    value={reportFilterAttStatus}
                    onChange={(e) => setReportFilterAttStatus(e.target.value as "ALL" | AttendanceStatus)}
                    className="h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-xs"
                  >
                    <option value="ALL">{lang === "bn" ? "সকল স্ট্যাটাস" : "All Att Status"}</option>
                    <option value="ACTIVE">ACTIVE</option>
                    <option value="COMPLETED">COMPLETED</option>
                    <option value="APPROVED">APPROVED</option>
                    <option value="REJECTED">REJECTED</option>
                  </select>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setReportTodayOnly((v) => !v)}
                    className={`min-h-[34px] px-3 rounded-lg border text-xs font-bold inline-flex items-center gap-1.5 ${
                      reportTodayOnly
                        ? "border-emerald-600 bg-emerald-700 text-white"
                        : "border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300"
                    }`}
                  >
                    <Clock className="w-3.5 h-3.5" />
                    <span>{lang === "bn" ? "শুধু আজকের লগ দেখুন" : "Today Only"}</span>
                  </button>
                  {(reportTodayOnly || reportFromDate || reportToDate || reportFilterEmpId !== "ALL" || reportFilterPos !== "ALL" || reportFilterTxType !== "ALL" || reportFilterAttStatus !== "ALL") && (
                    <button
                      type="button"
                      onClick={() => {
                        setReportTodayOnly(false);
                        setReportFromDate("");
                        setReportToDate("");
                        setReportFilterEmpId("ALL");
                        setReportFilterPos("ALL");
                        setReportFilterTxType("ALL");
                        setReportFilterAttStatus("ALL");
                      }}
                      className="min-h-[34px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 text-xs text-slate-500 hover:text-rose-500"
                    >
                      {lang === "bn" ? "ফিল্টার রিসেট" : "Reset Filters"}
                    </button>
                  )}
                </div>
              </div>

              {reportSubView === "SUMMARY" && (
                <div className="rounded-2xl border border-[#D5DFEC] dark:border-[#24334F] bg-white dark:bg-[#131C31] p-5 space-y-4 overflow-x-auto">
                  <h2 className="text-sm font-bold">
                    {lang === "bn" ? "সকল কর্মচারীর বেতন, সময়, অগ্রিম ও জরিমানা রিপোর্ট" : "Complete Staff Hours & Payroll Summary"}
                  </h2>
                  <table className="w-full text-left text-xs border-collapse">
                    <thead>
                      <tr className="border-b border-[#D5DFEC] dark:border-[#24334F] text-slate-500">
                        <th className="py-2.5 pr-4">{lang === "bn" ? "কর্মচারী" : "Employee"}</th>
                        <th className="py-2.5 px-3 text-right">{lang === "bn" ? "আজকের কাজ" : "Today"}</th>
                        <th className="py-2.5 px-3 text-right">{lang === "bn" ? "মোট সময়" : "Total Hours"}</th>
                        <th className="py-2.5 px-3 text-right">{lang === "bn" ? "উপস্থিত দিন" : "Present"}</th>
                        <th className="py-2.5 px-3 text-right">{lang === "bn" ? "আয়" : "Earned"}</th>
                        <th className="py-2.5 px-3 text-right">{lang === "bn" ? "বোনাস" : "Bonus"}</th>
                        <th className="py-2.5 px-3 text-right">{lang === "bn" ? "জরিমানা" : "Fines"}</th>
                        <th className="py-2.5 px-3 text-right">{lang === "bn" ? "অগ্রিম" : "Advance"}</th>
                        <th className="py-2.5 px-3 text-right">{lang === "bn" ? "পরিশোধ" : "Paid"}</th>
                        <th className="py-2.5 pl-3 text-right">{lang === "bn" ? "নিট ওয়ালেট" : "Net Wallet"}</th>
                        <th className="py-2.5 pl-3 text-right no-print">{lang === "bn" ? "ডসিয়ার" : "Dossier"}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-[#24334F] font-mono-tabular">
                      {staffOnly
                        .filter((e) => (reportFilterEmpId === "ALL" || e.id === reportFilterEmpId) && (reportFilterPos === "ALL" || e.position === reportFilterPos))
                        .map((emp) => {
                          const st = statsByEmployee[emp.id];
                          const todayEmp = todayStatsByEmp[emp.id] ?? { minutes: 0, sessions: 0, hasLive: false, lateMins: 0 };
                          return (
                            <tr key={emp.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/30">
                              <td className="py-3 pr-4 font-sans">
                                <div className="font-bold">{emp.employeeCode} · {emp.name}</div>
                                <div className="text-[11px] text-slate-500">{emp.position} · {emp.salaryType}</div>
                              </td>
                              <td className="py-3 px-3 text-right font-bold text-emerald-600 dark:text-[#34D399]">
                                {formatDurationCompact(todayEmp.minutes, lang, nf)}
                              </td>
                              <td className="py-3 px-3 text-right">{formatDurationCompact(st?.totalMinutes ?? 0, lang, nf)}</td>
                              <td className="py-3 px-3 text-right">{formatNumber(st?.presentDaysThisMonth ?? 0, nf)}d</td>
                              <td className="py-3 px-3 text-right">{formatCurrencyBDT(st?.earnedWagesBdt ?? 0, nf, 0)}</td>
                              <td className="py-3 px-3 text-right text-[#34D399]">+{formatCurrencyBDT(st?.bonusBdt ?? 0, nf, 0)}</td>
                              <td className="py-3 px-3 text-right text-rose-500">-{formatCurrencyBDT(st?.finesBdt ?? 0, nf, 0)}</td>
                              <td className="py-3 px-3 text-right text-amber-500">{formatCurrencyBDT(st?.advanceSalaryBdt ?? 0, nf, 0)}</td>
                              <td className="py-3 px-3 text-right">{formatCurrencyBDT(st?.paidSalaryBdt ?? 0, nf, 0)}</td>
                              <td className="py-3 pl-3 text-right font-bold text-emerald-600 dark:text-[#34D399]">
                                {formatCurrencyBDT(st?.netWalletBalanceBdt ?? 0, nf, 0)}
                              </td>
                              <td className="py-3 pl-3 text-right font-sans no-print">
                                <button
                                  type="button"
                                  onClick={() => setReportEmp(emp)}
                                  className="text-xs font-semibold text-emerald-600 dark:text-[#34D399] hover:underline"
                                >
                                  {lang === "bn" ? "দেখুন" : "View"}
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                    </tbody>
                  </table>
                </div>
              )}

              {reportSubView === "ATTENDANCE" && (
                <div className="rounded-2xl border border-[#D5DFEC] dark:border-[#24334F] bg-white dark:bg-[#131C31] p-5 space-y-3">
                  <h2 className="text-sm font-bold">
                    {lang === "bn" ? "সম্পূর্ণ উপস্থিতি ইতিহাস ও সময় সংশোধন" : "Attendance History & Admin Correction"} ({filteredLogs.length})
                  </h2>
                  {filteredLogs.length === 0 ? (
                    <p className="py-10 text-center text-xs text-slate-500">
                      {lang === "bn" ? "কোনো উপস্থিতি লগ পাওয়া যায়নি।" : "No attendance sessions match current filters."}
                    </p>
                  ) : (
                    <div className="divide-y divide-slate-200 dark:divide-[#24334F]">
                      {filteredLogs.map((l) => {
                        const mins = Math.round(((l.checkOutMs ?? nowMs) - l.checkInMs) / 60000);
                        const flags = getLogIntegrityFlags(l);
                        return (
                          <div key={l.id} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                            <div className="space-y-1">
                              <div className="font-bold text-sm flex flex-wrap items-center gap-1.5">
                                <span>{l.employeeName}</span>
                                <span className="text-xs font-normal text-slate-500">
                                  · {l.source} · {l.status}
                                  {l.lateMinutes > 0 ? ` · Late ${l.lateMinutes}m` : ""}
                                  {l.overtimeMinutes > 0 ? ` · OT ${l.overtimeMinutes}m` : ""}
                                  {l.distanceMeters !== undefined ? ` · ${l.distanceMeters}m GPS` : ""}
                                </span>
                                {flags.map((flag) => {
                                  const isSevere =
                                    flag === "MOCK_GPS" ||
                                    flag === "TIME_TAMPER" ||
                                    flag === "GPS_TELEPORT" ||
                                    flag === "INACTIVITY_TIMEOUT";
                                  return (
                                    <span
                                      key={flag}
                                      className={`px-2 py-0.5 rounded-md text-[10px] font-bold border ${
                                        isSevere
                                          ? "bg-rose-500/15 border-rose-500/40 text-rose-600 dark:text-rose-400"
                                          : "bg-amber-500/15 border-amber-500/40 text-amber-700 dark:text-amber-300"
                                      }`}
                                    >
                                      {formatIntegrityFlagLabel(flag, lang)}
                                    </span>
                                  );
                                })}
                              </div>
                              <div className="font-mono-tabular text-slate-500">
                                {formatDateDhaka(getDhakaDateParts(l.checkInMs).dateStr, lang, nf)} · {formatTimeDhaka(l.checkInMs, lang, nf)} →{" "}
                                {l.checkOutMs ? formatTimeDhaka(l.checkOutMs, lang, nf) : "LIVE"} · {formatDurationCompact(mins, lang, nf)}
                              </div>
                              {l.adminNote && <div className="text-[11px] text-emerald-600 dark:text-[#34D399]">Admin Note: {l.adminNote}</div>}
                            </div>
                            <div className="flex items-center gap-1.5 no-print shrink-0">
                              <button
                                type="button"
                                onClick={() => openAttendanceCorrection(l)}
                                className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold inline-flex items-center gap-1"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                                <span>{lang === "bn" ? "সংশোধন" : "Edit Time"}</span>
                              </button>
                              {l.status !== "APPROVED" && l.status !== "ACTIVE" && (
                                <button
                                  type="button"
                                  onClick={async () => {
                                    await updateAttendanceAdminApi(token, l.id, { status: "APPROVED" });
                                    await onRefresh();
                                  }}
                                  className="px-2.5 py-1.5 rounded-lg border border-emerald-600/40 text-emerald-600 dark:text-[#34D399] font-semibold"
                                >
                                  Approve
                                </button>
                              )}
                              {l.status !== "REJECTED" && l.status !== "ACTIVE" && (
                                <button
                                  type="button"
                                  onClick={async () => {
                                    await updateAttendanceAdminApi(token, l.id, { status: "REJECTED" });
                                    await onRefresh();
                                  }}
                                  className="px-2.5 py-1.5 rounded-lg border border-rose-500/40 text-rose-500 font-semibold"
                                >
                                  Reject
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={async () => {
                                  await deleteAttendanceAdminApi(token, l.id);
                                  await onRefresh();
                                }}
                                className="p-2 text-slate-400 hover:text-rose-500"
                                title="Delete"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {reportSubView === "LEDGER" && (
                <div className="rounded-2xl border border-[#D5DFEC] dark:border-[#24334F] bg-white dark:bg-[#131C31] p-5 space-y-3">
                  <h2 className="text-sm font-bold">
                    {lang === "bn" ? "বেতন, অগ্রিম, বোনাস ও জরিমানা খতিয়ান" : "Financial & Wallet Ledger"} ({filteredLedger.length})
                  </h2>
                  {filteredLedger.length === 0 ? (
                    <p className="py-10 text-center text-xs text-slate-500">
                      {lang === "bn" ? "কোনো লেনদেন পাওয়া যায়নি।" : "No wallet transactions match filters."}
                    </p>
                  ) : (
                    <div className="divide-y divide-slate-200 dark:divide-[#24334F]">
                      {filteredLedger.map((tx) => (
                        <div key={tx.id} className="py-3 flex items-center justify-between gap-3 text-xs">
                          <div className="space-y-0.5 min-w-0">
                            <div className="font-bold text-sm truncate">
                              <span className="font-mono-tabular text-xs text-slate-500 mr-2">{tx.txCode}</span>
                              {tx.employeeName}{" "}
                              <span className="text-xs font-normal text-slate-500">
                                · {tx.type} · {tx.reasonCategory} · {tx.method} · {tx.paymentStatus}
                              </span>
                            </div>
                            <div className="text-slate-500 truncate">
                              {tx.note} · {formatDateDhaka(getDhakaDateParts(tx.createdAt).dateStr, lang, nf)} {formatTimeDhaka(tx.createdAt, lang, nf)} · by {tx.actorName}
                            </div>
                          </div>
                          <div
                            className={`text-sm font-extrabold font-mono-tabular shrink-0 ${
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
                </div>
              )}

              {reportSubView === "AUDIT" && (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                  <div className="rounded-2xl border border-[#D5DFEC] dark:border-[#24334F] bg-white dark:bg-[#131C31] p-5 space-y-3">
                    <div className="flex items-center gap-2">
                      <History className="w-4 h-4 text-emerald-600 dark:text-[#34D399]" />
                      <h2 className="text-sm font-bold">{lang === "bn" ? "দোকান খোলা ও বন্ধের ইতিহাস" : "Shop Open/Close History"}</h2>
                    </div>
                    <div className="divide-y divide-slate-200 dark:divide-[#24334F] max-h-96 overflow-y-auto text-xs">
                      {shopEvents.map((ev) => (
                        <div key={ev.id} className="py-2.5 flex items-center justify-between gap-2">
                          <div>
                            <span className={ev.action === "OPENED" ? "font-bold text-emerald-600 dark:text-[#34D399]" : "font-bold text-amber-500"}>
                              {ev.action}
                            </span>{" "}
                            by <strong>{ev.actorName}</strong> ({ev.actorRole})
                            {ev.approvedByName && <span className="text-slate-500"> · Approved: {ev.approvedByName}</span>}
                            {ev.note && <div className="text-slate-500">{ev.note}</div>}
                          </div>
                          <span className="font-mono-tabular text-slate-500 shrink-0">
                            {formatDateDhaka(getDhakaDateParts(ev.timestamp).dateStr, lang, nf)} {formatTimeDhaka(ev.timestamp, lang, nf)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="rounded-2xl border border-[#D5DFEC] dark:border-[#24334F] bg-white dark:bg-[#131C31] p-5 space-y-3">
                    <h2 className="text-sm font-bold">{lang === "bn" ? "সিস্টেম অডিট লগ" : "Security & Action Audit Trail"}</h2>
                    <div className="divide-y divide-slate-200 dark:divide-[#24334F] max-h-96 overflow-y-auto text-xs">
                      {auditLogs.map((a) => (
                        <div key={a.id} className="py-2.5 flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <div className="font-bold truncate">{a.action} · {a.actorName}</div>
                            <div className="text-slate-500 truncate">{a.detail}</div>
                          </div>
                          <span className="font-mono-tabular text-slate-500 shrink-0">
                            {formatTimeDhaka(a.timestamp, lang, nf)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </motion.div>
          )}

          {/* ==================== TAB 4: SHIFT TEMPLATES & OVERNIGHT RULES ==================== */}
          {tab === "SHIFTS" && (
            <motion.div
              key="SHIFTS"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.2 }}
              className="grid grid-cols-1 lg:grid-cols-12 gap-6"
            >
              <div className="lg:col-span-7 rounded-2xl border border-[#D5DFEC] dark:border-[#24334F] bg-white dark:bg-[#131C31] p-5 space-y-4">
                <div className="flex items-center justify-between">
                  <div>
                    <h2 className="text-base font-bold">{lang === "bn" ? "দোকানের শিফট ও কাজের নিয়ম" : "Shop Shift Templates & Rules"}</h2>
                    <p className="text-xs text-slate-500">
                      {lang === "bn" ? "সকাল, বিকাল, রাত (মিডনাইট ক্রসিং) ও কাস্টম শিফট পরিচালনা করুন।" : "Morning, Evening, Night (overnight supported) & Custom shift templates."}
                    </p>
                  </div>
                </div>

                <div className="divide-y divide-slate-200 dark:divide-[#24334F]">
                  {(shop.shifts || []).map((sh) => (
                    <div key={sh.id} className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                      <div className="space-y-1">
                        <div className="font-bold text-sm flex items-center gap-2">
                          <span>{sh.name}</span>
                          <span className="font-mono-tabular text-emerald-600 dark:text-[#34D399]">
                            {sh.startTime} → {sh.endTime}
                          </span>
                          {sh.endTime < sh.startTime && (
                            <span className="text-amber-500 font-semibold">Overnight</span>
                          )}
                        </div>
                        <div className="text-slate-500 font-mono-tabular">
                          Break: {sh.breakMinutes}m · Late Grace: {sh.lateGraceMinutes}m · Early Grace: {sh.earlyLeaveGraceMinutes}m · OT After: {Math.round(sh.overtimeAfterMinutes / 60)}h
                        </div>
                        <div className="text-slate-500">
                          {lang === "bn" ? "ছুটির দিন:" : "Holidays:"}{" "}
                          {(sh.weeklyHolidays || []).map((d) => weekdays[d]).join(", ") || "None"}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            setShiftEditor(sh);
                            setShName(sh.name);
                            setShStart(sh.startTime);
                            setShEnd(sh.endTime);
                            setShBreak(String(sh.breakMinutes));
                            setShLateGrace(String(sh.lateGraceMinutes));
                            setShEarlyGrace(String(sh.earlyLeaveGraceMinutes));
                            setShOtAfter(String(sh.overtimeAfterMinutes));
                            setShHolidays(sh.weeklyHolidays || []);
                          }}
                          className="min-h-[36px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 font-semibold"
                        >
                          {lang === "bn" ? "এডিট" : "Edit"}
                        </button>
                        {(shop.shifts || []).length > 1 && (
                          <button
                            type="button"
                            onClick={() => void handleDeleteShiftTemplate(sh.id)}
                            className="p-2 text-slate-400 hover:text-rose-500"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <form
                onSubmit={handleSaveShiftTemplate}
                className="lg:col-span-5 rounded-2xl border border-[#D5DFEC] dark:border-[#24334F] bg-white dark:bg-[#131C31] p-5 space-y-3.5 h-fit"
              >
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-bold">
                    {shiftEditor ? (lang === "bn" ? "শিফট সম্পাদনা" : "Edit Shift Template") : (lang === "bn" ? "নতুন শিফট তৈরি" : "Create New Shift")}
                  </h3>
                  {shiftEditor && (
                    <button
                      type="button"
                      onClick={() => setShiftEditor(null)}
                      className="text-xs text-slate-500 hover:underline"
                    >
                      Cancel Edit
                    </button>
                  )}
                </div>

                <div>
                  <label className="block text-xs text-slate-500 mb-1">{lang === "bn" ? "শিফটের নাম" : "Shift Name"}</label>
                  <input
                    type="text"
                    required
                    value={shName}
                    onChange={(e) => setShName(e.target.value)}
                    placeholder="e.g. Night Shift"
                    className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-xs"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs text-slate-500 mb-1">{lang === "bn" ? "শুরুর সময়" : "Start Time"}</label>
                    <input
                      type="time"
                      value={shStart}
                      onChange={(e) => setShStart(e.target.value)}
                      className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-xs font-mono-tabular"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-500 mb-1">{lang === "bn" ? "শেষের সময়" : "End Time"}</label>
                    <input
                      type="time"
                      value={shEnd}
                      onChange={(e) => setShEnd(e.target.value)}
                      className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-xs font-mono-tabular"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-500 mb-1">{lang === "bn" ? "বিরতি (মিনিট)" : "Break (min)"}</label>
                    <input
                      type="number"
                      min="0"
                      value={shBreak}
                      onChange={(e) => setShBreak(e.target.value)}
                      className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-xs font-mono-tabular"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-500 mb-1">{lang === "bn" ? "ওভারটাইম শুরু (মিনিট)" : "OT Threshold (min)"}</label>
                    <input
                      type="number"
                      min="60"
                      value={shOtAfter}
                      onChange={(e) => setShOtAfter(e.target.value)}
                      className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-xs font-mono-tabular"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-500 mb-1">{lang === "bn" ? "বিলম্ব গ্রেস (মি.)" : "Late Grace (min)"}</label>
                    <input
                      type="number"
                      min="0"
                      value={shLateGrace}
                      onChange={(e) => setShLateGrace(e.target.value)}
                      className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-xs font-mono-tabular"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-500 mb-1">{lang === "bn" ? "আর্লি লিভ গ্রেস (মি.)" : "Early Grace (min)"}</label>
                    <input
                      type="number"
                      min="0"
                      value={shEarlyGrace}
                      onChange={(e) => setShEarlyGrace(e.target.value)}
                      className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-xs font-mono-tabular"
                    />
                  </div>
                </div>

                <div>
                  <div className="text-xs text-slate-500 mb-1.5">{lang === "bn" ? "সাপ্তাহিক ছুটি নির্বাচন" : "Weekly Holidays"}</div>
                  <div className="flex flex-wrap gap-1.5">
                    {weekdays.map((wd, idx) => {
                      const active = shHolidays.includes(idx);
                      return (
                        <button
                          key={wd}
                          type="button"
                          onClick={() =>
                            setShHolidays((prev) =>
                              prev.includes(idx) ? prev.filter((x) => x !== idx) : [...prev, idx]
                            )
                          }
                          className={`px-2.5 py-1.5 rounded-lg border text-xs font-semibold ${
                            active
                              ? "border-emerald-600 bg-emerald-700 text-white"
                              : "border-slate-300 dark:border-slate-700 text-slate-500"
                          }`}
                        >
                          {wd}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={busy}
                  className="w-full min-h-[44px] rounded-xl stm-btn-primary text-white text-xs font-bold inline-flex items-center justify-center gap-1.5"
                >
                  <Plus className="w-4 h-4" />
                  <span>{shiftEditor ? (lang === "bn" ? "শিফট আপডেট" : "Update Shift") : (lang === "bn" ? "শিফট সংরক্ষণ" : "Add Shift Template")}</span>
                </button>
              </form>
            </motion.div>
          )}

          {/* ==================== TAB 5: REQUESTS & NOTICES ==================== */}
          {tab === "REQUESTS" && (
            <motion.div
              key="REQUESTS"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.2 }}
              className="grid grid-cols-1 lg:grid-cols-2 gap-6"
            >
              <div className="rounded-2xl border border-[#D5DFEC] dark:border-[#24334F] bg-white dark:bg-[#131C31] p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-base font-bold">
                    {lang === "bn" ? "কর্মীদের আবেদন ও অনুমতি তালিকা" : "Employee Requests & Approvals"} ({requests.length})
                  </h2>
                  {handledRequests.length > 0 && (
                    confirmClearRequests ? (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleClearHandledRequests()}
                          className="min-h-[34px] px-3 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold inline-flex items-center gap-1"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>{lang === "bn" ? `নিশ্চিত (${formatNumber(handledRequests.length, nf)}টি)` : `Confirm (${handledRequests.length})`}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmClearRequests(false)}
                          className="min-h-[34px] px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs text-slate-500"
                        >
                          {lang === "bn" ? "না" : "Cancel"}
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmClearRequests(true)}
                        className="min-h-[34px] px-3 rounded-lg border border-rose-500/40 text-rose-500 hover:bg-rose-500/10 text-xs font-semibold inline-flex items-center gap-1.5"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>{lang === "bn" ? "নিষ্পত্তিকৃত সব মুছুন" : "Clear Handled"}</span>
                      </button>
                    )
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {(
                    [
                      ["ALL", lang === "bn" ? `সব (${formatNumber(requests.length, nf)})` : `All (${requests.length})`],
                      ["PENDING", lang === "bn" ? `অপেক্ষমান (${formatNumber(pendingRequests.length, nf)})` : `Pending (${pendingRequests.length})`],
                      ["HANDLED", lang === "bn" ? `গৃহীত/বাতিল (${formatNumber(handledRequests.length, nf)})` : `Handled (${handledRequests.length})`],
                    ] as const
                  ).map(([k, lbl]) => (
                    <button
                      key={k}
                      type="button"
                      onClick={() => setReqFilter(k)}
                      className={`px-3 py-1.5 rounded-lg border text-xs font-semibold ${
                        reqFilter === k
                          ? "border-emerald-600 bg-emerald-700 text-white"
                          : "border-[#D5DFEC] dark:border-[#24334F] text-slate-600 dark:text-slate-300/90"
                      }`}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>

                {filteredRequests.length === 0 ? (
                  <p className="py-10 text-center text-xs text-slate-500">
                    {lang === "bn" ? "কোনো আবেদন নেই।" : "No requests found in this view."}
                  </p>
                ) : (
                  <div className="divide-y divide-slate-200 dark:divide-[#24334F]">
                    {filteredRequests.map((r) => (
                      <div key={r.id} className="py-4 space-y-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <div>
                            <div className="text-sm font-bold">
                              <span className="font-mono-tabular text-xs text-slate-500 mr-1.5">{r.requestCode}</span>
                              {r.employeeName}{" "}
                              <span className={`text-xs font-semibold ${r.type === "CLOSE_SHOP" ? "text-amber-500" : "text-emerald-600 dark:text-[#34D399]"}`}>
                                · {r.type}
                              </span>
                            </div>
                            <div className="text-xs font-medium mt-0.5">{r.title}</div>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <span className={`text-xs font-bold ${r.status === "APPROVED" ? "text-emerald-600 dark:text-[#34D399]" : r.status === "REJECTED" ? "text-rose-500" : "text-amber-500"}`}>
                              {r.status}
                            </span>
                            {confirmDeleteReqId === r.id ? (
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => void handleDeleteRequest(r.id)}
                                  className="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-[11px] font-bold"
                                >
                                  {lang === "bn" ? "নিশ্চিত মুছুন" : "Delete"}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteReqId(null)}
                                  className="px-2 py-1 rounded-lg border border-slate-300 dark:border-slate-700 text-[11px] text-slate-500"
                                >
                                  {lang === "bn" ? "না" : "No"}
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteReqId(r.id)}
                                title={lang === "bn" ? "আবেদন মুছুন" : "Remove request"}
                                className="p-1.5 rounded-lg border border-rose-500/30 text-rose-500 hover:bg-rose-500/10"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </div>
                        <p className="text-xs text-slate-600 dark:text-slate-300/90">{r.reason}</p>
                        {r.adminReply && (
                          <div className="text-[11px] text-emerald-700 dark:text-[#34D399]">
                            {lang === "bn" ? "অ্যাডমিন মন্তব্য:" : "Admin Reply:"} {r.adminReply}
                          </div>
                        )}
                        {r.history && r.history.length > 0 && (
                          <div className="text-[11px] text-slate-500 font-mono-tabular">
                            {r.history.map((h) => `${h.action} (${h.actorName})`).join(" → ")}
                          </div>
                        )}
                        {r.status === "PENDING" && (
                          <div className="flex flex-col sm:flex-row gap-2 pt-1">
                            <input
                              type="text"
                              value={replyByReq[r.id] ?? ""}
                              onChange={(e) => setReplyByReq((p) => ({ ...p, [r.id]: e.target.value }))}
                              placeholder={lang === "bn" ? "মন্তব্য লিখুন..." : "Optional reply..."}
                              className="flex-1 h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-xs"
                            />
                            <div className="flex gap-2">
                              <button
                                type="button"
                                onClick={async () => {
                                  try {
                                    await reviewRequestAdminApi(token, r.id, {
                                      status: "APPROVED",
                                      adminReply: replyByReq[r.id],
                                    });
                                    onToast(
                                      lang === "bn"
                                        ? firebaseUser
                                          ? "আবেদন অনুমোদিত হয়েছে এবং কর্মীর ফোনে পাঠানো হয়েছে!"
                                          : "অনুমোদিত হয়েছে — কর্মীর ফোনে পাঠাতে 'লাইভ সিঙ্ক' চালু করুন!"
                                        : firebaseUser
                                          ? "Request approved & synced!"
                                          : "Approved locally — enable Live Sync to notify employee!"
                                    );
                                    await onRefresh();
                                    void syncAdminToCloudNow().catch(() => undefined);
                                  } catch (err) {
                                    onToast(err instanceof Error ? err.message : "Failed");
                                  }
                                }}
                                className="min-h-[40px] px-4 rounded-xl stm-btn-primary text-white text-xs font-bold"
                              >
                                {lang === "bn" ? "অনুমোদন" : "Approve"}
                              </button>
                              <button
                                type="button"
                                onClick={async () => {
                                  try {
                                    await reviewRequestAdminApi(token, r.id, {
                                      status: "REJECTED",
                                      adminReply: replyByReq[r.id],
                                    });
                                    onToast(
                                      lang === "bn"
                                        ? firebaseUser
                                          ? "আবেদন বাতিল করা হয়েছে এবং কর্মীকে জানানো হয়েছে।"
                                          : "বাতিল হয়েছে — কর্মীর ফোনে পাঠাতে 'লাইভ সিঙ্ক' চালু করুন!"
                                        : firebaseUser
                                          ? "Request rejected & synced."
                                          : "Rejected locally — enable Live Sync!"
                                    );
                                    await onRefresh();
                                    void syncAdminToCloudNow().catch(() => undefined);
                                  } catch (err) {
                                    onToast(err instanceof Error ? err.message : "Failed");
                                  }
                                }}
                                className="min-h-[40px] px-4 rounded-xl border border-rose-500/40 text-rose-500 text-xs font-bold"
                              >
                                {lang === "bn" ? "বাতিল" : "Reject"}
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="space-y-5">
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    setBusy(true);
                    try {
                      await sendNoticeAdminApi(token, {
                        targetEmployeeId: noticeTarget,
                        category: noticeCat,
                        title: noticeTitle.trim(),
                        body: noticeBody.trim(),
                      });
                      setNoticeTitle("");
                      setNoticeBody("");
                      await onRefresh();
                      if (firebaseUser) {
                        await syncAdminToCloudNow().catch((err) => {
                          setCloudSyncStatus("ERROR");
                          setCloudSyncError(err instanceof Error ? err.message : "Cloud push failed");
                        });
                        onToast(
                          lang === "bn"
                            ? "বার্তা সফলভাবে কর্মীদের ফোনে পাঠানো হয়েছে!"
                            : "Notice broadcasted to staff phones!"
                        );
                      } else {
                        onToast(
                          lang === "bn"
                            ? "বার্তা সেভ হয়েছে — অন্য ফোনে পাঠাতে 'লাইভ সিঙ্ক চালু করুন (Google)' ক্লিক করুন!"
                            : "Notice saved locally — enable Google Live Sync to deliver to other phones!"
                        );
                      }
                    } catch (err) {
                      onToast(err instanceof Error ? err.message : "Failed to send notice");
                    } finally {
                      setBusy(false);
                    }
                  }}
                  className="rounded-2xl border border-[#D5DFEC] dark:border-[#24334F] bg-white dark:bg-[#131C31] p-5 space-y-3.5"
                >
                  <div className="flex items-center gap-2">
                    <Megaphone className="w-4 h-4 text-emerald-600 dark:text-[#34D399]" />
                    <h2 className="text-base font-bold">
                      {lang === "bn" ? "অনুপ্রেরণামূলক বার্তা ও জরুরি নোটিশ" : "Broadcast Motivational & Urgent Notices"}
                    </h2>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <select
                      value={noticeTarget}
                      onChange={(e) => setNoticeTarget(e.target.value)}
                      className="h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-xs"
                    >
                      <option value="ALL">{lang === "bn" ? "সকল কর্মচারী" : "All Employees"}</option>
                      {staffOnly.map((e) => (
                        <option key={e.id} value={e.id}>{e.name}</option>
                      ))}
                    </select>
                    <select
                      value={noticeCat}
                      onChange={(e) => setNoticeCat(e.target.value as NoticeCategory)}
                      className="h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-xs"
                    >
                      <option value="MOTIVATION">{lang === "bn" ? "অনুপ্রেরণামূলক ব্যানার" : "Motivational Top Banner"}</option>
                      <option value="URGENT">{lang === "bn" ? "জরুরি সতর্কতা" : "Urgent Alert"}</option>
                      <option value="SHIFT">{lang === "bn" ? "শিফট নির্দেশনা" : "Shift Instruction"}</option>
                    </select>
                  </div>

                  <input
                    type="text"
                    required
                    value={noticeTitle}
                    onChange={(e) => setNoticeTitle(e.target.value)}
                    placeholder={lang === "bn" ? "শিরোনাম" : "Subject"}
                    className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-xs"
                  />
                  <textarea
                    rows={3}
                    required
                    value={noticeBody}
                    onChange={(e) => setNoticeBody(e.target.value)}
                    placeholder={lang === "bn" ? "বার্তা লিখুন..." : "Write motivational message or instruction..."}
                    className="w-full p-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-xs"
                  />

                  <button
                    type="submit"
                    disabled={busy}
                    className="w-full min-h-[44px] rounded-xl stm-btn-primary text-white text-xs font-bold inline-flex items-center justify-center gap-2"
                  >
                    <Send className="w-4 h-4" />
                    <span>{lang === "bn" ? "নোটিশ পাঠান" : "Broadcast Message"}</span>
                  </button>
                </form>

                <div className="rounded-2xl border border-[#D5DFEC] dark:border-[#24334F] bg-white dark:bg-[#131C31] p-5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-bold">{lang === "bn" ? "সাম্প্রতিক নোটিশ ও SOS" : "Recent Notices & Employee SOS"}</h3>
                    {notices.length > 0 && (
                      confirmClearNotices ? (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={async () => {
                              setBusy(true);
                              try {
                                for (const n of notices) {
                                  await deleteNoticeAdminApi(token, n.id);
                                  cloudTrackerRef.current.notices.delete(n.id);
                                  if (firebaseUser) {
                                    await deleteV3NoticeFromCloud(shop.id, n.id).catch(() => undefined);
                                  }
                                }
                                setConfirmClearNotices(false);
                                onToast(lang === "bn" ? "সব নোটিশ মুছে ফেলা হয়েছে।" : "All notices cleared.");
                                await onRefresh();
                              } finally {
                                setBusy(false);
                              }
                            }}
                            className="min-h-[32px] px-2.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-[11px] font-bold inline-flex items-center gap-1"
                          >
                            <Trash2 className="w-3 h-3" />
                            <span>{lang === "bn" ? "নিশ্চিত মুছুন" : "Confirm"}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmClearNotices(false)}
                            className="min-h-[32px] px-2 rounded-lg border border-slate-300 dark:border-slate-700 text-[11px] text-slate-500"
                          >
                            {lang === "bn" ? "না" : "No"}
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmClearNotices(true)}
                          className="min-h-[32px] px-2.5 rounded-lg border border-rose-500/35 text-rose-500 hover:bg-rose-500/10 text-[11px] font-semibold inline-flex items-center gap-1"
                        >
                          <Trash2 className="w-3 h-3" />
                          <span>{lang === "bn" ? "সব মুছুন" : "Clear All"}</span>
                        </button>
                      )
                    )}
                  </div>
                  {notices.length === 0 ? (
                    <p className="py-6 text-center text-xs text-slate-500">
                      {lang === "bn" ? "কোনো সাম্প্রতিক নোটিশ বা অ্যালার্ট নেই।" : "No recent notices."}
                    </p>
                  ) : (
                    <div className="divide-y divide-slate-200 dark:divide-[#24334F] max-h-72 overflow-y-auto">
                      {notices.map((n) => (
                        <div key={n.id} className="py-2.5 space-y-1 text-xs">
                          <div className="flex items-center justify-between gap-2">
                            <span className={n.category === "SOS" || n.category === "URGENT" ? "font-bold text-rose-500" : "font-bold text-emerald-600 dark:text-[#34D399]"}>
                              [{n.category}] {n.title}
                            </span>
                            <div className="flex items-center gap-2 shrink-0">
                              <span className="font-mono-tabular text-[11px] text-slate-500">{formatTimeDhaka(n.createdAt, lang, nf)}</span>
                              <button
                                type="button"
                                title={lang === "bn" ? "নোটিশ মুছুন" : "Delete notice"}
                                onClick={async () => {
                                  await deleteNoticeAdminApi(token, n.id);
                                  if (firebaseUser) {
                                    cloudTrackerRef.current.notices.delete(n.id);
                                    await deleteV3NoticeFromCloud(shop.id, n.id);
                                  }
                                  onToast(lang === "bn" ? "নোটিশ মুছে ফেলা হয়েছে।" : "Notice deleted.");
                                  await onRefresh();
                                }}
                                className="min-h-[30px] px-2 rounded-lg border border-rose-500/25 text-rose-500 hover:bg-rose-500/10 text-[11px] font-semibold inline-flex items-center gap-1 transition-colors"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                                <span>{lang === "bn" ? "মুছুন" : "Delete"}</span>
                              </button>
                            </div>
                          </div>
                          <p className="text-slate-600 dark:text-slate-300/90">{n.body}</p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </motion.div>
          )}

          {/* ==================== TAB 6: SHOP SETTINGS, GEOFENCE & BACKUP ==================== */}
          {tab === "SETTINGS" && (
            <motion.div
              key="SETTINGS"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.2 }}
              className="grid grid-cols-1 lg:grid-cols-3 gap-6"
            >
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  setBusy(true);
                  try {
                    await updateShopAdminApi(token, {
                      name: sName.trim(),
                      phone: sPhone.trim(),
                      email: sEmail.trim(),
                      address: sAddr.trim(),
                      preferredStart: sStart,
                      preferredEnd: sEnd,
                      dailyTargetHours: Number(sHours) || 10,
                      geofenceRadius: Number(sRadius) || 15,
                      latitude: sLat ? Number(sLat) : null,
                      longitude: sLng ? Number(sLng) : null,
                      overtimeMultiplier: Number(sOtMult) || 1.5,
                      lockEmployeeManualCheckIn: sLockManual,
                      autoGeofenceEnabled: sAutoGeo,
                      motivationalMessage: sMotivation.trim(),
                    });
                    onToast(lang === "bn" ? "দোকানের সেটিংস ও জিওফেন্স সংরক্ষিত হয়েছে!" : "Shop settings & geofence saved!");
                    await onRefresh();
                  } finally {
                    setBusy(false);
                  }
                }}
                className="lg:col-span-2 rounded-2xl border border-[#D5DFEC] dark:border-[#24334F] bg-white dark:bg-[#131C31] p-6 space-y-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-base font-bold">
                    {lang === "bn" ? "দোকানের প্রোফাইল, স্মার্ট জিপিএস জিওফেন্স ও নীতিমালা" : "Shop Profile, Smart GPS Geofence & Policy"}
                  </h2>
                  <button
                    type="button"
                    onClick={handleCaptureShopGps}
                    className="min-h-[36px] px-3 rounded-xl border border-emerald-600/40 text-emerald-700 dark:text-[#34D399] text-xs font-semibold inline-flex items-center gap-1.5"
                  >
                    <MapPin className="w-3.5 h-3.5" />
                    <span>{lang === "bn" ? "বর্তমান GPS নিন" : "Capture Shop GPS"}</span>
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs text-slate-500 mb-1">{lang === "bn" ? "দোকানের নাম" : "Shop Name"}</label>
                    <input type="text" value={sName} onChange={(e) => setSName(e.target.value)} className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-xs" />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-500 mb-1">{lang === "bn" ? "মোবাইল নম্বর" : "Owner Phone"}</label>
                    <input type="tel" value={sPhone} onChange={(e) => setSPhone(e.target.value)} className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-xs font-mono-tabular" />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-500 mb-1">{lang === "bn" ? "ইমেইল" : "Email"}</label>
                    <input type="email" value={sEmail} onChange={(e) => setSEmail(e.target.value)} className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-xs" />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-500 mb-1">{lang === "bn" ? "ঠিকানা" : "Address"}</label>
                    <input type="text" value={sAddr} onChange={(e) => setSAddr(e.target.value)} className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-xs" />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-500 mb-1">{lang === "bn" ? "শুরুর সময়" : "Open Time"}</label>
                    <input type="time" value={sStart} onChange={(e) => setSStart(e.target.value)} className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-xs font-mono-tabular" />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-500 mb-1">{lang === "bn" ? "বন্ধের সময়" : "Close Time"}</label>
                    <input type="time" value={sEnd} onChange={(e) => setSEnd(e.target.value)} className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-xs font-mono-tabular" />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-500 mb-1">Latitude</label>
                    <input type="text" value={sLat} onChange={(e) => setSLat(e.target.value)} placeholder="23.8103" className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-xs font-mono-tabular" />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-500 mb-1">Longitude</label>
                    <input type="text" value={sLng} onChange={(e) => setSLng(e.target.value)} placeholder="90.4125" className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-xs font-mono-tabular" />
                  </div>
                  <div className="sm:col-span-2 space-y-2">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs text-slate-500 mb-1">{lang === "bn" ? "জিওফেন্স রেডিয়াস (মিটার, সর্বনিম্ন ৫ মি.)" : "Geofence Radius (m, min 5m)"}</label>
                        <input type="number" min="5" max="2000" value={sRadius} onChange={(e) => setSRadius(e.target.value)} className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-xs font-mono-tabular" />
                      </div>
                      <div>
                        <label className="block text-xs text-slate-500 mb-1">{lang === "bn" ? "ওভারটাইম গুণক (x)" : "Overtime Multiplier"}</label>
                        <input type="number" step="0.1" min="1" max="3" value={sOtMult} onChange={(e) => setSOtMult(e.target.value)} className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-xs font-mono-tabular" />
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {[5, 10, 15, 30, 50, 100].map((m) => (
                        <button
                          key={m}
                          type="button"
                          onClick={() => setSRadius(String(m))}
                          className={`px-2.5 py-1 rounded-lg border text-[11px] font-mono-tabular font-semibold ${
                            Number(sRadius) === m
                              ? "border-emerald-600 bg-emerald-600/15 text-emerald-700 dark:text-[#34D399]"
                              : "border-slate-300 dark:border-slate-700 text-slate-500 hover:border-emerald-500/40"
                          }`}
                        >
                          {formatNumber(m, nf)}m
                        </button>
                      ))}
                    </div>
                    <p className="text-[11px] text-slate-500 leading-relaxed">
                      {lang === "bn"
                        ? "ছোট দোকানের জন্য ৫-১৫ মিটার দিন। তবে দোকানের ভেতরে ফোনের GPS সাধারণত ±৫ থেকে ±১৫ মিটার নড়াচড়া করে, তাই অপ্রত্যাশিত অটো চেক-আউট এড়াতে ১৫ মিটার সবচেয়ে নিরাপদ (৫মি. চাইলে এক-ট্যাপে সেট করতে পারেন)।"
                        : "Use 5–15m for small shops. Indoor phone GPS naturally drifts ±5–15m, so 15m is most stable (tap 5m or 10m if desired)."}
                    </p>
                  </div>
                </div>

                <div>
                  <label className="block text-xs text-slate-500 mb-1">
                    {lang === "bn" ? "কর্মীদের উপরের অনুপ্রেরণামূলক বার্তা" : "Employee Top Motivational Banner Message"}
                  </label>
                  <textarea rows={2} value={sMotivation} onChange={(e) => setSMotivation(e.target.value)} className="w-full p-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-xs" />
                </div>

                <div className="space-y-2">
                  <label className="flex items-center justify-between p-3.5 rounded-xl border border-[#D5DFEC] dark:border-[#24334F] cursor-pointer">
                    <span className="text-xs font-medium">
                      {lang === "bn"
                        ? "স্মার্ট GPS অটো চেক-ইন / চেক-আউট চালু রাখুন"
                        : "Enable Automatic GPS Geofence Check-In & Check-Out"}
                    </span>
                    <input type="checkbox" checked={sAutoGeo} onChange={(e) => setSAutoGeo(e.target.checked)} className="w-4 h-4 accent-emerald-600" />
                  </label>

                  <label className="flex items-center justify-between p-3.5 rounded-xl border border-[#D5DFEC] dark:border-[#24334F] cursor-pointer">
                    <span className="text-xs font-medium">
                      {lang === "bn"
                        ? "কর্মীদের ম্যানুয়াল Check In লক করুন (শুধু অ্যাডমিন/জিপিএস নিয়ন্ত্রণ)"
                        : "Lock Employee Manual Check-In (Admin / GPS Controlled)"}
                    </span>
                    <input type="checkbox" checked={sLockManual} onChange={(e) => setSLockManual(e.target.checked)} className="w-4 h-4 accent-emerald-600" />
                  </label>
                </div>

                <button
                  type="submit"
                  disabled={busy}
                  className="min-h-[46px] px-6 rounded-xl stm-btn-primary text-white text-xs font-bold"
                >
                  {lang === "bn" ? "সেটিংস সংরক্ষণ করুন" : "Save Shop Policy"}
                </button>
              </form>

              <div className="space-y-5">
                <div className="rounded-2xl stm-card p-6">
                  <ColorPalettePicker lang={lang} onToast={onToast} />
                </div>

                <div className="rounded-2xl stm-card p-6 space-y-4">
                  <h2 className="text-base font-bold">{lang === "bn" ? "ব্যাকআপ ও পুনরুদ্ধার" : "Shop Backup & Recovery"}</h2>
                  <p className="text-xs text-slate-500">
                    {lang === "bn"
                      ? "আপনার দোকানের কর্মচারী, উপস্থিতি, ওয়ালেট ও শিফট ডেটা নিরাপদ JSON হিসেবে ডাউনলোড বা পুনরুদ্ধার করুন।"
                      : "Export or restore an isolated encrypted-ready JSON snapshot of your shop data."}
                  </p>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleShareSyncCode}
                    className="w-full min-h-[44px] rounded-xl border border-emerald-600/40 bg-emerald-600/10 text-emerald-700 dark:text-[#34D399] text-xs font-bold inline-flex items-center justify-center gap-2"
                  >
                    <Share2 className="w-4 h-4" />
                    <span>{lang === "bn" ? "অন্য ফোনের জন্য Sync Code তৈরি করুন" : "Generate Staff Phone Sync Code"}</span>
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleDownloadJsonBackup}
                    className="w-full min-h-[44px] rounded-xl bg-[#0F172A] dark:bg-emerald-700 text-white text-xs font-bold inline-flex items-center justify-center gap-2"
                  >
                    <Download className="w-4 h-4" />
                    <span>{lang === "bn" ? "JSON ব্যাকআপ ডাউনলোড" : "Download JSON Backup"}</span>
                  </button>
                  <label className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold inline-flex items-center justify-center gap-2 cursor-pointer">
                    <Upload className="w-4 h-4" />
                    <span>{lang === "bn" ? "ব্যাকআপ ফাইল আপলোড (Restore)" : "Restore From JSON File"}</span>
                    <input type="file" accept="application/json" onChange={handleRestoreJsonFile} className="hidden" />
                  </label>
                </div>

                <AutoBackupAndAndroidCard
                  shopId={shop.id}
                  lang={lang}
                  nf={nf}
                  busy={busy}
                  onExportBackupData={async () =>
                    (await exportShopBackupApi(token)) as Record<string, unknown>
                  }
                  onRestoreBackupData={async (payload) => {
                    await restoreShopBackupApi(token, payload);
                    await onRefresh();
                  }}
                  onToast={onToast}
                />
              </div>
            </motion.div>
          )}
          </AnimatePresence>
        </main>
      </div>

      {/* Mobile Bottom Nav (High-Opacity Anti-Overlap Glass) */}
      <nav className="lg:hidden fixed bottom-0 left-0 right-0 z-40 min-h-[64px] pb-[env(safe-area-inset-bottom,0px)] stm-glass-nav border-t shadow-[0_-8px_28px_rgba(15,23,42,0.12)] dark:shadow-[0_-8px_32px_rgba(0,0,0,0.65)] grid grid-cols-6 items-center px-1 py-1 no-print">
        {navItems.map(({ key, label, Icon }) => {
          const active = tab === key;
          return (
            <button
              key={key}
              type="button"
              onClick={() => setTab(key)}
              className={`relative min-h-[48px] mx-0.5 rounded-xl flex flex-col items-center justify-center gap-1 transition-transform active:scale-95 ${
                active
                  ? "stm-accent-text font-bold"
                  : "text-slate-600 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200"
              }`}
            >
              {active && (
                <motion.span
                  layoutId="adminMobileNavPill"
                  transition={{ type: "spring", stiffness: 420, damping: 32 }}
                  className="absolute inset-0 rounded-xl bg-[var(--stm-accent-soft)] border border-[var(--stm-hero-border)]"
                />
              )}
              <Icon className="w-5 h-5 relative z-10" />
              <span className="text-[10px] truncate max-w-[54px] relative z-10">{label}</span>
            </button>
          );
        })}
      </nav>

      {/* ==================== MODAL: ADD / EDIT EMPLOYEE ==================== */}
      {empModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4 animate-stm-backdrop">
          <form
            onSubmit={handleSaveEmployee}
            className="w-full max-w-2xl rounded-2xl border border-[#D5DFEC] dark:border-[#24334F] bg-white dark:bg-[#131C31] p-6 space-y-4 max-h-[92vh] overflow-y-auto animate-stm-modal"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-extrabold">
                {editingEmp
                  ? lang === "bn"
                    ? `কর্মচারী সম্পাদনা — ${editingEmp.name} (${editingEmp.employeeCode})`
                    : `Edit Employee — ${editingEmp.name} (${editingEmp.employeeCode})`
                  : lang === "bn"
                    ? "নতুন কর্মচারী যোগ করুন"
                    : "Add New Employee"}
              </h3>
              <button type="button" onClick={() => setEmpModalOpen(false)} className="p-2 rounded-lg text-slate-400 hover:text-slate-200">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-slate-500 mb-1">{lang === "bn" ? "পূর্ণ নাম *" : "Full Name *"}</label>
                <input type="text" required value={fName} onChange={(e) => setFName(e.target.value)} placeholder="e.g. Karim Mia" className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-xs" />
              </div>
              <div>
                <label className="block text-xs text-slate-500 mb-1">{lang === "bn" ? "পদবি / পজিশন *" : "Position *"}</label>
                <input type="text" required value={fPosition} onChange={(e) => setFPosition(e.target.value)} placeholder="e.g. Cashier / Salesman" className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-xs" />
              </div>

              {!editingEmp && (
                <div>
                  <label className="block text-xs text-slate-500 mb-1">{lang === "bn" ? "লগইন ইউজার আইডি *" : "Login User ID *"}</label>
                  <input type="text" required value={fUserId} onChange={(e) => setFUserId(e.target.value)} placeholder="e.g. karim01" className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-xs font-mono-tabular" />
                  {fUserId.trim() && (
                    <div className="mt-1 text-[10px] font-mono-tabular text-emerald-600 dark:text-[#34D399]">
                      {lang === "bn" ? "লগইন আইডি হবে:" : "Login ID:"} {fUserId.trim().toLowerCase().replace(/[^a-z0-9_.-]/g, "").slice(0, 48) || "(invalid)"}
                    </div>
                  )}
                </div>
              )}

              <div>
                <label className="block text-xs text-slate-500 mb-1">
                  {editingEmp ? (lang === "bn" ? "নতুন পাসওয়ার্ড (বদল করতে চাইলে)" : "Reset Password (Optional)") : (lang === "bn" ? "লগইন পাসওয়ার্ড *" : "Login Password *")}
                </label>
                <div className="relative">
                  <input type={showEmpPass ? "text" : "password"} required={!editingEmp} value={fPassword} onChange={(e) => setFPassword(e.target.value)} placeholder="Min 4 characters" className="w-full h-10 pl-3 pr-9 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-xs" />
                  <button
                    type="button"
                    onClick={() => setShowEmpPass((v) => !v)}
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 p-1.5 text-slate-400 hover:text-slate-200"
                    aria-label="Toggle employee password"
                  >
                    {showEmpPass ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs text-slate-500 mb-1">{lang === "bn" ? "মোবাইল নম্বর" : "Mobile Number"}</label>
                <input type="tel" value={fPhone} onChange={(e) => setFPhone(e.target.value)} placeholder="017..." className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-xs font-mono-tabular" />
              </div>

              <div>
                <label className="block text-xs text-slate-500 mb-1">{lang === "bn" ? "যোগদানের তারিখ" : "Joining Date"}</label>
                <input type="date" value={fJoiningDate} onChange={(e) => setFJoiningDate(e.target.value)} className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-xs font-mono-tabular" />
              </div>

              <div>
                <label className="block text-xs text-slate-500 mb-1">{lang === "bn" ? "শিফট টেমপ্লেট" : "Assign Shift Template"}</label>
                <select value={fShiftId} onChange={(e) => applyShiftPresetToEmp(e.target.value)} className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-xs">
                  {(shop.shifts || []).map((s) => (
                    <option key={s.id} value={s.id}>{s.name} ({s.startTime}–{s.endTime})</option>
                  ))}
                  <option value="shift-custom">Custom Shift</option>
                </select>
              </div>

              <div>
                <label className="block text-xs text-slate-500 mb-1">{lang === "bn" ? "সাপ্তাহিক ছুটি" : "Weekly Holiday"}</label>
                <select value={fWeeklyHoliday} onChange={(e) => setFWeeklyHoliday(e.target.value)} className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-xs">
                  {weekdays.map((wd, idx) => (
                    <option key={wd} value={idx}>{wd}</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs text-slate-500 mb-1">{lang === "bn" ? "শিফট শুরু" : "Shift Start"}</label>
                <input type="time" value={fShiftStart} onChange={(e) => setFShiftStart(e.target.value)} className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-xs font-mono-tabular" />
              </div>
              <div>
                <label className="block text-xs text-slate-500 mb-1">{lang === "bn" ? "শিফট শেষ" : "Shift End"}</label>
                <input type="time" value={fShiftEnd} onChange={(e) => setFShiftEnd(e.target.value)} className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-xs font-mono-tabular" />
              </div>

              <div>
                <label className="block text-xs text-slate-500 mb-1">{lang === "bn" ? "বেতনের ধরন" : "Salary Calculation Type"}</label>
                <select value={fSalaryType} onChange={(e) => setFSalaryType(e.target.value as SalaryType)} className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-xs">
                  <option value="MONTHLY">{lang === "bn" ? "মাসিক বেতন (Monthly)" : "Monthly Salary"}</option>
                  <option value="DAILY">{lang === "bn" ? "দৈনিক মজুরি (Daily)" : "Daily Wage"}</option>
                  <option value="HOURLY">{lang === "bn" ? "ঘণ্টাভিত্তিক (Hourly)" : "Hourly Rate"}</option>
                </select>
              </div>

              <div>
                <label className="block text-xs text-slate-500 mb-1">{lang === "bn" ? "দৈনিক কর্মঘণ্টা ও বিরতি (মি.)" : "Work Hours & Break (min)"}</label>
                <div className="grid grid-cols-2 gap-2">
                  <input type="number" min="1" max="24" value={fWorkingHours} onChange={(e) => setFWorkingHours(e.target.value)} className="h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-xs font-mono-tabular" title="Hours" />
                  <input type="number" min="0" value={fBreakMins} onChange={(e) => setFBreakMins(e.target.value)} className="h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-xs font-mono-tabular" title="Break Minutes" />
                </div>
              </div>

              <div>
                <label className="block text-xs text-slate-500 mb-1">{lang === "bn" ? "মাসিক বেতন (৳)" : "Monthly Salary (৳)"}</label>
                <input type="number" min="0" value={fMonthlySalary} onChange={(e) => setFMonthlySalary(e.target.value)} className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-xs font-mono-tabular" />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-xs text-slate-500 mb-1">{lang === "bn" ? "দৈনিক (৳)" : "Daily (৳)"}</label>
                  <input type="number" min="0" value={fDailySalary} onChange={(e) => setFDailySalary(e.target.value)} className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-xs font-mono-tabular" />
                </div>
                <div>
                  <label className="block text-xs text-slate-500 mb-1">{lang === "bn" ? "ঘণ্টা রেট (৳)" : "Hourly (৳)"}</label>
                  <input type="number" min="0" value={fHourlyRate} onChange={(e) => setFHourlyRate(e.target.value)} className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-xs font-mono-tabular" />
                </div>
              </div>

              <div className="sm:col-span-2">
                <label className="block text-xs text-slate-500 mb-1">{lang === "bn" ? "দায়িত্বসমূহ" : "Responsibilities"}</label>
                <input type="text" value={fResponsibilities} onChange={(e) => setFResponsibilities(e.target.value)} placeholder="Counter billing, inventory check, closing register..." className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-xs" />
              </div>

              {editingEmp && (
                <div className="sm:col-span-2">
                  <label className="block text-xs text-slate-500 mb-1">{lang === "bn" ? "অ্যাকাউন্ট অবস্থা" : "Account Status (Activate / Deactivate)"}</label>
                  <select value={fStatus} onChange={(e) => setFStatus(e.target.value as StaffStatus)} className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-xs">
                    <option value="ACTIVE">ACTIVE</option>
                    <option value="SUSPENDED">SUSPENDED (Deactivated)</option>
                  </select>
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <label className="flex items-center justify-between p-3 rounded-xl border border-[#D5DFEC] dark:border-[#24334F] cursor-pointer">
                <span className="text-xs font-medium">{lang === "bn" ? "ম্যানুয়াল Check In অনুমতি" : "Allow Manual Check-In"}</span>
                <input type="checkbox" checked={fCanManual} onChange={(e) => setFCanManual(e.target.checked)} className="w-4 h-4 accent-emerald-600" />
              </label>

              <label className="flex items-center justify-between p-3 rounded-xl border border-amber-500/30 bg-amber-500/5 cursor-pointer">
                <span className="text-xs font-semibold text-amber-600 dark:text-amber-400">
                  {lang === "bn" ? "দোকান খোলা ও বন্ধের পাওয়ার দিন" : "Open & Close Shop Power"}
                </span>
                <input type="checkbox" checked={fCanCloseShop} onChange={(e) => setFCanCloseShop(e.target.checked)} className="w-4 h-4 accent-amber-500" />
              </label>
            </div>

            {editingEmp && (
              <div className="rounded-xl border border-[#D5DFEC] dark:border-[#24334F] bg-slate-50 dark:bg-[#0B1120] p-3 flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs space-y-0.5">
                  <div className="font-bold flex items-center gap-1.5">
                    <ScanFace className="w-4 h-4 text-teal-500" />
                    <span>
                      {isNeuralFaceDescriptor(editingEmp.faceDescriptor)
                        ? lang === "bn"
                          ? "১২৮-ডি AI ফেস নিবন্ধিত (সক্রিয়)"
                          : "128-D AI Face Enrolled (Active)"
                        : isLegacyFaceDescriptor(editingEmp.faceDescriptor)
                          ? lang === "bn"
                            ? "পুরনো ৬৪-ডি ফেস — AI আপগ্রেড প্রয়োজন"
                            : "Legacy 64-D Face — Upgrade to AI"
                          : lang === "bn"
                            ? "AI ফেস এখনো এনরোল হয়নি"
                            : "AI Face Not Enrolled Yet"}
                    </span>
                  </div>
                  {isValidFaceDescriptor(editingEmp.faceDescriptor) && editingEmp.faceEnrolledAt && (
                    <div className="text-[11px] font-mono-tabular text-slate-500">
                      {lang === "bn" ? "নিবন্ধনের সময়:" : "Enrolled:"}{" "}
                      {formatDateDhaka(getDhakaDateParts(editingEmp.faceEnrolledAt).dateStr, lang, nf)} ·{" "}
                      {formatTimeDhaka(editingEmp.faceEnrolledAt, lang, nf)}
                    </div>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      const target = editingEmp;
                      setEmpModalOpen(false);
                      setFaceScanTarget({ emp: target, mode: "ADMIN_ENROLL" });
                    }}
                    className="min-h-[36px] px-3 rounded-xl bg-gradient-to-r from-blue-600 to-sky-500 text-white text-xs font-bold inline-flex items-center gap-1.5"
                  >
                    <Camera className="w-3.5 h-3.5" />
                    <span>{lang === "bn" ? "ক্যামেরায় ফেস স্ক্যান" : "Scan Face Now"}</span>
                  </button>
                  {isNeuralFaceDescriptor(editingEmp.faceDescriptor) && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        const target = editingEmp;
                        setEmpModalOpen(false);
                        setFaceScanTarget({ emp: target, mode: "ADMIN_VERIFY" });
                      }}
                      className="min-h-[36px] px-3 rounded-xl border border-teal-500/40 text-teal-700 dark:text-teal-300 hover:bg-teal-500/10 text-xs font-bold inline-flex items-center gap-1.5"
                    >
                      <ScanFace className="w-3.5 h-3.5" />
                      <span>{lang === "bn" ? "ফেস টেস্ট" : "Test Face"}</span>
                    </button>
                  )}
                  {isValidFaceDescriptor(editingEmp.faceDescriptor) && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleResetEmployeeFace(editingEmp)}
                      className="min-h-[36px] px-3 rounded-xl border border-amber-500/40 text-amber-600 dark:text-amber-300 hover:bg-amber-500/10 text-xs font-bold inline-flex items-center gap-1.5"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>{lang === "bn" ? "ফেস রিসেট" : "Reset Face"}</span>
                    </button>
                  )}
                </div>
              </div>
            )}

            <div className="flex items-center justify-between gap-2 pt-2">
              {editingEmp && (
                confirmDeleteId === editingEmp.id ? (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleDeleteEmployee(editingEmp)}
                    className="min-h-[42px] px-3 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold"
                  >
                    {lang === "bn" ? "নিশ্চিত মুছুন" : "Confirm Delete"}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteId(editingEmp.id)}
                    className="min-h-[42px] px-3 rounded-xl border border-rose-500/40 text-rose-500 text-xs font-semibold"
                  >
                    {lang === "bn" ? "কর্মী ছাঁটাই / মুছুন" : "Remove Employee"}
                  </button>
                )
              )}

              <button type="submit" disabled={busy} className="flex-1 min-h-[46px] rounded-xl stm-btn-primary text-white text-xs font-bold">
                {editingEmp ? (lang === "bn" ? "পরিবর্তন সংরক্ষণ করুন" : "Save Changes") : (lang === "bn" ? "কর্মচারী তৈরি করুন" : "Create Employee Account")}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ==================== MODAL: SYNC CODE FOR OTHER DEVICES ==================== */}
      {syncModalCode && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4 animate-stm-backdrop">
          <div className="w-full max-w-lg rounded-2xl border border-[#D5DFEC] dark:border-[#24334F] bg-white dark:bg-[#131C31] p-6 space-y-4 animate-stm-modal">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-extrabold">
                {lang === "bn" ? "অন্য ফোন / কর্মীর লগইন Sync Code" : "Staff & Device Shop Sync Code"}
              </h3>
              <button type="button" onClick={() => setSyncModalCode(null)} className="p-1.5 text-slate-400">
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-xs text-slate-500 leading-relaxed">
              {lang === "bn"
                ? "এই কোডটি কপি করে কর্মচারীর ফোনে বা অন্য ডিভাইসের লগইন পেজের 'অন্য ফোন বা ওয়েব থেকে দোকান যুক্ত করুন' অংশে পেস্ট করুন।"
                : "Copy this code and paste it on any employee's phone under 'Join Shop from Another Phone' on the Login screen."}
            </p>
            <textarea
              readOnly
              rows={4}
              value={syncModalCode}
              className="w-full p-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-[11px] font-mono-tabular"
            />
            <div className="flex gap-2">
              <button
                type="button"
                onClick={async () => {
                  if (navigator.clipboard?.writeText) {
                    await navigator.clipboard.writeText(syncModalCode).catch(() => undefined);
                  }
                  onToast(lang === "bn" ? "Sync Code কপি করা হয়েছে!" : "Sync Code copied!");
                }}
                className="flex-1 min-h-[44px] rounded-xl stm-btn-primary text-white text-xs font-bold inline-flex items-center justify-center gap-2"
              >
                <Copy className="w-4 h-4" />
                <span>{lang === "bn" ? "কোড কপি করুন" : "Copy Sync Code"}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  downloadTextFile(`sync-${shop.shopCode}.txt`, syncModalCode, "text/plain");
                  onToast(lang === "bn" ? "Sync ফাইল সেভ হয়েছে!" : "Sync file saved!");
                }}
                className="min-h-[44px] px-4 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <Download className="w-4 h-4" />
                <span>{lang === "bn" ? "ফাইল সেভ" : "Save File"}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ==================== MODAL: WALLET FINANCIAL ACTION ==================== */}
      {walletModal && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4 animate-stm-backdrop">
          <form
            onSubmit={handleWalletSubmit}
            className="w-full max-w-md rounded-2xl border border-[#D5DFEC] dark:border-[#24334F] bg-white dark:bg-[#131C31] p-6 space-y-4 animate-stm-modal"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-extrabold">
                {walletModal.emp.name} · {lang === "bn" ? "ওয়ালেট লেনদেন" : "Wallet Action"}
              </h3>
              <button type="button" onClick={() => setWalletModal(null)} className="p-1.5 text-slate-400">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="rounded-xl border border-[#D5DFEC] dark:border-[#24334F] bg-slate-50 dark:bg-[#0B1120] p-3 flex items-center justify-between text-xs">
              <span className="text-slate-500">{lang === "bn" ? "বর্তমান নিট ওয়ালেট" : "Current Net Wallet"}</span>
              <span className="text-base font-extrabold font-mono-tabular text-emerald-600 dark:text-[#34D399]">
                {formatCurrencyBDT(statsByEmployee[walletModal.emp.id]?.netWalletBalanceBdt ?? 0, nf, 0)}
              </span>
            </div>

            <div>
              <label className="block text-xs text-slate-500 mb-1">{lang === "bn" ? "লেনদেনের ধরন" : "Transaction Type"}</label>
              <select
                value={wType}
                onChange={(e) => setWType(e.target.value as WalletTxType)}
                className="w-full h-11 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-xs font-semibold"
              >
                <option value="SALARY_PAYOUT">{lang === "bn" ? "বেতন পরিশোধ (Salary Payment)" : "Salary Payment"}</option>
                <option value="ADVANCE_SALARY">{lang === "bn" ? "অগ্রিম বেতন (Advance Salary)" : "Advance Salary"}</option>
                <option value="BONUS">{lang === "bn" ? "বোনাস (Bonus)" : "Bonus"}</option>
                <option value="OVERTIME">{lang === "bn" ? "ওভারটাইম বিল (Overtime)" : "Overtime Pay"}</option>
                <option value="ADJUSTMENT">{lang === "bn" ? "বেতন সমন্বয় (+ Adjustment)" : "Salary Adjustment (+)"}</option>
                <option value="FINE_CUT">{lang === "bn" ? "জরিমানা / কর্তন (Fine / Deduction)" : "Cut / Fine / Deduction"}</option>
              </select>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-slate-500 mb-1">{lang === "bn" ? "টাকার পরিমাণ (৳)" : "Amount (৳)"}</label>
                <input type="number" min="1" required value={wAmount} onChange={(e) => setWAmount(e.target.value)} className="w-full h-11 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-sm font-mono-tabular font-bold" />
              </div>

              {wType === "FINE_CUT" ? (
                <div>
                  <label className="block text-xs text-slate-500 mb-1">{lang === "bn" ? "কর্তনের কারণ *" : "Fine Reason *"}</label>
                  <select value={wReason} onChange={(e) => setWReason(e.target.value)} className="w-full h-11 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-xs">
                    <option value="Late Arrival">{lang === "bn" ? "দেরিতে আসা" : "Late Arrival"}</option>
                    <option value="Early Exit">{lang === "bn" ? "আগে চলে যাওয়া" : "Early Exit"}</option>
                    <option value="Absence">{lang === "bn" ? "অনুপস্থিতি" : "Absence"}</option>
                    <option value="Stock Damage">{lang === "bn" ? "মালামাল ক্ষতি" : "Stock Damage"}</option>
                    <option value="Cash Shortage">{lang === "bn" ? "ক্যাশ ঘাটতি" : "Cash Shortage"}</option>
                    <option value="Other">{lang === "bn" ? "অন্যান্য" : "Other"}</option>
                  </select>
                </div>
              ) : (
                <div>
                  <label className="block text-xs text-slate-500 mb-1">{lang === "bn" ? "মাধ্যম" : "Payment Method"}</label>
                  <select value={wMethod} onChange={(e) => setWMethod(e.target.value as PaymentMethod)} className="w-full h-11 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-xs">
                    <option value="CASH">Cash</option>
                    <option value="BKASH">bKash</option>
                    <option value="NAGAD">Nagad</option>
                    <option value="BANK">Bank Transfer</option>
                  </select>
                </div>
              )}
            </div>

            {wType === "SALARY_PAYOUT" && (
              <div>
                <label className="block text-xs text-slate-500 mb-1">{lang === "bn" ? "পেমেন্ট ধরন" : "Payout Status"}</label>
                <select value={wPayStatus} onChange={(e) => setWPayStatus(e.target.value as PaymentStatus)} className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-xs">
                  <option value="COMPLETED">{lang === "bn" ? "পূর্ণ বেতন পরিশোধ (Full)" : "Full Salary Payment"}</option>
                  <option value="PARTIAL">{lang === "bn" ? "আংশিক পরিশোধ (Partial)" : "Partial Salary Payment"}</option>
                </select>
              </div>
            )}

            {wType !== "FINE_CUT" && wMethod !== "CASH" && (
              <div>
                <label className="block text-xs text-slate-500 mb-1">
                  {lang === "bn"
                    ? `${wMethod} ট্রানজেকশন আইডি / TxID (ঐচ্ছিক)`
                    : `${wMethod} Transaction ID / TxID (Optional)`}
                </label>
                <input
                  type="text"
                  value={wTxId}
                  onChange={(e) => setWTxId(e.target.value)}
                  placeholder={lang === "bn" ? "যেমন: BGD9X2K4LM" : "e.g. BGD9X2K4LM"}
                  className="w-full h-11 px-3 rounded-xl border border-emerald-500/40 bg-emerald-500/5 dark:bg-[#0B1120] text-xs font-mono-tabular uppercase"
                />
              </div>
            )}

            <div>
              <label className="block text-xs text-slate-500 mb-1">
                {wType === "FINE_CUT" ? (lang === "bn" ? "বিস্তারিত কারণ (বাধ্যতামূলক) *" : "Detailed Reason (Required) *") : (lang === "bn" ? "নোট / বিবরণ" : "Note / Details")}
              </label>
              <input
                type="text"
                required={wType === "FINE_CUT"}
                value={wNote}
                onChange={(e) => setWNote(e.target.value)}
                placeholder={lang === "bn" ? "বিস্তারিত লিখুন..." : "Write reason or voucher ref..."}
                className="w-full h-11 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-xs"
              />
            </div>

            <button
              type="submit"
              disabled={busy}
              className={`w-full min-h-[46px] rounded-xl text-white text-xs font-bold ${
                wType === "FINE_CUT" ? "bg-rose-600 hover:bg-rose-500" : "stm-btn-primary"
              }`}
            >
              {lang === "bn" ? "লেনদেন নিশ্চিত করুন" : "Confirm Wallet Transaction"}
            </button>
          </form>
        </div>
      )}

      {/* ==================== MODAL: ATTENDANCE TIME CORRECTION ==================== */}
      {editAttLog && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4 animate-stm-backdrop">
          <form
            onSubmit={handleSaveAttendanceCorrection}
            className="w-full max-w-md rounded-2xl border border-[#D5DFEC] dark:border-[#24334F] bg-white dark:bg-[#131C31] p-6 space-y-4 animate-stm-modal"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-extrabold">{lang === "bn" ? "উপস্থিতির সময় সংশোধন" : "Correct Attendance Time"}</h3>
              <button type="button" onClick={() => setEditAttLog(null)} className="p-1.5 text-slate-400">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="text-xs text-slate-500">{editAttLog.employeeName}</div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-slate-500 mb-1">Check-In Date</label>
                <input type="date" value={editAttInDate} onChange={(e) => setEditAttInDate(e.target.value)} className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-xs font-mono-tabular" />
              </div>
              <div>
                <label className="block text-xs text-slate-500 mb-1">Check-In Time</label>
                <input type="time" value={editAttInTime} onChange={(e) => setEditAttInTime(e.target.value)} className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-xs font-mono-tabular" />
              </div>
              {editAttLog.status !== "ACTIVE" && (
                <>
                  <div>
                    <label className="block text-xs text-slate-500 mb-1">Check-Out Date</label>
                    <input type="date" value={editAttOutDate} onChange={(e) => setEditAttOutDate(e.target.value)} className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-xs font-mono-tabular" />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-500 mb-1">Check-Out Time</label>
                    <input type="time" value={editAttOutTime} onChange={(e) => setEditAttOutTime(e.target.value)} className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-xs font-mono-tabular" />
                  </div>
                </>
              )}
            </div>

            <div>
              <label className="block text-xs text-slate-500 mb-1">Approval Status</label>
              <select value={editAttStatus} onChange={(e) => setEditAttStatus(e.target.value as "APPROVED" | "REJECTED")} className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-xs">
                <option value="APPROVED">APPROVED</option>
                <option value="REJECTED">REJECTED</option>
              </select>
            </div>

            <div>
              <label className="block text-xs text-slate-500 mb-1">Admin Correction Note</label>
              <input type="text" value={editAttNote} onChange={(e) => setEditAttNote(e.target.value)} placeholder="Reason for time correction..." className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-xs" />
            </div>

            <button type="submit" disabled={busy} className="w-full min-h-[46px] rounded-xl stm-btn-primary text-white text-xs font-bold">
              {lang === "bn" ? "সংশোধন সংরক্ষণ করুন" : "Save Attendance Correction"}
            </button>
          </form>
        </div>
      )}

      {/* ==================== MODAL: SALARY CALCULATOR ==================== */}
      {calcOpen && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4 animate-stm-backdrop">
          <div className="w-full max-w-md rounded-2xl border border-[#D5DFEC] dark:border-[#24334F] bg-white dark:bg-[#131C31] p-6 space-y-4 animate-stm-modal">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Calculator className="w-5 h-5 text-emerald-600 dark:text-[#34D399]" />
                <h3 className="text-base font-extrabold">{lang === "bn" ? "বেতন ও ওভারটাইম ক্যালকুলেটর" : "Interactive Salary Calculator"}</h3>
              </div>
              <button type="button" onClick={() => setCalcOpen(false)} className="p-1.5 text-slate-400">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block text-slate-500 mb-1">Salary Model</label>
                <select value={calcSalaryType} onChange={(e) => setCalcSalaryType(e.target.value as SalaryType)} className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120]">
                  <option value="MONTHLY">Monthly</option>
                  <option value="DAILY">Daily</option>
                  <option value="HOURLY">Hourly</option>
                </select>
              </div>
              <div>
                <label className="block text-slate-500 mb-1">Base Rate / Salary (৳)</label>
                <input type="number" value={calcBaseAmount} onChange={(e) => setCalcBaseAmount(e.target.value)} className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] font-mono-tabular" />
              </div>
              {calcSalaryType === "HOURLY" ? (
                <div>
                  <label className="block text-slate-500 mb-1">Regular Hours</label>
                  <input type="number" value={calcHoursWorked} onChange={(e) => setCalcHoursWorked(e.target.value)} className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] font-mono-tabular" />
                </div>
              ) : (
                <div>
                  <label className="block text-slate-500 mb-1">Present Days</label>
                  <input type="number" value={calcDaysWorked} onChange={(e) => setCalcDaysWorked(e.target.value)} className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] font-mono-tabular" />
                </div>
              )}
              <div>
                <label className="block text-slate-500 mb-1">Overtime Hours ({shop.overtimeMultiplier || 1.5}x)</label>
                <input type="number" value={calcOtHours} onChange={(e) => setCalcOtHours(e.target.value)} className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] font-mono-tabular" />
              </div>
              <div>
                <label className="block text-slate-500 mb-1">Bonus (৳)</label>
                <input type="number" value={calcBonus} onChange={(e) => setCalcBonus(e.target.value)} className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] font-mono-tabular" />
              </div>
              <div>
                <label className="block text-slate-500 mb-1">Fines / Advance (৳)</label>
                <input type="number" value={calcDeductions} onChange={(e) => setCalcDeductions(e.target.value)} className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] font-mono-tabular" />
              </div>
            </div>

            <div className="rounded-xl border border-emerald-600/30 bg-emerald-600/10 p-4 space-y-2 font-mono-tabular text-xs">
              <div className="flex justify-between"><span>Base Earned:</span><span>{formatCurrencyBDT(calcPreview.gross, nf, 0)}</span></div>
              <div className="flex justify-between"><span>Overtime ({formatCurrencyBDT(calcPreview.otRate, nf, 0)}/h):</span><span>+{formatCurrencyBDT(calcPreview.otPay, nf, 0)}</span></div>
              <div className="flex justify-between text-base font-extrabold text-emerald-700 dark:text-[#34D399] pt-2 border-t border-emerald-600/20">
                <span>{lang === "bn" ? "নিট প্রদেয় বেতন:" : "Estimated Net Payable:"}</span>
                <span>{formatCurrencyBDT(calcPreview.net, nf, 0)}</span>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ==================== MODAL: INDIVIDUAL EMPLOYEE FULL REPORT ==================== */}
      {reportEmp && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 animate-stm-backdrop">
          <div className="w-full max-w-3xl rounded-2xl border border-[#D5DFEC] dark:border-[#24334F] bg-white dark:bg-[#131C31] p-6 space-y-5 max-h-[92vh] overflow-y-auto animate-stm-modal">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#D5DFEC] dark:border-[#24334F] pb-4">
              <div>
                <div className="text-xs text-emerald-600 dark:text-[#34D399] font-semibold">
                  {reportEmp.employeeCode} · {reportEmp.position} · {reportEmp.shiftName} ({reportEmp.shiftStart}–{reportEmp.shiftEnd})
                </div>
                <h3 className="text-xl font-extrabold">{reportEmp.name} — {lang === "bn" ? "পূর্ণাঙ্গ রিপোর্ট" : "Full Employee Dossier"}</h3>
                <div className="text-xs text-slate-500 mt-0.5">
                  Joined: {reportEmp.joiningDate} · Holiday: {weekdays[reportEmp.weeklyHoliday ?? 5]} · {reportEmp.responsibilities || "General Operations"}
                </div>
              </div>
              <div className="flex items-center gap-2 no-print">
                <button type="button" onClick={() => handleExportReportCsv(reportEmp)} className="min-h-[38px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold inline-flex items-center gap-1">
                  <Download className="w-3.5 h-3.5" />
                  <span>CSV</span>
                </button>
                <button type="button" onClick={() => window.print()} className="min-h-[38px] px-3 rounded-xl bg-emerald-700 text-white text-xs font-semibold inline-flex items-center gap-1">
                  <Printer className="w-3.5 h-3.5" />
                  <span>{lang === "bn" ? "প্রিন্ট" : "Print"}</span>
                </button>
                <button type="button" onClick={() => setReportEmp(null)} className="p-2 text-slate-400">
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {(() => {
              const st = statsByEmployee[reportEmp.id];
              const todayEmp = todayStatsByEmp[reportEmp.id] ?? { minutes: 0, sessions: 0, hasLive: false, lateMins: 0 };
              const empLogs = attendanceLogs.filter((l) => l.employeeId === reportEmp.id);
              const empTxs = walletTransactions.filter((t) => t.employeeId === reportEmp.id);
              return (
                <div className="space-y-5">
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 font-mono-tabular">
                    <div className="rounded-xl border border-emerald-600/40 bg-emerald-600/10 p-3">
                      <div className="text-[11px] font-sans text-emerald-700 dark:text-[#34D399] font-semibold">
                        {lang === "bn" ? "আজকের কাজ" : "Worked Today"}
                      </div>
                      <div className="text-lg font-extrabold text-emerald-700 dark:text-[#34D399]">
                        {formatDurationCompact(todayEmp.minutes, lang, nf)}
                      </div>
                    </div>
                    <div className="rounded-xl border border-[#D5DFEC] dark:border-[#24334F] p-3">
                      <div className="text-[11px] font-sans text-slate-500">{lang === "bn" ? "মোট কর্মসময়" : "Total Hours"}</div>
                      <div className="text-lg font-extrabold">{formatDurationCompact(st?.totalMinutes ?? 0, lang, nf)}</div>
                    </div>
                    <div className="rounded-xl border border-[#D5DFEC] dark:border-[#24334F] p-3">
                      <div className="text-[11px] font-sans text-slate-500">{lang === "bn" ? "মোট মজুরি আয়" : "Earned Wages"}</div>
                      <div className="text-lg font-extrabold">{formatCurrencyBDT(st?.earnedWagesBdt ?? 0, nf, 0)}</div>
                    </div>
                    <div className="rounded-xl border border-[#D5DFEC] dark:border-[#24334F] p-3">
                      <div className="text-[11px] font-sans text-slate-500">{lang === "bn" ? "মোট জরিমানা" : "Total Fines"}</div>
                      <div className="text-lg font-extrabold text-rose-500">-{formatCurrencyBDT(st?.finesBdt ?? 0, nf, 0)}</div>
                    </div>
                    <div className="rounded-xl border border-[#D5DFEC] dark:border-[#24334F] p-3">
                      <div className="text-[11px] font-sans text-slate-500">{lang === "bn" ? "বকেয়া ব্যালেন্স" : "Net Wallet"}</div>
                      <div className="text-lg font-extrabold text-emerald-600 dark:text-[#34D399]">{formatCurrencyBDT(st?.netWalletBalanceBdt ?? 0, nf, 0)}</div>
                    </div>
                  </div>

                  {/* Visual Monthly Attendance Heatmap inside Dossier */}
                  <AttendanceHeatmapCalendar
                    attendanceLogs={empLogs}
                    weeklyHoliday={reportEmp.weeklyHoliday ?? 5}
                    nowMs={nowMs}
                    lang={lang}
                    nf={nf}
                    title={
                      lang === "bn"
                        ? `${reportEmp.name}-এর মাসিক উপস্থিতি ক্যালেন্ডার`
                        : `${reportEmp.name}'s Monthly Heatmap`
                    }
                  />

                  <div>
                    <h4 className="text-xs font-bold text-slate-500 mb-2">
                      {lang === "bn" ? "বেতন, অগ্রিম ও জরিমানা লেনদেন" : "Financial Transactions"} ({empTxs.length})
                    </h4>
                    <div className="divide-y divide-slate-200 dark:divide-[#24334F] max-h-48 overflow-y-auto border border-[#D5DFEC] dark:border-[#24334F] rounded-xl px-3">
                      {empTxs.length === 0 ? (
                        <p className="py-4 text-xs text-slate-500 text-center">No transactions yet.</p>
                      ) : (
                        empTxs.map((tx) => (
                          <div key={tx.id} className="py-2.5 flex justify-between gap-2 text-xs">
                            <div>
                              <span className="font-mono-tabular text-slate-500 mr-1.5">{tx.txCode}</span>
                              <span className="font-semibold">{tx.reasonCategory}</span> · {tx.note}
                              <div className="text-[11px] text-slate-500">
                                {formatDateDhaka(getDhakaDateParts(tx.createdAt).dateStr, lang, nf)} · {tx.method}
                              </div>
                            </div>
                            <span className={`font-mono-tabular font-bold ${tx.type === "FINE_CUT" ? "text-rose-500" : "text-emerald-600 dark:text-[#34D399]"}`}>
                              {tx.type === "FINE_CUT" ? "-" : ""}{formatCurrencyBDT(tx.amountBdt, nf, 0)}
                            </span>
                          </div>
                        ))
                      )}
                    </div>
                  </div>

                  <div>
                    <h4 className="text-xs font-bold text-slate-500 mb-2">
                      {lang === "bn" ? "উপস্থিতি ও সেশন লগ" : "Attendance History"} ({empLogs.length})
                    </h4>
                    <div className="divide-y divide-slate-200 dark:divide-[#24334F] max-h-48 overflow-y-auto border border-[#D5DFEC] dark:border-[#24334F] rounded-xl px-3">
                      {empLogs.length === 0 ? (
                        <p className="py-4 text-xs text-slate-500 text-center">No attendance logs yet.</p>
                      ) : (
                        empLogs.map((l) => {
                          const mins = Math.round(((l.checkOutMs ?? nowMs) - l.checkInMs) / 60000);
                          return (
                            <div key={l.id} className="py-2.5 flex justify-between gap-2 text-xs font-mono-tabular">
                              <div>
                                {formatDateDhaka(getDhakaDateParts(l.checkInMs).dateStr, lang, nf)} · {formatTimeDhaka(l.checkInMs, lang, nf)} →{" "}
                                {l.checkOutMs ? formatTimeDhaka(l.checkOutMs, lang, nf) : "LIVE"}
                              </div>
                              <div>{formatDurationCompact(mins, lang, nf)} · {l.status}</div>
                            </div>
                          );
                        })
                      )}
                    </div>
                  </div>
                </div>
              );
            })()}
          </div>
        </div>
      )}

      <NotificationCenterModal
        open={notifOpen}
        onClose={() => setNotifOpen(false)}
        lang={lang}
        nf={nf}
        onToast={onToast}
      />

      {faceScanTarget && (
        <LiveFaceVerifyModal
          open={Boolean(faceScanTarget)}
          mode={faceScanTarget.mode}
          lang={lang}
          nf={nf}
          employeeName={faceScanTarget.emp.name}
          enrolledDescriptor={faceScanTarget.emp.faceDescriptor}
          faceEnrolledAt={faceScanTarget.emp.faceEnrolledAt}
          requireGps={false}
          defaultFacingMode="environment"
          onEnrollFace={async (descriptor) => {
            await adminEnrollEmployeeFaceApi(token, faceScanTarget.emp.id, descriptor);
            await onRefresh();
            if (firebaseUser) {
              void pushAdminSnapshotToCloud(
                firebaseUser,
                snapshotRef.current,
                cloudTrackerRef.current
              ).catch(() => undefined);
            }
          }}
          onVerified={async (res) => {
            onToast(
              res.justEnrolled
                ? lang === "bn"
                  ? `✅ ${faceScanTarget.emp.name}-এর ১২৮-ডি AI ফেস প্রোফাইল সফলভাবে সেভ হয়েছে!`
                  : `✅ 128-D AI face profile enrolled for ${faceScanTarget.emp.name}!`
                : lang === "bn"
                  ? `✅ ${faceScanTarget.emp.name}-এর AI ফেস ম্যাচ সফল (${res.matchScorePct ?? 0}%)!`
                  : `✅ AI face matched for ${faceScanTarget.emp.name} (${res.matchScorePct ?? 0}%)!`
            );
            await onRefresh();
          }}
          onClose={() => setFaceScanTarget(null)}
        />
      )}

      {salarySlipEmp && (
        <SalarySlipModal
          open={Boolean(salarySlipEmp)}
          onClose={() => setSalarySlipEmp(null)}
          lang={lang}
          nf={nf}
          shop={shop}
          employee={salarySlipEmp}
          stats={statsByEmployee[salarySlipEmp.id]}
          attendanceLogs={snapshot.attendanceLogs.filter((l) => l.employeeId === salarySlipEmp.id)}
          walletTransactions={snapshot.walletTransactions.filter((tx) => tx.employeeId === salarySlipEmp.id)}
          onToast={onToast}
        />
      )}

      <AdminPinSettingsModal
        open={pinSettingsOpen}
        shopId={shop.id}
        lang={lang}
        onUpdated={(enabled) => {
          setPinEnabled(enabled);
          if (!enabled) setPinLocked(false);
        }}
        onClose={() => setPinSettingsOpen(false)}
        onToast={onToast}
      />

      {pinLocked && (
        <AdminPinOverlay
          shopId={shop.id}
          shopName={shop.name}
          lang={lang}
          onUnlock={() => setPinLocked(false)}
          onForgotReset={() => {
            setPinLocked(false);
            onSignOut();
          }}
        />
      )}

      <MonthlyPayrollReportModal
        open={monthlyReportOpen}
        onClose={() => setMonthlyReportOpen(false)}
        lang={lang}
        nf={nf}
        nowMs={nowMs}
        shop={shop}
        employees={employees}
        attendanceLogs={attendanceLogs}
        walletTransactions={walletTransactions}
        statsByEmployee={statsByEmployee}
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
    </div>
  );
};
