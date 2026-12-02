import { useEffect, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AuthScreen } from "./pages/AuthScreen";
import { UnlockScreen } from "./pages/UnlockScreen";
import { supabase } from "./lib/supabase";
import { getVaultMeta, type VaultMetaRow } from "./lib/vaultMeta";
import { clearSecret } from "./lib/sessionSecret";
import { useVaultStore } from "./store/vault";
import { TreeSidebar } from "./components/TreeSidebar";
import { PageEditor } from "./components/PageEditor";
import { CommandPalette } from "./components/CommandPalette";
import { ThemeSwitcher } from "./components/ThemeSwitcher";
import { useThemeStore } from "./store/theme";
import { PasswordRecoveryScreen } from "./pages/PasswordRecoveryScreen";
import { SecurityKeysSettings } from "./components/SecurityKeysSettings";
import { PwaInstallButton } from "./components/PwaInstallButton";

export default function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [palette, setPalette] = useState(false);
  const [recoveringPassword, setRecoveringPassword] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const unlocked = useVaultStore((state) => state.unlocked);
  const theme = useThemeStore((state) => state.theme);
  const appearance = useThemeStore((state) => state.appearance);
  const queryClient = useQueryClient();
  const userId = session?.user.id;
  const {
    data: vaultMeta,
    isLoading: metaLoading,
    error: metaError,
    refetch: refetchVaultMeta
  } = useQuery({
    queryKey: ["vault-meta", userId],
    queryFn: () => getVaultMeta(userId!),
    enabled: Boolean(userId),
    staleTime: 60_000,
    refetchOnWindowFocus: false,
    retry: false
  });

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session)).finally(() => setLoading(false));
    const { data } = supabase.auth.onAuthStateChange((event, nextSession) => {
      setSession(nextSession);
      if (event === "PASSWORD_RECOVERY") setRecoveringPassword(true);
      if (event === "SIGNED_OUT") setRecoveringPassword(false);
    });
    return () => data.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    const darkTheme = theme === "dark" || theme === "midnight" || theme === "graphite";
    root.dataset.theme = darkTheme ? "dark" : theme;
    root.dataset.preset = theme;
    root.dataset.contrast = appearance.contrast;
    root.dataset.density = appearance.density;
    root.style.setProperty("zoom", String(appearance.zoom));
    root.style.setProperty(
      "--ui-font-family",
      appearance.font === "serif"
        ? 'Georgia, "Times New Roman", serif'
        : appearance.font === "mono"
          ? 'ui-monospace, SFMono-Regular, Menlo, monospace'
          : 'Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif'
    );
    const customTokens = [
      ["accent", "--ui-accent"],
      ["page", "--ui-page"],
      ["surface", "--ui-panel"],
      ["surface", "--ui-raised"],
      ["text", "--ui-text"],
      ["border", "--ui-border"],
      ["border", "--ui-sidebar-border"]
    ] as const;
    for (const [setting, property] of customTokens) {
      const value = appearance[setting];
      if (value) root.style.setProperty(property, value);
      else root.style.removeProperty(property);
    }
    root.dataset.customAccent = String(Boolean(appearance.accent));
    root.style.colorScheme = darkTheme ? "dark" : "light";
  }, [theme, appearance]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setPalette(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    let idleTimer = 0;
    let hiddenAt = 0;
    const idleMinutes = Number(sessionStorage.getItem("vault-tree.idle-minutes") ?? "15");
    const lock = () => {
      clearSecret();
      useVaultStore.getState().lock();
    };
    const resetIdle = () => {
      window.clearTimeout(idleTimer);
      idleTimer = window.setTimeout(lock, idleMinutes * 60_000);
    };
    const onVisibility = () => {
      if (document.hidden) hiddenAt = Date.now();
      else if (hiddenAt && Date.now() - hiddenAt >= idleMinutes * 60_000) lock();
      hiddenAt = 0;
      resetIdle();
    };
    const events = ["pointerdown", "keydown", "mousemove"];
    events.forEach((event) => window.addEventListener(event, resetIdle));
    document.addEventListener("visibilitychange", onVisibility);
    resetIdle();
    return () => {
      window.clearTimeout(idleTimer);
      events.forEach((event) => window.removeEventListener(event, resetIdle));
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  useEffect(() => {
    function lock() {
      clearSecret();
      useVaultStore.getState().lock();
    }
    const onVisibility = () => {
      if (document.hidden) lock();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, []);

  if (loading) return <main className="auth-shell"><div className="loading">Loading</div></main>;
  if (!session) return <AuthScreen />;
  if (recoveringPassword) return <PasswordRecoveryScreen onComplete={() => setRecoveringPassword(false)} />;
  if (metaLoading) return <main className="auth-shell"><div className="loading">Checking your vault…</div></main>;
  if (metaError) return (
    <main className="auth-shell">
      <section className="auth-card">
        <h1>Could not connect to your vault</h1>
        <p className="subtitle">Check your connection, then try again.</p>
        <button className="primary" onClick={() => void refetchVaultMeta()}>Retry</button>
      </section>
    </main>
  );
  if (!unlocked) return (
    <UnlockScreen
      userId={session.user.id}
      meta={vaultMeta ?? null}
      onVaultMetaChange={(meta: VaultMetaRow) => queryClient.setQueryData<VaultMetaRow | null>(["vault-meta", session.user.id], meta)}
    />
  );
  return (
    <main className="workspace">
      <header className="topbar">
        <div className="topbar-brand">
          <span className="brand-dot" />
          <strong>Vault Tree</strong>
          <span className="topbar-divider">/</span>
          <span className="topbar-location">{session.user.email}</span>
        </div>
        <div className="topbar-actions">
          <ThemeSwitcher />
          <PwaInstallButton />
          <button className="settings-trigger" onClick={() => setSettingsOpen((value) => !value)} aria-pressed={settingsOpen}>
            {settingsOpen ? "Workspace" : "Settings"}
          </button>
          <button className="quick-command" onClick={() => setPalette(true)}>
            <span>Quick find</span><kbd>⌘ K</kbd>
          </button>
          <span className="security-status"><span /> Encrypted</span>
        </div>
      </header>
      <TreeSidebar />
      <div className="workspace-main">
        <div hidden={settingsOpen}><PageEditor /></div>
        {settingsOpen && vaultMeta && (
          <SecurityKeysSettings
            userId={session.user.id}
            meta={vaultMeta}
            onMetaChange={(meta) => queryClient.setQueryData<VaultMetaRow | null>(["vault-meta", session.user.id], meta)}
            onClose={() => setSettingsOpen(false)}
          />
        )}
      </div>
      <CommandPalette open={palette} onClose={() => setPalette(false)} />
    </main>
  );
}
