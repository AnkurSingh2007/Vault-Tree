import { lazy, Suspense, useEffect, useRef, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AuthScreen } from "./pages/AuthScreen";
import { UnlockScreen } from "./pages/UnlockScreen";
import { supabase } from "./lib/supabase";
import { getVaultMeta, type VaultMetaRow } from "./lib/vaultMeta";
import { useVaultStore } from "./store/vault";
import { useTreeStore } from "./store/tree";
import { ThemeSwitcher } from "./components/ThemeSwitcher";
import { THEME_TOKENS, useThemeStore } from "./store/theme";
import { PasswordRecoveryScreen } from "./pages/PasswordRecoveryScreen";
import { PwaInstallButton } from "./components/PwaInstallButton";

const PageEditor = lazy(() => import("./components/PageEditor").then(module => ({ default: module.PageEditor })));
const TreeSidebar = lazy(() => import("./components/TreeSidebar").then(module => ({ default: module.TreeSidebar })));
const CommandPalette = lazy(() => import("./components/CommandPalette").then(module => ({ default: module.CommandPalette })));
const SecurityKeysSettings = lazy(() => import("./components/SecurityKeysSettings").then(module => ({ default: module.SecurityKeysSettings })));

export default function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [palette, setPalette] = useState(false);
  const [recoveringPassword, setRecoveringPassword] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [desktopCollapsed, setDesktopCollapsed] = useState(false);
  const [offline, setOffline] = useState(() => (typeof navigator !== "undefined" ? !navigator.onLine : false));
  const [swWaiting, setSwWaiting] = useState<ServiceWorker | null>(null);
  const drawerTriggerRef = useRef<HTMLButtonElement | null>(null);

  const unlocked = useVaultStore((state) => state.unlocked);
  const unlockedUser = useVaultStore((state) => state.userId);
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
    let active = true;
    let authEventSeen = false;
    const applySession = (nextSession: Session | null) => {
      const vault = useVaultStore.getState();
      if (!nextSession || (vault.userId && vault.userId !== nextSession.user.id)) {
        vault.lock();
        queryClient.removeQueries({queryKey:["nodes"]});
        queryClient.removeQueries({queryKey:["vault-meta"]});
        setPalette(false);
        setSettingsOpen(false);
        setDrawerOpen(false);
      }
      useVaultStore.getState().setAuthenticatedUser(nextSession?.user.id ?? null);
      setSession(nextSession);
    };
    supabase.auth.getSession().then(({ data }) => {
      if (active && !authEventSeen) applySession(data.session);
    }).finally(() => { if (active) setLoading(false); });
    const { data } = supabase.auth.onAuthStateChange((event, nextSession) => {
      if (!active) return;
      authEventSeen = true;
      applySession(nextSession);
      if (event === "PASSWORD_RECOVERY") {
        useVaultStore.getState().lock();
        setRecoveringPassword(true);
      }
      if (event === "SIGNED_OUT") setRecoveringPassword(false);
    });
    return () => { active = false; data.subscription.unsubscribe(); };

  }, []);

  useEffect(() => {
    const onOnline = () => setOffline(false);
    const onOffline = () => setOffline(true);
    const onSwUpdate = (event: Event) => {
      const custom = event as CustomEvent<{ worker?: ServiceWorker }>;
      if (custom.detail?.worker) setSwWaiting(custom.detail.worker);
    };
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    window.addEventListener("vault-tree:sw-update", onSwUpdate);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("vault-tree:sw-update", onSwUpdate);
    };
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    const darkTheme = theme === "dark" || theme === "midnight" || theme === "graphite";
    root.dataset.theme = darkTheme ? "dark" : theme;
    root.dataset.preset = theme;
    root.dataset.contrast = appearance.contrast;
    root.dataset.density = appearance.density;
    root.style.setProperty("--ui-scale", String(appearance.zoom));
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

    const themeColorMeta = document.querySelector('meta[name="theme-color"]');
    if (themeColorMeta) {
      themeColorMeta.setAttribute("content", appearance.page ?? THEME_TOKENS[theme].page);
    }
  }, [theme, appearance]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setPalette(true);
      } else if ((event.ctrlKey || event.metaKey) && event.key === "\\") {
        event.preventDefault();
        if (window.matchMedia("(max-width: 899px)").matches) {
          setDrawerOpen((value) => !value);
        } else {
          setDesktopCollapsed((value) => !value);
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    let idleTimer = 0;
    let hiddenAt = 0;

    const getSettings = () => ({
      idleMinutes: Number(localStorage.getItem("vault-tree.idle-minutes") ?? sessionStorage.getItem("vault-tree.idle-minutes") ?? "15") || 15,
      lockOnHide: localStorage.getItem("vault-tree.lock-on-hide") === "true"
    });

    const lock = () => {
      if (!useVaultStore.getState().unlocked) return;
      const lockKey = useVaultStore.getState().dek;
      const finish = () => { if (useVaultStore.getState().dek === lockKey) useVaultStore.getState().lock(); };
      const timeout = window.setTimeout(finish, 3000);
      window.dispatchEvent(new CustomEvent("vault-tree:flush-pending-save", {
        detail: {
          resolve: () => {
            window.clearTimeout(timeout);
            finish();
          },
          reject: () => {
            window.clearTimeout(timeout);
            finish();
          }
        }
      }));
    };

    const resetIdle = () => {
      window.clearTimeout(idleTimer);
      const { idleMinutes } = getSettings();
      idleTimer = window.setTimeout(lock, idleMinutes * 60_000);
    };

    const onVisibility = () => {
      const { idleMinutes, lockOnHide } = getSettings();
      if (document.hidden) {
        if (lockOnHide) lock();
        else hiddenAt = Date.now();
      } else {
        if (hiddenAt && Date.now() - hiddenAt >= idleMinutes * 60_000) lock();
        hiddenAt = 0;
        resetIdle();
      }
    };

    const onSettingsChanged = () => resetIdle();
    const events = ["pointerdown", "keydown", "mousemove", "touchstart"];
    events.forEach((event) => window.addEventListener(event, resetIdle, { passive: true }));
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("vault-tree:lock-settings-changed", onSettingsChanged);
    resetIdle();
    return () => {
      window.clearTimeout(idleTimer);
      events.forEach((event) => window.removeEventListener(event, resetIdle));
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("vault-tree:lock-settings-changed", onSettingsChanged);
    };
  }, []);

  useEffect(() => {
    if (!unlocked) { setPalette(false); setSettingsOpen(false); setDrawerOpen(false); }
  }, [unlocked]);

  if (loading) return <main className="auth-shell"><div className="loading">Loading…</div></main>;
  if (!session) return <AuthScreen />;
  if (recoveringPassword) return <PasswordRecoveryScreen onComplete={() => setRecoveringPassword(false)} />;
  if (metaLoading) return <main className="auth-shell"><div className="loading">Checking your vault…</div></main>;
  if (metaError) {
    return (
      <main className="auth-shell">
        <section className="auth-card">
          <h1>Could not connect to your vault</h1>
          <p className="subtitle">Check your connection, then try again.</p>
          <button type="button" className="primary" onClick={() => void refetchVaultMeta()}>Retry</button>
        </section>
      </main>
    );
  }
  if (!unlocked || unlockedUser !== session.user.id) {
    return (
      <UnlockScreen
        key={session.user.id}
        userId={session.user.id}
        meta={vaultMeta ?? null}
        onVaultMetaChange={(meta: VaultMetaRow) => queryClient.setQueryData<VaultMetaRow | null>(["vault-meta", session.user.id], meta)}
      />
    );
  }

  return (
    <Suspense fallback={<main className="auth-shell" role="status">Opening your encrypted workspace…</main>}>
    <main className={`workspace ${desktopCollapsed ? "sidebar-collapsed" : ""}`}>
      <header className="topbar" id="workspace-topbar">
        <div className="topbar-brand">
          <button
            ref={drawerTriggerRef}
            type="button"
            className="mobile-menu-trigger"
            aria-label="Open navigation menu"
            aria-expanded={drawerOpen}
            aria-controls="workspace-sidebar-drawer"
            onClick={() => setDrawerOpen((value) => !value)}
          >
            ☰
          </button>
          {desktopCollapsed && (
            <button
              type="button"
              className="desktop-expand-trigger"
              aria-label="Expand sidebar"
              title="Show sidebar (Ctrl/Cmd+\)"
              onClick={() => setDesktopCollapsed(false)}
            >
              ▸
            </button>
          )}
          <span className="brand-dot" aria-hidden="true" />
          <button type="button" className="vault-brand-home" onClick={() => { setSettingsOpen(false); useTreeStore.getState().setSelected(null); }} aria-label="Vault home"><strong>Vault Tree</strong></button>
          <span className="topbar-divider">/</span>
          <span className="topbar-location">{session.user.email}</span>
        </div>

        <div className="topbar-actions">
          {offline && (
            <span className="offline-pill" role="status" title="You are offline. Changes cannot sync until reconnected.">
              Offline
            </span>
          )}
          <button
            type="button"
            className="quick-command"
            aria-label="Search vault (Ctrl or Cmd + K)"
            onClick={() => setPalette(true)}
          >
            <span aria-hidden="true">⌕</span>
            <span className="quick-command-label">Search</span>
            <kbd>⌘K</kbd>
          </button>
          <ThemeSwitcher />
          <PwaInstallButton />
          <button
            type="button"
            className="settings-trigger"
            onClick={() => setSettingsOpen((value) => !value)}
            aria-pressed={settingsOpen}
          >
            {settingsOpen ? "Workspace" : "Settings"}
          </button>
          <span className="security-status" title="Page contents are encrypted locally">
            <span /> Encrypted
          </span>
        </div>
      </header>

      <TreeSidebar
        drawerOpen={drawerOpen}
        onCloseDrawer={() => setDrawerOpen(false)}
        desktopCollapsed={desktopCollapsed}
        onToggleDesktopCollapse={() => setDesktopCollapsed((value) => !value)}
        drawerTriggerRef={drawerTriggerRef}
      />

      <div className="workspace-main" id="workspace-main-shell">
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

      {swWaiting && (
        <div className="sw-update-toast" role="status">
          <span>A new version of Vault Tree is ready.</span>
          <button
            type="button"
            onClick={() => swWaiting.postMessage({ type: "SKIP_WAITING" })}
          >
            Reload
          </button>
        </div>
      )}

      <CommandPalette open={palette} onClose={() => setPalette(false)} />
    </main>
    </Suspense>
  );
}
