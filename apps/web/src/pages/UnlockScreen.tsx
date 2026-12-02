import zxcvbn from "zxcvbn";
import { FormEvent, useState } from "react";
import {
  createKdfParams,
  createVerifier,
  deriveKek,
  generateDek,
  unwrapDek,
  verifyPassphrase,
  wrapDek
} from "@vault-tree/crypto";
import { supabase } from "../lib/supabase";
import { clearSecret, rememberSecret } from "../lib/sessionSecret";
import { createVaultMeta, getVaultMeta } from "../lib/vaultMeta";
import { useVaultStore } from "../store/vault";

interface Props {
  userId: string;
  hasMeta: boolean;
}

export function UnlockScreen({ userId, hasMeta }: Props) {
  const [passphrase, setPassphrase] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [confirmedLoss, setConfirmedLoss] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function unlock(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const meta = await getVaultMeta(userId);
      if (!meta) throw new Error("Vault setup is missing");
      const kek = await deriveKek(passphrase, meta.kdf_params);
      const valid = await verifyPassphrase(kek, { ciphertext: meta.verifier_ciphertext, iv: meta.verifier_iv });
      if (!valid) throw new Error("Incorrect secret key");
      const dek = await unwrapDek(kek, { ciphertext: meta.wrapped_dek, iv: meta.dek_iv });
      rememberSecret(passphrase);
      useVaultStore.getState().setUnlocked(userId, dek);
    } catch (cause) {
      setError(cause instanceof Error && cause.message === "Incorrect secret key" ? "Incorrect secret key" : "Incorrect secret key");
    } finally {
      setBusy(false);
    }
  }

  async function createVault(event: FormEvent) {
    event.preventDefault();
    setError("");
    if (passphrase !== confirmation) return setError("Secret keys do not match");
    if (zxcvbn(passphrase).score < 3) return setError("Secret key is too weak");
    if (!confirmedLoss) return setError("Confirm that lost secret keys cannot be recovered");
    setBusy(true);
    try {
      const params = createKdfParams();
      const kek = await deriveKek(passphrase, params);
      const dek = await generateDek(true);
      const wrapped = await wrapDek(kek, dek);
      const verifier = await createVerifier(kek);
      await createVaultMeta(userId, params, wrapped, verifier);
      rememberSecret(passphrase);
      useVaultStore.getState().setUnlocked(userId, await unwrapDek(kek, wrapped));
    } catch {
      setError("Could not create vault");
    } finally {
      setBusy(false);
    }
  }

  async function signOut() {
    clearSecret();
    useVaultStore.getState().lock();
    await supabase.auth.signOut();
  }

  if (!hasMeta) {
    return (
      <main className="auth-shell">
        <section className="auth-card wide">
          <h1>Create your vault</h1>
          <p className="warning">There is no recovery. Losing this secret key makes your data unrecoverable.</p>
          <form className="auth-form" onSubmit={createVault}>
            <label>Secret key</label>
            <input type="password" value={passphrase} onChange={(event) => setPassphrase(event.target.value)} required />
            <label>Repeat secret key</label>
            <input type="password" value={confirmation} onChange={(event) => setConfirmation(event.target.value)} required />
            <label className="check">
              <input type="checkbox" checked={confirmedLoss} onChange={(event) => setConfirmedLoss(event.target.checked)} />
              I understand a lost secret key cannot recover this vault
            </label>
            {error && <div className="error">{error}</div>}
            <button className="primary" type="submit" disabled={busy}>Create encrypted vault</button>
            <button className="link-button" type="button" onClick={signOut}>Sign out</button>
          </form>
        </section>
      </main>
    );
  }

  return (
    <main className="auth-shell">
      <section className="auth-card">
        <div className="brand-mark">VT</div>
        <h1>Unlock vault</h1>
        <form className="auth-form" onSubmit={unlock}>
          <label>Secret key</label>
          <input type="password" value={passphrase} onChange={(event) => setPassphrase(event.target.value)} required autoFocus />
          {error && <div className="error">{error}</div>}
          <button className="primary" type="submit" disabled={busy}>Unlock</button>
          <button className="link-button" type="button" onClick={signOut}>Sign out</button>
        </form>
      </section>
    </main>
  );
}
