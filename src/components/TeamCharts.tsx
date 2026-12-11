import React from "react";
import { LanguageCode, NumberFormatMode } from "../types/domain";
import { DailyChartPoint, EmployeeWalletStats, TeamMember } from "../types/team";
import { formatCurrencyBDT, formatNumber } from "../utils/dhakaTime";

interface TeamChartsProps {
  dailyChart: DailyChartPoint[];
  employees: TeamMember[];
  statsByEmployee: Record<string, EmployeeWalletStats>;
  lang: LanguageCode;
  nf: NumberFormatMode;
}

export const TeamCharts: React.FC<TeamChartsProps> = ({
  dailyChart,
  employees,
  statsByEmployee,
  lang,
  nf,
}) => {
  const maxHours = Math.max(
    8,
    ...dailyChart.map((d) => Math.ceil(d.workedHours + d.overtimeHours))
  );

  const staffOnly = employees.filter((e) => e.role === "EMPLOYEE");

  const financialRows = staffOnly.slice(0, 6).map((emp) => {
    const st = statsByEmployee[emp.id];
    const earned = Math.max(0, st?.earnedWagesBdt ?? 0) + Math.max(0, st?.bonusBdt ?? 0);
    const paid = Math.max(0, st?.paidSalaryBdt ?? 0);
    const fines = Math.max(0, st?.finesBdt ?? 0);
    return {
      name: emp.name.split(" ")[0] || emp.name,
      earned,
      paid,
      fines,
    };
  });

  const maxBdt = Math.max(
    1000,
    ...financialRows.map((r) => Math.max(r.earned, r.paid, r.fines))
  );

  const totalPresent = dailyChart.reduce((s, d) => s + d.presentCount, 0);
  const totalLate = dailyChart.reduce((s, d) => s + d.lateCount, 0);
  const totalAbsent = dailyChart.reduce((s, d) => s + d.absentCount, 0);
  const onTimeCount = Math.max(0, totalPresent - totalLate);
  const totalSlots = Math.max(1, totalPresent + totalAbsent);
  const onTimePct = Math.round((onTimeCount / totalSlots) * 100);
  const latePct = Math.round((totalLate / totalSlots) * 100);
  const absentPct = Math.max(0, 100 - onTimePct - latePct);

  return (
    <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
      {/* Chart 1: 7-Day Working Hours & Overtime SVG Bar Chart */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F1722] p-5 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-[#0B162C] dark:text-white">
              {lang === "bn" ? "৭ দিনের কর্মঘণ্টা ও ওভারটাইম" : "7-Day Work Hours & Overtime"}
            </h3>
            <p className="text-[11px] text-slate-500">
              {lang === "bn" ? "বাস্তব উপস্থিতি লগ থেকে প্রাপ্ত" : "Calculated from verified attendance"}
            </p>
          </div>
          <div className="flex items-center gap-3 text-[11px]">
            <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
              <span className="w-2.5 h-2.5 rounded-xs bg-emerald-600 inline-block" />
              {lang === "bn" ? "নিয়মিত" : "Regular"}
            </span>
            <span className="inline-flex items-center gap-1 text-emerald-400">
              <span className="w-2.5 h-2.5 rounded-xs bg-[#34D399] inline-block" />
              OT
            </span>
          </div>
        </div>

        <div className="h-44 flex items-end justify-between gap-2 pt-3 border-b border-slate-200 dark:border-slate-800 pb-2">
          {dailyChart.map((pt) => {
            const regH = Math.max(0, pt.workedHours - pt.overtimeHours);
            const regPct = Math.min(100, Math.round((regH / maxHours) * 100));
            const otPct = Math.min(100 - regPct, Math.round((pt.overtimeHours / maxHours) * 100));
            const shortDay = pt.dateStr.slice(5);
            return (
              <div key={pt.dateStr} className="flex-1 flex flex-col items-center gap-1.5 h-full justify-end">
                <div className="text-[10px] font-mono-tabular text-slate-500">
                  {formatNumber(pt.workedHours, nf, 1)}h
                </div>
                <div className="w-full max-w-[28px] h-28 bg-slate-100 dark:bg-[#090D12] rounded-md flex flex-col justify-end overflow-hidden">
                  {otPct > 0 && (
                    <div
                      className="w-full bg-[#34D399] transition-all"
                      style={{ height: `${otPct}%` }}
                      title={`OT: ${pt.overtimeHours}h`}
                    />
                  )}
                  <div
                    className="w-full bg-emerald-600 transition-all"
                    style={{ height: `${regPct}%` }}
                    title={`Worked: ${pt.workedHours}h`}
                  />
                </div>
                <div className="text-[10px] font-mono-tabular text-slate-500">{shortDay}</div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Chart 2: Salary Earned vs Paid vs Fines Comparison */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F1722] p-5 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-[#0B162C] dark:text-white">
              {lang === "bn" ? "বেতন আয় বনাম পরিশোধ ও জরিমানা" : "Payroll Expense vs Paid & Fines"}
            </h3>
            <p className="text-[11px] text-slate-500">
              {lang === "bn" ? "কর্মীভিত্তিক প্রকৃত আর্থিক চিত্র" : "Live BDT ledger comparison"}
            </p>
          </div>
        </div>

        {financialRows.length === 0 ? (
          <div className="h-44 flex items-center justify-center text-xs text-slate-500">
            {lang === "bn" ? "কর্মী যোগ করলে গ্রাফ দেখা যাবে" : "Add staff to see payroll analytics"}
          </div>
        ) : (
          <div className="space-y-2.5 max-h-44 overflow-y-auto pr-1">
            {financialRows.map((row) => {
              const earnedW = Math.round((row.earned / maxBdt) * 100);
              const paidW = Math.round((row.paid / maxBdt) * 100);
              const fineW = Math.round((row.fines / maxBdt) * 100);
              return (
                <div key={row.name} className="space-y-1">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-semibold text-[#0B162C] dark:text-slate-200 truncate">
                      {row.name}
                    </span>
                    <span className="font-mono-tabular text-slate-500">
                      {formatCurrencyBDT(row.earned, nf, 0)} / {formatCurrencyBDT(row.paid, nf, 0)}
                    </span>
                  </div>
                  <div className="space-y-1">
                    <div className="h-1.5 w-full bg-slate-100 dark:bg-[#090D12] rounded-full overflow-hidden">
                      <div className="h-full bg-[#0B162C] dark:bg-[#34D399]" style={{ width: `${earnedW}%` }} />
                    </div>
                    <div className="h-1.5 w-full bg-slate-100 dark:bg-[#090D12] rounded-full overflow-hidden flex gap-0.5">
                      <div className="h-full bg-emerald-600" style={{ width: `${paidW}%` }} />
                      {fineW > 0 && <div className="h-full bg-rose-500" style={{ width: `${fineW}%` }} />}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Chart 3: Attendance Punctuality & Trends */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F1722] p-5 space-y-4">
        <div>
          <h3 className="text-sm font-bold text-[#0B162C] dark:text-white">
            {lang === "bn" ? "উপস্থিতির প্রবণতা (৭ দিন)" : "Attendance Trends (7 Days)"}
          </h3>
          <p className="text-[11px] text-slate-500">
            {lang === "bn" ? "সময়মতো, দেরি ও অনুপস্থিতির অনুপাত" : "On-time, late arrival & absence split"}
          </p>
        </div>

        <div className="space-y-3 pt-1">
          <div className="h-4 w-full rounded-lg bg-slate-100 dark:bg-[#090D12] overflow-hidden flex">
            <div className="h-full bg-emerald-600" style={{ width: `${onTimePct}%` }} />
            <div className="h-full bg-amber-500" style={{ width: `${latePct}%` }} />
            <div className="h-full bg-rose-500/80" style={{ width: `${absentPct}%` }} />
          </div>

          <div className="grid grid-cols-3 gap-2 font-mono-tabular text-xs">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-2.5">
              <div className="text-[10px] font-sans text-slate-500">{lang === "bn" ? "সময়মতো" : "On Time"}</div>
              <div className="text-base font-extrabold text-emerald-600 dark:text-emerald-400">
                {formatNumber(onTimePct, nf)}%
              </div>
              <div className="text-[10px] text-slate-500">{formatNumber(onTimeCount, nf)}d</div>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-2.5">
              <div className="text-[10px] font-sans text-slate-500">{lang === "bn" ? "দেরিতে" : "Late"}</div>
              <div className="text-base font-extrabold text-amber-500">
                {formatNumber(latePct, nf)}%
              </div>
              <div className="text-[10px] text-slate-500">{formatNumber(totalLate, nf)}d</div>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-2.5">
              <div className="text-[10px] font-sans text-slate-500">{lang === "bn" ? "অনুপস্থিত" : "Absent"}</div>
              <div className="text-base font-extrabold text-rose-500">
                {formatNumber(absentPct, nf)}%
              </div>
              <div className="text-[10px] text-slate-500">{formatNumber(totalAbsent, nf)}d</div>
            </div>
          </div>

          <div className="flex items-center justify-between text-[11px] font-mono-tabular text-slate-500 pt-1">
            {dailyChart.map((d) => (
              <div key={d.dateStr} className="text-center">
                <div className="font-bold text-[#0B162C] dark:text-slate-300">
                  {formatNumber(d.presentCount, nf)}
                </div>
                <div className="text-[10px]">{d.dateStr.slice(8)}</div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
