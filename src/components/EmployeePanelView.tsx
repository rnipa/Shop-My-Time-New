import React, { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Bell,
  CheckCircle2,
  Clock,
  Lock,
  LogIn,
  LogOut,
  Send,
  ShieldAlert,
  UserCheck,
} from "lucide-react";
import {
  CloudAlertBroadcast,
  CloudAttendanceSession,
  CloudEmployee,
  CloudShop,
  CloudStaffRequest,
  StaffRequestType,
  acknowledgeAlertBroadcast,
  cancelStaffRequestCloud,
  clockInCloud,
  clockOutCloud,
  hasUserAcknowledgedAlert,
  sendAlertBroadcast,
  submitStaffRequest,
  tsToMs,
} from "../firebase/teamService";
import { AppPreferences } from "../types/domain";
import {
  formatCurrencyBDT,
  formatDurationCompact,
  formatNumber,
  formatTimeDhaka,
  getDhakaDateParts,
} from "../utils/dhakaTime";

interface EmployeePanelViewProps {
  employee: CloudEmployee;
  cloudShop: CloudShop | null;
  sessions: CloudAttendanceSession[];
  requests: CloudStaffRequest[];
  alerts: CloudAlertBroadcast[];
  prefs: AppPreferences;
  nowMs: number;
  onToast: (msg: string) => void;
  onSignOut: () => Promise<void>;
}

export const EmployeePanelView: React.FC<EmployeePanelViewProps> = ({
  employee,
  cloudShop,
  sessions,
  requests,
  alerts,
  prefs,
  nowMs,
  onToast,
  onSignOut,
}) => {
  const lang = prefs.language;
  const nf = prefs.numberFormat;

  const [reqType, setReqType] = useState<StaffRequestType>("OUTSIDE_WORK");
  const [reqTitle, setReqTitle] = useState("");
  const [reqReason, setReqReason] = useState("");
  const [reqMinutes, setReqMinutes] = useState("60");
  const [sosMsg, setSosMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const [ackedIds, setAckedIds] = useState<Record<string, boolean>>({});

  // Load ack state for requireAck alerts
  useEffect(() => {
    let active = true;
    const ackNeeded = alerts.filter((a) => a.requireAck && a.senderUid !== employee.uid);
    Promise.all(
      ackNeeded.map(async (a) => {
        const done = await hasUserAcknowledgedAlert(a.id, employee.uid);
        return [a.id, done] as const;
      })
    )
      .then((pairs) => {
        if (!active) return;
        const map: Record<string, boolean> = {};
        pairs.forEach(([id, val]) => {
          map[id] = val;
        });
        setAckedIds(map);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [alerts, employee.uid]);

  const activeSession = useMemo(
    () => sessions.find((s) => s.status === "ACTIVE") ?? null,
    [sessions]
  );

  const todayStr = getDhakaDateParts(nowMs).dateStr;
  const { todayMinutes, todayEarnings } = useMemo(() => {
    let mins = 0;
    for (const s of sessions) {
      if (getDhakaDateParts(s.checkInMs).dateStr !== todayStr) continue;
      if (s.status === "REJECTED") continue;
      const endMs = s.checkOutMs ?? (s.status === "ACTIVE" ? nowMs : s.checkInMs);
      mins += Math.max(0, endMs - s.checkInMs) / 60000;
    }
    return {
      todayMinutes: Math.round(mins),
      todayEarnings: (mins / 60) * (employee.hourlyRateBdt || 0),
    };
  }, [sessions, todayStr, nowMs, employee.hourlyRateBdt]);

  const manualLocked = !employee.canManualCheckIn || Boolean(cloudShop?.lockEmployeeManualEdit);

  const handleClockToggle = async () => {
    if (manualLocked) return;
    setBusy(true);
    try {
      if (activeSession) {
        await clockOutCloud({ employee, activeSession });
        onToast(lang === "bn" ? "ক্লাউড Check Out সম্পন্ন।" : "Checked Out.");
      } else {
        await clockInCloud({ employee, source: "MANUAL" });
        onToast(lang === "bn" ? "ক্লাউড Check In সম্পন্ন।" : "Checked In.");
      }
    } finally {
      setBusy(false);
    }
  };

  const handleSendSos = async (presetTitle?: string, presetBody?: string) => {
    const title = presetTitle || (lang === "bn" ? "কর্মীর জরুরি SOS বার্তা" : "Staff Urgent SOS Alert");
    const body = presetBody || sosMsg.trim();
    if (!body) return;
    setBusy(true);
    try {
      await sendAlertBroadcast({
        shopId: employee.shopId,
        targetUid: "ADMINS",
        sender: employee,
        senderRole: "EMPLOYEE",
        category: "SOS",
        title,
        body,
        requireAck: true,
      });
      setSosMsg("");
      onToast(lang === "bn" ? "অ্যাডমিনের কাছে জরুরি SOS পাঠানো হয়েছে।" : "Urgent SOS sent to Admin.");
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reqTitle.trim() || !reqReason.trim()) return;
    setBusy(true);
    try {
      await submitStaffRequest({
        employee,
        type: reqType,
        title: reqTitle.trim(),
        reason: reqReason.trim(),
        requestedMinutes: Number(reqMinutes) || undefined,
      });
      setReqTitle("");
      setReqReason("");
      onToast(lang === "bn" ? "আবেদন অ্যাডমিনের কাছে পাঠানো হয়েছে।" : "Request submitted to Admin.");
    } finally {
      setBusy(false);
    }
  };

  if (employee.status === "PENDING") {
    return (
      <div className="max-w-lg mx-auto rounded-2xl border border-amber-500/35 bg-white dark:bg-[#111714] p-6 space-y-4">
        <div className="flex items-center gap-3 text-amber-500">
          <Clock className="w-6 h-6 shrink-0" />
          <div>
            <h2 className="text-base font-bold">
              {lang === "bn" ? "অ্যাডমিন অনুমোদনের অপেক্ষায়" : "Pending Admin Approval"}
            </h2>
            <p className="text-xs text-zinc-500">
              {employee.displayName} · {employee.designation || "Staff"}
            </p>
          </div>
        </div>
        <p className="text-xs text-zinc-600 dark:text-zinc-400 leading-relaxed">
          {lang === "bn"
            ? "আপনার অ্যাকাউন্ট তৈরি হয়েছে। দোকানের অ্যাডমিন অনুমোদন করলে কর্মী প্যানেল চালু হবে।"
            : "Your staff request is awaiting shop Admin approval. Please check back once approved."}
        </p>
        <button
          type="button"
          onClick={onSignOut}
          className="min-h-[42px] px-4 rounded-xl border border-zinc-300 dark:border-zinc-700 text-xs font-semibold"
        >
          {lang === "bn" ? "সাইন আউট" : "Sign Out"}
        </button>
      </div>
    );
  }

  if (employee.status === "SUSPENDED") {
    return (
      <div className="max-w-lg mx-auto rounded-2xl border border-rose-500/35 bg-white dark:bg-[#111714] p-6 space-y-4">
        <div className="flex items-center gap-3 text-rose-500">
          <AlertTriangle className="w-6 h-6 shrink-0" />
          <h2 className="text-base font-bold">
            {lang === "bn" ? "অ্যাকাউন্ট সাময়িক স্থগিত" : "Access Suspended by Admin"}
          </h2>
        </div>
        <p className="text-xs text-zinc-500">
          {lang === "bn"
            ? "পুনরায় চালু করতে দোকানের অ্যাডমিনের সাথে যোগাযোগ করুন।"
            : "Please contact the shop Admin to reactivate your staff account."}
        </p>
        <button
          type="button"
          onClick={onSignOut}
          className="min-h-[42px] px-4 rounded-xl border border-zinc-300 dark:border-zinc-700 text-xs font-semibold"
        >
          {lang === "bn" ? "সাইন আউট" : "Sign Out"}
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold text-emerald-500">
            <UserCheck className="w-4 h-4" />
            <span>{lang === "bn" ? "কর্মী প্যানেল" : "Employee Panel"}</span>
          </div>
          <h1 className="text-2xl font-bold tracking-tight mt-0.5">{employee.displayName}</h1>
          <p className="text-xs text-zinc-500 mt-1">
            {cloudShop?.name ?? "Shop"} · {employee.designation || employee.role} ·{" "}
            {employee.shiftStart || "09:00"}–{employee.shiftEnd || "21:00"}
          </p>
        </div>

        <button
          type="button"
          onClick={onSignOut}
          className="min-h-[42px] px-4 rounded-xl border border-zinc-300 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-xs font-semibold inline-flex items-center gap-2 self-start sm:self-auto"
        >
          <LogOut className="w-3.5 h-3.5" />
          <span>{lang === "bn" ? "সাইন আউট" : "Sign Out"}</span>
        </button>
      </div>

      {/* Top Wallet Balance Banner */}
      {(() => {
        let totalMins = 0;
        for (const s of sessions) {
          if (s.status === "REJECTED") continue;
          const endMs = s.checkOutMs ?? (s.status === "ACTIVE" ? nowMs : s.checkInMs);
          totalMins += Math.max(0, endMs - s.checkInMs) / 60000;
        }
        const totalWalletEarnings = (totalMins / 60) * (employee.hourlyRateBdt || 0);
        return (
          <div className="rounded-2xl border border-emerald-500/40 bg-gradient-to-r from-emerald-500/15 via-emerald-500/5 to-transparent p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <div className="text-xs font-medium text-emerald-500 flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span>
                <span>{lang === "bn" ? "আপনার ওয়ালেট ব্যালেন্স (সর্বমোট আয়)" : "Your Top Wallet Balance (Total Accumulated Earnings)"}</span>
              </div>
              <div className="text-3xl font-extrabold font-mono-tabular text-emerald-500 mt-1">
                {formatCurrencyBDT(totalWalletEarnings, nf, 0)}
              </div>
              <div className="text-[11px] text-zinc-500 mt-0.5">
                {lang === "bn"
                  ? `ঘণ্টা রেট: ${formatCurrencyBDT(employee.hourlyRateBdt || 0, nf, 0)}/hr · শিফট: ${employee.shiftStart || "09:00"}–${employee.shiftEnd || "21:00"}`
                  : `Wage Rate: ${formatCurrencyBDT(employee.hourlyRateBdt || 0, nf, 0)}/hr · Shift: ${employee.shiftStart || "09:00"}–${employee.shiftEnd || "21:00"}`}
              </div>
            </div>
            <div className="text-right text-xs text-zinc-400">
              <div>{cloudShop?.name ?? "Shop Time Master"}</div>
              <div className="font-semibold text-zinc-200">{employee.designation || employee.role}</div>
            </div>
          </div>
        );
      })()}

      {/* Shift & Wage Hero Card */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <div className="lg:col-span-2 rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111714] p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-xs text-zinc-500">
                {lang === "bn" ? "আজকের ক্লাউড কর্মঘণ্টা ও আয়" : "Today's Shift Hours & Earnings"}
              </div>
              <div className="text-3xl font-bold font-mono-tabular mt-1">
                {formatDurationCompact(todayMinutes, lang, nf)}
              </div>
              <div className="text-xs text-emerald-500 font-mono-tabular mt-1">
                {formatCurrencyBDT(todayEarnings, nf, 0)} ({formatCurrencyBDT(employee.hourlyRateBdt || 0, nf, 0)}/hr)
              </div>
            </div>

            <div className="text-right space-y-1">
              <div
                className={`text-sm font-bold ${
                  activeSession ? "text-emerald-500" : "text-zinc-400"
                }`}
              >
                {activeSession
                  ? lang === "bn"
                    ? "দোকানে উপস্থিত (সক্রিয়)"
                    : "CLOCKED IN"
                  : lang === "bn"
                    ? "সেশন বন্ধ"
                    : "CLOCKED OUT"}
              </div>
              <div className="text-xs text-zinc-500 font-mono-tabular">
                {lang === "bn" ? "দৈনিক লক্ষ্য:" : "Daily Goal:"} {formatNumber(employee.dailyTargetHours, nf)}h
              </div>
            </div>
          </div>

          {manualLocked ? (
            <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 p-3.5 text-xs text-amber-500 flex items-center gap-2">
              <Lock className="w-4 h-4 shrink-0" />
              <span>
                {lang === "bn"
                  ? "অ্যাডমিন কর্তৃক ম্যানুয়াল Check In লক করা আছে। শুধু জিপিএস বা অ্যাডমিন অনুমোদনের মাধ্যমে উপস্থিতি হবে।"
                  : "Manual Check-In is locked by Admin policy. Attendance requires Shop GPS or Admin override."}
              </span>
            </div>
          ) : (
            <button
              type="button"
              disabled={busy}
              onClick={handleClockToggle}
              className={`w-full min-h-[52px] rounded-xl text-sm font-bold inline-flex items-center justify-center gap-2 ${
                activeSession
                  ? "bg-amber-600 hover:bg-amber-500 text-white"
                  : "bg-emerald-600 hover:bg-emerald-500 text-white"
              }`}
            >
              {activeSession ? <LogOut className="w-4 h-4" /> : <LogIn className="w-4 h-4" />}
              <span>
                {activeSession
                  ? lang === "bn"
                    ? "ক্লাউড Check Out করুন"
                    : "Cloud Check Out"
                  : lang === "bn"
                    ? "ক্লাউড Check In করুন"
                    : "Cloud Check In"}
              </span>
            </button>
          )}
        </div>

        {/* 1-Tap SOS / Alert to Admin */}
        <div className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111714] p-6 space-y-3">
          <div className="flex items-center gap-2 text-rose-500">
            <ShieldAlert className="w-4 h-4" />
            <h2 className="text-sm font-semibold">
              {lang === "bn" ? "অ্যাডমিনকে দ্রুত অ্যালার্ট / SOS" : "Quick Alert / SOS to Admin"}
            </h2>
          </div>

          <div className="grid grid-cols-1 gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                handleSendSos(
                  lang === "bn" ? "দোকানে জরুরি সাহায্য প্রয়োজন" : "Urgent Help Needed at Shop",
                  lang === "bn"
                    ? `${employee.displayName} দোকানে জরুরি সহায়তা চেয়েছেন।`
                    : `${employee.displayName} requested urgent Admin support at the shop.`
                )
              }
              className="min-h-[38px] px-3 rounded-xl border border-rose-500/40 text-rose-500 hover:bg-rose-500/10 text-xs font-semibold text-left"
            >
              {lang === "bn" ? "জরুরি সহায়তা SOS পাঠান" : "Send Urgent Help SOS"}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                handleSendSos(
                  lang === "bn" ? "স্টক / ডেলিভারি আগমন" : "Stock Delivery Arrived",
                  lang === "bn"
                    ? `${employee.displayName} জানাচ্ছেন দোকানে ডেলিভারি/মালামাল এসেছে।`
                    : `${employee.displayName} reported a stock delivery arrival.`
                )
              }
              className="min-h-[38px] px-3 rounded-xl border border-zinc-300 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-xs font-medium text-left"
            >
              {lang === "bn" ? "স্টক / ডেলিভারি অ্যালার্ট" : "Stock / Delivery Alert"}
            </button>
          </div>

          <div className="flex gap-2 pt-1">
            <input
              type="text"
              value={sosMsg}
              onChange={(e) => setSosMsg(e.target.value)}
              placeholder={lang === "bn" ? "জরুরি বার্তা লিখুন..." : "Custom urgent note..."}
              className="flex-1 h-10 px-3 rounded-xl border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#090D0B] text-xs"
            />
            <button
              type="button"
              disabled={busy || !sosMsg.trim()}
              onClick={() => handleSendSos()}
              className="h-10 px-3 rounded-xl bg-rose-600 text-white text-xs font-semibold shrink-0"
            >
              <Send className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Incoming Admin Alerts & Requests */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111714] p-6 space-y-4">
          <div className="flex items-center gap-2">
            <Bell className="w-4 h-4 text-emerald-500" />
            <h2 className="text-sm font-semibold">
              {lang === "bn" ? "অ্যাডমিনের অ্যালার্ট ও ঘোষণা" : "Admin Broadcasts & Alerts"}
            </h2>
          </div>

          {alerts.length === 0 ? (
            <p className="py-8 text-center text-xs text-zinc-500">
              {lang === "bn" ? "কোনো অ্যালার্ট নেই।" : "No broadcasts yet."}
            </p>
          ) : (
            <div className="divide-y divide-zinc-200 dark:divide-zinc-800 max-h-96 overflow-y-auto">
              {alerts.map((al) => {
                const needsAck = al.requireAck && al.senderUid !== employee.uid && !ackedIds[al.id];
                return (
                  <div key={al.id} className="py-3 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`text-xs font-bold ${
                          al.category === "URGENT" || al.category === "SOS"
                            ? "text-rose-500"
                            : "text-emerald-500"
                        }`}
                      >
                        [{al.category}] {al.title}
                      </span>
                      <span className="text-[11px] font-mono-tabular text-zinc-500">
                        {formatTimeDhaka(tsToMs(al.createdAt) || nowMs, lang, nf)}
                      </span>
                    </div>
                    <p className="text-xs text-zinc-600 dark:text-zinc-400">{al.body}</p>
                    {needsAck && (
                      <button
                        type="button"
                        onClick={async () => {
                          await acknowledgeAlertBroadcast(al.id, {
                            uid: employee.uid,
                            displayName: employee.displayName,
                          });
                          setAckedIds((prev) => ({ ...prev, [al.id]: true }));
                          onToast(lang === "bn" ? "অ্যালার্ট নিশ্চিত করা হয়েছে।" : "Alert acknowledged.");
                        }}
                        className="mt-1 min-h-[36px] px-3 rounded-lg bg-emerald-600 text-white text-xs font-semibold inline-flex items-center gap-1"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>{lang === "bn" ? "দেখেছি / নিশ্চিত করুন" : "Acknowledge Receipt"}</span>
                      </button>
                    )}
                    {al.requireAck && ackedIds[al.id] && (
                      <div className="text-[11px] text-emerald-500 font-medium">
                        {lang === "bn" ? "নিশ্চিত করা হয়েছে" : "Acknowledged"}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Submit Request to Admin */}
        <div className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111714] p-6 space-y-4">
          <h2 className="text-sm font-semibold">
            {lang === "bn" ? "অ্যাডমিনের কাছে আবেদন পাঠান" : "Submit Request to Admin"}
          </h2>

          <form onSubmit={handleSubmitRequest} className="space-y-3">
            <div className="grid grid-cols-2 gap-2">
              <select
                value={reqType}
                onChange={(e) => setReqType(e.target.value as StaffRequestType)}
                className="h-10 px-3 rounded-xl border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#090D0B] text-xs"
              >
                <option value="OUTSIDE_WORK">{lang === "bn" ? "বাইরে ব্যবসায়িক কাজ" : "Outside Business Errand"}</option>
                <option value="LEAVE">{lang === "bn" ? "ছুটির আবেদন" : "Leave Request"}</option>
                <option value="TIME_CORRECTION">{lang === "bn" ? "সময় সংশোধন" : "Time Correction"}</option>
                <option value="LATE_NOTICE">{lang === "bn" ? "দেরিতে আসা" : "Late Arrival Notice"}</option>
              </select>
              <input
                type="number"
                min="0"
                value={reqMinutes}
                onChange={(e) => setReqMinutes(e.target.value)}
                placeholder={lang === "bn" ? "সময় (মিনিট)" : "Minutes"}
                className="h-10 px-3 rounded-xl border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#090D0B] text-xs font-mono-tabular"
              />
            </div>

            <input
              type="text"
              required
              value={reqTitle}
              onChange={(e) => setReqTitle(e.target.value)}
              placeholder={lang === "bn" ? "আবেদনের বিষয়" : "Request subject"}
              className="w-full h-10 px-3 rounded-xl border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#090D0B] text-xs"
            />

            <textarea
              rows={2}
              required
              value={reqReason}
              onChange={(e) => setReqReason(e.target.value)}
              placeholder={lang === "bn" ? "কারণ বিস্তারিত লিখুন..." : "Reason & details..."}
              className="w-full p-3 rounded-xl border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#090D0B] text-xs"
            />

            <button
              type="submit"
              disabled={busy}
              className="w-full min-h-[42px] rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold"
            >
              {lang === "bn" ? "আবেদন পাঠান" : "Submit Request"}
            </button>
          </form>

          {requests.length > 0 && (
            <div className="pt-3 border-t border-zinc-200 dark:border-zinc-800 space-y-2 max-h-52 overflow-y-auto">
              {requests.map((r) => (
                <div key={r.id} className="text-xs flex items-center justify-between gap-2 py-1.5">
                  <div className="min-w-0">
                    <div className="font-semibold truncate">{r.title}</div>
                    {r.adminReply && <div className="text-[11px] text-zinc-500 truncate">{r.adminReply}</div>}
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span
                      className={`font-semibold ${
                        r.status === "APPROVED"
                          ? "text-emerald-500"
                          : r.status === "REJECTED"
                            ? "text-rose-500"
                            : "text-amber-500"
                      }`}
                    >
                      {r.status}
                    </span>
                    {r.status === "PENDING" && (
                      <button
                        type="button"
                        onClick={async () => {
                          await cancelStaffRequestCloud(r.id);
                          onToast(lang === "bn" ? "আবেদন প্রত্যাহার করা হয়েছে।" : "Request withdrawn.");
                        }}
                        className="px-2 py-1 rounded-lg border border-rose-500/30 text-rose-500 hover:bg-rose-500/10 text-[10px] font-bold"
                      >
                        {lang === "bn" ? "তুলে নিন" : "Withdraw"}
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
