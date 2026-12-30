export type ColorPaletteId = "indigo" | "graphite" | "teal";

export const COLOR_PALETTE_STORAGE_KEY = "stm_color_palette_v1";

export interface ColorPaletteOption {
  id: ColorPaletteId;
  labelBn: string;
  labelEn: string;
  descBn: string;
  descEn: string;
  swatchPrimary: string;
  swatchSecondary: string;
  swatchDarkBg: string;
}

export const COLOR_PALETTES: ColorPaletteOption[] = [
  {
    id: "indigo",
    labelBn: "ইন্ডিগো ও মিন্ট",
    labelEn: "Indigo & Mint",
    descBn: "ব্যাংকিং-মানের পরিষ্কার ও আধুনিক লুক",
    descEn: "Crisp fintech-grade royal indigo",
    swatchPrimary: "#4F46E5",
    swatchSecondary: "#10B981",
    swatchDarkBg: "#090E1A",
  },
  {
    id: "graphite",
    labelBn: "গ্রাফাইট ও গোল্ড",
    labelEn: "Graphite & Gold",
    descBn: "ব্যবসায়ীদের জন্য আভিজাত্যপূর্ণ ওয়ার্ম থিম",
    descEn: "Executive charcoal & warm gold",
    swatchPrimary: "#D97706",
    swatchSecondary: "#10B981",
    swatchDarkBg: "#0F1115",
  },
  {
    id: "teal",
    labelBn: "ওশান টিল",
    labelEn: "Ocean Teal",
    descBn: "দিনের আলোয় চোখের আরামের জন্য নীল-টিল",
    descEn: "Daylight-friendly calm ocean teal",
    swatchPrimary: "#0D9488",
    swatchSecondary: "#0284C7",
    swatchDarkBg: "#0B1120",
  },
];

export function isValidPaletteId(v: string | null | undefined): v is ColorPaletteId {
  return v === "indigo" || v === "graphite" || v === "teal";
}

export function getStoredColorPalette(): ColorPaletteId {
  if (typeof window === "undefined") return "indigo";
  try {
    const raw = window.localStorage.getItem(COLOR_PALETTE_STORAGE_KEY);
    return isValidPaletteId(raw) ? raw : "indigo";
  } catch {
    return "indigo";
  }
}

export function applyColorPalette(palette: ColorPaletteId): void {
  if (typeof document === "undefined") return;
  document.documentElement.setAttribute("data-palette", palette);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    const isDark = document.documentElement.classList.contains("dark");
    if (isDark) {
      meta.setAttribute(
        "content",
        palette === "indigo" ? "#090E1A" : palette === "graphite" ? "#0F1115" : "#0B1120"
      );
    } else {
      meta.setAttribute(
        "content",
        palette === "indigo" ? "#F4F6FB" : palette === "graphite" ? "#F6F5F2" : "#EEF4F7"
      );
    }
  }
}

export function setColorPalette(palette: ColorPaletteId): void {
  try {
    window.localStorage.setItem(COLOR_PALETTE_STORAGE_KEY, palette);
  } catch {
    // ignore storage errors
  }
  applyColorPalette(palette);
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("stm-palette-change", { detail: palette }));
  }
}
