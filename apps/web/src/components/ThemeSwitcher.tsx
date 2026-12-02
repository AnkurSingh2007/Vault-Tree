import { useEffect, useRef, useState } from "react";
import { useThemeStore, THEME_TOKENS, type ThemeName } from "../store/theme";

const choices: Array<{ value: ThemeName; label: string; icon: string }> = [
  { value: "editorial", label: "Editorial", icon: "◧" },
  { value: "light", label: "Light", icon: "☼" },
  { value: "dark", label: "Dark", icon: "☾" },
  { value: "ocean", label: "Ocean", icon: "◉" },
  { value: "midnight", label: "Midnight", icon: "✦" },
  { value: "graphite", label: "Graphite", icon: "◼" }
];

export function ThemeSwitcher() {
  const theme = useThemeStore((state) => state.theme);
  const appearance = useThemeStore((state) => state.appearance);
  const setTheme = useThemeStore((state) => state.setTheme);
  const setAppearance = useThemeStore((state) => state.setAppearance);
  const resetAppearance = useThemeStore((state) => state.resetAppearance);
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const themeTokens = THEME_TOKENS[theme];

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && !containerRef.current?.contains(event.target)) {
        setOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <div className="theme-switcher" ref={containerRef}>
      <button
        className="theme-trigger"
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label="Open appearance controls"
        onClick={() => setOpen((value) => !value)}
      >
        <span aria-hidden="true">{choices.find((choice) => choice.value === theme)?.icon}</span>
        <span className="theme-trigger-label">{choices.find((choice) => choice.value === theme)?.label}</span>
        <span className="theme-chevron" aria-hidden="true">⌄</span>
      </button>
      {open && (
        <section className="theme-menu appearance-panel" role="dialog" aria-label="Appearance controls">
          <div className="appearance-panel-heading">
            <strong>Appearance</strong>
            <button type="button" aria-label="Close appearance controls" onClick={() => setOpen(false)}>×</button>
          </div>
          <fieldset className="appearance-themes">
            <legend>Theme</legend>
            <div className="appearance-theme-options" role="group" aria-label="Theme">
              {choices.map((choice) => (
                <button
                  key={choice.value}
                  type="button"
                  aria-pressed={theme === choice.value}
                  className={theme === choice.value ? "active" : ""}
                  onClick={() => setTheme(choice.value)}
                >
                  <span aria-hidden="true">{choice.icon}</span>
                  {choice.label}
                </button>
              ))}
            </div>
          </fieldset>
          <fieldset className="appearance-colors">
            <legend>Color tokens</legend>
            <label><span>Accent</span><input type="color" value={appearance.accent ?? themeTokens.accent} onChange={(event) => setAppearance({ accent: event.target.value })} /></label>
            <label><span>Page</span><input type="color" value={appearance.page ?? themeTokens.page} onChange={(event) => setAppearance({ page: event.target.value })} /></label>
            <label><span>Surface</span><input type="color" value={appearance.surface ?? themeTokens.surface} onChange={(event) => setAppearance({ surface: event.target.value })} /></label>
            <label><span>Text</span><input type="color" value={appearance.text ?? themeTokens.text} onChange={(event) => setAppearance({ text: event.target.value })} /></label>
            <label><span>Border</span><input type="color" value={appearance.border ?? themeTokens.border} onChange={(event) => setAppearance({ border: event.target.value })} /></label>
          </fieldset>
          <label className="appearance-control appearance-range">
            <span>Editor scale <output>{Math.round(appearance.zoom * 100)}%</output></span>
            <input
              type="range"
              min="90"
              max="130"
              step="5"
              value={Math.round(appearance.zoom * 100)}
              aria-label="Editor scale"
              onChange={(event) => setAppearance({ zoom: Number(event.target.value) / 100 })}
            />
          </label>
          <label className="appearance-control">
            <span>Spacing</span>
            <select value={appearance.density} onChange={(event) => setAppearance({ density: event.target.value as typeof appearance.density })}>
              <option value="compact">Compact</option>
              <option value="comfortable">Comfortable</option>
              <option value="spacious">Spacious</option>
            </select>
          </label>
          <label className="appearance-control">
            <span>Typeface</span>
            <select value={appearance.font} onChange={(event) => setAppearance({ font: event.target.value as typeof appearance.font })}>
              <option value="sans">Sans serif</option>
              <option value="serif">Serif</option>
              <option value="mono">Monospace</option>
            </select>
          </label>
          <label className="appearance-contrast">
            <span><strong>High contrast</strong><small>Deepen the sidebar and strengthen borders</small></span>
            <input
              type="checkbox"
              checked={appearance.contrast === "high"}
              onChange={(event) => setAppearance({ contrast: event.target.checked ? "high" : "standard" })}
            />
          </label>
          <button
            type="button"
            className="appearance-reset"
            onClick={() => {
              setTheme("editorial");
              resetAppearance();
            }}
          >
            Reset appearance
          </button>
        </section>
      )}
    </div>
  );
}
