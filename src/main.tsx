import { createRoot } from "react-dom/client";
import { MotionConfig } from "motion/react";
import { registerSW } from "virtual:pwa-register";
import App from "./App.tsx";
import { ApkAuthBridge } from "./components/ApkAuthBridge.tsx";
import { ErrorBoundary } from "./components/ErrorBoundary.tsx";
import { applyColorPalette, getStoredColorPalette } from "./utils/themePalette.ts";
import "./index.css";

applyColorPalette(getStoredColorPalette());

const bridge = (
  window as unknown as {
    AndroidBridge?: {
      isNativeApp?: () => boolean;
      hasNativeInsetsApplied?: () => boolean;
    };
  }
).AndroidBridge;

const isNativeApk = Boolean(bridge?.isNativeApp?.());

if (isNativeApk && !bridge?.hasNativeInsetsApplied?.()) {
  document.documentElement.style.setProperty("--stm-safe-top", "max(env(safe-area-inset-top, 0px), 34px)");
}

if (!isNativeApk) {
  registerSW({
    immediate: true,
    onRegisteredSW(_swUrl, registration) {
      if (registration) {
        window.setInterval(() => {
          registration.update().catch(() => {});
        }, 60 * 60 * 1000);
      }
    },
    onRegisterError() {
      // Silent fallback when running in environments without SW support
    },
  });
}

const isApkAuthBridge =
  typeof window !== "undefined" && new URLSearchParams(window.location.search).get("apk_auth") === "1";

createRoot(document.getElementById("root")!).render(
  <MotionConfig reducedMotion="user">
    <ErrorBoundary>
      {isApkAuthBridge ? <ApkAuthBridge /> : <App />}
    </ErrorBoundary>
  </MotionConfig>
);
