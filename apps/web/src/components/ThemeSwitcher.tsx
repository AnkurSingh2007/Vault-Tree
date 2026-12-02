import { useState } from "react";
import { useThemeStore, type ThemeName } from "../store/theme";

const choices: Array<{ value: ThemeName; label: string; icon: string }> = [
  { value: "editorial", label: "Editorial", icon: "◧" },
  { value: "light", label: "Light", icon: "☼" },
  { value: "dark", label: "Dark", icon: "☾" },
  { value: "ocean", label: "Ocean", icon: "◉" }
];

export function ThemeSwitcher() {
  const theme = useThemeStore((state) => state.theme);
  const setTheme = useThemeStore((state) => state.setTheme);
  const [open, setOpen] = useState(false);

  return (
    <div className="theme-switcher">
      <button
        className="theme-trigger"
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <span aria-hidden="true">{choices.find((choice) => choice.value === theme)?.icon}</span>
        <span className="theme-trigger-label">{choices.find((choice) => choice.value === theme)?.label}</span>
        <span className="theme-chevron">⌄</span>
      </button>
      {open && (
        <div className="theme-menu" role="menu" aria-label="Choose appearance">
          {choices.map((choice) => (
            <button
              key={choice.value}
              type="button"
              role="menuitemradio"
              aria-checked={theme === choice.value}
              className={theme === choice.value ? "active" : ""}
              onClick={() => {
                setTheme(choice.value);
                setOpen(false);
              }}
            >
              <span aria-hidden="true">{choice.icon}</span>
              {choice.label}
              {theme === choice.value && <span className="theme-check">✓</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
