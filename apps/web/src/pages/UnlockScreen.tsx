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
import { createVaultMeta } from "../lib/vaultMeta";
import { useVaultStore } from "../store/vault";
import { AuthFrame } from "../components/AuthFrame";
import type { VaultMetaRow } from "../lib/vaultMeta";

interface Props {
  userId: string;
  meta: VaultMetaRow | null;
  onVaultMetaChange: (meta: VaultMetaRow) => void;
}

export function UnlockScreen({ userId, meta, onVaultMetaChange }: Props) {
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
      onVaultMetaChange({
        user_id: userId,
        kdf_params: params,
        wrapped_dek: wrapped.ciphertext,
        dek_iv: wrapped.iv,
        verifier_ciphertext: verifier.ciphertext,
        verifier_iv: verifier.iv
      });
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

  if (!meta) {
    return (
      <AuthFrame>
        <div className="auth-heading">
          <span className="auth-eyebrow">ONE-TIME SETUP</span>
          <h2>Create your vault</h2>
          <p>Choose the secret key that encrypts your private data.</p>
        </div>
          <p className="warning">There is no recovery. Losing this secret key makes your data unrecoverable.</p>
          <form className="auth-form auth-form-modern" onSubmit={createVault}>
            <label htmlFor="vault-key">Vault secret key</label>
            <div className="auth-input-wrap"><span aria-hidden="true">⌑</span><input id="vault-key" type="password" autoComplete="new-password" value={passphrase} onChange={(event) => setPassphrase(event.target.value)} required /></div>
            <label htmlFor="vault-key-confirm">Confirm vault secret key</label>
            <div className="auth-input-wrap"><span aria-hidden="true">⌑</span><input id="vault-key-confirm" type="password" autoComplete="new-password" value={confirmation} onChange={(event) => setConfirmation(event.target.value)} required /></div>
            <label className="check">
              <input type="checkbox" checked={confirmedLoss} onChange={(event) => setConfirmedLoss(event.target.checked)} />
              I understand a lost secret key cannot recover this vault
            </label>
            {error && <div className="error">{error}</div>}
            <button className="primary auth-submit" type="submit" disabled={busy}>{busy ? "Creating…" : "Create encrypted vault"} {!busy && <span>→</span>}</button>
            <button className="link-button" type="button" onClick={signOut}>Sign out of account</button>
          </form>
      </AuthFrame>
    );
  }

  return (
    <AuthFrame>
        <div className="auth-heading">
          <span className="auth-eyebrow">SECOND LAYER OF SECURITY</span>
          <h2>Unlock your vault</h2>
          <p>Enter your separate vault secret key to decrypt your pages.</p>
        </div>
        <form className="auth-form auth-form-modern" onSubmit={unlock}>
          <label htmlFor="vault-secret">Vault secret key</label>
          <div className="auth-input-wrap"><span aria-hidden="true">⌑</span><input id="vault-secret" type="password" autoComplete="current-password" value={passphrase} onChange={(event) => setPassphrase(event.target.value)} required autoFocus /></div>
          {error && <div className="error">{error}</div>}
          <button className="primary auth-submit" type="submit" disabled={busy}>{busy ? "Unlocking…" : "Unlock vault"} {!busy && <span>→</span>}</button>
          <button className="link-button" type="button" onClick={signOut}>Sign out of account</button>
        </form>
    </AuthFrame>
  );
}
