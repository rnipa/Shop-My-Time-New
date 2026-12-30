import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  BarChart3,
  Bell,
  Clock,
  History,
  Home,
  Settings,
  Shield,
  Store,
  Trash2,
  X,
} from "lucide-react";
import { User, onAuthStateChanged } from "firebase/auth";
import { doc, onSnapshot } from "firebase/firestore";
import { DashboardView } from "./components/DashboardView";
import { AnalyticsView } from "./components/AnalyticsView";
import { AdminWorkspace } from "./components/AdminWorkspace";
import { EmployeeWorkspace } from "./components/EmployeeWorkspace";
import { FrontAuthPage } from "./components/FrontAuthPage";
import { HistoryView, ManualEntryModal } from "./components/HistoryView";
import { LocationGateOverlay } from "./components/LocationGateOverlay";
import { OnboardingFlow, PinLockScreen } from "./components/OnboardingFlow";
import { OfflineIndicator, PWAInstallButton } from "./components/PWAInstallBanner";
import { AppUpdateBanner } from "./components/AppUpdateBanner";
import { DashboardSkeleton } from "./components/UiEnhancements";
import { SettingsView } from "./components/SettingsView";
import { SplashIntroScreen } from "./components/SplashIntroScreen";
import { TeamWorkspaceView } from "./components/TeamWorkspaceView";
import { ExitReasonModal, TrackerView } from "./components/TrackerView";
import { fetchWorkspaceApi } from "./services/teamApi";
import { ShopProfile, TeamMember, WorkspaceSnapshot } from "./types/team";
import {
  DEFAULT_GOAL_SETTINGS,
  DEFAULT_PREFERENCES,
  ensureSeededDefaults,
  getAll,
  performCheckIn,
  performCheckOut,
  putItem,
  uid,
} from "./db/indexedDb";
import {
  computeCurrentStreak,
  computeDayMetricsMap,
  computeIncomeMetricsForMonth,
} from "./engine/analyticsEngine";
import {
  OperationType,
  auth,
  db,
  handleFirestoreError,
  isFirestoreUnavailableError,
  testConnection,
} from "./firebase/firebase";
import {
  AdminAuditEntry,
  CloudAlertBroadcast,
  CloudAttendanceSession,
  CloudEmployee,
  CloudShop,
  CloudStaffRequest,
  PRIMARY_SHOP_ID,
  StaffInvite,
  acknowledgeAlertBroadcast,
  checkIsUserAdmin,
  ensureAdminWorkspaceBootstrapped,
  getEmployeeProfile,
  signInWithGoogleCredentialTokens,
  subscribeAdminAuditLogs,
  subscribeAdminEmployees,
  subscribeAlerts,
  subscribeInvites,
  subscribeSessions,
  subscribeStaffRequests,
} from "./firebase/teamService";
import { useGeofenceTracker } from "./hooks/useGeofenceTracker";
import { t } from "./i18n/translations";
import {
  AppPreferences,
  AuditLog,
  DailyGoal,
  DailyIncomeEntry,
  DailyJournal,
  GoalSettings,
  IncomeRecord,
  LocationEvent,
  NotificationSetting,
  OutsidePeriod,
  OutsideReason,
  Shop,
  TimeSession,
} from "./types/domain";
import { addDaysToDhakaDate, formatNumber, formatTimeDhaka, getDhakaDateParts } from "./utils/dhakaTime";
import {
  ALERT_EVENT_NAME,
  AlertLogEntry,
  clearAlertHistory,
  getAlertHistory,
  getLocalizedReminderCopy,
  markAllAlertsRead,
  removeAlertHistoryItem,
  triggerSystemNotification,
} from "./utils/notifications";
import { applyColorPalette, getStoredColorPalette } from "./utils/themePalette";

type MainTab = "HOME" | "TRACKER" | "HISTORY" | "ANALYTICS" | "TEAM" | "SETTINGS";

export default function App() {
  const [booting, setBooting] = useState(true);
  const [showIntro, setShowIntro] = useState(true);
  const [pinUnlocked, setPinUnlocked] = useState(false);
  const [activeTab, setActiveTab] = useState<MainTab>("TEAM");
  const [analyticsSubTab, setAnalyticsSubTab] = useState<"REPORTS" | "INCOME" | "GOALS" | "COACH" | "EXPORT" | undefined>(undefined);
  const [settingsSubTab, setSettingsSubTab] = useState<"GOALS" | "GENERAL" | "LOCATION" | "NOTIFICATIONS" | "BACKUP" | undefined>(undefined);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const [shops, setShops] = useState<Shop[]>([]);
  const [sessions, setSessions] = useState<TimeSession[]>([]);
  const [outsidePeriods, setOutsidePeriods] = useState<OutsidePeriod[]>([]);
  const [reasons, setReasons] = useState<OutsideReason[]>([]);
  const [dailyGoals, setDailyGoals] = useState<DailyGoal[]>([]);
  const [goalSettings, setGoalSettings] = useState<GoalSettings>(DEFAULT_GOAL_SETTINGS);
  const [incomeRecords, setIncomeRecords] = useState<IncomeRecord[]>([]);
  const [dailyIncomeEntries, setDailyIncomeEntries] = useState<DailyIncomeEntry[]>([]);
  const [journals, setJournals] = useState<DailyJournal[]>([]);
  const [locationEvents, setLocationEvents] = useState<LocationEvent[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [notifications, setNotifications] = useState<NotificationSetting[]>([]);
  const [prefs, setPrefs] = useState<AppPreferences>(DEFAULT_PREFERENCES);

  const [exitModalMode, setExitModalMode] = useState<"CHECKOUT" | "STEP_OUTSIDE" | null>(null);
  const [manualModalOpen, setManualModalOpen] = useState(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [alertDrawerOpen, setAlertDrawerOpen] = useState(false);
  const [alerts, setAlerts] = useState<AlertLogEntry[]>(getAlertHistory);

  // Firebase Team Workspace State (Admin / Employee RBAC)
  const [authReady, setAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [cloudEmployee, setCloudEmployee] = useState<CloudEmployee | null>(null);
  const [cloudShop, setCloudShop] = useState<CloudShop | null>(null);
  const [allEmployees, setAllEmployees] = useState<CloudEmployee[]>([]);
  const [invites, setInvites] = useState<StaffInvite[]>([]);
  const [cloudSessions, setCloudSessions] = useState<CloudAttendanceSession[]>([]);
  const [cloudRequests, setCloudRequests] = useState<CloudStaffRequest[]>([]);
  const [cloudAlerts, setCloudAlerts] = useState<CloudAlertBroadcast[]>([]);
  const [cloudAuditLogs, setCloudAuditLogs] = useState<AdminAuditEntry[]>([]);
  const [dismissedUrgentAlertId, setDismissedUrgentAlertId] = useState<string | null>(null);
  const seenCloudAlertsRef = useRef<Set<string> | null>(null);

  const AUTH_SESSION_KEY = "stm_v3_auth_session_v1";

  // V3 Shop Portal Session (persisted in localStorage for permanent login)
  const [authSession, setAuthSession] = useState<{
    token: string;
    shop: ShopProfile;
    user: TeamMember;
  } | null>(() => {
    try {
      const raw = localStorage.getItem(AUTH_SESSION_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.token && parsed.shop && parsed.user) {
          return parsed;
        }
      }
    } catch {
      // ignore
    }
    return null;
  });
  const [workspace, setWorkspace] = useState<WorkspaceSnapshot | null>(null);
  const [classicMode, setClassicMode] = useState(false);

  useEffect(() => {
    try {
      if (authSession) {
        localStorage.setItem(AUTH_SESSION_KEY, JSON.stringify(authSession));
      } else {
        localStorage.removeItem(AUTH_SESSION_KEY);
      }
    } catch {
      // ignore
    }
  }, [authSession]);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    window.setTimeout(() => setToastMsg(null), 3500);
  }, []);

  useEffect(() => {
    const syncAlerts = () => setAlerts(getAlertHistory());
    window.addEventListener(ALERT_EVENT_NAME, syncAlerts);
    return () => window.removeEventListener(ALERT_EVENT_NAME, syncAlerts);
  }, []);

  // Validate Firestore connection on startup + watch Auth state + handle native APK Google token handoff
  useEffect(() => {
    void testConnection();
    const handleNativeTokens = async (idToken?: string, accessToken?: string) => {
      if (!idToken && !accessToken) return;
      try {
        await signInWithGoogleCredentialTokens(idToken, accessToken);
        setActiveTab("TEAM");
        showToast(
          prefs.language === "bn"
            ? "Google সাইন-ইন সম্পন্ন হয়েছে!"
            : "Signed in with Google!"
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Sign-in failed";
        showToast(msg);
      }
    };

    const w = window as unknown as {
      __stmReceiveNativeGoogleTokens?: (idToken?: string, accessToken?: string) => void;
      AndroidBridge?: { consumePendingGoogleTokens?: () => string };
    };
    w.__stmReceiveNativeGoogleTokens = (idToken?: string, accessToken?: string) => {
      void handleNativeTokens(idToken, accessToken);
    };

    if (w.AndroidBridge && typeof w.AndroidBridge.consumePendingGoogleTokens === "function") {
      try {
        const raw = w.AndroidBridge.consumePendingGoogleTokens();
        if (raw) {
          const parsed = JSON.parse(raw) as { idToken?: string; accessToken?: string };
          if (parsed.idToken || parsed.accessToken) {
            void handleNativeTokens(parsed.idToken, parsed.accessToken);
          }
        }
      } catch {
        // ignore
      }
    }

    const unsub = onAuthStateChanged(auth, (user) => {
      setFirebaseUser(user);
      setAuthReady(true);
      if (!user) {
        setIsAdmin(false);
        setCloudEmployee(null);
        setCloudShop(null);
        setAllEmployees([]);
        setInvites([]);
        setCloudSessions([]);
        setCloudRequests([]);
        setCloudAlerts([]);
        setCloudAuditLogs([]);
        seenCloudAlertsRef.current = null;
      }
    });
    return () => {
      delete w.__stmReceiveNativeGoogleTokens;
      unsub();
    };
  }, [prefs.language, showToast]);

  const refreshCloudWorkspace = useCallback(async () => {
    if (!firebaseUser) return;
    const adminFlag = await checkIsUserAdmin(firebaseUser);
    setIsAdmin(adminFlag);
    if (adminFlag) {
      const localSh = shops[0] ?? null;
      const emp = await ensureAdminWorkspaceBootstrapped(firebaseUser, {
        name: localSh?.name,
        address: localSh?.address,
        latitude: localSh?.latitude,
        longitude: localSh?.longitude,
        geofenceRadius: localSh?.geofenceRadius,
        dailyTargetMinutes: goalSettings.dailyMinutes,
        weeklyTargetMinutes: goalSettings.weeklyMinutes,
        monthlyTargetMinutes: goalSettings.monthlyMinutes,
        preferredStart: goalSettings.preferredStart,
        preferredEnd: goalSettings.preferredEnd,
        breakMinutes: goalSettings.breakMinutes,
      });
      setCloudEmployee(emp);
    } else {
      const emp = await getEmployeeProfile(firebaseUser.uid);
      setCloudEmployee(emp);
    }
  }, [firebaseUser, shops, goalSettings]);

  useEffect(() => {
    if (authReady && firebaseUser && !booting) {
      void refreshCloudWorkspace().catch((err) => {
        if (!isFirestoreUnavailableError(err)) {
          console.warn("Cloud workspace refresh error:", err);
        }
      });
    }
  }, [authReady, firebaseUser, booting, refreshCloudWorkspace]);

  // Scoped Firestore real-time listeners once authenticated & profiled
  useEffect(() => {
    if (!authReady || !firebaseUser) return;
    const uidVal = firebaseUser.uid;
    const unsubs: Array<() => void> = [];

    const empDocPath = `employees/${uidVal}`;
    unsubs.push(
      onSnapshot(
        doc(db, "employees", uidVal),
        (snap) => {
          if (snap.exists()) setCloudEmployee(snap.data() as CloudEmployee);
        },
        (err) => {
          if (isFirestoreUnavailableError(err)) {
            console.warn(`Firestore stream temporarily unavailable (${empDocPath})`);
            return;
          }
          handleFirestoreError(err, OperationType.GET, empDocPath);
        }
      )
    );

    const shopId = cloudEmployee?.shopId || PRIMARY_SHOP_ID;
    const shopDocPath = `shops/${shopId}`;
    unsubs.push(
      onSnapshot(
        doc(db, "shops", shopId),
        (snap) => {
          if (snap.exists()) setCloudShop(snap.data() as CloudShop);
        },
        (err) => {
          if (isFirestoreUnavailableError(err)) {
            console.warn(`Firestore stream temporarily unavailable (${shopDocPath})`);
            return;
          }
          handleFirestoreError(err, OperationType.GET, shopDocPath);
        }
      )
    );

    if (cloudEmployee) {
      const adminActive = isAdmin || cloudEmployee.role === "ADMIN";
      if (adminActive) {
        unsubs.push(subscribeAdminEmployees(setAllEmployees));
        unsubs.push(subscribeInvites(setInvites));
        unsubs.push(subscribeAdminAuditLogs(setCloudAuditLogs));
      }
      if (adminActive || cloudEmployee.status === "ACTIVE") {
        unsubs.push(subscribeSessions(adminActive, uidVal, setCloudSessions));
        unsubs.push(subscribeStaffRequests(adminActive, uidVal, setCloudRequests));
        unsubs.push(
          subscribeAlerts(adminActive, uidVal, (rows) => {
            setCloudAlerts(rows);
            if (seenCloudAlertsRef.current === null) {
              seenCloudAlertsRef.current = new Set(rows.map((r) => r.id));
              return;
            }
            for (const al of rows) {
              if (!seenCloudAlertsRef.current.has(al.id)) {
                seenCloudAlertsRef.current.add(al.id);
                if (al.senderUid !== uidVal) {
                  void triggerSystemNotification({
                    title: `${al.senderName}: ${al.title}`,
                    body: al.body,
                    type: "CLOUD_ALERT",
                    severity:
                      al.category === "URGENT" || al.category === "SOS"
                        ? "urgent"
                        : al.category === "ATTENDANCE"
                          ? "warning"
                          : "info",
                    requireInteraction: al.category === "URGENT" || al.category === "SOS" || al.requireAck,
                    tag: `stm-cloud-${al.id}`,
                    force: true,
                    senderName: al.senderName,
                  });
                }
              }
            }
          })
        );
      }
    }

    return () => {
      unsubs.forEach((u) => u());
    };
  }, [authReady, firebaseUser, isAdmin, cloudEmployee?.uid, cloudEmployee?.role, cloudEmployee?.status, cloudEmployee?.shopId]);

  const loadAllData = useCallback(async () => {
    await ensureSeededDefaults();
    const [
      sh,
      sess,
      out,
      rsn,
      dg,
      gs,
      inc,
      dInc,
      jrn,
      locEv,
      aud,
      notif,
      pr,
    ] = await Promise.all([
      getAll<Shop>("shops"),
      getAll<TimeSession>("timeSessions"),
      getAll<OutsidePeriod>("outsidePeriods"),
      getAll<OutsideReason>("outsideReasons"),
      getAll<DailyGoal>("dailyGoals"),
      getAll<GoalSettings>("goalSettings"),
      getAll<IncomeRecord>("incomeRecords"),
      getAll<DailyIncomeEntry>("dailyIncomeEntries"),
      getAll<DailyJournal>("dailyJournals"),
      getAll<LocationEvent>("locationEvents"),
      getAll<AuditLog>("auditLogs"),
      getAll<NotificationSetting>("notificationSettings"),
      getAll<AppPreferences>("preferences"),
    ]);

    const currentPrefs = pr[0] ?? DEFAULT_PREFERENCES;

    // Session Recovery: If an active session started >16 hours ago or from an earlier date when app was closed >6h, mark NEEDS_REVIEW without inventing exit timestamp
    const now = Date.now();
    const lastBeat = currentPrefs.lastHeartbeatAt ?? now;
    const staleGap = now - lastBeat > 6 * 3600 * 1000;
    let recoveredAny = false;
    for (const s of sess) {
      if (s.status === "ACTIVE" && s.checkOut === null) {
        const ageHours = (now - s.checkIn) / 3600000;
        if (ageHours > 16 || (staleGap && getDhakaDateParts(s.checkIn).dateStr !== getDhakaDateParts(now).dateStr)) {
          await putItem("timeSessions", { ...s, status: "NEEDS_REVIEW" });
          recoveredAny = true;
        }
      }
    }

    const finalSessions = recoveredAny ? await getAll<TimeSession>("timeSessions") : sess;

    setShops(sh);
    setSessions(finalSessions);
    setOutsidePeriods(out);
    setReasons(rsn);
    setDailyGoals(dg);
    setGoalSettings(gs[0] ?? DEFAULT_GOAL_SETTINGS);
    setIncomeRecords(inc);
    setDailyIncomeEntries(dInc);
    setJournals(jrn);
    setLocationEvents(locEv);
    setAuditLogs(aud);
    setNotifications(notif);
    setPrefs(currentPrefs);
  }, []);

  // Initial data load
  useEffect(() => {
    let mounted = true;
    loadAllData().then(() => {
      if (mounted) setBooting(false);
    });
    return () => {
      mounted = false;
    };
  }, [loadAllData]);

  // 1-second live clock + 30-second heartbeat
  useEffect(() => {
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    const beat = window.setInterval(() => {
      putItem("preferences", { ...prefs, lastHeartbeatAt: Date.now() }).catch(() => {});
    }, 30000);
    return () => {
      window.clearInterval(timer);
      window.clearInterval(beat);
    };
  }, [prefs]);

  // Sync theme & html lang
  useEffect(() => {
    const root = document.documentElement;
    if (prefs.theme === "dark") {
      root.classList.add("dark");
    } else {
      root.classList.remove("dark");
    }
    root.lang = prefs.language;
  }, [prefs.theme, prefs.language]);

  const handleToggleLanguage = useCallback(async () => {
    const nextLang = prefs.language === "bn" ? "en" : "bn";
    const updated: AppPreferences = {
      ...prefs,
      language: nextLang,
      numberFormat: nextLang,
    };
    setPrefs(updated);
    await putItem("preferences", updated).catch(() => {});
  }, [prefs]);

  const handleToggleTheme = useCallback(async () => {
    const nextTheme = prefs.theme === "dark" ? "light" : "dark";
    const updated: AppPreferences = { ...prefs, theme: nextTheme };
    setPrefs(updated);
    document.documentElement.classList.toggle("dark", nextTheme === "dark");
    applyColorPalette(getStoredColorPalette());
    await putItem("preferences", updated).catch(() => {});
  }, [prefs]);

  const refreshPortalWorkspace = useCallback(async () => {
    if (!authSession?.token) return;
    try {
      const snap = await fetchWorkspaceApi(authSession.token);
      setWorkspace(snap);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "";
      if (msg.toLowerCase().includes("authentication required")) {
        setAuthSession(null);
        setWorkspace(null);
      }
    }
  }, [authSession?.token]);

  useEffect(() => {
    if (!authSession?.token) return;
    void refreshPortalWorkspace();
    const id = window.setInterval(() => {
      void refreshPortalWorkspace();
    }, 5000);
    return () => window.clearInterval(id);
  }, [authSession?.token, refreshPortalWorkspace]);

  const handleSignOutPortal = useCallback(() => {
    setAuthSession(null);
    setWorkspace(null);
    setClassicMode(false);
    showToast(prefs.language === "bn" ? "সাইন আউট সম্পন্ন হয়েছে।" : "Signed out.");
  }, [prefs.language, showToast]);

  const shop = shops[0] ?? null;
  const activeSession = useMemo(
    () => sessions.find((s) => s.status === "ACTIVE" && s.checkOut === null) ?? null,
    [sessions]
  );
  const activeSessionRef = useRef<TimeSession | null>(activeSession);
  activeSessionRef.current = activeSession;

  const recoverySessions = useMemo(
    () => sessions.filter((s) => s.status === "NEEDS_REVIEW" && s.checkOut === null),
    [sessions]
  );
  const activeOutside = useMemo(() => {
    if (activeSession) return null;
    const todayStr = getDhakaDateParts(nowMs).dateStr;
    return (
      outsidePeriods.find(
        (o) => o.returnTime === null && getDhakaDateParts(o.exitTime).dateStr === todayStr
      ) ?? null
    );
  }, [outsidePeriods, activeSession, nowMs]);

  const todayStr = getDhakaDateParts(nowMs).dateStr;
  const currentMonthStr = todayStr.slice(0, 7);

  const dayMap = useMemo(
    () =>
      computeDayMetricsMap({
        sessions,
        outsidePeriods,
        reasons,
        dailyGoals,
        goalSettings,
        nowMs,
      }),
    [sessions, outsidePeriods, reasons, dailyGoals, goalSettings, nowMs]
  );

  const todayMetrics = dayMap.get(todayStr);

  const weeklyBusinessMinutes = useMemo(() => {
    let sum = 0;
    for (let i = 0; i < 7; i++) {
      const m = dayMap.get(addDaysToDhakaDate(todayStr, -i));
      if (m) sum += m.totalBusinessMinutes;
    }
    return sum;
  }, [dayMap, todayStr]);

  const monthBusinessMinutes = useMemo(() => {
    let sum = 0;
    for (const [date, m] of dayMap.entries()) {
      if (date.startsWith(currentMonthStr)) sum += m.totalBusinessMinutes;
    }
    return sum;
  }, [dayMap, currentMonthStr]);

  const incomeMetrics = useMemo(
    () =>
      computeIncomeMetricsForMonth({
        monthStr: currentMonthStr,
        dayMap,
        incomeRecords,
        dailyIncomeEntries,
        goalSettings,
      }),
    [currentMonthStr, dayMap, incomeRecords, dailyIncomeEntries, goalSettings]
  );

  const { currentStreak } = useMemo(
    () => computeCurrentStreak(dayMap, goalSettings, todayStr),
    [dayMap, goalSettings, todayStr]
  );

  const [trackerManualOutDate, setTrackerManualOutDate] = useState<string>(() => {
    try {
      return localStorage.getItem("stm_tracker_manual_out_date") || "";
    } catch {
      return "";
    }
  });
  const trackerManualOutPaused = Boolean(!activeSession && trackerManualOutDate === todayStr);

  const geofenceState = useGeofenceTracker({
    shop,
    prefs,
    activeSession,
    notificationSettings: notifications,
    manualCheckoutPaused: trackerManualOutPaused,
    onResumeAutoCheckIn: () => {
      try {
        localStorage.removeItem("stm_tracker_manual_out_date");
      } catch {
        // ignore
      }
      setTrackerManualOutDate("");
      showToast(
        prefs.language === "bn"
          ? "অটো Check-In আবার সক্রিয় হয়েছে।"
          : "Auto Check-In re-enabled."
      );
    },
    onTriggerAutoCheckIn: async () => {
      try {
        await performCheckIn({
          shopId: shop?.id ?? "default_shop",
          source: "GPS",
          confidence: 0.9,
        });
        await loadAllData();
        showToast(
          prefs.language === "bn"
            ? "জিপিএসের মাধ্যমে দোকানে Check In সম্পন্ন হয়েছে।"
            : "Auto Checked In via Shop Geofence."
        );
      } catch {
        // Ignore if active session already exists
      }
    },
    onTriggerAutoCheckOut: async (ev) => {
      const targetSession =
        activeSessionRef.current ??
        (await getAll<TimeSession>("timeSessions")).find(
          (s) => s.status === "ACTIVE" && s.checkOut === null
        );
      if (!targetSession) return;
      await performCheckOut({
        sessionId: targetSession.id,
        source: "GPS",
        reasonId: "other",
        notes: "Auto geofence exit",
        latitude: ev.latitude,
        longitude: ev.longitude,
        startOutsidePeriod: true,
      });
      await loadAllData();
      showToast(
        prefs.language === "bn"
          ? "জিপিএসের মাধ্যমে Check Out সম্পন্ন হয়েছে।"
          : "Auto Checked Out via Shop Geofence."
      );
    },
    onNewPendingEvent: async () => {
      await loadAllData();
    },
  });

  // Goal achievement top-bar notification once per Dhaka day
  useEffect(() => {
    if (!todayMetrics?.goalAchieved) return;
    const key = `stm_goal_hit_${todayStr}`;
    try {
      if (localStorage.getItem(key)) return;
      localStorage.setItem(key, "1");
    } catch {
      return;
    }
    const copy = getLocalizedReminderCopy("GOAL_ACHIEVEMENT", prefs.language);
    void triggerSystemNotification({
      title: copy.title,
      body: copy.body,
      type: "GOAL_ACHIEVEMENT",
      settings: notifications,
      severity: "success",
      tag: `stm-goal-${todayStr}`,
    });
  }, [todayMetrics?.goalAchieved, todayStr, prefs.language, notifications]);

  // Scheduled Dhaka time reminders check every 20s
  useEffect(() => {
    const checkReminders = () => {
      const p = getDhakaDateParts(Date.now());
      const hhmm = `${String(p.hour).padStart(2, "0")}:${String(p.minute).padStart(2, "0")}`;
      const storageKey = `stm_notif_sent_${p.dateStr}`;
      let sentMap: Record<string, boolean> = {};
      try {
        sentMap = JSON.parse(localStorage.getItem(storageKey) || "{}");
      } catch {
        sentMap = {};
      }

      for (const n of notifications) {
        if (!n.enabled || n.scheduledTime === "00:00") continue;
        if (n.scheduledTime === hhmm && !sentMap[n.type]) {
          sentMap[n.type] = true;
          try {
            localStorage.setItem(storageKey, JSON.stringify(sentMap));
          } catch {
            // ignore
          }
          const copy = getLocalizedReminderCopy(n.type, prefs.language);
          void triggerSystemNotification({
            title: copy.title,
            body: copy.body,
            type: n.type,
            settings: notifications,
            severity: copy.severity,
            tag: `stm-${n.type}-${p.dateStr}`,
          });
        }
      }
    };

    checkReminders();
    const id = window.setInterval(checkReminders, 20000);
    return () => window.clearInterval(id);
  }, [notifications, prefs.language]);

  const handleManualCheckIn = async () => {
    try {
      await performCheckIn({
        shopId: shop?.id ?? "default_shop",
        source: "MANUAL",
      });
      try {
        localStorage.removeItem("stm_tracker_manual_out_date");
      } catch {
        // ignore
      }
      setTrackerManualOutDate("");
      await loadAllData();
      const msg = prefs.language === "bn" ? "দোকানে Check In সফল হয়েছে।" : "Checked In to shop.";
      showToast(msg);
      void triggerSystemNotification({
        title: shop?.name ?? "SHOP TIME MASTER",
        body:
          prefs.language === "bn"
            ? `দোকানে Check In সম্পন্ন (${formatTimeDhaka(Date.now(), prefs.language, prefs.numberFormat)})`
            : `Checked In at ${formatTimeDhaka(Date.now(), prefs.language, prefs.numberFormat)}`,
        type: "SYSTEM",
        severity: "success",
        tag: "stm-active-session",
        force: true,
      });
    } catch (err) {
      if (err instanceof Error && err.message === "ACTIVE_SESSION_EXISTS") {
        showToast(
          prefs.language === "bn" ? "ইতোমধ্যে একটি সক্রিয় সেশন চলছে।" : "A session is already active."
        );
      }
    }
  };

  const handleConfirmExitModal = async (reasonId: string, notes: string) => {
    if (!activeSession) {
      setExitModalMode(null);
      return;
    }
    await performCheckOut({
      sessionId: activeSession.id,
      source: "MANUAL",
      reasonId,
      notes,
      startOutsidePeriod: true,
    });
    try {
      localStorage.setItem("stm_tracker_manual_out_date", todayStr);
    } catch {
      // ignore
    }
    setTrackerManualOutDate(todayStr);
    setExitModalMode(null);
    await loadAllData();
    showToast(
      prefs.language === "bn"
        ? "ম্যানুয়াল Check Out সম্পন্ন — অটো Check-In সাময়িকভাবে বন্ধ আছে।"
        : "Checked out manually — Auto Check-In paused for outside work."
    );
  };

  const handleConfirmLocationEvent = async (ev: LocationEvent) => {
    if (ev.eventType === "ENTER" && !activeSession) {
      await performCheckIn({
        shopId: shop?.id ?? "default_shop",
        source: "GPS",
        timestampMs: ev.timestamp,
        confidence: 0.92,
      });
    } else if (ev.eventType === "EXIT" && activeSession) {
      await performCheckOut({
        sessionId: activeSession.id,
        source: "GPS",
        reasonId: "other",
        timestampMs: Math.max(ev.timestamp, activeSession.checkIn + 1000),
        latitude: ev.latitude,
        longitude: ev.longitude,
      });
    }
    await putItem("locationEvents", { ...ev, status: "CONFIRMED" });
    await loadAllData();
  };

  const pendingTeamCount = isAdmin
    ? allEmployees.filter((e) => e.status === "PENDING").length +
      cloudRequests.filter((r) => r.status === "PENDING").length
    : 0;

  const activeUrgentCloudAlert = useMemo(() => {
    if (!firebaseUser) return null;
    return (
      cloudAlerts.find(
        (al) =>
          al.senderUid !== firebaseUser.uid &&
          al.id !== dismissedUrgentAlertId &&
          (al.category === "URGENT" || al.category === "SOS")
      ) ?? null
    );
  }, [cloudAlerts, firebaseUser, dismissedUrgentAlertId]);

  // V3 Dual-Portal Entry: FrontAuthPage -> AdminWorkspace or EmployeeWorkspace
  if (booting || !classicMode) {
    return (
      <>
        {showIntro && (
          <SplashIntroScreen
            dataReady={!booting}
            onComplete={() => setShowIntro(false)}
          />
        )}

        {!booting && (
          <LocationGateOverlay lang={prefs.language}>
            <OfflineIndicator lang={prefs.language} />
            <AppUpdateBanner lang={prefs.language} />
            {!authSession ? (
              <FrontAuthPage
                prefs={prefs}
                onToggleLanguage={() => void handleToggleLanguage()}
                onToggleTheme={() => void handleToggleTheme()}
                onAuthenticated={async (authRes) => {
                  setAuthSession(authRes);
                  try {
                    const snap = await fetchWorkspaceApi(authRes.token);
                    setWorkspace(snap);
                  } catch (err) {
                    showToast(err instanceof Error ? err.message : "Failed to load workspace");
                  }
                }}
                onGoogleAdminFallback={async () => {
                  setClassicMode(true);
                }}
                onToast={showToast}
              />
            ) : !workspace ? (
              <DashboardSkeleton lang={prefs.language} />
            ) : workspace.currentUser.role === "ADMIN" ? (
              <AdminWorkspace
                token={authSession.token}
                snapshot={workspace}
                prefs={prefs}
                nowMs={nowMs}
                onRefresh={refreshPortalWorkspace}
                onSignOut={handleSignOutPortal}
                onToggleLanguage={() => void handleToggleLanguage()}
                onToggleTheme={() => void handleToggleTheme()}
                onToast={showToast}
              />
            ) : (
              <EmployeeWorkspace
                token={authSession.token}
                snapshot={workspace}
                prefs={prefs}
                nowMs={nowMs}
                onRefresh={refreshPortalWorkspace}
                onSignOut={handleSignOutPortal}
                onToggleLanguage={() => void handleToggleLanguage()}
                onToggleTheme={() => void handleToggleTheme()}
                onToast={showToast}
              />
            )}

            {toastMsg && (
              <div className="fixed top-16 lg:top-4 right-4 z-50 max-w-sm rounded-xl border border-emerald-500/40 bg-slate-900 text-slate-100 px-4 py-3 text-xs font-medium shadow-lg no-print animate-stm-fade-up">
                {toastMsg}
              </div>
            )}
          </LocationGateOverlay>
        )}
      </>
    );
  }

  if (prefs.pinHash && !pinUnlocked) {
    return (
      <LocationGateOverlay lang={prefs.language}>
        <OfflineIndicator lang={prefs.language} />
        <PinLockScreen prefs={prefs} onUnlock={() => setPinUnlocked(true)} />
      </LocationGateOverlay>
    );
  }

  if (!prefs.onboardingCompleted || !prefs.shopSetupCompleted || !prefs.locationPromptSeen) {
    return (
      <LocationGateOverlay lang={prefs.language}>
        <OfflineIndicator lang={prefs.language} />
        <OnboardingFlow
          prefs={prefs}
          shop={shop}
          goalSettings={goalSettings}
          onComplete={loadAllData}
        />
      </LocationGateOverlay>
    );
  }

  const dict = t(prefs.language);
  const lang = prefs.language;
  const nf = prefs.numberFormat;
  const pendingEventsCount = locationEvents.filter((e) => e.status === "PENDING_REVIEW").length;
  const unreadAlertCount = alerts.filter((a) => !a.read).length;

  const navItems: Array<{ key: MainTab; label: string; Icon: React.FC<{ className?: string }> }> = [
    { key: "HOME", label: dict.navHome, Icon: Home },
    { key: "TRACKER", label: dict.navTracker, Icon: Clock },
    { key: "HISTORY", label: dict.navHistory, Icon: History },
    { key: "ANALYTICS", label: dict.navAnalytics, Icon: BarChart3 },
    {
      key: "TEAM",
      label: isAdmin ? (lang === "bn" ? "অ্যাডমিন" : "Admin") : dict.navTeam,
      Icon: Shield,
    },
    { key: "SETTINGS", label: dict.navSettings, Icon: Settings },
  ];

  const openAlertsDrawer = () => {
    setAlertDrawerOpen(true);
    setAlerts(markAllAlertsRead());
  };

  return (
    <LocationGateOverlay lang={lang}>
      <AppUpdateBanner lang={lang} />
      <div className="min-h-screen bg-transparent text-[#0F172A] dark:text-slate-100 flex flex-col lg:flex-row">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:flex-col lg:w-64 lg:shrink-0 border-r border-[#D5DFEC] dark:border-[#24334F] bg-white/95 dark:bg-[#0F172A]/95 backdrop-blur-md p-5 pt-[calc(1.25rem+var(--stm-safe-top))] justify-between sticky top-0 h-screen no-print">
        <div className="space-y-6">
          <div className="flex items-center justify-between gap-2 px-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-emerald-500/15 text-emerald-500 flex items-center justify-center shrink-0">
                <Store className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <div className="text-sm font-bold tracking-tight truncate">SHOP TIME MASTER</div>
                <div className="text-[11px] text-zinc-500 truncate">{shop?.name ?? "Asia/Dhaka"}</div>
              </div>
            </div>
            <button
              type="button"
              onClick={openAlertsDrawer}
              aria-label="Alerts"
              className="relative p-2 rounded-xl text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800"
            >
              <Bell className="w-4 h-4" />
              {unreadAlertCount > 0 && (
                <span className="absolute -top-0.5 -right-0.5 min-w-[16px] h-4 px-1 rounded-full bg-emerald-500 text-[10px] font-bold text-white flex items-center justify-center font-mono-tabular">
                  {formatNumber(unreadAlertCount, nf)}
                </span>
              )}
            </button>
          </div>

          <nav className="space-y-1">
            {navItems.map(({ key, label, Icon }) => {
              const active = activeTab === key;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => {
                    setAnalyticsSubTab(undefined);
                    setSettingsSubTab(undefined);
                    setActiveTab(key);
                  }}
                  className={`w-full min-h-[44px] px-3.5 rounded-xl text-sm font-medium flex items-center gap-3 transition-all duration-150 active:scale-[0.98] ${
                    active
                      ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 font-semibold"
                      : "text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800/60"
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="truncate">{label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        <div className="space-y-3">
          <button
            type="button"
            onClick={() => setClassicMode(false)}
            className="w-full min-h-[40px] px-3 rounded-xl border border-emerald-500/35 bg-emerald-500/10 text-emerald-500 text-xs font-bold hover:bg-emerald-500/15"
          >
            {lang === "bn" ? "← দোকান লগইন পোর্টালে ফিরুন" : "← Back to Shop Login Portal"}
          </button>
          <PWAInstallButton lang={lang} variant="sidebar" />
          <div className="px-2 text-[11px] text-zinc-500 space-y-1">
            <div>Asia/Dhaka · BDT (৳)</div>
            <div>{lang === "bn" ? "অফলাইন-প্রথম সংরক্ষণ" : "Offline-First Storage"}</div>
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 min-w-0 flex flex-col">
        <OfflineIndicator lang={lang} />

        {/* Mobile Compact Top App Bar (PWA Install + Alert Bell) */}
        <header className="lg:hidden sticky top-0 z-30 min-h-[calc(3.5rem+var(--stm-safe-top))] pt-[var(--stm-safe-top)] px-4 bg-white/92 dark:bg-[#0F172A]/90 backdrop-blur-md border-b border-[#D5DFEC] dark:border-[#24334F] shadow-sm shadow-slate-900/5 flex items-center justify-between gap-2 no-print">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-emerald-500/15 text-emerald-500 flex items-center justify-center shrink-0">
              <Store className="w-4 h-4" />
            </div>
            <span className="text-sm font-bold tracking-tight truncate">
              {shop?.name ?? "SHOP TIME MASTER"}
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setClassicMode(false)}
              className="min-h-[34px] px-2.5 rounded-lg border border-emerald-500/35 bg-emerald-500/10 text-emerald-500 text-[11px] font-bold"
            >
              {lang === "bn" ? "লগইন" : "Portal"}
            </button>
            <PWAInstallButton lang={lang} variant="compact" />
            <button
              type="button"
              onClick={openAlertsDrawer}
              aria-label="Alerts"
              className="relative min-w-[38px] min-h-[38px] rounded-xl border border-zinc-200 dark:border-zinc-800 flex items-center justify-center text-zinc-600 dark:text-zinc-300"
            >
              <Bell className="w-4 h-4" />
              {unreadAlertCount > 0 && (
                <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-emerald-500 text-[10px] font-bold text-white flex items-center justify-center font-mono-tabular">
                  {formatNumber(unreadAlertCount, nf)}
                </span>
              )}
            </button>
          </div>
        </header>

        <main className="flex-1 min-w-0 pb-24 lg:pb-10">
          {activeUrgentCloudAlert && (
            <div className="border-b border-rose-500/40 bg-rose-500/15 px-4 sm:px-8 py-3 no-print">
              <div className="max-w-6xl mx-auto flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                <div className="flex items-start gap-2.5 min-w-0">
                  <AlertTriangle className="w-4 h-4 text-rose-500 shrink-0 mt-0.5" />
                  <div className="text-xs min-w-0">
                    <span className="font-bold text-rose-400">
                      [{activeUrgentCloudAlert.category}] {activeUrgentCloudAlert.title}
                    </span>
                    <span className="text-zinc-300 ml-2">
                      {activeUrgentCloudAlert.body} — {activeUrgentCloudAlert.senderName}
                    </span>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => setActiveTab("TEAM")}
                    className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-[11px] font-semibold"
                  >
                    {lang === "bn" ? "প্যানেল দেখুন" : "Open Panel"}
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      if (cloudEmployee && activeUrgentCloudAlert.requireAck) {
                        await acknowledgeAlertBroadcast(activeUrgentCloudAlert.id, {
                          uid: cloudEmployee.uid,
                          displayName: cloudEmployee.displayName,
                        });
                      }
                      setDismissedUrgentAlertId(activeUrgentCloudAlert.id);
                    }}
                    className="px-3 py-1.5 rounded-lg border border-rose-500/40 text-rose-300 text-[11px] font-semibold"
                  >
                    {lang === "bn" ? "নিশ্চিত ও বন্ধ" : "Acknowledge"}
                  </button>
                </div>
              </div>
            </div>
          )}

          <div key={activeTab} className="max-w-6xl mx-auto px-4 sm:px-8 py-6 sm:py-8 animate-stm-fade-up">
            {activeTab === "HOME" && (
              <DashboardView
                nowMs={nowMs}
                todayStr={todayStr}
                shop={shop}
                prefs={prefs}
                activeSession={activeSession}
                activeOutside={activeOutside}
                todayMetrics={todayMetrics}
                weeklyBusinessMinutes={weeklyBusinessMinutes}
                monthBusinessMinutes={monthBusinessMinutes}
                incomeMetrics={incomeMetrics}
                currentStreak={currentStreak}
                goalSettings={goalSettings}
                pendingEventsCount={pendingEventsCount}
                recoverySessionsCount={recoverySessions.length}
                hasAnySessions={sessions.length > 0}
                onCheckIn={handleManualCheckIn}
                onCheckOut={() => setExitModalMode("CHECKOUT")}
                onStepOutside={() => setExitModalMode("STEP_OUTSIDE")}
                onReturnToShop={handleManualCheckIn}
                onOpenManualEntry={() => setManualModalOpen(true)}
                onNavigateTrackerReview={() => setActiveTab("TRACKER")}
                onNavigateIncome={() => {
                  setAnalyticsSubTab("INCOME");
                  setActiveTab("ANALYTICS");
                }}
                onNavigateWorkHours={() => {
                  setSettingsSubTab("GOALS");
                  setActiveTab("SETTINGS");
                }}
              />
            )}

            {activeTab === "TRACKER" && (
              <TrackerView
                nowMs={nowMs}
                shop={shop}
                prefs={prefs}
                activeSession={activeSession}
                activeOutside={activeOutside}
                reasons={reasons}
                geofenceState={geofenceState}
                locationEvents={locationEvents}
                recoverySessions={recoverySessions}
                onCheckIn={handleManualCheckIn}
                onCheckOut={() => setExitModalMode("CHECKOUT")}
                onStepOutside={() => setExitModalMode("STEP_OUTSIDE")}
                onReturnToShop={handleManualCheckIn}
                onTogglePauseGps={async () => {
                  await putItem("preferences", {
                    ...prefs,
                    gpsEnabled: true,
                    gpsPaused: !prefs.gpsPaused,
                  });
                  await loadAllData();
                }}
                onToggleAutoConfirmGps={async () => {
                  await putItem("preferences", {
                    ...prefs,
                    gpsEnabled: true,
                    gpsAutoConfirm: !prefs.gpsAutoConfirm,
                  });
                  await loadAllData();
                }}
                onQuickSaveShopGps={async (latitude, longitude) => {
                  await putItem("shops", {
                    id: shop?.id ?? uid("shop"),
                    name: shop?.name ?? "My Shop",
                    address: shop?.address ?? "",
                    latitude,
                    longitude,
                    geofenceRadius: shop?.geofenceRadius ?? 100,
                    createdAt: shop?.createdAt ?? Date.now(),
                  });
                  await putItem("preferences", {
                    ...prefs,
                    gpsEnabled: true,
                    gpsPaused: false,
                    gpsAutoConfirm: true,
                  });
                  await loadAllData();
                  showToast(
                    lang === "bn"
                      ? "দোকানের জিপিএস অবস্থান সংরক্ষিত হয়েছে।"
                      : "Shop GPS coordinates saved."
                  );
                }}
                onConfirmLocationEvent={handleConfirmLocationEvent}
                onDismissLocationEvent={async (ev) => {
                  await putItem("locationEvents", { ...ev, status: "DISMISSED" });
                  await loadAllData();
                }}
                onResolveRecoverySession={async (rs, checkOutMs) => {
                  await putItem("timeSessions", {
                    ...rs,
                    checkOut: checkOutMs,
                    status: "COMPLETED",
                  });
                  await loadAllData();
                }}
              />
            )}

            {activeTab === "HISTORY" && (
              <HistoryView
                todayStr={todayStr}
                shop={shop}
                prefs={prefs}
                sessions={sessions}
                outsidePeriods={outsidePeriods}
                reasons={reasons}
                dayMap={dayMap}
                journals={journals}
                auditLogs={auditLogs}
                onRefresh={loadAllData}
              />
            )}

            {activeTab === "ANALYTICS" && (
              <AnalyticsView
                todayStr={todayStr}
                shop={shop}
                prefs={prefs}
                sessions={sessions}
                outsidePeriods={outsidePeriods}
                reasons={reasons}
                dayMap={dayMap}
                goalSettings={goalSettings}
                incomeRecords={incomeRecords}
                dailyIncomeEntries={dailyIncomeEntries}
                currentStreak={currentStreak}
                initialSubTab={analyticsSubTab}
                onRefresh={loadAllData}
              />
            )}

            {activeTab === "TEAM" && (
              <TeamWorkspaceView
                authReady={authReady}
                firebaseUser={firebaseUser}
                isAdmin={isAdmin}
                employee={cloudEmployee}
                cloudShop={cloudShop}
                allEmployees={allEmployees}
                invites={invites}
                cloudSessions={cloudSessions}
                cloudRequests={cloudRequests}
                cloudAlerts={cloudAlerts}
                auditLogs={cloudAuditLogs}
                localShop={shop}
                localGoalSettings={goalSettings}
                prefs={prefs}
                nowMs={nowMs}
                onRefreshWorkspace={refreshCloudWorkspace}
                onToast={showToast}
              />
            )}

            {activeTab === "SETTINGS" && (
              <SettingsView
                shop={shop}
                prefs={prefs}
                goalSettings={goalSettings}
                notifications={notifications}
                reasons={reasons}
                initialSubTab={settingsSubTab}
                onRefresh={loadAllData}
              />
            )}
          </div>
        </main>
      </div>

      {/* Mobile Fixed Bottom Navigation (64px <= 15% mobile viewport height) */}
      <nav className="lg:hidden fixed bottom-0 left-0 right-0 z-40 h-16 bg-white/95 dark:bg-[#0F172A]/95 backdrop-blur-md border-t border-[#D5DFEC] dark:border-[#24334F] shadow-[0_-4px_20px_rgba(15,23,42,0.08)] dark:shadow-[0_-4px_24px_rgba(0,0,0,0.35)] grid grid-cols-6 items-center no-print">
        {navItems.map(({ key, label, Icon }) => {
          const active = activeTab === key;
          return (
            <button
              key={key}
              type="button"
              onClick={() => {
                setAnalyticsSubTab(undefined);
                setSettingsSubTab(undefined);
                setActiveTab(key);
              }}
              className={`relative min-h-[48px] flex flex-col items-center justify-center gap-1 transition-colors ${
                active ? "text-emerald-500" : "text-zinc-500 dark:text-zinc-400"
              }`}
            >
              <Icon className="w-5 h-5" />
              <span className="text-[10px] font-medium truncate max-w-[54px]">{label}</span>
              {key === "TEAM" && pendingTeamCount > 0 && (
                <span className="absolute top-1.5 right-3 min-w-[14px] h-3.5 px-1 rounded-full bg-amber-500 text-[9px] font-bold text-white flex items-center justify-center font-mono-tabular">
                  {formatNumber(pendingTeamCount, nf)}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* Alert Drawer Modal */}
      {alertDrawerOpen && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-sm p-0 sm:p-4 no-print animate-stm-backdrop">
          <div className="w-full max-w-md rounded-t-3xl sm:rounded-2xl stm-card p-6 space-y-4 max-h-[82vh] flex flex-col animate-stm-modal">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Bell className="w-4 h-4 text-emerald-500" />
                <h3 className="text-base font-bold">
                  {lang === "bn" ? "অ্যালার্ট ও নোটিফিকেশন" : "Alerts & Notifications"}
                </h3>
              </div>
              <div className="flex items-center gap-2">
                {alerts.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      clearAlertHistory();
                      showToast(lang === "bn" ? "সব অ্যালার্ট মুছে ফেলা হয়েছে।" : "All alerts cleared.");
                    }}
                    className="px-2.5 py-1.5 rounded-lg border border-rose-500/30 text-rose-500 hover:bg-rose-500/10 text-[11px] font-bold inline-flex items-center gap-1"
                  >
                    <Trash2 className="w-3 h-3" />
                    <span>{lang === "bn" ? "সব মুছুন" : "Clear All"}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setAlertDrawerOpen(false)}
                  aria-label="Close"
                  className="p-1.5 rounded-lg text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-zinc-200 dark:divide-zinc-800">
              {alerts.length === 0 ? (
                <p className="text-xs text-zinc-500 py-8 text-center">
                  {lang === "bn"
                    ? "এখনো কোনো অ্যালার্ট আসেনি।"
                    : "No alerts yet."}
                </p>
              ) : (
                alerts.map((a) => (
                  <div key={a.id} className="py-3 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`text-xs font-semibold ${
                          a.severity === "urgent"
                            ? "text-rose-500"
                            : a.severity === "success"
                              ? "text-emerald-500"
                              : a.severity === "warning"
                                ? "text-amber-500"
                                : "text-zinc-900 dark:text-zinc-100"
                        }`}
                      >
                        {a.title}
                      </span>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <span className="text-[11px] font-mono-tabular text-zinc-500">
                          {formatTimeDhaka(a.timestamp, lang, nf)}
                        </span>
                        <button
                          type="button"
                          title={lang === "bn" ? "মুছে ফেলুন" : "Remove"}
                          onClick={() => removeAlertHistoryItem(a.id)}
                          className="p-1 rounded text-zinc-400 hover:text-rose-500"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                    <p className="text-xs text-zinc-600 dark:text-zinc-400">{a.body}</p>
                  </div>
                ))
              )}
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  setAlertDrawerOpen(false);
                  setActiveTab("TEAM");
                }}
                className="min-h-[44px] rounded-xl border border-zinc-300 dark:border-zinc-700 text-xs font-semibold"
              >
                {lang === "bn" ? "টিম / অ্যালার্ট প্যানেল" : "Team Alerts"}
              </button>
              <button
                type="button"
                onClick={() => {
                  setAlertDrawerOpen(false);
                  setSettingsSubTab("NOTIFICATIONS");
                  setActiveTab("SETTINGS");
                }}
                className="min-h-[44px] rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold"
              >
                {lang === "bn" ? "নোটিফিকেশন সেটিংস" : "Alert Settings"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modals */}
      <ExitReasonModal
        open={exitModalMode !== null}
        mode={exitModalMode ?? "CHECKOUT"}
        reasons={reasons}
        prefs={prefs}
        onClose={() => setExitModalMode(null)}
        onConfirm={handleConfirmExitModal}
        onAddCustomReason={async (r) => {
          await putItem("outsideReasons", r);
          await loadAllData();
        }}
      />

      <ManualEntryModal
        open={manualModalOpen}
        defaultDate={todayStr}
        shop={shop}
        prefs={prefs}
        sessions={sessions}
        reasons={reasons}
        onClose={() => setManualModalOpen(false)}
        onSaved={loadAllData}
      />

      {/* Subtle Toast */}
      {toastMsg && (
        <div className="fixed top-16 lg:top-4 right-4 z-50 max-w-sm rounded-xl border border-emerald-500/40 bg-zinc-900 text-zinc-100 px-4 py-3 text-xs font-medium shadow-lg no-print animate-stm-fade-up">
          {toastMsg}
        </div>
      )}
      </div>
    </LocationGateOverlay>
  );
}
