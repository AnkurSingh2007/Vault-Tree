import { FormEvent, useState } from "react";
import { supabase } from "../lib/supabase";

export function AuthScreen() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function signIn(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    const { error: signInError } = await supabase.auth.signInWithPassword({ email, password });
    if (signInError) setError(signInError.message);
    setBusy(false);
  }

  async function signUp(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    const { error: signUpError } = await supabase.auth.signUp({ email, password });
    if (signUpError) setError(signUpError.message);
    setBusy(false);
  }

  return (
    <main className="auth-shell">
      <section className="auth-card">
        <div className="brand-mark">VT</div>
        <h1>Vault Tree</h1>
        <p className="subtitle">Encrypted credentials and projects</p>
        <form className="auth-form" onSubmit={signIn}>
          <label>Email</label>
          <input type="email" value={email} onChange={(event) => setEmail(event.target.value)} required />
          <label>Login password</label>
          <input type="password" value={password} onChange={(event) => setPassword(event.target.value)} required />
          {error && <div className="error">{error}</div>}
          <button className="primary" type="submit" disabled={busy}>Sign in</button>
          <button className="secondary" type="button" onClick={signUp} disabled={busy}>Create account</button>
        </form>
      </section>
    </main>
  );
}
