import React, { useMemo, useState } from "react";
import {
  AlertTriangle,
  Bell,
  CheckCircle2,
  ClipboardList,
  Copy,
  FileText,
  KeyRound,
  Lock,
  LogIn,
  LogOut,
  Megaphone,
  Plus,
  Search,
  Send,
  Shield,
  Sliders,
  Trash2,
  UserCheck,
  UserCog,
  Users,
  XCircle,
} from "lucide-react";
import {
  AdminAuditEntry,
  AlertAckReceipt,
  AlertCategory,
  CloudAlertBroadcast,
  CloudAttendanceSession,
  CloudEmployee,
  CloudShop,
  CloudStaffRequest,
  EmployeeStatus,
  StaffInvite,
  TeamRole,
  adminDeleteSession,
  adminForceCheckIn,
  adminReviewSession,
  clockOutCloud,
  createStaffInvite,
  deleteAlertBroadcast,
  deleteAuditLog,
  deleteEmployeeByAdmin,
  deleteStaffRequest,
  listAlertAcknowledgements,
  payOutEmployeeWage,
  reviewStaffRequest,
  revokeStaffInvite,
  sendAlertBroadcast,
  tsToMs,
  updateEmployeeByAdmin,
  upsertCloudShop,
} from "../firebase/teamService";
import { AppPreferences, GoalSettings, Shop } from "../types/domain";
import {
  formatCurrencyBDT,
  formatDurationCompact,
  formatNumber,
  formatTimeDhaka,
  getDhakaDateParts,
} from "../utils/dhakaTime";

type AdminSubTab = "STAFF" | "SESSIONS" | "REQUESTS" | "ALERTS" | "POLICY" | "AUDIT";

interface AdminPanelViewProps {
  currentAdmin: CloudEmployee;
  cloudShop: CloudShop | null;
  employees: CloudEmployee[];
  invites: StaffInvite[];
  sessions: CloudAttendanceSession[];
  requests: CloudStaffRequest[];
  alerts: CloudAlertBroadcast[];
  auditLogs: AdminAuditEntry[];
  localShop: Shop | null;
  localGoalSettings: GoalSettings;
  prefs: AppPreferences;
  nowMs: number;
  onToast: (msg: string) => void;
  onSignOut: () => Promise<void>;
}

export const AdminPanelView: React.FC<AdminPanelViewProps> = ({
  currentAdmin,
  cloudShop,
  employees,
  invites,
  sessions,
  requests,
  alerts,
  auditLogs,
  localShop,
  localGoalSettings,
  prefs,
  nowMs,
  onToast,
  onSignOut,
}) => {
  const lang = prefs.language;
  const nf = prefs.numberFormat;
  const [subTab, setSubTab] = useState<AdminSubTab>("STAFF");

  // Search & Filter states
  const [staffSearch, setStaffSearch] = useState("");
  const [staffStatusFilter, setStaffStatusFilter] = useState<"ALL" | EmployeeStatus>("ALL");
  const [sessionFilterUid, setSessionFilterUid] = useState<string>("ALL");

  // Staff edit modal
  const [editingStaff, setEditingStaff] = useState<CloudEmployee | null>(null);
  const [editDesignation, setEditDesignation] = useState("");
  const [editRole, setEditRole] = useState<TeamRole>("EMPLOYEE");
  const [editStatus, setEditStatus] = useState<EmployeeStatus>("ACTIVE");
  const [editRate, setEditRate] = useState("120");
  const [editTargetHrs, setEditTargetHrs] = useState("10");
  const [editShiftStart, setEditShiftStart] = useState("09:00");
  const [editShiftEnd, setEditShiftEnd] = useState("21:00");
  const [editCanManual, setEditCanManual] = useState(true);
  const [confirmDeleteUid, setConfirmDeleteUid] = useState<string | null>(null);

  // Wage Payout state
  const [payoutStaff, setPayoutStaff] = useState<CloudEmployee | null>(null);
  const [payoutAmount, setPayoutAmount] = useState("");
  const [payoutNote, setPayoutNote] = useState("");

  // Invite creator
  const [invDesignation, setInvDesignation] = useState("Sales Staff");
  const [invRate, setInvRate] = useState("120");
  const [invHours, setInvHours] = useState("10");

  // Requests reply
  const [replyByReqId, setReplyByReqId] = useState<Record<string, string>>({});

  // Broadcast Alert studio
  const [alertTargetUid, setAlertTargetUid] = useState<string>("ALL");
  const [alertCategory, setAlertCategory] = useState<AlertCategory>("URGENT");
  const [alertTitle, setAlertTitle] = useState("");
  const [alertBody, setAlertBody] = useState("");
  const [alertRequireAck, setAlertRequireAck] = useState(true);
  const [ackViewer, setAckViewer] = useState<{ alertId: string; rows: AlertAckReceipt[] } | null>(null);

  // Shop Policy Editor
  const [polName, setPolName] = useState(cloudShop?.name ?? localShop?.name ?? "SHOP TIME MASTER");
  const [polAddr, setPolAddr] = useState(cloudShop?.address ?? localShop?.address ?? "");
  const [polLat, setPolLat] = useState(
    cloudShop?.latitude !== undefined ? String(cloudShop.latitude) : localShop?.latitude ? String(localShop.latitude) : ""
  );
  const [polLng, setPolLng] = useState(
    cloudShop?.longitude !== undefined ? String(cloudShop.longitude) : localShop?.longitude ? String(localShop.longitude) : ""
  );
  const [polRadius, setPolRadius] = useState(String(cloudShop?.geofenceRadius ?? localShop?.geofenceRadius ?? 100));
  const [polDailyMin, setPolDailyMin] = useState(
    String(Math.round((cloudShop?.dailyTargetMinutes ?? localGoalSettings.dailyMinutes) / 60))
  );
  const [polStart, setPolStart] = useState(cloudShop?.preferredStart ?? localGoalSettings.preferredStart);
  const [polEnd, setPolEnd] = useState(cloudShop?.preferredEnd ?? localGoalSettings.preferredEnd);
  const [polLockManual, setPolLockManual] = useState(Boolean(cloudShop?.lockEmployeeManualEdit));
  const [polRequireApproval, setPolRequireApproval] = useState(cloudShop?.requireApprovalForJoin ?? true);

  const [busyId, setBusyId] = useState<string | null>(null);

  // KPIs
  const activeEmployees = useMemo(() => employees.filter((e) => e.status === "ACTIVE"), [employees]);
  const checkedInNow = useMemo(() => employees.filter((e) => e.isCheckedIn), [employees]);
  const pendingStaff = useMemo(() => employees.filter((e) => e.status === "PENDING"), [employees]);
  const pendingRequests = useMemo(() => requests.filter((r) => r.status === "PENDING"), [requests]);
  const sosAlerts = useMemo(
    () => alerts.filter((a) => a.category === "SOS" || a.category === "URGENT"),
    [alerts]
  );

  const todayStr = getDhakaDateParts(nowMs).dateStr;
  const todayTeamPayroll = useMemo(() => {
    const rateMap = new Map<string, number>();
    employees.forEach((e) => rateMap.set(e.uid, e.hourlyRateBdt || 0));
    let total = 0;
    for (const s of sessions) {
      if (getDhakaDateParts(s.checkInMs).dateStr !== todayStr) continue;
      if (s.status === "REJECTED") continue;
      const endMs = s.checkOutMs ?? (s.status === "ACTIVE" ? nowMs : s.checkInMs);
      const hrs = Math.max(0, endMs - s.checkInMs) / 3600000;
      total += hrs * (rateMap.get(s.uid) ?? 0);
    }
    return total;
  }, [employees, sessions, todayStr, nowMs]);

  const filteredEmployees = useMemo(() => {
    const q = staffSearch.trim().toLowerCase();
    return employees.filter((e) => {
      if (staffStatusFilter !== "ALL" && e.status !== staffStatusFilter) return false;
      if (!q) return true;
      return (
        e.displayName.toLowerCase().includes(q) ||
        (e.designation ?? "").toLowerCase().includes(q) ||
        e.role.toLowerCase().includes(q)
      );
    });
  }, [employees, staffSearch, staffStatusFilter]);

  const filteredSessions = useMemo(() => {
    return sessions.filter((s) => sessionFilterUid === "ALL" || s.uid === sessionFilterUid);
  }, [sessions, sessionFilterUid]);

  const openEditModal = (emp: CloudEmployee) => {
    setEditingStaff(emp);
    setEditDesignation(emp.designation ?? "");
    setEditRole(emp.role);
    setEditStatus(emp.status);
    setEditRate(String(emp.hourlyRateBdt ?? 0));
    setEditTargetHrs(String(emp.dailyTargetHours ?? 10));
    setEditShiftStart(emp.shiftStart ?? "09:00");
    setEditShiftEnd(emp.shiftEnd ?? "21:00");
    setEditCanManual(emp.canManualCheckIn);
  };

  const handleSaveStaffEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingStaff) return;
    setBusyId(editingStaff.uid);
    try {
      await updateEmployeeByAdmin({
        actor: currentAdmin,
        targetUid: editingStaff.uid,
        patch: {
          designation: editDesignation,
          role: editRole,
          status: editStatus,
          hourlyRateBdt: Number(editRate) || 0,
          dailyTargetHours: Number(editTargetHrs) || 10,
          shiftStart: editShiftStart,
          shiftEnd: editShiftEnd,
          canManualCheckIn: editCanManual,
        },
        auditDetail: `Updated ${editingStaff.displayName}: role=${editRole}, status=${editStatus}, rate=${editRate} BDT/hr`,
      });
      onToast(lang === "bn" ? "কর্মচারীর তথ্য আপডেট হয়েছে।" : "Staff profile updated.");
      setEditingStaff(null);
    } finally {
      setBusyId(null);
    }
  };

  const handleForceToggleClock = async (emp: CloudEmployee) => {
    setBusyId(emp.uid);
    try {
      if (emp.isCheckedIn) {
        const activeSess = sessions.find((s) => s.uid === emp.uid && s.status === "ACTIVE");
        if (activeSess) {
          await clockOutCloud({
            employee: emp,
            activeSession: activeSess,
            isAdminOverride: true,
            actor: currentAdmin,
          });
        } else {
          await updateEmployeeByAdmin({
            actor: currentAdmin,
            targetUid: emp.uid,
            patch: {},
            auditDetail: `Reset stale clock state for ${emp.displayName}`,
          });
        }
        onToast(
          lang === "bn" ? `${emp.displayName}-কে Force Check Out করা হয়েছে।` : `Force checked out ${emp.displayName}.`
        );
      } else {
        await adminForceCheckIn(currentAdmin, emp);
        onToast(
          lang === "bn" ? `${emp.displayName}-কে Force Check In করা হয়েছে।` : `Force checked in ${emp.displayName}.`
        );
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleQuickApproveEmployee = async (emp: CloudEmployee) => {
    setBusyId(emp.uid);
    try {
      await updateEmployeeByAdmin({
        actor: currentAdmin,
        targetUid: emp.uid,
        patch: { status: "ACTIVE" },
        auditDetail: `Approved new staff ${emp.displayName}`,
      });
      onToast(lang === "bn" ? `${emp.displayName} অনুমোদিত হয়েছে।` : `${emp.displayName} approved.`);
    } finally {
      setBusyId(null);
    }
  };

  const handleCreateInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyId("create_invite");
    try {
      const inv = await createStaffInvite({
        actor: currentAdmin,
        shopId: cloudShop?.id ?? currentAdmin.shopId,
        designation: invDesignation,
        hourlyRateBdt: Number(invRate) || 120,
        dailyTargetHours: Number(invHours) || 10,
      });
      try {
        await navigator.clipboard.writeText(inv.code);
      } catch {
        // ignore clipboard failure
      }
      onToast(
        lang === "bn"
          ? `ইনভাইট কোড তৈরি ও কপি হয়েছে: ${inv.code}`
          : `Invite created & copied: ${inv.code}`
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleSendBroadcast = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!alertTitle.trim() || !alertBody.trim()) return;
    setBusyId("send_alert");
    try {
      await sendAlertBroadcast({
        shopId: cloudShop?.id ?? currentAdmin.shopId,
        targetUid: alertTargetUid,
        sender: currentAdmin,
        senderRole: "ADMIN",
        category: alertCategory,
        title: alertTitle.trim(),
        body: alertBody.trim(),
        requireAck: alertRequireAck,
      });
      setAlertTitle("");
      setAlertBody("");
      onToast(lang === "bn" ? "জরুরি অ্যালার্ট/বার্তা পাঠানো হয়েছে।" : "Alert broadcast dispatched.");
    } finally {
      setBusyId(null);
    }
  };

  const handleSaveShopPolicy = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyId("save_policy");
    try {
      await upsertCloudShop({
        id: cloudShop?.id ?? currentAdmin.shopId,
        name: polName.trim() || "SHOP TIME MASTER",
        address: polAddr.trim(),
        latitude: polLat.trim() ? Number(polLat) : undefined,
        longitude: polLng.trim() ? Number(polLng) : undefined,
        geofenceRadius: Number(polRadius) || 100,
        dailyTargetMinutes: Math.max(60, Math.round((Number(polDailyMin) || 10) * 60)),
        weeklyTargetMinutes: localGoalSettings.weeklyMinutes,
        monthlyTargetMinutes: localGoalSettings.monthlyMinutes,
        preferredStart: polStart,
        preferredEnd: polEnd,
        breakMinutes: localGoalSettings.breakMinutes,
        lockEmployeeManualEdit: polLockManual,
        requireApprovalForJoin: polRequireApproval,
        ownerUid: cloudShop?.ownerUid ?? currentAdmin.uid,
      });
      onToast(lang === "bn" ? "দোকানের কেন্দ্রীয় নীতিমালা সংরক্ষিত হয়েছে।" : "Cloud shop policy saved.");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold text-emerald-500">
            <Shield className="w-4 h-4" />
            <span>{lang === "bn" ? "মাস্টার অ্যাডমিন কমান্ড সেন্টার" : "Master Admin Command Center"}</span>
          </div>
          <h1 className="text-2xl font-bold tracking-tight mt-0.5">
            {cloudShop?.name ?? "SHOP TIME MASTER"}
          </h1>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">
            {currentAdmin.displayName} · {lang === "bn" ? "সর্বোচ্চ অ্যাডমিন ক্ষমতা সক্রিয়" : "Full Administrative Authority"}
          </p>
        </div>

        <button
          type="button"
          onClick={onSignOut}
          className="min-h-[42px] px-4 rounded-xl border border-zinc-300 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-xs font-semibold inline-flex items-center gap-2 whitespace-nowrap shrink-0 self-start sm:self-auto"
        >
          <LogOut className="w-3.5 h-3.5" />
          <span>{lang === "bn" ? "সাইন আউট" : "Sign Out"}</span>
        </button>
      </div>

      {/* 4 KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111714] p-4 space-y-1">
          <div className="text-xs text-zinc-500">{lang === "bn" ? "এখন দোকানে উপস্থিত" : "Active Staff Now"}</div>
          <div className="text-2xl font-bold font-mono-tabular text-emerald-500">
            {formatNumber(checkedInNow.length, nf)} / {formatNumber(activeEmployees.length, nf)}
          </div>
          <div className="text-[11px] text-zinc-500">
            {lang === "bn" ? "অনুমোদিত সক্রিয় কর্মী" : "Active team roster"}
          </div>
        </div>

        <div className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111714] p-4 space-y-1">
          <div className="text-xs text-zinc-500">{lang === "bn" ? "অপেক্ষমান অনুমোদন" : "Pending Approvals"}</div>
          <div className="text-2xl font-bold font-mono-tabular text-amber-500">
            {formatNumber(pendingStaff.length + pendingRequests.length, nf)}
          </div>
          <div className="text-[11px] text-zinc-500">
            {formatNumber(pendingStaff.length, nf)} {lang === "bn" ? "কর্মী" : "staff"} ·{" "}
            {formatNumber(pendingRequests.length, nf)} {lang === "bn" ? "আবেদন" : "requests"}
          </div>
        </div>

        <div className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111714] p-4 space-y-1">
          <div className="text-xs text-zinc-500">{lang === "bn" ? "জরুরি ও SOS অ্যালার্ট" : "Urgent & SOS Alerts"}</div>
          <div className="text-2xl font-bold font-mono-tabular text-rose-500">
            {formatNumber(sosAlerts.length, nf)}
          </div>
          <div className="text-[11px] text-zinc-500">
            {lang === "bn" ? "মোট সম্প্রচারিত অ্যালার্ট:" : "Total alerts:"} {formatNumber(alerts.length, nf)}
          </div>
        </div>

        <div className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111714] p-4 space-y-1">
          <div className="text-xs text-zinc-500">{lang === "bn" ? "আজকের আনুমানিক মজুরি" : "Today's Est. Payroll"}</div>
          <div className="text-2xl font-bold font-mono-tabular">
            {formatCurrencyBDT(todayTeamPayroll, nf, 0)}
          </div>
          <div className="text-[11px] text-zinc-500">
            {lang === "bn" ? "কর্মঘণ্টা ও ঘণ্টা রেট অনুযায়ী" : "Based on logged hours & rates"}
          </div>
        </div>
      </div>

      {/* Sub-Tabs */}
      <div className="flex items-center gap-1 p-1 rounded-xl bg-zinc-200/70 dark:bg-zinc-900 overflow-x-auto">
        {(
          [
            ["STAFF", lang === "bn" ? "কর্মী ও ক্ষমতা" : "Staff & Roles", Users],
            ["SESSIONS", lang === "bn" ? "উপস্থিতি" : "Attendance", ClipboardList],
            ["REQUESTS", lang === "bn" ? "আবেদনসমূহ" : "Requests", UserCheck],
            ["ALERTS", lang === "bn" ? "জরুরি অ্যালার্ট" : "Broadcasts & Alerts", Megaphone],
            ["POLICY", lang === "bn" ? "নীতিমালা" : "Shop Policy", Sliders],
            ["AUDIT", lang === "bn" ? "অডিট লগ" : "Audit Log", FileText],
          ] as const
        ).map(([key, label, Icon]) => (
          <button
            key={key}
            type="button"
            onClick={() => setSubTab(key)}
            className={`min-h-[42px] px-3.5 py-2 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
              subTab === key
                ? "bg-white dark:bg-[#111714] text-emerald-600 dark:text-emerald-400 shadow-sm font-semibold"
                : "text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200"
            }`}
          >
            <Icon className="w-3.5 h-3.5" />
            <span>{label}</span>
            {key === "REQUESTS" && pendingRequests.length > 0 && (
              <span className="ml-1 font-mono-tabular text-[11px] text-amber-500 font-bold">
                ({formatNumber(pendingRequests.length, nf)})
              </span>
            )}
          </button>
        ))}
      </div>

      {/* TAB 1: STAFF ROSTER & INVITES */}
      {subTab === "STAFF" && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          <div className="lg:col-span-2 rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111714] p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={staffSearch}
                  onChange={(e) => setStaffSearch(e.target.value)}
                  placeholder={lang === "bn" ? "নাম বা পদবি খুঁজুন..." : "Search staff by name or role..."}
                  className="w-full h-10 pl-9 pr-3 rounded-xl border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#090D0B] text-xs"
                />
              </div>
              <div className="flex items-center gap-1 p-1 rounded-lg bg-zinc-100 dark:bg-zinc-900 shrink-0">
                {(["ALL", "ACTIVE", "PENDING", "SUSPENDED"] as const).map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setStaffStatusFilter(st)}
                    className={`px-2.5 py-1.5 rounded-md text-[11px] font-medium whitespace-nowrap ${
                      staffStatusFilter === st
                        ? "bg-white dark:bg-[#111714] text-emerald-500 font-semibold"
                        : "text-zinc-500"
                    }`}
                  >
                    {st}
                  </button>
                ))}
              </div>
            </div>

            {filteredEmployees.length === 0 ? (
              <div className="py-10 text-center text-xs text-zinc-500">
                {lang === "bn"
                  ? "কোনো কর্মী পাওয়া যায়নি। ডান পাশ থেকে ইনভাইট কোড তৈরি করে কর্মীদের যোগ করুন।"
                  : "No matching team members yet. Create an invite code to onboard staff."}
              </div>
            ) : (
              <div className="divide-y divide-zinc-200 dark:divide-zinc-800">
                {filteredEmployees.map((emp) => (
                  <div key={emp.uid} className="py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="space-y-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-bold truncate">{emp.displayName}</span>
                        <span
                          className={`text-[11px] font-semibold ${
                            emp.role === "ADMIN"
                              ? "text-emerald-500"
                              : emp.role === "MANAGER"
                                ? "text-sky-400"
                                : "text-zinc-400"
                          }`}
                        >
                          {emp.role}
                        </span>
                        <span aria-hidden="true" className="text-zinc-500">·</span>
                        <span
                          className={`text-[11px] font-semibold ${
                            emp.status === "ACTIVE"
                              ? "text-emerald-500"
                              : emp.status === "PENDING"
                                ? "text-amber-500"
                                : "text-rose-500"
                          }`}
                        >
                          {emp.status}
                        </span>
                      </div>

                      <div className="text-xs text-zinc-500 flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono-tabular">
                        <span>{emp.designation || "Staff"}</span>
                        <span aria-hidden="true">·</span>
                        <span>{formatCurrencyBDT(emp.hourlyRateBdt || 0, nf, 0)}/hr</span>
                        <span aria-hidden="true">·</span>
                        <span>{formatNumber(emp.dailyTargetHours || 10, nf)}h target</span>
                        <span aria-hidden="true">·</span>
                        <span className={emp.isCheckedIn ? "text-emerald-500 font-semibold" : "text-zinc-500"}>
                          {emp.isCheckedIn
                            ? lang === "bn"
                              ? "দোকানে আছেন"
                              : "Inside Shop"
                            : lang === "bn"
                              ? "বাইরে"
                              : "Checked Out"}
                        </span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {emp.status === "PENDING" && (
                        <button
                          type="button"
                          disabled={busyId === emp.uid}
                          onClick={() => handleQuickApproveEmployee(emp)}
                          className="min-h-[38px] px-3 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold inline-flex items-center gap-1"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>{lang === "bn" ? "অনুমোদন" : "Approve"}</span>
                        </button>
                      )}

                      <button
                        type="button"
                        disabled={busyId === emp.uid}
                        onClick={() => handleForceToggleClock(emp)}
                        className={`min-h-[38px] px-3 rounded-lg border text-xs font-semibold inline-flex items-center gap-1 ${
                          emp.isCheckedIn
                            ? "border-amber-500/40 text-amber-500 hover:bg-amber-500/10"
                            : "border-emerald-500/40 text-emerald-500 hover:bg-emerald-500/10"
                        }`}
                      >
                        {emp.isCheckedIn ? <LogOut className="w-3.5 h-3.5" /> : <LogIn className="w-3.5 h-3.5" />}
                        <span>
                          {emp.isCheckedIn
                            ? lang === "bn"
                              ? "Force Out"
                              : "Force Out"
                            : lang === "bn"
                              ? "Force In"
                              : "Force In"}
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setAlertTargetUid(emp.uid);
                          setSubTab("ALERTS");
                        }}
                        className="min-h-[38px] px-2.5 rounded-lg border border-zinc-300 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-xs"
                        title={lang === "bn" ? "সরাসরি অ্যালার্ট পাঠান" : "Send Direct Alert"}
                      >
                        <Bell className="w-3.5 h-3.5" />
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setPayoutStaff(emp);
                          setPayoutAmount("500");
                          setPayoutNote(`Wage settlement payout for ${emp.displayName}`);
                        }}
                        className="min-h-[38px] px-3 rounded-lg border border-emerald-500/40 text-emerald-500 hover:bg-emerald-500/10 text-xs font-semibold inline-flex items-center gap-1"
                      >
                        <span>{lang === "bn" ? "বেতন পরিশোধ" : "Pay Wage ৳"}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => openEditModal(emp)}
                        className="min-h-[38px] px-3 rounded-lg border border-zinc-300 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-xs font-medium inline-flex items-center gap-1"
                      >
                        <UserCog className="w-3.5 h-3.5" />
                        <span>{lang === "bn" ? "নিয়ন্ত্রণ" : "Manage"}</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Right Column: Invite Generator */}
          <div className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111714] p-5 space-y-4 h-fit">
            <div className="flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-emerald-500" />
              <h2 className="text-sm font-semibold">
                {lang === "bn" ? "স্টাফ ইনভাইট কোড তৈরি করুন" : "Create Staff Invite Code"}
              </h2>
            </div>
            <p className="text-xs text-zinc-500">
              {lang === "bn"
                ? "এই কোড দিয়ে কর্মী সাইন ইন করলে নির্ধারিত রেট ও কর্মঘণ্টাসহ সাথে সাথে সক্রিয় হবে।"
                : "Staff joining with an open invite code auto-activate with your preset wage rate and target."}
            </p>

            <form onSubmit={handleCreateInvite} className="space-y-3">
              <div>
                <label className="block text-xs text-zinc-500 mb-1">
                  {lang === "bn" ? "পদবি" : "Designation"}
                </label>
                <input
                  type="text"
                  value={invDesignation}
                  onChange={(e) => setInvDesignation(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#090D0B] text-xs"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-xs text-zinc-500 mb-1">
                    {lang === "bn" ? "ঘণ্টা রেট (৳)" : "Rate (৳/hr)"}
                  </label>
                  <input
                    type="number"
                    min="0"
                    value={invRate}
                    onChange={(e) => setInvRate(e.target.value)}
                    className="w-full h-10 px-3 rounded-xl border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#090D0B] text-xs font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="block text-xs text-zinc-500 mb-1">
                    {lang === "bn" ? "দৈনিক লক্ষ্য (ঘণ্টা)" : "Daily Hrs"}
                  </label>
                  <input
                    type="number"
                    min="1"
                    max="24"
                    value={invHours}
                    onChange={(e) => setInvHours(e.target.value)}
                    className="w-full h-10 px-3 rounded-xl border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#090D0B] text-xs font-mono-tabular"
                  />
                </div>
              </div>
              <button
                type="submit"
                disabled={busyId === "create_invite"}
                className="w-full min-h-[44px] rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5"
              >
                <Plus className="w-4 h-4" />
                <span>{lang === "bn" ? "ইনভাইট কোড তৈরি ও কপি" : "Generate & Copy Invite"}</span>
              </button>
            </form>

            {invites.length > 0 && (
              <div className="pt-3 border-t border-zinc-200 dark:border-zinc-800 space-y-2 max-h-64 overflow-y-auto">
                <div className="text-xs font-semibold text-zinc-500">
                  {lang === "bn" ? "সক্রিয় কোডসমূহ" : "Active & Recent Codes"}
                </div>
                {invites.map((inv) => (
                  <div
                    key={inv.code}
                    className="flex items-center justify-between gap-2 py-2 border-b border-zinc-100 dark:border-zinc-800/80 last:border-b-0 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-mono-tabular font-bold truncate">{inv.code}</div>
                      <div className="text-[11px] text-zinc-500">
                        {inv.designation} · {formatCurrencyBDT(inv.hourlyRateBdt, nf, 0)}/hr · {inv.status}
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard?.writeText(inv.code).catch(() => {});
                          onToast(lang === "bn" ? "কোড কপি হয়েছে।" : "Copied code.");
                        }}
                        className="p-2 rounded-lg hover:bg-zinc-100 dark:hover:bg-zinc-800"
                        title="Copy"
                      >
                        <Copy className="w-3.5 h-3.5" />
                      </button>
                      {inv.status === "OPEN" && (
                        <button
                          type="button"
                          onClick={() => revokeStaffInvite(currentAdmin, inv.code)}
                          className="p-2 rounded-lg text-rose-500 hover:bg-rose-500/10"
                          title="Revoke"
                        >
                          <XCircle className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: ATTENDANCE MONITOR */}
      {subTab === "SESSIONS" && (
        <div className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111714] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-sm font-semibold">
              {lang === "bn" ? "টিম উপস্থিতি ও সেশন নিয়ন্ত্রণ" : "Team Attendance & Admin Overrides"}
            </h2>
            <select
              value={sessionFilterUid}
              onChange={(e) => setSessionFilterUid(e.target.value)}
              className="h-10 px-3 rounded-xl border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#090D0B] text-xs"
            >
              <option value="ALL">{lang === "bn" ? "সকল কর্মী" : "All Employees"}</option>
              {employees.map((e) => (
                <option key={e.uid} value={e.uid}>
                  {e.displayName}
                </option>
              ))}
            </select>
          </div>

          {filteredSessions.length === 0 ? (
            <p className="py-10 text-center text-xs text-zinc-500">
              {lang === "bn" ? "এখনো কোনো ক্লাউড সেশন রেকর্ড হয়নি।" : "No cloud attendance sessions yet."}
            </p>
          ) : (
            <div className="divide-y divide-zinc-200 dark:divide-zinc-800">
              {filteredSessions.map((s) => {
                const durMin = Math.round(((s.checkOutMs ?? nowMs) - s.checkInMs) / 60000);
                return (
                  <div key={s.id} className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2 text-xs">
                        <span className="font-bold text-sm">{s.employeeName}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono-tabular text-zinc-500">{s.source}</span>
                        <span aria-hidden="true">·</span>
                        <span
                          className={`font-semibold ${
                            s.status === "ACTIVE" || s.status === "APPROVED"
                              ? "text-emerald-500"
                              : s.status === "REJECTED"
                                ? "text-rose-500"
                                : "text-zinc-400"
                          }`}
                        >
                          {s.status}
                        </span>
                      </div>
                      <div className="text-xs font-mono-tabular text-zinc-500">
                        {formatTimeDhaka(s.checkInMs, lang, nf)} →{" "}
                        {s.checkOutMs ? formatTimeDhaka(s.checkOutMs, lang, nf) : lang === "bn" ? "চলমান" : "LIVE"} ·{" "}
                        {formatDurationCompact(Math.max(0, durMin), lang, nf)}
                        {s.notes ? ` · ${s.notes}` : ""}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {s.status === "ACTIVE" && (
                        <button
                          type="button"
                          onClick={async () => {
                            const emp = employees.find((e) => e.uid === s.uid);
                            if (emp) {
                              await clockOutCloud({
                                employee: emp,
                                activeSession: s,
                                isAdminOverride: true,
                                actor: currentAdmin,
                              });
                              onToast(lang === "bn" ? "সেশন বন্ধ করা হয়েছে।" : "Session closed by Admin.");
                            }
                          }}
                          className="min-h-[36px] px-3 rounded-lg border border-amber-500/40 text-amber-500 text-xs font-semibold"
                        >
                          Force Out
                        </button>
                      )}
                      {s.status !== "APPROVED" && s.status !== "ACTIVE" && (
                        <button
                          type="button"
                          onClick={() => adminReviewSession({ actor: currentAdmin, session: s, status: "APPROVED" })}
                          className="min-h-[36px] px-3 rounded-lg border border-emerald-500/40 text-emerald-500 text-xs font-semibold"
                        >
                          {lang === "bn" ? "অনুমোদন" : "Approve"}
                        </button>
                      )}
                      {s.status !== "REJECTED" && s.status !== "ACTIVE" && (
                        <button
                          type="button"
                          onClick={() => adminReviewSession({ actor: currentAdmin, session: s, status: "REJECTED" })}
                          className="min-h-[36px] px-3 rounded-lg border border-rose-500/40 text-rose-500 text-xs font-semibold"
                        >
                          {lang === "bn" ? "বাতিল" : "Reject"}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => adminDeleteSession(currentAdmin, s)}
                        className="p-2 rounded-lg text-zinc-500 hover:text-rose-500 hover:bg-rose-500/10"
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

      {/* TAB 3: STAFF REQUESTS */}
      {subTab === "REQUESTS" && (
        <div className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111714] p-5 space-y-4">
          <h2 className="text-sm font-semibold">
            {lang === "bn" ? "কর্মীদের ছুটি, বাইরে কাজ ও সময় সংশোধনের আবেদন" : "Employee Leave, Errand & Correction Requests"}
          </h2>

          {requests.length === 0 ? (
            <p className="py-10 text-center text-xs text-zinc-500">
              {lang === "bn" ? "কোনো আবেদন নেই।" : "No employee requests yet."}
            </p>
          ) : (
            <div className="divide-y divide-zinc-200 dark:divide-zinc-800">
              {requests.map((req) => (
                <div key={req.id} className="py-4 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-sm font-bold">
                      {req.employeeName}{" "}
                      <span className="text-xs font-normal text-zinc-500">
                        · {req.type} · {req.title}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span
                        className={`text-xs font-semibold ${
                          req.status === "APPROVED"
                            ? "text-emerald-500"
                            : req.status === "REJECTED"
                              ? "text-rose-500"
                              : "text-amber-500"
                        }`}
                      >
                        {req.status}
                      </span>
                      <button
                        type="button"
                        onClick={() => deleteStaffRequest(currentAdmin, req.id)}
                        className="p-1.5 rounded-lg text-zinc-500 hover:text-rose-500 hover:bg-rose-500/10"
                        title="Delete Request"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                  <p className="text-xs text-zinc-600 dark:text-zinc-400">{req.reason}</p>
                  {req.status === "PENDING" ? (
                    <div className="flex flex-col sm:flex-row gap-2 pt-1">
                      <input
                        type="text"
                        value={replyByReqId[req.id] ?? ""}
                        onChange={(e) => setReplyByReqId((prev) => ({ ...prev, [req.id]: e.target.value }))}
                        placeholder={lang === "bn" ? "অ্যাডমিনের মন্তব্য লিখুন (ঐচ্ছিক)" : "Optional Admin reply..."}
                        className="flex-1 h-10 px-3 rounded-xl border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#090D0B] text-xs"
                      />
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={async () => {
                            await reviewStaffRequest({
                              actor: currentAdmin,
                              request: req,
                              status: "APPROVED",
                              adminReply: replyByReqId[req.id],
                            });
                            onToast(lang === "bn" ? "আবেদন অনুমোদিত ও কর্মীকে জানানো হয়েছে।" : "Request approved.");
                          }}
                          className="min-h-[40px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold"
                        >
                          {lang === "bn" ? "অনুমোদন" : "Approve"}
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            await reviewStaffRequest({
                              actor: currentAdmin,
                              request: req,
                              status: "REJECTED",
                              adminReply: replyByReqId[req.id],
                            });
                            onToast(lang === "bn" ? "আবেদন প্রত্যাখ্যাত হয়েছে।" : "Request rejected.");
                          }}
                          className="min-h-[40px] px-4 rounded-xl border border-rose-500/40 text-rose-500 text-xs font-semibold"
                        >
                          {lang === "bn" ? "প্রত্যাখ্যান" : "Reject"}
                        </button>
                      </div>
                    </div>
                  ) : (
                    req.adminReply && (
                      <div className="text-xs text-zinc-500">
                        {lang === "bn" ? "অ্যাডমিন উত্তর:" : "Admin Reply:"} {req.adminReply}
                      </div>
                    )
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 4: BROADCAST & EMERGENCY ALERT STUDIO */}
      {subTab === "ALERTS" && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <form
            onSubmit={handleSendBroadcast}
            className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111714] p-6 space-y-4 h-fit"
          >
            <div className="flex items-center gap-2">
              <Megaphone className="w-4 h-4 text-emerald-500" />
              <h2 className="text-sm font-semibold">
                {lang === "bn" ? "জরুরি অ্যালার্ট ও টিম নোটিশ পাঠান" : "Send Urgent Alert or Broadcast"}
              </h2>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-zinc-500 mb-1">
                  {lang === "bn" ? "প্রাপক" : "Recipient"}
                </label>
                <select
                  value={alertTargetUid}
                  onChange={(e) => setAlertTargetUid(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#090D0B] text-xs"
                >
                  <option value="ALL">{lang === "bn" ? "সকল কর্মী (ALL)" : "All Staff (Broadcast)"}</option>
                  {employees
                    .filter((e) => e.uid !== currentAdmin.uid)
                    .map((e) => (
                      <option key={e.uid} value={e.uid}>
                        {e.displayName}
                      </option>
                    ))}
                </select>
              </div>
              <div>
                <label className="block text-xs text-zinc-500 mb-1">
                  {lang === "bn" ? "অ্যালার্টের ধরন" : "Severity / Category"}
                </label>
                <select
                  value={alertCategory}
                  onChange={(e) => setAlertCategory(e.target.value as AlertCategory)}
                  className="w-full h-10 px-3 rounded-xl border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#090D0B] text-xs"
                >
                  <option value="URGENT">{lang === "bn" ? "জরুরি (URGENT · উচ্চ শব্দ)" : "URGENT (High Priority)"}</option>
                  <option value="SHIFT">{lang === "bn" ? "শিফট নির্দেশনা" : "Shift Update"}</option>
                  <option value="ATTENDANCE">{lang === "bn" ? "উপস্থিতি সতর্কতা" : "Attendance Alert"}</option>
                  <option value="TARGET">{lang === "bn" ? "বিক্রয়/কাজের লক্ষ্য" : "Target Update"}</option>
                  <option value="ANNOUNCEMENT">{lang === "bn" ? "সাধারণ ঘোষণা" : "Announcement"}</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs text-zinc-500 mb-1">{lang === "bn" ? "শিরোনাম" : "Alert Title"}</label>
              <input
                type="text"
                required
                value={alertTitle}
                onChange={(e) => setAlertTitle(e.target.value)}
                placeholder={lang === "bn" ? "যেমন: জরুরি মিটিং / দোকান খোলা" : "e.g. Urgent Stock Delivery / Shift Change"}
                className="w-full h-10 px-3 rounded-xl border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#090D0B] text-xs"
              />
            </div>

            <div>
              <label className="block text-xs text-zinc-500 mb-1">{lang === "bn" ? "বিস্তারিত বার্তা" : "Message"}</label>
              <textarea
                rows={3}
                required
                value={alertBody}
                onChange={(e) => setAlertBody(e.target.value)}
                placeholder={lang === "bn" ? "সবাইকে দ্রুত ব্যবস্থা নেওয়ার নির্দেশ দিন..." : "Write instructions for staff..."}
                className="w-full p-3 rounded-xl border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#090D0B] text-xs"
              />
            </div>

            <label className="flex items-center justify-between p-3 rounded-xl border border-zinc-200 dark:border-zinc-800 cursor-pointer">
              <span className="text-xs font-medium">
                {lang === "bn" ? "কর্মীদের থেকে নিশ্চিতকরণ (Acknowledge) নিন" : "Require Staff Acknowledgement Receipt"}
              </span>
              <input
                type="checkbox"
                checked={alertRequireAck}
                onChange={(e) => setAlertRequireAck(e.target.checked)}
                className="w-4 h-4 accent-emerald-500"
              />
            </label>

            <button
              type="submit"
              disabled={busyId === "send_alert"}
              className="w-full min-h-[46px] rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold inline-flex items-center justify-center gap-2"
            >
              <Send className="w-4 h-4" />
              <span>{lang === "bn" ? "রিয়েল-টাইম অ্যালার্ট পাঠান" : "Dispatch Real-Time Alert"}</span>
            </button>
          </form>

          {/* Alert Feed + SOS + Acknowledgements */}
          <div className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111714] p-6 space-y-4">
            <h2 className="text-sm font-semibold">
              {lang === "bn" ? "সম্প্রচারিত অ্যালার্ট ও স্টাফ SOS" : "Alert Feed & Staff SOS"}
            </h2>
            {alerts.length === 0 ? (
              <p className="py-10 text-center text-xs text-zinc-500">
                {lang === "bn" ? "এখনো কোনো অ্যালার্ট পাঠানো হয়নি।" : "No broadcasts or SOS alerts yet."}
              </p>
            ) : (
              <div className="divide-y divide-zinc-200 dark:divide-zinc-800 max-h-[540px] overflow-y-auto pr-1">
                {alerts.map((al) => (
                  <div key={al.id} className="py-3.5 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`text-xs font-bold ${
                          al.category === "SOS" || al.category === "URGENT"
                            ? "text-rose-500"
                            : "text-emerald-500"
                        }`}
                      >
                        [{al.category}] {al.title}
                      </span>
                      <span className="text-[11px] font-mono-tabular text-zinc-500 shrink-0">
                        {formatTimeDhaka(tsToMs(al.createdAt) || nowMs, lang, nf)}
                      </span>
                    </div>
                    <p className="text-xs text-zinc-600 dark:text-zinc-400">{al.body}</p>
                    <div className="flex items-center justify-between gap-2 pt-1 text-[11px] text-zinc-500">
                      <span>
                        {al.senderName} ({al.senderRole}) → {al.targetUid}
                      </span>
                      <div className="flex items-center gap-2">
                        {al.requireAck && (
                          <button
                            type="button"
                            onClick={async () => {
                              const rows = await listAlertAcknowledgements(al.id);
                              setAckViewer({ alertId: al.id, rows });
                            }}
                            className="text-emerald-500 hover:underline font-medium"
                          >
                            {lang === "bn" ? "স্বীকৃতি দেখুন" : "View Acks"}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => deleteAlertBroadcast(currentAdmin, al.id)}
                          className="text-rose-500 hover:underline"
                        >
                          {lang === "bn" ? "মুছুন" : "Delete"}
                        </button>
                      </div>
                    </div>
                    {ackViewer?.alertId === al.id && (
                      <div className="mt-2 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#090D0B] p-2.5 text-[11px] space-y-1">
                        {ackViewer.rows.length === 0 ? (
                          <span className="text-zinc-500">
                            {lang === "bn" ? "কেউ এখনো নিশ্চিত করেনি।" : "No acknowledgements yet."}
                          </span>
                        ) : (
                          ackViewer.rows.map((r) => (
                            <div key={r.uid} className="flex justify-between">
                              <span className="font-semibold text-emerald-500">{r.displayName}</span>
                              <span className="font-mono-tabular text-zinc-500">
                                {formatTimeDhaka(tsToMs(r.acknowledgedAt) || nowMs, lang, nf)}
                              </span>
                            </div>
                          ))
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 5: GLOBAL SHOP POLICY */}
      {subTab === "POLICY" && (
        <form
          onSubmit={handleSaveShopPolicy}
          className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111714] p-6 space-y-4 max-w-2xl"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold flex items-center gap-2">
              <Lock className="w-4 h-4 text-emerald-500" />
              <span>{lang === "bn" ? "কেন্দ্রীয় দোকান নীতিমালা ও জিওফেন্স লক" : "Central Shop Policy & Geofence Controls"}</span>
            </h2>
            {localShop && (
              <button
                type="button"
                onClick={() => {
                  setPolName(localShop.name);
                  setPolAddr(localShop.address);
                  if (localShop.latitude) setPolLat(String(localShop.latitude));
                  if (localShop.longitude) setPolLng(String(localShop.longitude));
                  setPolRadius(String(localShop.geofenceRadius));
                  setPolDailyMin(String(Math.round(localGoalSettings.dailyMinutes / 60)));
                  setPolStart(localGoalSettings.preferredStart);
                  setPolEnd(localGoalSettings.preferredEnd);
                }}
                className="text-xs text-emerald-500 hover:underline font-medium"
              >
                {lang === "bn" ? "লোকাল শপ থেকে কপি করুন" : "Copy From Local Shop"}
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-zinc-500 mb-1">{lang === "bn" ? "দোকানের নাম" : "Shop Name"}</label>
              <input
                type="text"
                value={polName}
                onChange={(e) => setPolName(e.target.value)}
                className="w-full h-10 px-3 rounded-xl border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#090D0B] text-xs"
              />
            </div>
            <div>
              <label className="block text-xs text-zinc-500 mb-1">{lang === "bn" ? "ঠিকানা" : "Address"}</label>
              <input
                type="text"
                value={polAddr}
                onChange={(e) => setPolAddr(e.target.value)}
                className="w-full h-10 px-3 rounded-xl border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#090D0B] text-xs"
              />
            </div>
            <div>
              <label className="block text-xs text-zinc-500 mb-1">Latitude</label>
              <input
                type="text"
                value={polLat}
                onChange={(e) => setPolLat(e.target.value)}
                className="w-full h-10 px-3 rounded-xl border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#090D0B] text-xs font-mono-tabular"
              />
            </div>
            <div>
              <label className="block text-xs text-zinc-500 mb-1">Longitude</label>
              <input
                type="text"
                value={polLng}
                onChange={(e) => setPolLng(e.target.value)}
                className="w-full h-10 px-3 rounded-xl border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#090D0B] text-xs font-mono-tabular"
              />
            </div>
            <div>
              <label className="block text-xs text-zinc-500 mb-1">{lang === "bn" ? "ব্যাসার্ধ (মিটার)" : "Radius (m)"}</label>
              <input
                type="number"
                min="5"
                max="2000"
                value={polRadius}
                onChange={(e) => setPolRadius(e.target.value)}
                className="w-full h-10 px-3 rounded-xl border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#090D0B] text-xs font-mono-tabular"
              />
            </div>
            <div>
              <label className="block text-xs text-zinc-500 mb-1">{lang === "bn" ? "দৈনিক লক্ষ্য (ঘণ্টা)" : "Daily Target (hrs)"}</label>
              <input
                type="number"
                min="1"
                max="24"
                value={polDailyMin}
                onChange={(e) => setPolDailyMin(e.target.value)}
                className="w-full h-10 px-3 rounded-xl border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#090D0B] text-xs font-mono-tabular"
              />
            </div>
            <div>
              <label className="block text-xs text-zinc-500 mb-1">{lang === "bn" ? "শুরুর সময়" : "Shift Start"}</label>
              <input
                type="time"
                value={polStart}
                onChange={(e) => setPolStart(e.target.value)}
                className="w-full h-10 px-3 rounded-xl border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#090D0B] text-xs font-mono-tabular"
              />
            </div>
            <div>
              <label className="block text-xs text-zinc-500 mb-1">{lang === "bn" ? "বন্ধের সময়" : "Shift End"}</label>
              <input
                type="time"
                value={polEnd}
                onChange={(e) => setPolEnd(e.target.value)}
                className="w-full h-10 px-3 rounded-xl border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#090D0B] text-xs font-mono-tabular"
              />
            </div>
          </div>

          <div className="space-y-2 pt-1">
            <label className="flex items-center justify-between p-3 rounded-xl border border-zinc-200 dark:border-zinc-800 cursor-pointer">
              <span className="text-xs font-medium">
                {lang === "bn"
                  ? "কর্মীদের ম্যানুয়াল Check In লক করুন (শুধু GPS বা অ্যাডমিন)"
                  : "Lock Employee Manual Check-In (GPS or Admin Override Only)"}
              </span>
              <input
                type="checkbox"
                checked={polLockManual}
                onChange={(e) => setPolLockManual(e.target.checked)}
                className="w-4 h-4 accent-emerald-500"
              />
            </label>
            <label className="flex items-center justify-between p-3 rounded-xl border border-zinc-200 dark:border-zinc-800 cursor-pointer">
              <span className="text-xs font-medium">
                {lang === "bn"
                  ? "নতুন কর্মী যোগ হলে অ্যাডমিন অনুমোদন বাধ্যতামূলক"
                  : "Require Admin Approval for New Staff"}
              </span>
              <input
                type="checkbox"
                checked={polRequireApproval}
                onChange={(e) => setPolRequireApproval(e.target.checked)}
                className="w-4 h-4 accent-emerald-500"
              />
            </label>
          </div>

          <button
            type="submit"
            disabled={busyId === "save_policy"}
            className="min-h-[46px] px-6 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold"
          >
            {lang === "bn" ? "কেন্দ্রীয় নীতিমালা সংরক্ষণ করুন" : "Save Cloud Policy"}
          </button>
        </form>
      )}

      {/* TAB 6: AUDIT LOG */}
      {subTab === "AUDIT" && (
        <div className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111714] p-5 space-y-3">
          <h2 className="text-sm font-semibold">
            {lang === "bn" ? "অ্যাডমিন অডিট ট্রেইল (অপরিবর্তনীয়)" : "Immutable Admin Audit Trail"}
          </h2>
          {auditLogs.length === 0 ? (
            <p className="py-10 text-center text-xs text-zinc-500">
              {lang === "bn" ? "কোনো অডিট রেকর্ড নেই।" : "No audit logs recorded yet."}
            </p>
          ) : (
            <div className="divide-y divide-zinc-200 dark:divide-zinc-800 max-h-[540px] overflow-y-auto">
              {auditLogs.map((log) => (
                <div key={log.id} className="py-3 flex items-start justify-between gap-3 text-xs">
                  <div className="space-y-0.5">
                    <div className="font-semibold text-zinc-800 dark:text-zinc-200">
                      {log.action} · <span className="text-emerald-500">{log.actorName}</span>
                    </div>
                    <div className="text-zinc-500">{log.detail}</div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="font-mono-tabular text-[11px] text-zinc-500">
                      {formatTimeDhaka(tsToMs(log.createdAt) || nowMs, lang, nf)}
                    </span>
                    <button
                      type="button"
                      onClick={() => deleteAuditLog(currentAdmin, log.id)}
                      className="p-1.5 rounded-lg text-zinc-500 hover:text-rose-500 hover:bg-rose-500/10"
                      title="Delete Log"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Wage Payout Modal */}
      {payoutStaff && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111714] p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold">
                {lang === "bn" ? `বেতন পরিশোধ — ${payoutStaff.displayName}` : `Wage Payout — ${payoutStaff.displayName}`}
              </h3>
              <button
                type="button"
                onClick={() => setPayoutStaff(null)}
                className="p-2 rounded-lg hover:bg-zinc-100 dark:hover:bg-zinc-800"
              >
                <XCircle className="w-5 h-5 text-zinc-400" />
              </button>
            </div>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                const amt = Number(payoutAmount) || 0;
                if (amt <= 0) return;
                setBusyId(payoutStaff.uid);
                try {
                  await payOutEmployeeWage({
                    actor: currentAdmin,
                    targetUid: payoutStaff.uid,
                    targetName: payoutStaff.displayName,
                    amountBdt: amt,
                    note: payoutNote,
                  });
                  onToast(
                    lang === "bn"
                      ? `৳${amt} বেতন সফলভাবে পরিশোধ করা হয়েছে!`
                      : `Paid out ৳${amt} wage successfully!`
                  );
                  setPayoutStaff(null);
                } finally {
                  setBusyId(null);
                }
              }}
              className="space-y-4"
            >
              <div>
                <label className="block text-xs text-zinc-500 mb-1">
                  {lang === "bn" ? "টাকার পরিমাণ (৳)" : "Payout Amount (৳)"}
                </label>
                <input
                  type="number"
                  min="1"
                  required
                  value={payoutAmount}
                  onChange={(e) => setPayoutAmount(e.target.value)}
                  className="w-full h-11 px-3 rounded-xl border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#090D0B] text-sm font-mono-tabular font-bold"
                />
              </div>
              <div>
                <label className="block text-xs text-zinc-500 mb-1">
                  {lang === "bn" ? "নোট / বিবরণ" : "Note / Description"}
                </label>
                <input
                  type="text"
                  value={payoutNote}
                  onChange={(e) => setPayoutNote(e.target.value)}
                  className="w-full h-11 px-3 rounded-xl border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#090D0B] text-xs"
                />
              </div>
              <div className="flex gap-2 pt-2">
                <button
                  type="submit"
                  disabled={busyId === payoutStaff.uid}
                  className="flex-1 min-h-[46px] rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold"
                >
                  {lang === "bn" ? "নিশ্চিত করুন ও পেমেন্ট দিন" : "Confirm Payout"}
                </button>
                <button
                  type="button"
                  onClick={() => setPayoutStaff(null)}
                  className="min-h-[46px] px-4 rounded-xl border border-zinc-300 dark:border-zinc-700 text-xs font-medium"
                >
                  {lang === "bn" ? "বাতিল" : "Cancel"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Staff Edit Modal */}
      {editingStaff && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-sm p-4">
          <form
            onSubmit={handleSaveStaffEdit}
            className="w-full max-w-md rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111714] p-6 space-y-4 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold">{editingStaff.displayName}</h3>
              <button
                type="button"
                onClick={() => {
                  setEditingStaff(null);
                  setConfirmDeleteUid(null);
                }}
                className="text-xs text-zinc-500 hover:text-zinc-300"
              >
                {lang === "bn" ? "বন্ধ" : "Close"}
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-zinc-500 mb-1">{lang === "bn" ? "ভূমিকা (Role)" : "Role"}</label>
                <select
                  value={editRole}
                  onChange={(e) => setEditRole(e.target.value as TeamRole)}
                  className="w-full h-10 px-3 rounded-xl border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#090D0B] text-xs"
                >
                  <option value="EMPLOYEE">EMPLOYEE</option>
                  <option value="MANAGER">MANAGER</option>
                  <option value="ADMIN">ADMIN</option>
                </select>
              </div>
              <div>
                <label className="block text-xs text-zinc-500 mb-1">{lang === "bn" ? "অবস্থা" : "Status"}</label>
                <select
                  value={editStatus}
                  onChange={(e) => setEditStatus(e.target.value as EmployeeStatus)}
                  className="w-full h-10 px-3 rounded-xl border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#090D0B] text-xs"
                >
                  <option value="ACTIVE">ACTIVE</option>
                  <option value="PENDING">PENDING</option>
                  <option value="SUSPENDED">SUSPENDED</option>
                </select>
              </div>
              <div>
                <label className="block text-xs text-zinc-500 mb-1">{lang === "bn" ? "পদবি" : "Designation"}</label>
                <input
                  type="text"
                  value={editDesignation}
                  onChange={(e) => setEditDesignation(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#090D0B] text-xs"
                />
              </div>
              <div>
                <label className="block text-xs text-zinc-500 mb-1">{lang === "bn" ? "ঘণ্টা রেট (৳)" : "Rate (৳/hr)"}</label>
                <input
                  type="number"
                  min="0"
                  value={editRate}
                  onChange={(e) => setEditRate(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#090D0B] text-xs font-mono-tabular"
                />
              </div>
              <div>
                <label className="block text-xs text-zinc-500 mb-1">{lang === "bn" ? "দৈনিক লক্ষ্য (ঘণ্টা)" : "Daily Hrs"}</label>
                <input
                  type="number"
                  min="1"
                  max="24"
                  value={editTargetHrs}
                  onChange={(e) => setEditTargetHrs(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#090D0B] text-xs font-mono-tabular"
                />
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                <div>
                  <label className="block text-[11px] text-zinc-500 mb-1">Start</label>
                  <input
                    type="time"
                    value={editShiftStart}
                    onChange={(e) => setEditShiftStart(e.target.value)}
                    className="w-full h-10 px-2 rounded-xl border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#090D0B] text-xs font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-zinc-500 mb-1">End</label>
                  <input
                    type="time"
                    value={editShiftEnd}
                    onChange={(e) => setEditShiftEnd(e.target.value)}
                    className="w-full h-10 px-2 rounded-xl border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#090D0B] text-xs font-mono-tabular"
                  />
                </div>
              </div>
            </div>

            <label className="flex items-center justify-between p-3 rounded-xl border border-zinc-200 dark:border-zinc-800 cursor-pointer">
              <span className="text-xs font-medium">
                {lang === "bn" ? "ম্যানুয়াল Check In অনুমতি" : "Allow Manual Check-In"}
              </span>
              <input
                type="checkbox"
                checked={editCanManual}
                onChange={(e) => setEditCanManual(e.target.checked)}
                className="w-4 h-4 accent-emerald-500"
              />
            </label>

            <div className="flex items-center justify-between gap-3 pt-2">
              {editingStaff.uid !== currentAdmin.uid && (
                confirmDeleteUid === editingStaff.uid ? (
                  <button
                    type="button"
                    onClick={async () => {
                      await deleteEmployeeByAdmin(currentAdmin, editingStaff.uid, editingStaff.displayName);
                      setEditingStaff(null);
                      setConfirmDeleteUid(null);
                      onToast(lang === "bn" ? "কর্মী অপসারণ হয়েছে।" : "Staff removed.");
                    }}
                    className="min-h-[42px] px-3 rounded-xl bg-rose-600 text-white text-xs font-semibold"
                  >
                    {lang === "bn" ? "নিশ্চিত মুছুন" : "Confirm Delete"}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteUid(editingStaff.uid)}
                    className="min-h-[42px] px-3 rounded-xl border border-rose-500/40 text-rose-500 text-xs font-semibold inline-flex items-center gap-1"
                  >
                    <AlertTriangle className="w-3.5 h-3.5" />
                    <span>{lang === "bn" ? "অপসারণ" : "Remove"}</span>
                  </button>
                )
              )}

              <button
                type="submit"
                disabled={busyId === editingStaff.uid}
                className="flex-1 min-h-[44px] rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold"
              >
                {lang === "bn" ? "পরিবর্তন সংরক্ষণ করুন" : "Save Changes"}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
