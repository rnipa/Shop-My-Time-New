export type ColorPaletteId =
  | "indigo"
  | "emerald"
  | "violet"
  | "graphite"
  | "crimson"
  | "teal";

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
  swatchLightBg: string;
}

export const COLOR_PALETTES: ColorPaletteOption[] = [
  {
    id: "indigo",
    labelBn: "রয়্যাল সাগর",
    labelEn: "Royal Ocean",
    descBn: "গভীর নীল ও আকাশী ছোঁয়া",
    descEn: "Deep sapphire & crisp sky blue",
    swatchPrimary: "#2563EB",
    swatchSecondary: "#38BDF8",
    swatchDarkBg: "#071428",
    swatchLightBg: "#EFF6FF",
  },
  {
    id: "emerald",
    labelBn: "পান্না বনানী",
    labelEn: "Emerald Mint",
    descBn: "সতেজ সবুজ ও শান্তিপূর্ণ মিন্ট",
    descEn: "Lush forest jade & fresh mint",
    swatchPrimary: "#059669",
    swatchSecondary: "#34D399",
    swatchDarkBg: "#041A13",
    swatchLightBg: "#ECFDF5",
  },
  {
    id: "violet",
    labelBn: "বেগুনি অরোরা",
    labelEn: "Royal Amethyst",
    descBn: "আভিজাত্যপূর্ণ বেগুনি ও অর্কিড",
    descEn: "Rich amethyst plum & orchid pink",
    swatchPrimary: "#9333EA",
    swatchSecondary: "#EC4899",
    swatchDarkBg: "#15092A",
    swatchLightBg: "#F5F3FF",
  },
  {
    id: "graphite",
    labelBn: "সোনালী সন্ধ্যা",
    labelEn: "Sunset Gold",
    descBn: "উষ্ণ কাঠ-সোনালী ও অ্যাম্বার",
    descEn: "Cozy espresso wood & warm amber",
    swatchPrimary: "#D97706",
    swatchSecondary: "#FB923C",
    swatchDarkBg: "#1C1006",
    swatchLightBg: "#FFFBEB",
  },
  {
    id: "crimson",
    labelBn: "রুবি গোলাপ",
    labelEn: "Crimson Rose",
    descBn: "উজ্জ্বল গোলাপী ও রুবি আভা",
    descEn: "Velvet burgundy & coral rose",
    swatchPrimary: "#E11D48",
    swatchSecondary: "#FB7185",
    swatchDarkBg: "#1E0812",
    swatchLightBg: "#FFF1F2",
  },
  {
    id: "teal",
    labelBn: "আকাশী ফিরোজা",
    labelEn: "Aqua Cyan",
    descBn: "চোখের আরামের ঠান্ডা ফিরোজা",
    descEn: "Cool lagoon teal & aqua mist",
    swatchPrimary: "#0891B2",
    swatchSecondary: "#2DD4BF",
    swatchDarkBg: "#051B22",
    swatchLightBg: "#ECFEFF",
  },
];

export function isValidPaletteId(v: string | null | undefined): v is ColorPaletteId {
  return (
    v === "indigo" ||
    v === "emerald" ||
    v === "violet" ||
    v === "graphite" ||
    v === "crimson" ||
    v === "teal"
  );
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
  const opt = COLOR_PALETTES.find((p) => p.id === palette) ?? COLOR_PALETTES[0];
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    const isDark = document.documentElement.classList.contains("dark");
    meta.setAttribute("content", isDark ? opt.swatchDarkBg : opt.swatchLightBg);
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
