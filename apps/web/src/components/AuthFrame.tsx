import type { ReactNode } from "react";
import { ThemeSwitcher } from "./ThemeSwitcher";

export function AuthFrame({ children }: { children: ReactNode }) {
  return (
    <main className="auth-shell">
      <section className="auth-card auth-frame">
        <aside className="auth-art">
          <div className="art-brand"><span className="brand-dot" /> VAULT TREE</div>
          <div className="art-copy">
            <span className="art-kicker">YOUR PRIVATE WORKSPACE</span>
            <h1>Everything in its place.<br />Only yours to see.</h1>
            <p>Keep your projects and credentials together, protected by encryption that stays in your hands.</p>
          </div>
          <div className="art-bottom">
            <span className="art-lock">⌑</span>
            <span><strong>Private by design</strong><small>Your secret key never leaves this device.</small></span>
          </div>
        </aside>
        <section className="auth-panel">
          <header className="auth-panel-header">
            <a className="auth-mobile-brand" href="/" aria-label="Vault Tree home">
              <span className="brand-dot" /> Vault Tree
            </a>
            <ThemeSwitcher />
          </header>
          <div className="auth-content">{children}</div>
          <footer className="auth-panel-footer"><span className="mini-lock">⌑</span> Secure sign-in · End-to-end encrypted vault</footer>
        </section>
      </section>
      <p className="auth-footnote">Your vault is encrypted on your device before it is saved.</p>
    </main>
  );
}
