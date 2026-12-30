import { useCallback, useEffect, useState } from "react";

interface BeforeInstallPromptEvent extends Event {
  readonly platforms: string[];
  readonly userChoice: Promise<{
    outcome: "accepted" | "dismissed";
    platform: string;
  }>;
  prompt(): Promise<void>;
}

function checkIsStandalone(): boolean {
  if (typeof window === "undefined") return false;
  const hasNativeBridge = Boolean(
    (window as unknown as { AndroidBridge?: { isNativeApp?: () => boolean } }).AndroidBridge?.isNativeApp?.()
  );
  return (
    hasNativeBridge ||
    window.matchMedia("(display-mode: standalone)").matches ||
    window.matchMedia("(display-mode: fullscreen)").matches ||
    (window.navigator as { standalone?: boolean }).standalone === true
  );
}

function checkIsIOS(): boolean {
  if (typeof window === "undefined") return false;
  return /iphone|ipad|ipod/i.test(window.navigator.userAgent);
}

function checkIsEmbeddedIframe(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

import { isNativeNetworkAvailable, isStandaloneLoopbackApp } from "../utils/antiCheat";

async function probeRealInternet(timeoutMs = 4000): Promise<boolean> {
  if (typeof window === "undefined") return true;
  if (typeof navigator !== "undefined" && !navigator.onLine) return false;
  if (isNativeNetworkAvailable() === false) return false;

  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    if (isStandaloneLoopbackApp()) {
      // Inside standalone APK loopback (127.0.0.1), ping lightweight public endpoint in no-cors mode
      // so "Wi-Fi connected with NO internet" is accurately caught.
      await fetch(`https://www.gstatic.com/generate_204?t=${Date.now()}`, {
        method: "GET",
        mode: "no-cors",
        cache: "no-store",
        signal: controller.signal,
      });
      return true;
    }
    const res = await fetch(`/api/v2/time?t=${Date.now()}`, {
      method: "GET",
      cache: "no-store",
      signal: controller.signal,
    });
    // Any HTTP response means the network path to the app server is alive
    return res.status > 0;
  } catch {
    return false;
  } finally {
    window.clearTimeout(timer);
  }
}

export function useOnlineStatus(): boolean {
  const computeFastOnline = () => {
    const browserOnline = typeof navigator !== "undefined" ? navigator.onLine : true;
    const nativeOnline = isNativeNetworkAvailable();
    if (nativeOnline === false) return false;
    return browserOnline;
  };

  const [isOnline, setIsOnline] = useState(computeFastOnline);

  useEffect(() => {
    let active = true;
    let failCount = 0;
    let probing = false;

    const runProbe = async (immediateFail = false) => {
      if (!active || probing) return;
      const fast = computeFastOnline();
      if (!fast) {
        failCount = 2;
        if (active) setIsOnline(false);
        return;
      }
      probing = true;
      try {
        const reachable = await probeRealInternet();
        if (!active) return;
        if (reachable) {
          failCount = 0;
          setIsOnline(true);
        } else {
          failCount += 1;
          if (immediateFail || failCount >= 2) {
            setIsOnline(false);
          }
        }
      } finally {
        probing = false;
      }
    };

    const handleOnline = () => {
      void runProbe(false);
    };
    const handleOffline = () => {
      failCount = 2;
      setIsOnline(false);
    };
    const handleVisibility = () => {
      if (document.visibilityState === "visible") {
        void runProbe(false);
      }
    };
    const handleManualRetry = () => {
      void runProbe(true);
    };

    void runProbe(false);
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    document.addEventListener("visibilitychange", handleVisibility);
    window.addEventListener("stm-recheck-network", handleManualRetry);
    const interval = window.setInterval(() => {
      if (document.visibilityState === "visible" || !computeFastOnline()) {
        void runProbe(false);
      }
    }, 10_000);

    return () => {
      active = false;
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
      document.removeEventListener("visibilitychange", handleVisibility);
      window.removeEventListener("stm-recheck-network", handleManualRetry);
      window.clearInterval(interval);
    };
  }, []);

  return isOnline;
}

export function triggerNetworkRecheck(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("stm-recheck-network"));
  }
}

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState(checkIsStandalone);
  const [isIOS] = useState(checkIsIOS);
  const [isEmbedded] = useState(checkIsEmbeddedIframe);
  const [installOutcome, setInstallOutcome] = useState<"idle" | "accepted" | "dismissed">("idle");

  useEffect(() => {
    const handleBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };

    const handleInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
      setInstallOutcome("accepted");
    };

    const mediaQuery = window.matchMedia("(display-mode: standalone)");
    const handleModeChange = (e: MediaQueryListEvent) => {
      if (e.matches) setIsInstalled(true);
    };

    window.addEventListener("beforeinstallprompt", handleBeforeInstall);
    window.addEventListener("appinstalled", handleInstalled);
    mediaQuery.addEventListener("change", handleModeChange);

    return () => {
      window.removeEventListener("beforeinstallprompt", handleBeforeInstall);
      window.removeEventListener("appinstalled", handleInstalled);
      mediaQuery.removeEventListener("change", handleModeChange);
    };
  }, []);

  const promptInstall = useCallback(async (): Promise<"accepted" | "dismissed" | "manual"> => {
    if (!deferredPrompt) {
      return "manual";
    }
    await deferredPrompt.prompt();
    const choice = await deferredPrompt.userChoice;
    setInstallOutcome(choice.outcome);
    if (choice.outcome === "accepted") {
      setDeferredPrompt(null);
    }
    return choice.outcome;
  }, [deferredPrompt]);

  return {
    canNativeInstall: Boolean(deferredPrompt),
    isInstalled,
    isIOS,
    isEmbedded,
    installOutcome,
    promptInstall,
  };
}
