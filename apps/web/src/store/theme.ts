import { create } from "zustand";

export type ThemeName = "editorial" | "light" | "dark" | "ocean";

const THEMES: ThemeName[] = ["editorial", "light", "dark", "ocean"];

function getInitialTheme(): ThemeName {
  const saved = localStorage.getItem("vault-tree.theme");
  return THEMES.includes(saved as ThemeName) ? saved as ThemeName : "editorial";
}

interface ThemeState {
  theme: ThemeName;
  setTheme: (theme: ThemeName) => void;
}

export const useThemeStore = create<ThemeState>((set) => ({
  theme: getInitialTheme(),
  setTheme: (theme) => {
    localStorage.setItem("vault-tree.theme", theme);
    set({ theme });
  }
}));
