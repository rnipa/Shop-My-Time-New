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

import { isNativeNetworkAvailable } from "../utils/antiCheat";

export function useOnlineStatus(): boolean {
  const computeOnline = () => {
    const browserOnline = typeof navigator !== "undefined" ? navigator.onLine : true;
    const nativeOnline = isNativeNetworkAvailable();
    if (nativeOnline === false) return false;
    return browserOnline;
  };

  const [isOnline, setIsOnline] = useState(computeOnline);

  useEffect(() => {
    const syncStatus = () => setIsOnline(computeOnline());
    window.addEventListener("online", syncStatus);
    window.addEventListener("offline", syncStatus);
    document.addEventListener("visibilitychange", syncStatus);
    const interval = window.setInterval(syncStatus, 4000);
    return () => {
      window.removeEventListener("online", syncStatus);
      window.removeEventListener("offline", syncStatus);
      document.removeEventListener("visibilitychange", syncStatus);
      window.clearInterval(interval);
    };
  }, []);

  return isOnline;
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
