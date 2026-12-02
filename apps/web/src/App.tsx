import { useEffect, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { AuthScreen } from "./pages/AuthScreen";
import { UnlockScreen } from "./pages/UnlockScreen";
import { supabase } from "./lib/supabase";
import { getVaultMeta } from "./lib/vaultMeta";
import { clearSecret } from "./lib/sessionSecret";
import { useVaultStore } from "./store/vault";
import { TreeSidebar } from "./components/TreeSidebar";
import { PageEditor } from "./components/PageEditor";
import { CommandPalette } from "./components/CommandPalette";
import { ThemeSwitcher } from "./components/ThemeSwitcher";
import { useThemeStore } from "./store/theme";
import { PasswordRecoveryScreen } from "./pages/PasswordRecoveryScreen";

export default function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [hasMeta, setHasMeta] = useState(false);
  const [palette, setPalette] = useState(false);
  const [recoveringPassword, setRecoveringPassword] = useState(false);
  const unlocked = useVaultStore((state) => state.unlocked);
  const theme = useThemeStore((state) => state.theme);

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
    document.documentElement.dataset.theme = theme;
    document.documentElement.style.colorScheme = theme === "dark" ? "dark" : "light";
  }, [theme]);

  useEffect(() => {
    if (!session) {
      setHasMeta(false);
      return;
    }
    getVaultMeta(session.user.id).then((meta) => setHasMeta(Boolean(meta))).catch(() => setHasMeta(false));
  }, [session]);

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
  if (!unlocked) return <UnlockScreen userId={session.user.id} hasMeta={hasMeta} />;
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
          <button className="quick-command" onClick={() => setPalette(true)}>
            <span>Quick find</span><kbd>⌘ K</kbd>
          </button>
          <span className="security-status"><span /> Encrypted</span>
        </div>
      </header>
      <TreeSidebar />
      <PageEditor />
      <CommandPalette open={palette} onClose={() => setPalette(false)} />
    </main>
  );
}
