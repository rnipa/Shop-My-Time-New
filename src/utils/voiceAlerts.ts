import { useEffect, useState } from "react";
import { LanguageCode } from "../types/domain";

const VOICE_ALERT_STORAGE_KEY = "stm_voice_alerts_enabled_v1";
const VOICE_EVENT_NAME = "stm-voice-alerts-change";

export type AlertToneKind = "checkin" | "checkout" | "urgent" | "notice" | "request";

let sharedAudioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const Ctx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  try {
    if (!sharedAudioCtx) {
      sharedAudioCtx = new Ctx();
    }
    if (sharedAudioCtx.state === "suspended") {
      void sharedAudioCtx.resume().catch(() => undefined);
    }
    return sharedAudioCtx;
  } catch {
    return null;
  }
}

export function isVoiceAlertsEnabled(): boolean {
  if (typeof window === "undefined") return true;
  try {
    const raw = window.localStorage.getItem(VOICE_ALERT_STORAGE_KEY);
    if (raw === null) return true;
    return raw === "1";
  } catch {
    return true;
  }
}

export function setVoiceAlertsEnabled(enabled: boolean): void {
  try {
    window.localStorage.setItem(VOICE_ALERT_STORAGE_KEY, enabled ? "1" : "0");
  } catch {
    // ignore storage errors
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(VOICE_EVENT_NAME, { detail: enabled }));
  }
}

export function useVoiceAlertsEnabled(): [boolean, (next: boolean) => void] {
  const [enabled, setEnabled] = useState<boolean>(() => isVoiceAlertsEnabled());

  useEffect(() => {
    const onChange = (e: Event) => {
      const ce = e as CustomEvent<boolean>;
      if (typeof ce.detail === "boolean") setEnabled(ce.detail);
    };
    window.addEventListener(VOICE_EVENT_NAME, onChange);
    return () => window.removeEventListener(VOICE_EVENT_NAME, onChange);
  }, []);

  const update = (next: boolean) => {
    setVoiceAlertsEnabled(next);
    setEnabled(next);
  };

  return [enabled, update];
}

/**
 * Synthesizes crisp offline notification tones via Web Audio API.
 * Works inside both web browsers and Android WebView APKs without any audio file downloads.
 */
export function playAlertChime(kind: AlertToneKind, force = false): void {
  if (!force && !isVoiceAlertsEnabled()) return;
  const ctx = getAudioContext();
  if (!ctx) return;

  const now = ctx.currentTime;
  const playTone = (
    freq: number,
    startOffset: number,
    duration: number,
    type: OscillatorType = "sine",
    gainPeak = 0.14
  ) => {
    try {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now + startOffset);
      gain.gain.setValueAtTime(0.0001, now + startOffset);
      gain.gain.exponentialRampToValueAtTime(gainPeak, now + startOffset + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + startOffset + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + startOffset);
      osc.stop(now + startOffset + duration + 0.03);
    } catch {
      // ignore oscillator failures
    }
  };

  if (kind === "checkin") {
    playTone(587.33, 0, 0.16, "triangle", 0.14); // D5
    playTone(880, 0.13, 0.24, "sine", 0.15); // A5
  } else if (kind === "checkout") {
    playTone(783.99, 0, 0.16, "triangle", 0.13); // G5
    playTone(523.25, 0.14, 0.26, "sine", 0.14); // C5
  } else if (kind === "urgent") {
    playTone(880, 0, 0.18, "sawtooth", 0.1);
    playTone(1046.5, 0.22, 0.18, "sawtooth", 0.1);
    playTone(880, 0.44, 0.24, "sawtooth", 0.11);
  } else if (kind === "request") {
    playTone(659.25, 0, 0.15, "sine", 0.13);
    playTone(987.77, 0.12, 0.2, "sine", 0.12);
  } else {
    playTone(698.46, 0, 0.18, "sine", 0.12);
  }
}

/**
 * Announces short real-time event copy using Web Speech API (prefers bn-BD / bn-IN for Bengali).
 * Fails silently when the device lacks speech synthesis support.
 */
export function speakVoiceAlert(
  text: string,
  lang: LanguageCode = "bn",
  force = false
): void {
  if (!force && !isVoiceAlertsEnabled()) return;
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
  const trimmed = text.trim();
  if (!trimmed) return;

  try {
    const synth = window.speechSynthesis;
    const voices = synth.getVoices?.() ?? [];
    const targetPrefix = lang === "bn" ? "bn" : "en";
    const matchingVoice =
      voices.find((v) => v.lang.toLowerCase() === (lang === "bn" ? "bn-bd" : "en-us")) ||
      voices.find((v) => v.lang.toLowerCase().startsWith(targetPrefix));

    // Only cancel previous non-urgent utterance if queue is stuck
    if (synth.speaking) {
      synth.cancel();
    }

    const utter = new SpeechSynthesisUtterance(trimmed);
    utter.lang = matchingVoice?.lang || (lang === "bn" ? "bn-BD" : "en-US");
    if (matchingVoice) utter.voice = matchingVoice;
    utter.rate = lang === "bn" ? 0.96 : 1.0;
    utter.pitch = 1.0;
    utter.volume = 0.95;
    synth.speak(utter);
  } catch {
    // Graceful fallback: chime already fired
  }
}

/**
 * Convenience helper: plays chime + optional voice announcement together.
 */
export function triggerVoiceAlert(
  kind: AlertToneKind,
  spokenText: string,
  lang: LanguageCode = "bn",
  force = false
): void {
  playAlertChime(kind, force);
  window.setTimeout(() => speakVoiceAlert(spokenText, lang, force), 220);
}
