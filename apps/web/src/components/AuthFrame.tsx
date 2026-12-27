import type { ReactNode } from "react";
import { ThemeSwitcher } from "./ThemeSwitcher";
import { VaultMark } from "./VaultMark";

export function AuthFrame({ children }: { children: ReactNode }) {
  return (
    <main className="auth-shell">
      <section className="auth-card auth-frame">
        <aside className="auth-art">
          <div className="art-brand"><VaultMark className="vault-brand-mark" /> <span>VAULT TREE<small>PERSONAL WORKSPACE</small></span></div>
          <div className="vault-artwork" aria-hidden="true">
            <svg viewBox="0 0 340 260" fill="none">
              <defs><linearGradient id="vault-plate" x1="0" y1="0" x2="1" y2="1"><stop stopColor="#ffffff" stopOpacity=".13"/><stop offset="1" stopColor="#ffffff" stopOpacity=".03"/></linearGradient></defs>
              <circle cx="170" cy="130" r="124" stroke="currentColor" opacity=".14"/>
              <circle cx="170" cy="130" r="96" stroke="currentColor" opacity=".25" strokeDasharray="2 7"/>
              <path d="M170 5v250M45 130h250M82 42l176 176M258 42 82 218" stroke="currentColor" opacity=".10"/>
              <rect x="84" y="45" width="172" height="172" rx="34" fill="url(#vault-plate)" stroke="currentColor" strokeOpacity=".6"/>
              <rect x="102" y="63" width="136" height="136" rx="27" stroke="currentColor" strokeOpacity=".3"/>
              <circle cx="170" cy="131" r="49" stroke="currentColor" strokeWidth="1.5"/>
              <circle cx="170" cy="131" r="39" stroke="currentColor" opacity=".25"/>
              {Array.from({length:12},(_,i)=><path key={i} d="M170 88v8" transform={`rotate(${i*30} 170 131)`} stroke="currentColor" strokeWidth="2" opacity=".75"/>)}
              <path d="M149 131h42M170 110v42" stroke="currentColor" strokeWidth="7" strokeLinecap="round"/>
              <circle cx="170" cy="131" r="9" fill="currentColor"/>
              <path d="M75 22h20m-10-10v20M256 227h20m-10-10v20" stroke="currentColor" opacity=".6"/>
              <circle cx="55" cy="130" r="4" fill="currentColor"/><circle cx="285" cy="130" r="4" fill="currentColor"/>
            </svg>
            <span className="vault-art-label">PRIVATE BY DESIGN</span>
          </div>
          <div className="art-copy">
            <span className="art-kicker">YOUR DIGITAL SAFE</span>
            <h1>Everything important.<br />In your own vault.</h1>
            <p>Organize private notes, credentials and projects in one thoughtful workspace. Page contents are encrypted on your device before syncing.</p>
          </div>
          <div className="art-bottom">
            <VaultMark className="art-lock" />
            <span><strong>Two layers of protection</strong><small>Account sign-in, then your master passphrase.</small></span>
          </div>
        </aside>
        <section className="auth-panel">
          <header className="auth-panel-header">
            <div className="auth-mobile-brand"><VaultMark className="vault-brand-mark" /> Vault Tree</div>
            <ThemeSwitcher />
          </header>
          <div className="auth-content">{children}</div>
          <footer className="auth-panel-footer"><span className="mini-lock" aria-hidden="true">⌑</span> Encrypted locally · Your master passphrase stays off the server</footer>
        </section>
      </section>
      <p className="auth-footnote">Vault Tree · A private workspace for the things that matter.</p>
    </main>
  );
}
