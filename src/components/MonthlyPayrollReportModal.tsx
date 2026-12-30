import React, { useMemo, useState } from "react";
import {
  Award,
  BarChart3,
  Clock,
  Copy,
  Download,
  Printer,
  Share2,
  TrendingUp,
  Wallet,
  X,
} from "lucide-react";
import { LanguageCode, NumberFormatMode } from "../types/domain";
import {
  EmployeeWalletStats,
  ShopProfile,
  TeamAttendanceLog,
  TeamMember,
  WalletTransaction,
} from "../types/team";
import {
  formatCurrencyBDT,
  formatDurationCompact,
  formatNumber,
  getDhakaDateParts,
} from "../utils/dhakaTime";
import { downloadTextFile } from "../engine/exporter";
import { EmployeeAvatar } from "./UiEnhancements";

interface MonthlyPayrollReportModalProps {
  open: boolean;
  onClose: () => void;
  lang: LanguageCode;
  nf: NumberFormatMode;
  nowMs: number;
  shop: ShopProfile;
  employees: TeamMember[];
  attendanceLogs: TeamAttendanceLog[];
  walletTransactions: WalletTransaction[];
  statsByEmployee: Record<string, EmployeeWalletStats>;
  onToast?: (msg: string) => void;
}

interface EmpMonthlyRow {
  emp: TeamMember;
  presentDays: number;
  totalMinutes: number;
  lateMinutes: number;
  otMinutes: number;
  paidBdt: number;
  advanceBdt: number;
  bonusBdt: number;
  finesBdt: number;
  netWalletBalanceBdt: number;
  earnedWagesBdt: number;
  estimatedMonthEarned: number;
}

export const MonthlyPayrollReportModal: React.FC<MonthlyPayrollReportModalProps> = ({
  open,
  onClose,
  lang,
  nf,
  nowMs,
  shop,
  employees,
  attendanceLogs,
  walletTransactions,
  statsByEmployee,
  onToast,
}) => {
  const currentMonth = getDhakaDateParts(nowMs).dateStr.slice(0, 7);
  const [month, setMonth] = useState(currentMonth);

  const report = useMemo(() => {
    const staffOnly = employees.filter((e) => e.role !== "ADMIN");
    const rows: EmpMonthlyRow[] = staffOnly.map((emp) => {
      const empLogs = attendanceLogs.filter(
        (l) => l.employeeId === emp.id && getDhakaDateParts(l.checkInMs).dateStr.startsWith(month)
      );
      const daySet = new Set<string>();
      let totalMinutes = 0;
      let lateMinutes = 0;
      let otMinutes = 0;

      for (const l of empLogs) {
        daySet.add(getDhakaDateParts(l.checkInMs).dateStr);
        totalMinutes += Math.max(
          0,
          Math.round(((l.checkOutMs ?? nowMs) - l.checkInMs) / 60000 - (l.checkOutMs ? l.breakMinutes || 0 : 0))
        );
        lateMinutes += l.lateMinutes || 0;
        otMinutes += l.overtimeMinutes || 0;
      }

      const empTxs = walletTransactions.filter(
        (tx) => tx.employeeId === emp.id && getDhakaDateParts(tx.createdAt).dateStr.startsWith(month)
      );

      let paidBdt = 0;
      let advanceBdt = 0;
      let bonusBdt = 0;
      let finesBdt = 0;

      for (const tx of empTxs) {
        if (tx.type === "SALARY_PAYOUT") paidBdt += tx.amountBdt;
        else if (tx.type === "ADVANCE_SALARY") advanceBdt += tx.amountBdt;
        else if (tx.type === "BONUS" || tx.type === "OVERTIME" || tx.type === "ADJUSTMENT") {
          bonusBdt += tx.amountBdt;
        } else if (tx.type === "FINE_CUT") {
          finesBdt += tx.amountBdt;
        }
      }

      const st = statsByEmployee[emp.id];
      const estimatedMonthEarned =
        emp.salaryType === "HOURLY"
          ? Math.round((totalMinutes / 60) * emp.hourlyRateBdt)
          : emp.salaryType === "DAILY"
            ? Math.round(daySet.size * emp.dailySalaryBdt)
            : Math.round((daySet.size / 26) * emp.monthlySalaryBdt);

      return {
        emp,
        presentDays: daySet.size,
        totalMinutes,
        lateMinutes,
        otMinutes,
        paidBdt,
        advanceBdt,
        bonusBdt,
        finesBdt,
        netWalletBalanceBdt: st?.netWalletBalanceBdt ?? 0,
        earnedWagesBdt: st?.earnedWagesBdt ?? 0,
        estimatedMonthEarned,
      };
    });

    const totals = rows.reduce(
      (acc, r) => ({
        minutes: acc.minutes + r.totalMinutes,
        days: acc.days + r.presentDays,
        lateMins: acc.lateMins + r.lateMinutes,
        otMins: acc.otMins + r.otMinutes,
        earned: acc.earned + r.estimatedMonthEarned,
        paid: acc.paid + r.paidBdt,
        advance: acc.advance + r.advanceBdt,
        bonus: acc.bonus + r.bonusBdt,
        fines: acc.fines + r.finesBdt,
        netDue: acc.netDue + Math.max(0, r.netWalletBalanceBdt),
      }),
      {
        minutes: 0,
        days: 0,
        lateMins: 0,
        otMins: 0,
        earned: 0,
        paid: 0,
        advance: 0,
        bonus: 0,
        fines: 0,
        netDue: 0,
      }
    );

    const netPayrollCost = Math.max(0, totals.earned + totals.bonus - totals.fines);
    const ranked = [...rows].sort((a, b) => {
      if (b.totalMinutes !== a.totalMinutes) return b.totalMinutes - a.totalMinutes;
      return a.lateMinutes - b.lateMinutes;
    });
    const topPerformers = ranked.filter((r) => r.totalMinutes > 0).slice(0, 3);

    return { rows, totals, netPayrollCost, topPerformers };
  }, [employees, attendanceLogs, walletTransactions, statsByEmployee, month, nowMs]);

  if (!open) return null;

  const buildSummaryText = () => {
    const lines = [
      `📊 ${shop.name} — ${lang === "bn" ? "মাসিক ক্লোজিং ও বেতন রিপোর্ট" : "Monthly Closing & Payroll"} (${month})`,
      `━━━━━━━━━━━━━━━━━━`,
      `${lang === "bn" ? "মোট কর্মসময়" : "Total Hours"}: ${formatDurationCompact(report.totals.minutes, lang, nf)}`,
      `${lang === "bn" ? "মোট অর্জিত মজুরি" : "Estimated Wages"}: ${formatCurrencyBDT(report.totals.earned, nf, 0)}`,
      `${lang === "bn" ? "বোনাস ও ওভারটাইম" : "Bonuses & OT"}: +${formatCurrencyBDT(report.totals.bonus, nf, 0)}`,
      `${lang === "bn" ? "জরিমানা / কর্তন" : "Fines"}: -${formatCurrencyBDT(report.totals.fines, nf, 0)}`,
      `${lang === "bn" ? "নিট বেতন খরচ (P&L)" : "Net Payroll Cost"}: ${formatCurrencyBDT(report.netPayrollCost, nf, 0)}`,
      `${lang === "bn" ? "পরিশোধিত বেতন" : "Paid Salary"}: ${formatCurrencyBDT(report.totals.paid, nf, 0)}`,
      `${lang === "bn" ? "অগ্রিম" : "Advance"}: ${formatCurrencyBDT(report.totals.advance, nf, 0)}`,
      `${lang === "bn" ? "মোট বকেয়া" : "Total Net Due"}: ${formatCurrencyBDT(report.totals.netDue, nf, 0)}`,
    ];
    if (report.topPerformers.length > 0) {
      lines.push("");
      lines.push(`🏆 ${lang === "bn" ? "সেরা কর্মী" : "Top Performers"}:`);
      report.topPerformers.forEach((p, idx) => {
        lines.push(
          `${idx + 1}. ${p.emp.name} — ${formatDurationCompact(p.totalMinutes, lang, nf)} (${p.presentDays}d)`
        );
      });
    }
    return lines.join("\n");
  };

  const handleExportCsv = () => {
    const headers = [
      "Employee Code",
      "Name",
      "Position",
      "Present Days",
      "Hours Worked",
      "Late Minutes",
      "OT Minutes",
      "Est. Month Wages (BDT)",
      "Bonus (BDT)",
      "Fines (BDT)",
      "Advance (BDT)",
      "Paid Salary (BDT)",
      "Net Wallet Due (BDT)",
    ];
    const body = report.rows.map((r) => [
      r.emp.employeeCode,
      `"${r.emp.name.replace(/"/g, '""')}"`,
      `"${r.emp.position.replace(/"/g, '""')}"`,
      r.presentDays,
      (r.totalMinutes / 60).toFixed(2),
      r.lateMinutes,
      r.otMinutes,
      r.estimatedMonthEarned,
      r.bonusBdt,
      r.finesBdt,
      r.advanceBdt,
      r.paidBdt,
      r.netWalletBalanceBdt,
    ]);
    const csv = [headers.join(","), ...body.map((row) => row.join(","))].join("\n");
    downloadTextFile(`payroll-closing-${month}.csv`, csv, "text/csv;charset=utf-8");
    onToast?.(
      lang === "bn"
        ? `${month} মাসের ক্লোজিং CSV ডাউনলোড হয়েছে।`
        : `Exported payroll closing CSV for ${month}.`
    );
  };

  const handleShare = async () => {
    const text = buildSummaryText();
    if (navigator.share) {
      try {
        await navigator.share({ title: `${shop.name} (${month})`, text });
        return;
      } catch {
        // user canceled or unsupported, fallback to copy
      }
    }
    try {
      await navigator.clipboard.writeText(text);
      onToast?.(
        lang === "bn"
          ? "মাসিক সারাংশ কপি করা হয়েছে — WhatsApp-এ পেস্ট করুন!"
          : "Monthly summary copied — paste in WhatsApp!"
      );
    } catch {
      onToast?.(lang === "bn" ? "কপি করা যায়নি।" : "Could not copy summary.");
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5 animate-stm-backdrop">
      <div className="w-full max-w-4xl rounded-2xl stm-card bg-white dark:bg-[#111A2E] max-h-[92vh] overflow-y-auto p-5 sm:p-6 space-y-5 animate-stm-modal">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[#DDE4F0] dark:border-[#22304D]">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-xl stm-btn-primary text-white flex items-center justify-center">
              <BarChart3 className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-extrabold">
                {lang === "bn"
                  ? "মাসিক ক্লোজিং ও বেতন খরচ রিপোর্ট"
                  : "Monthly Closing & Payroll Summary"}
              </h2>
              <p className="text-xs text-slate-500">
                {shop.name} · {month}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <input
              type="month"
              value={month}
              onChange={(e) => setMonth(e.target.value)}
              className="h-9 px-3 rounded-xl border border-[#DDE4F0] dark:border-slate-700 bg-slate-50 dark:bg-[#090E1A] text-xs font-mono-tabular"
            />
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="w-9 h-9 rounded-xl border border-[#DDE4F0] dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-white/5 flex items-center justify-center"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* KPI P&L Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 font-mono-tabular">
          <div className="rounded-xl border border-indigo-500/30 bg-indigo-500/8 p-3.5">
            <div className="text-[11px] font-sans font-semibold text-indigo-700 dark:text-indigo-300 flex items-center gap-1">
              <TrendingUp className="w-3.5 h-3.5" />
              <span>{lang === "bn" ? "নিট বেতন খরচ" : "Net Payroll Cost"}</span>
            </div>
            <div className="text-xl font-extrabold mt-1">
              {formatCurrencyBDT(report.netPayrollCost, nf, 0)}
            </div>
          </div>

          <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/8 p-3.5">
            <div className="text-[11px] font-sans font-semibold text-emerald-700 dark:text-emerald-300 flex items-center gap-1">
              <Wallet className="w-3.5 h-3.5" />
              <span>{lang === "bn" ? "পরিশোধিত" : "Paid Salary"}</span>
            </div>
            <div className="text-xl font-extrabold text-emerald-700 dark:text-emerald-300 mt-1">
              {formatCurrencyBDT(report.totals.paid, nf, 0)}
            </div>
          </div>

          <div className="rounded-xl border border-amber-500/30 bg-amber-500/8 p-3.5">
            <div className="text-[11px] font-sans font-semibold text-amber-700 dark:text-amber-300">
              {lang === "bn" ? "মোট বকেয়া (Due)" : "Total Net Due"}
            </div>
            <div className="text-xl font-extrabold text-amber-600 dark:text-amber-300 mt-1">
              {formatCurrencyBDT(report.totals.netDue, nf, 0)}
            </div>
          </div>

          <div className="rounded-xl border border-[#DDE4F0] dark:border-[#22304D] bg-slate-50 dark:bg-[#090E1A]/60 p-3.5">
            <div className="text-[11px] font-sans font-semibold text-slate-500 flex items-center gap-1">
              <Clock className="w-3.5 h-3.5" />
              <span>{lang === "bn" ? "মোট কর্মসময়" : "Total Hours"}</span>
            </div>
            <div className="text-xl font-extrabold mt-1">
              {formatDurationCompact(report.totals.minutes, lang, nf)}
            </div>
          </div>
        </div>

        {/* Breakdown line */}
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-xs font-mono-tabular px-1 text-slate-600 dark:text-slate-300">
          <span>{lang === "bn" ? "আনুমানিক মজুরি:" : "Est. Wages:"} <strong>{formatCurrencyBDT(report.totals.earned, nf, 0)}</strong></span>
          <span className="text-emerald-600 dark:text-emerald-400">{lang === "bn" ? "বোনাস:" : "Bonus:"} +{formatCurrencyBDT(report.totals.bonus, nf, 0)}</span>
          <span className="text-amber-600 dark:text-amber-400">{lang === "bn" ? "অগ্রিম:" : "Advance:"} {formatCurrencyBDT(report.totals.advance, nf, 0)}</span>
          <span className="text-rose-500">{lang === "bn" ? "জরিমানা:" : "Fines:"} -{formatCurrencyBDT(report.totals.fines, nf, 0)}</span>
          <span>{lang === "bn" ? "মোট দেরি:" : "Total Late:"} {formatNumber(report.totals.lateMins, nf)}m</span>
        </div>

        {/* Top Performers */}
        {report.topPerformers.length > 0 && (
          <div className="space-y-2.5">
            <div className="text-xs font-bold flex items-center gap-1.5 text-amber-600 dark:text-amber-300">
              <Award className="w-4 h-4" />
              <span>{lang === "bn" ? "এই মাসের সেরা উপস্থিত কর্মী" : "Top Attendance Performers"}</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              {report.topPerformers.map((p, idx) => (
                <div
                  key={p.emp.id}
                  className="rounded-xl border border-[#DDE4F0] dark:border-[#22304D] bg-slate-50/70 dark:bg-[#090E1A]/50 p-3 flex items-center gap-3"
                >
                  <EmployeeAvatar name={p.emp.name} seed={p.emp.id} status="live" size="sm" />
                  <div className="min-w-0">
                    <div className="text-xs font-bold truncate">
                      #{idx + 1} {p.emp.name}
                    </div>
                    <div className="text-[11px] font-mono-tabular text-slate-500">
                      {formatDurationCompact(p.totalMinutes, lang, nf)} · {formatNumber(p.presentDays, nf)}d
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Per-Employee Table */}
        <div className="overflow-x-auto rounded-xl border border-[#DDE4F0] dark:border-[#22304D]">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 dark:bg-[#090E1A]/70 text-slate-500">
              <tr>
                <th className="px-3 py-2.5 font-semibold">{lang === "bn" ? "কর্মচারী" : "Employee"}</th>
                <th className="px-3 py-2.5 font-semibold text-right">{lang === "bn" ? "দিন" : "Days"}</th>
                <th className="px-3 py-2.5 font-semibold text-right">{lang === "bn" ? "সময়" : "Hours"}</th>
                <th className="px-3 py-2.5 font-semibold text-right">{lang === "bn" ? "মজুরি" : "Est. Wages"}</th>
                <th className="px-3 py-2.5 font-semibold text-right">{lang === "bn" ? "অগ্রিম" : "Adv."}</th>
                <th className="px-3 py-2.5 font-semibold text-right">{lang === "bn" ? "কর্তন" : "Fines"}</th>
                <th className="px-3 py-2.5 font-semibold text-right">{lang === "bn" ? "পরিশোধ" : "Paid"}</th>
                <th className="px-3 py-2.5 font-semibold text-right">{lang === "bn" ? "বকেয়া" : "Net Due"}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-[#22304D] font-mono-tabular">
              {report.rows.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-3 py-8 text-center font-sans text-slate-500">
                    {lang === "bn" ? "কোনো কর্মচারী পাওয়া যায়নি।" : "No employees found."}
                  </td>
                </tr>
              ) : (
                report.rows.map((r) => (
                  <tr key={r.emp.id} className="hover:bg-slate-50 dark:hover:bg-white/5">
                    <td className="px-3 py-2.5 font-sans">
                      <div className="font-bold">{r.emp.name}</div>
                      <div className="text-[10px] text-slate-500">{r.emp.position}</div>
                    </td>
                    <td className="px-3 py-2.5 text-right">{formatNumber(r.presentDays, nf)}</td>
                    <td className="px-3 py-2.5 text-right">{formatDurationCompact(r.totalMinutes, lang, nf)}</td>
                    <td className="px-3 py-2.5 text-right">{formatCurrencyBDT(r.estimatedMonthEarned, nf, 0)}</td>
                    <td className="px-3 py-2.5 text-right text-amber-600 dark:text-amber-300">{formatCurrencyBDT(r.advanceBdt, nf, 0)}</td>
                    <td className="px-3 py-2.5 text-right text-rose-500">-{formatCurrencyBDT(r.finesBdt, nf, 0)}</td>
                    <td className="px-3 py-2.5 text-right text-emerald-600 dark:text-emerald-300">{formatCurrencyBDT(r.paidBdt, nf, 0)}</td>
                    <td className="px-3 py-2.5 text-right font-extrabold">{formatCurrencyBDT(r.netWalletBalanceBdt, nf, 0)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Actions */}
        <div className="flex flex-wrap items-center justify-end gap-2 pt-2 no-print">
          <button
            type="button"
            onClick={() => {
              void navigator.clipboard?.writeText(buildSummaryText());
              onToast?.(lang === "bn" ? "সারাংশ কপি হয়েছে!" : "Summary copied!");
            }}
            className="min-h-[40px] px-3.5 rounded-xl border border-[#DDE4F0] dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-white/5 text-xs font-semibold inline-flex items-center gap-1.5"
          >
            <Copy className="w-3.5 h-3.5" />
            <span>{lang === "bn" ? "সারাংশ কপি" : "Copy"}</span>
          </button>
          <button
            type="button"
            onClick={handleExportCsv}
            className="min-h-[40px] px-3.5 rounded-xl border border-[#DDE4F0] dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-white/5 text-xs font-semibold inline-flex items-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{lang === "bn" ? "CSV ডাউনলোড" : "Export CSV"}</span>
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="min-h-[40px] px-3.5 rounded-xl border border-[#DDE4F0] dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-white/5 text-xs font-semibold inline-flex items-center gap-1.5"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>{lang === "bn" ? "প্রিন্ট / PDF" : "Print / PDF"}</span>
          </button>
          <button
            type="button"
            onClick={() => void handleShare()}
            className="min-h-[40px] px-4 rounded-xl stm-btn-primary text-white text-xs font-bold inline-flex items-center gap-1.5"
          >
            <Share2 className="w-3.5 h-3.5" />
            <span>{lang === "bn" ? "WhatsApp শেয়ার" : "Share Summary"}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
