import React, { useState } from "react";
import { GoogleAuthProvider, signInWithPopup } from "firebase/auth";
import { ArrowRight, CheckCircle2, LogIn, Shield, Store } from "lucide-react";
import { auth, googleProvider } from "../firebase/firebase";

export const ApkAuthBridge: React.FC = () => {
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [deepLinkUrl, setDeepLinkUrl] = useState<string | null>(null);
  const [signedInEmail, setSignedInEmail] = useState<string | null>(null);

  const handleChromeGoogleSignIn = async () => {
    setLoading(true);
    setErrorMsg("");
    try {
      const result = await signInWithPopup(auth, googleProvider);
      const cred = GoogleAuthProvider.credentialFromResult(result);
      const idToken = cred?.idToken ?? "";
      const accessToken = cred?.accessToken ?? "";

      if (!idToken && !accessToken) {
        throw new Error("Could not retrieve Google sign-in token. Please try again.");
      }

      const link = `shoptimemaster://auth#id_token=${encodeURIComponent(
        idToken
      )}&access_token=${encodeURIComponent(accessToken)}`;

      setSignedInEmail(result.user.email ?? result.user.displayName ?? "Google Account");
      setDeepLinkUrl(link);

      // Attempt automatic redirect back to Android APK
      window.location.href = link;
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Google Sign-In failed");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#090D0B] text-zinc-100 flex items-center justify-center p-5">
      <div className="w-full max-w-md rounded-2xl border border-zinc-800 bg-[#111714] p-7 space-y-5 shadow-xl">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-xl bg-emerald-500/15 text-emerald-400 flex items-center justify-center shrink-0">
            <Store className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-lg font-bold tracking-tight">SHOP TIME MASTER</h1>
            <p className="text-xs text-zinc-400">
              Android APK Google Sign-In Bridge
            </p>
          </div>
        </div>

        {deepLinkUrl ? (
          <div className="space-y-4">
            <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 p-4 space-y-1.5">
              <div className="flex items-center gap-2 text-emerald-400 text-sm font-bold">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>সাইন-ইন সম্পন্ন! ({signedInEmail})</span>
              </div>
              <p className="text-xs text-zinc-300 leading-relaxed">
                স্বয়ংক্রিয়ভাবে অ্যাপে ফিরে না গেলে নিচের সবুজ বোতামে ট্যাপ করুন।
              </p>
            </div>

            <a
              href={deepLinkUrl}
              className="w-full min-h-[48px] rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-bold inline-flex items-center justify-center gap-2"
            >
              <span>SHOP TIME MASTER অ্যাপে ফিরে যান</span>
              <ArrowRight className="w-4 h-4" />
            </a>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="rounded-xl border border-zinc-800 bg-[#090D0B] p-4 space-y-2 text-xs text-zinc-300 leading-relaxed">
              <div className="flex items-center gap-2 text-emerald-400 font-semibold">
                <Shield className="w-4 h-4 shrink-0" />
                <span>নিরাপদ Google সাইন-ইন</span>
              </div>
              <p>
                আপনার অ্যান্ড্রয়েড অ্যাপে অ্যাডমিন ও কর্মচারী প্যানেল আনলক করতে Chrome থেকে Google অ্যাকাউন্ট দিয়ে সাইন-ইন করুন। সাইন-ইন শেষ হলে স্বয়ংক্রিয়ভাবে অ্যাপে ফিরে যাবে।
              </p>
            </div>

            {errorMsg && (
              <p className="text-xs text-rose-400 bg-rose-500/10 border border-rose-500/30 rounded-xl p-3">
                {errorMsg}
              </p>
            )}

            <button
              type="button"
              disabled={loading}
              onClick={handleChromeGoogleSignIn}
              className="w-full min-h-[48px] rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-bold inline-flex items-center justify-center gap-2 disabled:opacity-60"
            >
              <LogIn className="w-4 h-4" />
              <span>
                {loading
                  ? "Google সাইন-ইন খোলা হচ্ছে..."
                  : "Google দিয়ে চালিয়ে যান / Continue with Google"}
              </span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
