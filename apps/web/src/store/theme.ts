import { create } from "zustand";

export type ThemeName = "editorial" | "light" | "dark" | "ocean" | "midnight" | "graphite";
export type DensityName = "compact" | "comfortable" | "spacious";
export type FontName = "sans" | "serif" | "mono";
export type ContrastName = "standard" | "high";

export interface AppearanceSettings {
  accent: string | null;
  page: string | null;
  surface: string | null;
  text: string | null;
  border: string | null;
  zoom: number;
  density: DensityName;
  font: FontName;
  contrast: ContrastName;
}

export const THEME_TOKENS: Record<ThemeName, { accent: string; page: string; surface: string; text: string; border: string }> = {
  editorial: { accent: "#B85338", page: "#FAF7F2", surface: "#FFFFFF", text: "#1C2321", border: "#E8DFD1" },
  light: { accent: "#087F5B", page: "#F4F5F7", surface: "#FFFFFF", text: "#111827", border: "#DCE0E6" },
  dark: { accent: "#70D9B0", page: "#0A0D14", surface: "#101622", text: "#F8FAFC", border: "#313D4F" },
  ocean: { accent: "#1D6A8F", page: "#F1F7FB", surface: "#FFFFFF", text: "#173A52", border: "#CBDDE9" },
  midnight: { accent: "#8ab4ff", page: "#070b12", surface: "#0d1420", text: "#f5f8ff", border: "#31415a" },
  graphite: { accent: "#8fd3c8", page: "#090a0b", surface: "#111315", text: "#f5f5f5", border: "#42484f" }
};

const THEMES: ThemeName[] = ["editorial", "light", "dark", "ocean", "midnight", "graphite"];
const DEFAULT_APPEARANCE: AppearanceSettings = {
  accent: null,
  page: null,
  surface: null,
  text: null,
  border: null,
  zoom: 1,
  density: "comfortable",
  font: "sans",
  contrast: "standard"
};
const APPEARANCE_KEY = "vault-tree.appearance";

function getInitialTheme(): ThemeName {
  const saved = localStorage.getItem("vault-tree.theme");
  return THEMES.includes(saved as ThemeName) ? saved as ThemeName : "light";
}

function getInitialAppearance(): AppearanceSettings {
  try {
    const saved = JSON.parse(localStorage.getItem(APPEARANCE_KEY) ?? "{}") as Partial<AppearanceSettings>;
    const color = (value: unknown) => typeof value === "string" && /^#[\da-f]{6}$/i.test(value) ? value : null;
    return {
      accent: color(saved.accent),
      page: color(saved.page),
      surface: color(saved.surface),
      text: color(saved.text),
      border: color(saved.border),
      zoom: typeof saved.zoom === "number" && saved.zoom >= 0.9 && saved.zoom <= 1.3 ? saved.zoom : DEFAULT_APPEARANCE.zoom,
      density: saved.density === "compact" || saved.density === "spacious" ? saved.density : "comfortable",
      font: saved.font === "serif" || saved.font === "mono" ? saved.font : "sans",
      contrast: saved.contrast === "high" ? "high" : "standard"
    };
  } catch {
    return DEFAULT_APPEARANCE;
  }
}

interface ThemeState {
  theme: ThemeName;
  appearance: AppearanceSettings;
  setTheme: (theme: ThemeName) => void;
  setAppearance: (updates: Partial<AppearanceSettings>) => void;
  resetAppearance: () => void;
}

export const useThemeStore = create<ThemeState>((set) => ({
  theme: getInitialTheme(),
  appearance: getInitialAppearance(),
  setTheme: (theme) => {
    localStorage.setItem("vault-tree.theme", theme);
    set({ theme });
  },
  setAppearance: (updates) => set((state) => {
    const appearance = { ...state.appearance, ...updates };
    localStorage.setItem(APPEARANCE_KEY, JSON.stringify(appearance));
    return { appearance };
  }),
  resetAppearance: () => {
    localStorage.removeItem(APPEARANCE_KEY);
    set({ appearance: DEFAULT_APPEARANCE });
  }
}));
