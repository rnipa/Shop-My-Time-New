import { createRoot } from "react-dom/client";
import { registerSW } from "virtual:pwa-register";
import App from "./App.tsx";
import { ApkAuthBridge } from "./components/ApkAuthBridge.tsx";
import { ErrorBoundary } from "./components/ErrorBoundary.tsx";
import "./index.css";

const isNativeApk = Boolean(
  (window as unknown as { AndroidBridge?: { isNativeApp?: () => boolean } }).AndroidBridge?.isNativeApp?.()
);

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
  <ErrorBoundary>
    {isApkAuthBridge ? <ApkAuthBridge /> : <App />}
  </ErrorBoundary>
);
