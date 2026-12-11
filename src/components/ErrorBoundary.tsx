import React from "react";
import { AlertTriangle, RotateCcw } from "lucide-react";
import { FirestoreErrorInfo } from "../firebase/firebase";

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
  parsedInfo: FirestoreErrorInfo | null;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = {
      hasError: false,
      message: "",
      parsedInfo: null,
    };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    let parsedInfo: FirestoreErrorInfo | null = null;
    try {
      const candidate = JSON.parse(error.message);
      if (candidate && typeof candidate === "object" && "operationType" in candidate) {
        parsedInfo = candidate as FirestoreErrorInfo;
      }
    } catch {
      // plain error
    }
    return {
      hasError: true,
      message: parsedInfo ? parsedInfo.error : error.message || "Unexpected application error",
      parsedInfo,
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error("App ErrorBoundary caught:", error, info);
  }

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const isPerm =
      this.state.message.toLowerCase().includes("permission") ||
      this.state.message.toLowerCase().includes("insufficient");

    return (
      <div className="min-h-screen bg-[#090D0B] text-zinc-100 flex items-center justify-center p-6">
        <div className="w-full max-w-md rounded-2xl border border-rose-500/35 bg-[#111714] p-6 space-y-4">
          <div className="flex items-center gap-3 text-rose-400">
            <div className="w-10 h-10 rounded-xl bg-rose-500/15 flex items-center justify-center shrink-0">
              <AlertTriangle className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-base font-bold">
                {isPerm ? "অনুমতি বা নিরাপত্তা ত্রুটি / Access Error" : "অ্যাপ্লিকেশন ত্রুটি / Error"}
              </h1>
              <p className="text-xs text-zinc-400">SHOP TIME MASTER</p>
            </div>
          </div>

          <div className="rounded-xl border border-zinc-800 bg-[#090D0B] p-3 text-xs font-mono-tabular text-zinc-300 space-y-1 break-words">
            <div>{this.state.message}</div>
            {this.state.parsedInfo && (
              <div className="text-[11px] text-zinc-500 pt-1">
                {this.state.parsedInfo.operationType.toUpperCase()} · {this.state.parsedInfo.path ?? "-"}
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => {
              this.setState({ hasError: false, message: "", parsedInfo: null });
              window.location.reload();
            }}
            className="w-full min-h-[44px] rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-semibold flex items-center justify-center gap-2"
          >
            <RotateCcw className="w-4 h-4" />
            <span>রিলোড করুন / Reload App</span>
          </button>
        </div>
      </div>
    );
  }
}
