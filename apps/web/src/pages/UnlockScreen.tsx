import { FormEvent, useEffect, useRef, useState } from "react";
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
import { clearSecret } from "../lib/sessionSecret";
import { createVaultMeta } from "../lib/vaultMeta";
import { useVaultStore } from "../store/vault";
import { AuthFrame } from "../components/AuthFrame";
import type { VaultMetaRow } from "../lib/vaultMeta";
import { hasDeviceUnlock, unlockWithDevice } from "../lib/deviceUnlock";

interface Props {
  userId: string;
  meta: VaultMetaRow | null;
  onVaultMetaChange: (meta: VaultMetaRow) => void;
}

export function UnlockScreen({ userId, meta, onVaultMetaChange }: Props) {
  const active = useRef(true);
  useEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  const [passphrase, setPassphrase] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [confirmedLoss, setConfirmedLoss] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [useRecovery, setUseRecovery] = useState(false);
  const [recoveryCode, setRecoveryCode] = useState("");
  const [deviceUnlockEnabled, setDeviceUnlockEnabled] = useState(false);

  useEffect(() => {
    try {
      setDeviceUnlockEnabled(hasDeviceUnlock(userId));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Stored device unlock data is invalid.");
    }
  }, [userId]);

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
      if (!active.current) return;
      clearSecret();
      setPassphrase("");
      setConfirmation("");
      useVaultStore.getState().setUnlocked(userId, dek);
    } catch (cause) {
      setError(cause instanceof Error && cause.message === "Incorrect secret key" ? "Incorrect secret key" : "Incorrect secret key");
    } finally {
      setBusy(false);
    }

  }

  async function unlockWithRecovery(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      if (!meta?.recovery_kdf_params || !meta.recovery_wrapped_dek || !meta.recovery_dek_iv
        || !meta.recovery_verifier_ciphertext || !meta.recovery_verifier_iv) {
        throw new Error("Recovery code is not configured for this vault");
      }
      const code = recoveryCode.replace(/[\s-]/g, "").toUpperCase();
      if (!/^[\dA-F]{32}$/.test(code)) throw new Error("Enter the 32-character recovery code");
      const kek = await deriveKek(code, meta.recovery_kdf_params);
      const valid = await verifyPassphrase(kek, {
        ciphertext: meta.recovery_verifier_ciphertext,
        iv: meta.recovery_verifier_iv
      });
      if (!valid) throw new Error("Recovery code is incorrect");
      const dek = await unwrapDek(kek, { ciphertext: meta.recovery_wrapped_dek, iv: meta.recovery_dek_iv });
      if (!active.current) return;
      clearSecret();
      setRecoveryCode("");
      setPassphrase("");
      useVaultStore.getState().setUnlocked(userId, dek, "recovery");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not unlock with recovery code");
    } finally {
      setBusy(false);
    }
  }

  async function unlockWithDeviceCredential() {
    setBusy(true);
    setError("");
    try {
      const dek = await unlockWithDevice(userId);
      if (!active.current) return;
      clearSecret();
      setRecoveryCode("");
      setPassphrase("");
      useVaultStore.getState().setUnlocked(userId, dek, "device");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not unlock with this device.");
    } finally {
      setBusy(false);
    }
  }

  async function createVault(event: FormEvent) {
    event.preventDefault();
    setError("");
    if (passphrase !== confirmation) return setError("Secret keys do not match");
    if (!confirmedLoss) return setError("Confirm that lost secret keys cannot be recovered");
    setBusy(true);
    try {
      const { default: strength } = await import("zxcvbn");
      if (strength(passphrase).score < 3) { setError("Secret key is too weak"); return; }
      const params = createKdfParams();
      const kek = await deriveKek(passphrase, params);
      const dek = await generateDek(true);
      const wrapped = await wrapDek(kek, dek);
      const verifier = await createVerifier(kek);
      if (!active.current) return;
      await createVaultMeta(userId, params, wrapped, verifier);
      if (!active.current) return;
      onVaultMetaChange({
        user_id: userId,
        key_revision: 1,
        kdf_params: params,
        wrapped_dek: wrapped.ciphertext,
        dek_iv: wrapped.iv,
        verifier_ciphertext: verifier.ciphertext,
        verifier_iv: verifier.iv,
        previous_kdf_params: null,
        previous_wrapped_dek: null,
        previous_dek_iv: null,
        previous_verifier_ciphertext: null,
        previous_verifier_iv: null,
        previous_key_valid_until: null,
        recovery_kdf_params: null,
        recovery_wrapped_dek: null,
        recovery_dek_iv: null,
        recovery_verifier_ciphertext: null,
        recovery_verifier_iv: null
      });
      if (!active.current) return;
      clearSecret();
      setPassphrase("");
      setConfirmation("");
      const unlockedDek = await unwrapDek(kek, wrapped);
      if (active.current) useVaultStore.getState().setUnlocked(userId, unlockedDek);
    } catch {
      setError("Could not create vault");
    } finally {
      setBusy(false);
    }
  }

  async function signOut() {
    active.current = false;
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
          <p>Choose a strong, unique master passphrase. This is separate from your account password.</p>
        </div>
          <p className="warning">You can create a recovery code in Security &gt; Keys after setup. Until then, losing this secret key makes your data unrecoverable.</p>
          <form className="auth-form auth-form-modern" onSubmit={createVault}>
            <label htmlFor="vault-key">Vault secret key</label>
            <div className="auth-input-wrap"><span aria-hidden="true">⌑</span><input id="vault-key" type="password" autoComplete="new-password" value={passphrase} onChange={(event) => setPassphrase(event.target.value)} required /></div>
            <label htmlFor="vault-key-confirm">Confirm vault secret key</label>
            <div className="auth-input-wrap"><span aria-hidden="true">⌑</span><input id="vault-key-confirm" type="password" autoComplete="new-password" value={confirmation} onChange={(event) => setConfirmation(event.target.value)} required /></div>
            <label className="check">
              <input type="checkbox" checked={confirmedLoss} onChange={(event) => setConfirmedLoss(event.target.checked)} />
              I understand that losing my master passphrase without a recovery code means losing access to my vault.
            </label>
            {error && <div className="error" role="alert">{error}</div>}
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
          <p>Your account is signed in. Enter your master passphrase to unlock your private pages locally.</p>
        </div>
        {useRecovery ? (
          <form className="auth-form auth-form-modern" onSubmit={unlockWithRecovery}>
            <label htmlFor="vault-recovery-code">Recovery code</label>
            <div className="auth-input-wrap"><span aria-hidden="true">⌑</span><input id="vault-recovery-code" value={recoveryCode} onChange={(event) => setRecoveryCode(event.target.value)} autoComplete="off" autoFocus required /></div>
            {error && <div className="error" role="alert">{error}</div>}
            <button className="primary auth-submit" type="submit" disabled={busy}>{busy ? "Unlocking…" : "Unlock with recovery code"} {!busy && <span>→</span>}</button>
            <button className="link-button" type="button" onClick={() => { setUseRecovery(false); setError(""); }}>Use vault secret key instead</button>
            <button className="link-button" type="button" onClick={signOut}>Sign out of account</button>
          </form>
        ) : <form className="auth-form auth-form-modern" onSubmit={unlock}>
          <label htmlFor="vault-secret">Vault secret key</label>
          <div className="auth-input-wrap"><span aria-hidden="true">⌑</span><input id="vault-secret" type="password" autoComplete="current-password" value={passphrase} onChange={(event) => setPassphrase(event.target.value)} required autoFocus /></div>
          {error && <div className="error" role="alert">{error}</div>}
          <button className="primary auth-submit" type="submit" disabled={busy}>{busy ? "Unlocking…" : "Unlock vault"} {!busy && <span>→</span>}</button>
          {deviceUnlockEnabled && <button className="secondary auth-submit" type="button" disabled={busy} onClick={() => void unlockWithDeviceCredential()}>{busy ? "Verifying…" : "Unlock with this device"}</button>}
          {meta.recovery_wrapped_dek && <button className="link-button" type="button" onClick={() => { setUseRecovery(true); setError(""); }}>Use recovery code</button>}
          <button className="link-button" type="button" onClick={signOut}>Sign out of account</button>
        </form>}
    </AuthFrame>
  );
}
