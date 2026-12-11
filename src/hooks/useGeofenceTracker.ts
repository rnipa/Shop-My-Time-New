import { useCallback, useEffect, useRef, useState } from "react";
import { putItem, uid } from "../db/indexedDb";
import {
  AppPreferences,
  LocationEvent,
  NotificationSetting,
  Shop,
  TimeSession,
} from "../types/domain";
import { haversineDistanceMeters } from "../utils/dhakaTime";
import { triggerSystemNotification } from "../utils/notifications";

export interface GeofenceState {
  permissionStatus: "granted" | "denied" | "prompt" | "unsupported";
  currentDistanceMeters: number | null;
  currentAccuracyMeters: number | null;
  isInsideGeofence: boolean | null;
  lastFixAt: number | null;
  pendingTransition: {
    type: "ENTER" | "EXIT";
    detectedAt: number;
    confirmAt: number;
  } | null;
  errorMessage: string | null;
  accuracyWarning: string | null;
  refreshing: boolean;
  manualCheckoutPaused: boolean;
  refreshGpsNow: () => void;
  resumeAutoCheckIn: () => void;
}

const MAX_ACCEPTABLE_ACCURACY_M = 300;
const MAX_PASSIVE_ENTER_ACCURACY_M = 65;
const TRANSITION_COOLDOWN_MS = 15000;

export function sendBrowserNotification(
  title: string,
  body: string,
  settings: NotificationSetting[],
  type: NotificationSetting["type"],
  severity: "info" | "success" | "warning" = "info"
) {
  void triggerSystemNotification({
    title,
    body,
    type,
    settings,
    severity,
  });
}

export function useGeofenceTracker(params: {
  shop: Shop | null;
  prefs: AppPreferences;
  activeSession: TimeSession | null;
  notificationSettings: NotificationSetting[];
  manualCheckoutPaused?: boolean;
  onResumeAutoCheckIn?: () => void;
  onTriggerAutoCheckIn: (event: LocationEvent) => Promise<void>;
  onTriggerAutoCheckOut: (event: LocationEvent) => Promise<void>;
  onNewPendingEvent: () => Promise<void>;
}) {
  const [state, setState] = useState<Omit<GeofenceState, "refreshGpsNow" | "manualCheckoutPaused" | "resumeAutoCheckIn">>({
    permissionStatus:
      typeof navigator !== "undefined" && "geolocation" in navigator ? "prompt" : "unsupported",
    currentDistanceMeters: null,
    currentAccuracyMeters: null,
    isInsideGeofence: null,
    lastFixAt: null,
    pendingTransition: null,
    errorMessage: null,
    accuracyWarning: null,
    refreshing: false,
  });

  const pendingTimerRef = useRef<number | null>(null);
  const lastCommittedRef = useRef<{ type: "ENTER" | "EXIT"; at: number } | null>(null);
  const paramsRef = useRef(params);
  paramsRef.current = params;

  const processPosition = useCallback((pos: GeolocationPosition) => {
    const latest = paramsRef.current;
    if (!latest.shop || latest.shop.latitude === null || latest.shop.longitude === null) return;

    const dist = haversineDistanceMeters(
      pos.coords.latitude,
      pos.coords.longitude,
      latest.shop.latitude,
      latest.shop.longitude
    );
    const accuracy = pos.coords.accuracy ?? 50;
    const effectiveRadius = Math.max(5, latest.shop.geofenceRadius || 15);
    const exitBuffer = Math.min(12, Math.max(4, Math.round(effectiveRadius * 0.5)));
    const hasActive = Boolean(latest.activeSession);
    const isInside = hasActive ? dist <= effectiveRadius + exitBuffer : dist <= effectiveRadius;
    const noisy = accuracy > MAX_ACCEPTABLE_ACCURACY_M;

    setState((s) => ({
      ...s,
      permissionStatus: "granted",
      currentDistanceMeters: Math.round(dist),
      currentAccuracyMeters: Math.round(accuracy),
      isInsideGeofence: isInside,
      lastFixAt: pos.timestamp || Date.now(),
      errorMessage: null,
      refreshing: false,
      accuracyWarning: noisy
        ? latest.prefs.language === "bn"
          ? `জিপিএস সিগন্যাল দুর্বল (±${Math.round(accuracy)} মি.) — ভালো সিগন্যালের জন্য অপেক্ষা চলছে`
          : `Weak GPS signal (±${Math.round(accuracy)}m accuracy) — waiting for clearer fix`
        : null,
    }));

    if (!latest.prefs.gpsEnabled || latest.prefs.gpsPaused) return;
    if (noisy) return;

    const desiredTransition: "ENTER" | "EXIT" | null =
      isInside && !hasActive
        ? latest.manualCheckoutPaused || accuracy > MAX_PASSIVE_ENTER_ACCURACY_M
          ? null
          : "ENTER"
        : !isInside && hasActive
          ? "EXIT"
          : null;

    if (!desiredTransition) {
      if (pendingTimerRef.current) {
        window.clearTimeout(pendingTimerRef.current);
        pendingTimerRef.current = null;
        setState((s) => ({ ...s, pendingTransition: null }));
      }
      return;
    }

    // Short cooldown prevents rapid back-to-back duplicate fires if DB refresh is still settling
    if (
      lastCommittedRef.current &&
      lastCommittedRef.current.type === desiredTransition &&
      Date.now() - lastCommittedRef.current.at < TRANSITION_COOLDOWN_MS
    ) {
      return;
    }

    setState((prev) => {
      if (prev.pendingTransition?.type === desiredTransition && pendingTimerRef.current) {
        return prev;
      }
      if (pendingTimerRef.current) {
        window.clearTimeout(pendingTimerRef.current);
      }
      const delayMs = Math.max(5, latest.prefs.gpsConfirmationDelaySec || 20) * 1000;
      const now = Date.now();
      const capturedLat = pos.coords.latitude;
      const capturedLng = pos.coords.longitude;
      const capturedDist = Math.round(dist);
      const capturedAcc = Math.round(accuracy);

      pendingTimerRef.current = window.setTimeout(async () => {
        pendingTimerRef.current = null;
        const current = paramsRef.current;

        // Re-verify session state right before committing
        const stillNeedsTransition =
          (desiredTransition === "ENTER" && !current.activeSession && !current.manualCheckoutPaused) ||
          (desiredTransition === "EXIT" && Boolean(current.activeSession));

        if (!stillNeedsTransition || !current.prefs.gpsEnabled || current.prefs.gpsPaused) {
          setState((s) => ({ ...s, pendingTransition: null }));
          return;
        }

        const event: LocationEvent = {
          id: uid("loc"),
          timestamp: Date.now(),
          eventType: desiredTransition,
          latitude: capturedLat,
          longitude: capturedLng,
          accuracy: capturedAcc,
          source: "GPS",
          status: current.prefs.gpsAutoConfirm ? "AUTO_APPLIED" : "PENDING_REVIEW",
          distanceMeters: capturedDist,
          note:
            desiredTransition === "ENTER"
              ? "Geofence arrival confirmed"
              : "Geofence departure confirmed",
        };
        await putItem("locationEvents", event);
        lastCommittedRef.current = { type: desiredTransition, at: Date.now() };

        const isBn = current.prefs.language === "bn";
        const shopName = current.shop?.name || "SHOP TIME MASTER";

        if (current.prefs.gpsAutoConfirm) {
          if (desiredTransition === "ENTER") {
            await current.onTriggerAutoCheckIn(event);
            await triggerSystemNotification({
              title: isBn ? `${shopName} — অটো Check In সম্পন্ন` : `${shopName} — Auto Checked In`,
              body: isBn
                ? `দোকানের সীমানায় (${capturedDist} মি.) প্রবেশ করায় স্বয়ংক্রিয় Check In হয়েছে।`
                : `Automatically checked in at shop geofence (${capturedDist}m).`,
              type: "GPS_ARRIVAL",
              settings: current.notificationSettings,
              severity: "success",
              tag: "stm-gps-checkin",
            });
          } else {
            await current.onTriggerAutoCheckOut(event);
            await triggerSystemNotification({
              title: isBn ? `${shopName} — অটো Check Out সম্পন্ন` : `${shopName} — Auto Checked Out`,
              body: isBn
                ? `দোকানের সীমানা থেকে বাইরে (${capturedDist} মি.) যাওয়ায় স্বয়ংক্রিয় Check Out হয়েছে।`
                : `Automatically checked out after leaving shop perimeter (${capturedDist}m).`,
              type: "GPS_DEPARTURE",
              settings: current.notificationSettings,
              severity: "warning",
              tag: "stm-gps-checkout",
            });
          }
        } else {
          await triggerSystemNotification({
            title: isBn
              ? desiredTransition === "ENTER"
                ? "আপনি কি দোকানে পৌঁছেছেন?"
                : "আপনি কি দোকান থেকে বের হয়েছেন?"
              : desiredTransition === "ENTER"
                ? "Arrived at Shop?"
                : "Left Shop Geofence?",
            body: isBn
              ? desiredTransition === "ENTER"
                ? "দোকানের জিওফেন্সে প্রবেশ শনাক্ত হয়েছে। ট্র্যাকিং শুরু করবেন?"
                : "দোকানের সীমানা থেকে প্রস্থান শনাক্ত হয়েছে। সেশন বন্ধ করবেন?"
              : desiredTransition === "ENTER"
                ? "You entered the shop geofence. Start tracking?"
                : "You exited the shop geofence. Close active session?",
            type: desiredTransition === "ENTER" ? "GPS_ARRIVAL" : "GPS_DEPARTURE",
            settings: current.notificationSettings,
            severity: desiredTransition === "ENTER" ? "success" : "warning",
            requireInteraction: true,
          });
          await current.onNewPendingEvent();
        }
        setState((s) => ({ ...s, pendingTransition: null }));
      }, delayMs);

      return {
        ...prev,
        pendingTransition: {
          type: desiredTransition,
          detectedAt: now,
          confirmAt: now + delayMs,
        },
      };
    });
  }, []);

  const refreshGpsNow = useCallback(() => {
    if (typeof navigator === "undefined" || !("geolocation" in navigator)) {
      setState((s) => ({ ...s, permissionStatus: "unsupported" }));
      return;
    }
    setState((s) => ({ ...s, refreshing: true, errorMessage: null }));
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const latest = paramsRef.current;
        if (latest.shop && latest.shop.latitude !== null && latest.shop.longitude !== null) {
          processPosition(pos);
        } else {
          setState((s) => ({
            ...s,
            permissionStatus: "granted",
            currentAccuracyMeters: Math.round(pos.coords.accuracy ?? 50),
            lastFixAt: pos.timestamp || Date.now(),
            refreshing: false,
          }));
        }
      },
      (err) => {
        setState((s) => ({
          ...s,
          refreshing: false,
          permissionStatus: err.code === 1 ? "denied" : s.permissionStatus,
          errorMessage: err.message,
        }));
      },
      { enableHighAccuracy: true, maximumAge: 0, timeout: 15000 }
    );
  }, [processPosition]);

  useEffect(() => {
    if (typeof navigator !== "undefined" && "permissions" in navigator) {
      navigator.permissions
        .query({ name: "geolocation" })
        .then((res) => {
          setState((s) => ({ ...s, permissionStatus: res.state }));
          res.onchange = () => {
            setState((s) => ({ ...s, permissionStatus: res.state }));
          };
        })
        .catch(() => {});
    }
  }, []);

  useEffect(() => {
    const { shop, prefs } = params;
    if (
      !prefs.gpsEnabled ||
      prefs.gpsPaused ||
      !shop ||
      shop.latitude === null ||
      shop.longitude === null ||
      typeof navigator === "undefined" ||
      !("geolocation" in navigator)
    ) {
      if (pendingTimerRef.current) {
        window.clearTimeout(pendingTimerRef.current);
        pendingTimerRef.current = null;
      }
      setState((s) => ({ ...s, pendingTransition: null }));
      return;
    }

    // Immediate fix on mount/settings update + continuous watch
    navigator.geolocation.getCurrentPosition(
      processPosition,
      () => {},
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 12000 }
    );

    const watchId = navigator.geolocation.watchPosition(
      processPosition,
      (err) => {
        setState((s) => ({
          ...s,
          permissionStatus: err.code === 1 ? "denied" : s.permissionStatus,
          errorMessage: err.message,
        }));
      },
      {
        enableHighAccuracy: true,
        maximumAge: 10000,
        timeout: 20000,
      }
    );

    return () => {
      navigator.geolocation.clearWatch(watchId);
      if (pendingTimerRef.current) {
        window.clearTimeout(pendingTimerRef.current);
        pendingTimerRef.current = null;
      }
    };
  }, [
    params.prefs.gpsEnabled,
    params.prefs.gpsPaused,
    params.shop?.id,
    params.shop?.latitude,
    params.shop?.longitude,
    params.shop?.geofenceRadius,
    processPosition,
  ]);

  const resumeAutoCheckIn = useCallback(() => {
    paramsRef.current.onResumeAutoCheckIn?.();
  }, []);

  return {
    ...state,
    manualCheckoutPaused: Boolean(params.manualCheckoutPaused),
    refreshGpsNow,
    resumeAutoCheckIn,
  };
}
