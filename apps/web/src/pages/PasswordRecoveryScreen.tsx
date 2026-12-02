import { FormEvent, useState } from "react";
import { supabase } from "../lib/supabase";
import { AuthFrame } from "../components/AuthFrame";

export function PasswordRecoveryScreen({ onComplete }: { onComplete: () => void }) {
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [complete, setComplete] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError("");
    if (password.length < 8) {
      setError("Use at least 8 characters for your login password.");
      return;
    }
    if (password !== confirmation) {
      setError("Passwords do not match.");
      return;
    }
    setBusy(true);
    try {
      const { error: updateError } = await supabase.auth.updateUser({ password });
      if (updateError) throw updateError;
      setComplete(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not update your password.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthFrame>
      <div className="auth-heading">
        <span className="auth-eyebrow">ACCOUNT RECOVERY</span>
        <h2>{complete ? "Password updated" : "Choose a new password"}</h2>
        <p>{complete ? "Your login password is ready. Your vault secret key has not changed." : "This changes your account login only. It does not change your vault secret key."}</p>
      </div>
      {complete ? (
        <button className="primary auth-submit" onClick={onComplete}>Continue to vault <span>→</span></button>
      ) : (
        <form className="auth-form auth-form-modern" onSubmit={submit}>
          <label htmlFor="new-password">New login password</label>
          <div className="auth-input-wrap"><span aria-hidden="true">▣</span><input id="new-password" type="password" autoComplete="new-password" minLength={8} value={password} onChange={(event) => setPassword(event.target.value)} required /></div>
          <label htmlFor="confirm-password">Confirm new password</label>
          <div className="auth-input-wrap"><span aria-hidden="true">▣</span><input id="confirm-password" type="password" autoComplete="new-password" minLength={8} value={confirmation} onChange={(event) => setConfirmation(event.target.value)} required /></div>
          {error && <div className="error auth-message" role="alert">{error}</div>}
          <button className="primary auth-submit" type="submit" disabled={busy}>{busy ? "Updating…" : "Update password"} {!busy && <span>→</span>}</button>
        </form>
      )}
      <div className="auth-assurance"><span>✓</span> Your encrypted vault remains protected by your secret key.</div>
    </AuthFrame>
  );
}
