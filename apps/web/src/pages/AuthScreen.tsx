import { FormEvent, useState } from "react";
import { supabase } from "../lib/supabase";
import { AuthFrame } from "../components/AuthFrame";
import { AndroidDownload } from "../components/AndroidDownload";

type AuthMode = "login" | "signup" | "forgot";

export function AuthScreen() {
  const [mode, setMode] = useState<AuthMode>("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  function changeMode(next: AuthMode) {
    setMode(next);
    setError("");
    setNotice("");
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      if (mode === "login") {
        const { error: authError } = await supabase.auth.signInWithPassword({ email, password });
        if (authError) throw authError;
      } else if (mode === "signup") {
        const { data, error: authError } = await supabase.auth.signUp({ email, password });
        if (authError) throw authError;
        if (!data.session) {
          setNotice("Check your email to confirm your account, then come back to sign in.");
          setMode("login");
        }
      } else {
        const redirectTo = window.location.href.split(/[?#]/, 1)[0];
        const { error: authError } = await supabase.auth.resetPasswordForEmail(email, { redirectTo });
        if (authError) throw authError;
        setNotice("If an account exists for this email, a password reset link is on its way.");
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Something went wrong. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  const title = mode === "login" ? "Welcome back" : mode === "signup" ? "Create your account" : "Reset your password";
  const subtitle = mode === "login"
    ? "Sign in to continue to your secure workspace."
    : mode === "signup"
      ? "Start organizing your private workspace."
      : "We’ll email you a secure link to reset your login password.";

  return (
    <AuthFrame>
      <div className="auth-heading">
        <span className="auth-eyebrow">VAULT TREE ACCOUNT</span>
        <h2>{title}</h2>
        <p>{subtitle}</p>
      </div>
      <form className="auth-form auth-form-modern" onSubmit={submit}>
        <label htmlFor="account-email">Email address</label>
        <div className="auth-input-wrap">
          <span aria-hidden="true">✉</span>
          <input
            id="account-email"
            type="email"
            autoComplete="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            placeholder="you@example.com"
            required
          />
        </div>
        {mode !== "forgot" && (
          <>
            <div className="password-label-row">
              <label htmlFor="account-password">{mode === "signup" ? "Create a login password" : "Login password"}</label>
              {mode === "login" && <button className="text-link" type="button" onClick={() => changeMode("forgot")}>Forgot password?</button>}
            </div>
            <div className="auth-input-wrap">
              <span aria-hidden="true">▣</span>
              <input
                id="account-password"
                type="password"
                autoComplete={mode === "signup" ? "new-password" : "current-password"}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                placeholder={mode === "signup" ? "At least 8 characters" : "Enter your password"}
                minLength={mode === "signup" ? 8 : undefined}
                required
              />
            </div>
          </>
        )}
        {error && <div className="error auth-message" role="alert">{error}</div>}
        {notice && <div className="success-message" role="status">{notice}</div>}
        <button className="primary auth-submit" type="submit" disabled={busy}>
          {busy ? "Please wait…" : mode === "login" ? "Sign in" : mode === "signup" ? "Create account" : "Send reset link"}
          {!busy && <span aria-hidden="true">→</span>}
        </button>
      </form>
      <div className="auth-switch">
        {mode === "login" ? (
          <>New to Vault Tree? <button onClick={() => changeMode("signup")}>Create an account</button></>
        ) : mode === "signup" ? (
          <>Already have an account? <button onClick={() => changeMode("login")}>Sign in</button></>
        ) : (
          <button onClick={() => changeMode("login")}>← Back to sign in</button>
        )}
      </div>
      {mode === "login" && <AndroidDownload />}
      <div className="auth-assurance"><span>✓</span> Your vault secret key is separate from your login password.</div>
    </AuthFrame>
  );
}
