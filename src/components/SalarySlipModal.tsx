import React, { useMemo, useState } from "react";
import {
  CheckCircle2,
  Copy,
  Download,
  FileText,
  Printer,
  Share2,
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
  formatDateDhaka,
  formatDurationCompact,
  formatNumber,
  getDhakaDateParts,
} from "../utils/dhakaTime";

interface SalarySlipModalProps {
  open: boolean;
  onClose: () => void;
  lang: LanguageCode;
  nf: NumberFormatMode;
  shop: ShopProfile;
  employee: TeamMember;
  stats?: EmployeeWalletStats;
  attendanceLogs: TeamAttendanceLog[];
  walletTransactions: WalletTransaction[];
  onToast?: (msg: string) => void;
}

function extractTxId(note: string | undefined): string | null {
  if (!note) return null;
  const m = note.match(/(?:TxID|TrxID|REF)\s*[:#-]?\s*([A-Za-z0-9_-]{4,28})/i);
  return m ? m[1] : null;
}

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

export const SalarySlipModal: React.FC<SalarySlipModalProps> = ({
  open,
  onClose,
  lang,
  nf,
  shop,
  employee,
  stats,
  attendanceLogs,
  walletTransactions,
  onToast,
}) => {
  const defaultMonth = getDhakaDateParts(Date.now()).dateStr.slice(0, 7);
  const [selectedMonth, setSelectedMonth] = useState(defaultMonth);
  const [exporting, setExporting] = useState(false);

  const monthSummary = useMemo(() => {
    const empLogs = attendanceLogs.filter(
      (l) =>
        l.employeeId === employee.id &&
        l.status !== "REJECTED" &&
        getDhakaDateParts(l.checkInMs).dateStr.startsWith(selectedMonth)
    );
    const empTx = walletTransactions
      .filter(
        (t) =>
          t.employeeId === employee.id &&
          getDhakaDateParts(t.createdAt).dateStr.startsWith(selectedMonth)
      )
      .sort((a, b) => b.createdAt - a.createdAt);

    let totalMinutes = 0;
    let overtimeMinutes = 0;
    let lateMinutes = 0;
    const presentDaysSet = new Set<string>();
    const lateDaysSet = new Set<string>();

    for (const l of empLogs) {
      const dateStr = getDhakaDateParts(l.checkInMs).dateStr;
      presentDaysSet.add(dateStr);
      if (l.lateMinutes > 0) lateDaysSet.add(dateStr);
      lateMinutes += l.lateMinutes || 0;
      overtimeMinutes += l.overtimeMinutes || 0;
      const endMs = l.checkOutMs ?? (l.status === "ACTIVE" ? Date.now() : l.checkInMs);
      const rawMs = Math.max(0, endMs - l.checkInMs);
      const breakMs = l.checkOutMs ? (l.breakMinutes || 0) * 60_000 : 0;
      totalMinutes += Math.max(0, Math.round((rawMs - breakMs) / 60000));
    }

    let paidBdt = 0;
    let advanceBdt = 0;
    let bonusBdt = 0;
    let overtimeTxBdt = 0;
    let fineBdt = 0;
    let adjustmentBdt = 0;

    for (const t of empTx) {
      if (t.type === "SALARY_PAYOUT") paidBdt += t.amountBdt;
      else if (t.type === "ADVANCE_SALARY") advanceBdt += t.amountBdt;
      else if (t.type === "BONUS") bonusBdt += t.amountBdt;
      else if (t.type === "OVERTIME") overtimeTxBdt += t.amountBdt;
      else if (t.type === "FINE_CUT") fineBdt += t.amountBdt;
      else if (t.type === "ADJUSTMENT") adjustmentBdt += t.amountBdt;
    }

    const hourlyRate =
      employee.hourlyRateBdt > 0
        ? employee.hourlyRateBdt
        : employee.dailySalaryBdt > 0
          ? employee.dailySalaryBdt / Math.max(1, employee.workingHours || 10)
          : employee.monthlySalaryBdt / (26 * Math.max(1, employee.workingHours || 10));

    const earnedWages = Math.round((totalMinutes / 60) * Math.max(0, hourlyRate));
    const overtimeBonus =
      overtimeTxBdt > 0
        ? overtimeTxBdt
        : Math.round((overtimeMinutes / 60) * Math.max(0, hourlyRate) * Math.max(1, shop.overtimeMultiplier || 1));
    const grossEarnings = earnedWages + bonusBdt + overtimeBonus + adjustmentBdt;
    const totalDeductions = fineBdt + advanceBdt;
    const netPayable = Math.round(grossEarnings - totalDeductions - paidBdt);

    return {
      presentDays: presentDaysSet.size,
      lateDays: lateDaysSet.size,
      totalMinutes,
      overtimeMinutes,
      lateMinutes,
      earnedWages,
      bonusBdt,
      overtimeBonus,
      adjustmentBdt,
      fineBdt,
      advanceBdt,
      paidBdt,
      grossEarnings,
      totalDeductions,
      netPayable,
      txList: empTx,
    };
  }, [attendanceLogs, walletTransactions, employee, selectedMonth, shop.overtimeMultiplier]);

  if (!open) return null;

  const isCurrentMonth = selectedMonth === defaultMonth;
  const displayNetBalance = isCurrentMonth && stats ? stats.netWalletBalanceBdt : monthSummary.netPayable;
  const displayLabelMonth = selectedMonth;

  const buildShareText = () => {
    const lines =
      lang === "bn"
        ? [
            `🧾 স্যালারি স্লিপ — ${shop.name}`,
            `মাস: ${displayLabelMonth}`,
            `কর্মী: ${employee.name} (${employee.employeeCode})`,
            `পদবি: ${employee.position}`,
            `━━━━━━━━━━━━━━━━`,
            `উপস্থিতি: ${formatNumber(monthSummary.presentDays, nf)} দিন (${formatDurationCompact(monthSummary.totalMinutes, "bn", nf)})`,
            `লেট: ${formatNumber(monthSummary.lateDays, nf)} দিন | ওভারটাইম: ${formatDurationCompact(monthSummary.overtimeMinutes, "bn", nf)}`,
            `━━━━━━━━━━━━━━━━`,
            `অর্জিত বেতন: ${formatCurrencyBDT(monthSummary.earnedWages, nf, 0)}`,
            `বোনাস/ওভারটাইম: +${formatCurrencyBDT(monthSummary.bonusBdt + monthSummary.overtimeBonus + monthSummary.adjustmentBdt, nf, 0)}`,
            `জরিমানা: -${formatCurrencyBDT(monthSummary.fineBdt, nf, 0)}`,
            `অগ্রিম: -${formatCurrencyBDT(monthSummary.advanceBdt, nf, 0)}`,
            `ইতিমধ্যে পরিশোধ: -${formatCurrencyBDT(monthSummary.paidBdt, nf, 0)}`,
            `━━━━━━━━━━━━━━━━`,
            `নিট প্রাপ্য ব্যালেন্স: ${formatCurrencyBDT(displayNetBalance, nf, 0)}`,
            shop.phone ? `যোগাযোগ: ${shop.phone}` : "",
          ]
        : [
            `🧾 SALARY SLIP — ${shop.name}`,
            `Period: ${displayLabelMonth}`,
            `Employee: ${employee.name} (${employee.employeeCode})`,
            `Role: ${employee.position}`,
            `━━━━━━━━━━━━━━━━`,
            `Attendance: ${monthSummary.presentDays} days (${formatDurationCompact(monthSummary.totalMinutes, "en", "en")})`,
            `Late: ${monthSummary.lateDays} days | OT: ${formatDurationCompact(monthSummary.overtimeMinutes, "en", "en")}`,
            `━━━━━━━━━━━━━━━━`,
            `Earned Wages: ${formatCurrencyBDT(monthSummary.earnedWages, "en", 0)}`,
            `Bonus / OT: +${formatCurrencyBDT(monthSummary.bonusBdt + monthSummary.overtimeBonus + monthSummary.adjustmentBdt, "en", 0)}`,
            `Fines: -${formatCurrencyBDT(monthSummary.fineBdt, "en", 0)}`,
            `Advance: -${formatCurrencyBDT(monthSummary.advanceBdt, "en", 0)}`,
            `Already Paid: -${formatCurrencyBDT(monthSummary.paidBdt, "en", 0)}`,
            `━━━━━━━━━━━━━━━━`,
            `Net Payable: ${formatCurrencyBDT(displayNetBalance, "en", 0)}`,
            shop.phone ? `Contact: ${shop.phone}` : "",
          ];
    return lines.filter(Boolean).join("\n");
  };

  const renderSlipCanvasBlob = async (): Promise<Blob | null> => {
    const W = 900;
    const txRows = monthSummary.txList.slice(0, 5);
    const H = 980 + txRows.length * 44;
    const canvas = document.createElement("canvas");
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;

    // Background
    ctx.fillStyle = "#0B1120";
    ctx.fillRect(0, 0, W, H);

    // Main Card
    roundRectPath(ctx, 36, 36, W - 72, H - 72, 28);
    ctx.fillStyle = "#131C31";
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = "#24334F";
    ctx.stroke();

    // Top Accent Header Band
    roundRectPath(ctx, 36, 36, W - 72, 165, 28);
    const grad = ctx.createLinearGradient(36, 36, W - 36, 200);
    grad.addColorStop(0, "#059669");
    grad.addColorStop(1, "#0284C7");
    ctx.fillStyle = grad;
    ctx.fill();

    ctx.fillStyle = "#FFFFFF";
    ctx.font = "bold 36px system-ui, -apple-system, sans-serif";
    ctx.fillText(shop.name.slice(0, 32), 76, 108);

    ctx.fillStyle = "rgba(255,255,255,0.88)";
    ctx.font = "600 18px system-ui, -apple-system, sans-serif";
    ctx.fillText(
      `${lang === "bn" ? "মাসিক স্যালারি স্লিপ" : "MONTHLY SALARY SLIP"}  ·  ${displayLabelMonth}`,
      76,
      146
    );
    ctx.fillText(
      `${shop.address || shop.shopCode}${shop.phone ? `  ·  ${shop.phone}` : ""}`,
      76,
      178
    );

    // Employee Info Box
    roundRectPath(ctx, 72, 232, W - 144, 128, 18);
    ctx.fillStyle = "#0B1120";
    ctx.fill();
    ctx.strokeStyle = "#24334F";
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.fillStyle = "#34D399";
    ctx.font = "bold 14px system-ui, sans-serif";
    ctx.fillText(lang === "bn" ? "কর্মীর তথ্য" : "EMPLOYEE DETAILS", 100, 266);

    ctx.fillStyle = "#F8FAFC";
    ctx.font = "bold 26px system-ui, sans-serif";
    ctx.fillText(`${employee.name} (${employee.employeeCode})`, 100, 304);

    ctx.fillStyle = "#94A3B8";
    ctx.font = "500 17px system-ui, sans-serif";
    ctx.fillText(
      `${employee.position}  ·  ${employee.phone || "—"}  ·  ${employee.salaryType}`,
      100,
      336
    );

    // Attendance KPI row
    const kpis = [
      {
        label: lang === "bn" ? "উপস্থিত দিন" : "Present Days",
        value: formatNumber(monthSummary.presentDays, nf),
      },
      {
        label: lang === "bn" ? "মোট কর্মঘণ্টা" : "Total Hours",
        value: formatDurationCompact(monthSummary.totalMinutes, lang, nf),
      },
      {
        label: lang === "bn" ? "ওভারটাইম" : "Overtime",
        value: formatDurationCompact(monthSummary.overtimeMinutes, lang, nf),
      },
      {
        label: lang === "bn" ? "দেরি (দিন)" : "Late Days",
        value: formatNumber(monthSummary.lateDays, nf),
      },
    ];
    const boxW = (W - 144 - 36) / 4;
    kpis.forEach((k, idx) => {
      const bx = 72 + idx * (boxW + 12);
      roundRectPath(ctx, bx, 386, boxW, 88, 16);
      ctx.fillStyle = "#0F172A";
      ctx.fill();
      ctx.strokeStyle = "#24334F";
      ctx.stroke();

      ctx.fillStyle = "#94A3B8";
      ctx.font = "600 13px system-ui, sans-serif";
      ctx.fillText(k.label, bx + 16, 418);

      ctx.fillStyle = "#F8FAFC";
      ctx.font = "bold 22px system-ui, sans-serif";
      ctx.fillText(k.value, bx + 16, 452);
    });

    // Breakdown Table
    let y = 524;
    ctx.fillStyle = "#34D399";
    ctx.font = "bold 16px system-ui, sans-serif";
    ctx.fillText(lang === "bn" ? "বেতন ও কর্তনের হিসাব" : "EARNINGS & DEDUCTIONS", 76, y);
    y += 18;

    const rows = [
      {
        label: lang === "bn" ? "অর্জিত মূল বেতন (কাজের সময় অনুযায়ী)" : "Earned Base Wages",
        val: formatCurrencyBDT(monthSummary.earnedWages, nf, 0),
        color: "#F8FAFC",
      },
      {
        label: lang === "bn" ? "বোনাস ও সমন্বয়" : "Bonus & Adjustments",
        val: `+${formatCurrencyBDT(monthSummary.bonusBdt + monthSummary.adjustmentBdt, nf, 0)}`,
        color: "#34D399",
      },
      {
        label: lang === "bn" ? "ওভারটাইম ভাতা" : "Overtime Allowance",
        val: `+${formatCurrencyBDT(monthSummary.overtimeBonus, nf, 0)}`,
        color: "#38BDF8",
      },
      {
        label: lang === "bn" ? "জরিমানা / কর্তন" : "Fines & Deductions",
        val: `-${formatCurrencyBDT(monthSummary.fineBdt, nf, 0)}`,
        color: "#FB7185",
      },
      {
        label: lang === "bn" ? "অগ্রিম গ্রহণ (Advance)" : "Advance Taken",
        val: `-${formatCurrencyBDT(monthSummary.advanceBdt, nf, 0)}`,
        color: "#FBBF24",
      },
      {
        label: lang === "bn" ? "ইতিমধ্যে পরিশোধিত (Paid)" : "Already Paid",
        val: `-${formatCurrencyBDT(monthSummary.paidBdt, nf, 0)}`,
        color: "#CBD5E1",
      },
    ];

    rows.forEach((r) => {
      y += 46;
      ctx.strokeStyle = "#1E293B";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(76, y + 12);
      ctx.lineTo(W - 76, y + 12);
      ctx.stroke();

      ctx.fillStyle = "#CBD5E1";
      ctx.font = "500 18px system-ui, sans-serif";
      ctx.fillText(r.label, 76, y);

      ctx.fillStyle = r.color;
      ctx.font = "bold 20px system-ui, sans-serif";
      ctx.textAlign = "right";
      ctx.fillText(r.val, W - 76, y);
      ctx.textAlign = "left";
    });

    // Net Payable Box
    y += 42;
    roundRectPath(ctx, 72, y, W - 144, 96, 20);
    ctx.fillStyle = displayNetBalance >= 0 ? "rgba(16, 185, 129, 0.16)" : "rgba(244, 63, 94, 0.16)";
    ctx.fill();
    ctx.strokeStyle = displayNetBalance >= 0 ? "#10B981" : "#F43F5E";
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.fillStyle = "#CBD5E1";
    ctx.font = "bold 18px system-ui, sans-serif";
    ctx.fillText(lang === "bn" ? "নিট প্রাপ্য ব্যালেন্স" : "NET PAYABLE BALANCE", 104, y + 58);

    ctx.fillStyle = displayNetBalance >= 0 ? "#34D399" : "#FB7185";
    ctx.font = "bold 36px system-ui, sans-serif";
    ctx.textAlign = "right";
    ctx.fillText(formatCurrencyBDT(displayNetBalance, nf, 0), W - 104, y + 60);
    ctx.textAlign = "left";

    // Recent Payments with TxID
    if (txRows.length > 0) {
      y += 136;
      ctx.fillStyle = "#94A3B8";
      ctx.font = "bold 15px system-ui, sans-serif";
      ctx.fillText(lang === "bn" ? "সাম্প্রতিক লেনদেন ও রেফারেন্স" : "RECENT TRANSACTIONS & TXID", 76, y);
      txRows.forEach((t) => {
        y += 40;
        const txId = extractTxId(t.note);
        const dt = formatDateDhaka(getDhakaDateParts(t.createdAt).dateStr, lang, nf);
        ctx.fillStyle = "#CBD5E1";
        ctx.font = "500 15px system-ui, sans-serif";
        ctx.fillText(
          `${dt} · ${t.method}${txId ? ` · TxID: ${txId}` : ""} · ${t.type}`,
          76,
          y
        );
        ctx.fillStyle = "#F8FAFC";
        ctx.font = "bold 16px system-ui, sans-serif";
        ctx.textAlign = "right";
        ctx.fillText(formatCurrencyBDT(t.amountBdt, nf, 0), W - 76, y);
        ctx.textAlign = "left";
      });
    }

    // Footer
    ctx.fillStyle = "#64748B";
    ctx.font = "500 13px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(
      `Generated by SHOP TIME MASTER v3.0.0 · ${formatDateDhaka(getDhakaDateParts(Date.now()).dateStr, lang, nf)}`,
      W / 2,
      H - 58
    );

    return new Promise((resolve) => canvas.toBlob((blob) => resolve(blob), "image/png"));
  };

  const handleDownloadPng = async () => {
    setExporting(true);
    try {
      const blob = await renderSlipCanvasBlob();
      if (!blob) throw new Error("Canvas failed");
      const filename = `salary-slip-${employee.employeeCode}-${selectedMonth}.png`;
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 4000);
      onToast?.(
        lang === "bn"
          ? "স্যালারি স্লিপ (PNG ছবি) ডাউনলোড হয়েছে!"
          : "Salary slip PNG downloaded!"
      );
    } catch {
      onToast?.(lang === "bn" ? "ছবি তৈরি করা যায়নি।" : "Could not export image.");
    } finally {
      setExporting(false);
    }
  };

  const handleShareWhatsApp = async () => {
    setExporting(true);
    try {
      const text = buildShareText();
      const blob = await renderSlipCanvasBlob();
      if (blob && typeof navigator !== "undefined" && typeof navigator.share === "function") {
        const file = new File(
          [blob],
          `salary-slip-${employee.employeeCode}-${selectedMonth}.png`,
          { type: "image/png" }
        );
        const canShareFile =
          typeof navigator.canShare === "function" && navigator.canShare({ files: [file] });
        if (canShareFile) {
          await navigator.share({
            title: `${shop.name} — ${employee.name} Salary Slip`,
            text,
            files: [file],
          });
          return;
        }
        await navigator.share({
          title: `${shop.name} — ${employee.name} Salary Slip`,
          text,
        });
        return;
      }
      await navigator.clipboard.writeText(text);
      onToast?.(
        lang === "bn"
          ? "স্যালারি স্লিপের সারাংশ কপি হয়েছে — এখন WhatsApp-এ পেস্ট করুন!"
          : "Salary slip copied — paste directly into WhatsApp!"
      );
    } catch {
      try {
        await navigator.clipboard.writeText(buildShareText());
        onToast?.(
          lang === "bn"
            ? "স্যালারি স্লিপের সারাংশ কপি হয়েছে!"
            : "Salary slip summary copied!"
        );
      } catch {
        onToast?.(lang === "bn" ? "শেয়ার বা কপি করা যায়নি।" : "Could not share or copy.");
      }
    } finally {
      setExporting(false);
    }
  };

  const handleCopyText = async () => {
    try {
      await navigator.clipboard.writeText(buildShareText());
      onToast?.(
        lang === "bn" ? "স্যালারি স্লিপ কপি সম্পন্ন!" : "Salary slip text copied!"
      );
    } catch {
      onToast?.(lang === "bn" ? "কপি করা যায়নি।" : "Copy failed.");
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5 overflow-y-auto animate-stm-backdrop">
      <div className="w-full max-w-xl rounded-3xl border border-[#D5DFEC] dark:border-[#24334F] bg-white dark:bg-[#131C31] shadow-2xl overflow-hidden my-auto animate-stm-modal">
        {/* Top Bar */}
        <div className="bg-gradient-to-r from-emerald-600 to-sky-600 p-5 text-white flex items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider opacity-90">
              <FileText className="w-3.5 h-3.5" />
              <span>{lang === "bn" ? "মাসিক স্যালারি স্লিপ" : "Monthly Salary Slip"}</span>
            </div>
            <h2 className="text-xl font-extrabold leading-tight">{shop.name}</h2>
            <p className="text-xs opacity-90">
              {employee.name} ({employee.employeeCode}) · {employee.position}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="p-1.5 rounded-xl bg-white/15 hover:bg-white/25 transition-colors no-print"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-4 max-h-[72vh] overflow-y-auto">
          {/* Month selector */}
          <div className="flex items-center justify-between gap-3 no-print">
            <label className="text-xs font-semibold text-slate-500">
              {lang === "bn" ? "মাস নির্বাচন করুন" : "Select Month"}
            </label>
            <input
              type="month"
              value={selectedMonth}
              onChange={(e) => setSelectedMonth(e.target.value || defaultMonth)}
              className="h-9 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-xs font-mono-tabular"
            />
          </div>

          {/* KPI Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <div className="rounded-xl border border-[#D5DFEC] dark:border-[#24334F] bg-slate-50 dark:bg-[#0B1120] p-3">
              <div className="text-[10px] text-slate-500">{lang === "bn" ? "উপস্থিত" : "Present"}</div>
              <div className="text-base font-extrabold font-mono-tabular mt-0.5">
                {formatNumber(monthSummary.presentDays, nf)} {lang === "bn" ? "দিন" : "d"}
              </div>
            </div>
            <div className="rounded-xl border border-[#D5DFEC] dark:border-[#24334F] bg-slate-50 dark:bg-[#0B1120] p-3">
              <div className="text-[10px] text-slate-500">{lang === "bn" ? "মোট ঘণ্টা" : "Worked"}</div>
              <div className="text-base font-extrabold font-mono-tabular mt-0.5">
                {formatDurationCompact(monthSummary.totalMinutes, lang, nf)}
              </div>
            </div>
            <div className="rounded-xl border border-[#D5DFEC] dark:border-[#24334F] bg-slate-50 dark:bg-[#0B1120] p-3">
              <div className="text-[10px] text-slate-500">{lang === "bn" ? "ওভারটাইম" : "Overtime"}</div>
              <div className="text-base font-extrabold font-mono-tabular text-sky-500 mt-0.5">
                {formatDurationCompact(monthSummary.overtimeMinutes, lang, nf)}
              </div>
            </div>
            <div className="rounded-xl border border-[#D5DFEC] dark:border-[#24334F] bg-slate-50 dark:bg-[#0B1120] p-3">
              <div className="text-[10px] text-slate-500">{lang === "bn" ? "দেরি" : "Late"}</div>
              <div className="text-base font-extrabold font-mono-tabular text-amber-500 mt-0.5">
                {formatNumber(monthSummary.lateDays, nf)} {lang === "bn" ? "দিন" : "d"}
              </div>
            </div>
          </div>

          {/* Breakdown rows */}
          <div className="rounded-2xl border border-[#D5DFEC] dark:border-[#24334F] divide-y divide-slate-200 dark:divide-[#24334F] text-xs">
            <div className="flex items-center justify-between px-4 py-2.5">
              <span className="text-slate-600 dark:text-slate-300">{lang === "bn" ? "অর্জিত মূল বেতন" : "Earned Base Wages"}</span>
              <span className="font-bold font-mono-tabular">{formatCurrencyBDT(monthSummary.earnedWages, nf, 0)}</span>
            </div>
            <div className="flex items-center justify-between px-4 py-2.5">
              <span className="text-slate-600 dark:text-slate-300">{lang === "bn" ? "বোনাস ও সমন্বয়" : "Bonus & Adjustments"}</span>
              <span className="font-bold font-mono-tabular text-emerald-600 dark:text-[#34D399]">
                +{formatCurrencyBDT(monthSummary.bonusBdt + monthSummary.adjustmentBdt, nf, 0)}
              </span>
            </div>
            <div className="flex items-center justify-between px-4 py-2.5">
              <span className="text-slate-600 dark:text-slate-300">{lang === "bn" ? "ওভারটাইম ভাতা" : "Overtime Pay"}</span>
              <span className="font-bold font-mono-tabular text-sky-500">
                +{formatCurrencyBDT(monthSummary.overtimeBonus, nf, 0)}
              </span>
            </div>
            <div className="flex items-center justify-between px-4 py-2.5">
              <span className="text-slate-600 dark:text-slate-300">{lang === "bn" ? "জরিমানা / কর্তন" : "Fines & Cuts"}</span>
              <span className="font-bold font-mono-tabular text-rose-500">
                -{formatCurrencyBDT(monthSummary.fineBdt, nf, 0)}
              </span>
            </div>
            <div className="flex items-center justify-between px-4 py-2.5">
              <span className="text-slate-600 dark:text-slate-300">{lang === "bn" ? "অগ্রিম গ্রহণ" : "Advance Taken"}</span>
              <span className="font-bold font-mono-tabular text-amber-500">
                -{formatCurrencyBDT(monthSummary.advanceBdt, nf, 0)}
              </span>
            </div>
            <div className="flex items-center justify-between px-4 py-2.5">
              <span className="text-slate-600 dark:text-slate-300">{lang === "bn" ? "ইতিমধ্যে পরিশোধিত" : "Already Paid"}</span>
              <span className="font-bold font-mono-tabular text-slate-500">
                -{formatCurrencyBDT(monthSummary.paidBdt, nf, 0)}
              </span>
            </div>
          </div>

          {/* Net payable highlight */}
          <div
            className={`rounded-2xl border-2 p-4 flex items-center justify-between ${
              displayNetBalance >= 0
                ? "border-emerald-500/50 bg-emerald-500/10"
                : "border-rose-500/50 bg-rose-500/10"
            }`}
          >
            <div>
              <div className="text-[11px] font-bold text-slate-500 uppercase tracking-wide">
                {lang === "bn" ? "নিট প্রাপ্য ব্যালেন্স" : "Net Payable Balance"}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5 flex items-center gap-1">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                <span>{displayLabelMonth}</span>
              </div>
            </div>
            <div
              className={`text-2xl font-extrabold font-mono-tabular ${
                displayNetBalance >= 0 ? "text-emerald-600 dark:text-[#34D399]" : "text-rose-500"
              }`}
            >
              {formatCurrencyBDT(displayNetBalance, nf, 0)}
            </div>
          </div>

          {/* Recent Transactions & TxID */}
          {monthSummary.txList.length > 0 && (
            <div className="space-y-2">
              <div className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                {lang === "bn" ? "এই মাসের লেনদেন ও TxID" : "This Month Payments & TxID"}
              </div>
              <div className="divide-y divide-slate-200 dark:divide-[#24334F] rounded-xl border border-[#D5DFEC] dark:border-[#24334F] px-3">
                {monthSummary.txList.slice(0, 6).map((t) => {
                  const txId = extractTxId(t.note);
                  return (
                    <div key={t.id} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                      <div className="min-w-0">
                        <div className="font-semibold truncate">
                          {t.type} · {t.method}
                          {txId && (
                            <span className="ml-1.5 px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-600 dark:text-sky-300 font-mono-tabular text-[10px]">
                              TxID: {txId}
                            </span>
                          )}
                        </div>
                        <div className="text-[10px] text-slate-500 truncate">
                          {formatDateDhaka(getDhakaDateParts(t.createdAt).dateStr, lang, nf)} · {t.note || "—"}
                        </div>
                      </div>
                      <span className="font-bold font-mono-tabular shrink-0">
                        {formatCurrencyBDT(t.amountBdt, nf, 0)}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Action Buttons */}
        <div className="p-4 border-t border-[#D5DFEC] dark:border-[#24334F] bg-slate-50 dark:bg-[#0B1120] grid grid-cols-2 sm:grid-cols-4 gap-2 no-print">
          <button
            type="button"
            disabled={exporting}
            onClick={() => void handleShareWhatsApp()}
            className="min-h-[42px] px-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 col-span-2 sm:col-span-1"
          >
            <Share2 className="w-3.5 h-3.5" />
            <span>{lang === "bn" ? "WhatsApp শেয়ার" : "Share Slip"}</span>
          </button>
          <button
            type="button"
            disabled={exporting}
            onClick={() => void handleDownloadPng()}
            className="min-h-[42px] px-3 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{lang === "bn" ? "ছবি সেভ" : "Save PNG"}</span>
          </button>
          <button
            type="button"
            onClick={() => void handleCopyText()}
            className="min-h-[42px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold inline-flex items-center justify-center gap-1.5"
          >
            <Copy className="w-3.5 h-3.5" />
            <span>{lang === "bn" ? "কপি" : "Copy"}</span>
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="min-h-[42px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold inline-flex items-center justify-center gap-1.5"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>{lang === "bn" ? "PDF / প্রিন্ট" : "Print/PDF"}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
