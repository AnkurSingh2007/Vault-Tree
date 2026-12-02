import { useEffect, useState, type FormEvent } from "react";
import zxcvbn from "zxcvbn";
import {
  createKdfParams,
  createVerifier,
  decryptPage,
  deriveKek,
  encryptPage,
  rewrapDek,
  unwrapDekBytes,
  unwrapDek,
  verifyPassphrase
} from "@vault-tree/crypto";
import { appendSecurityEvent, readSecurityEvents, type SecurityEvent } from "../lib/securityEvents";
import { fetchAllNodesForBackup, fetchNodes, type NodeRow } from "../lib/nodes";
import { workerDecryptPage } from "../lib/cryptoWorker";
import { clearSecret, rememberSecret } from "../lib/sessionSecret";
import { getVaultMeta, updateVaultMeta, type VaultMetaRow } from "../lib/vaultMeta";
import { useVaultStore } from "../store/vault";
import { hasDeviceUnlock, registerDeviceUnlock, removeDeviceUnlock } from "../lib/deviceUnlock";

type KeyAction = "passphrase_changed" | "kdf_upgraded" | "recovery_regenerated" | "key_change_reverted";

function normalizeRecoveryCode(value: string): string {
  return value.replace(/[\s-]/g, "").toUpperCase();
}

function newRecoveryCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0").toUpperCase()).join("").match(/.{1,4}/g)!.join("-");
}

function errorText(cause: unknown): string {
  return cause instanceof Error ? cause.message : "The operation failed. Your existing key remains active.";
}

function flushPendingEditorSave(): Promise<void> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new Error("Timed out waiting for pending page changes to save."));
    }, 30_000);
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      if (error) reject(error);
      else resolve();
    };
    window.dispatchEvent(new CustomEvent("vault-tree:flush-pending-save", {
      detail: {
        resolve: () => finish(),
        reject: (error: Error) => finish(error)
      }
    }));
  });
}

export function SecurityKeysSettings({
  userId,
  meta,
  onMetaChange,
  onClose
}: {
  userId: string;
  meta: VaultMetaRow;
  onMetaChange: (meta: VaultMetaRow) => void;
  onClose: () => void;
}) {
  const dek = useVaultStore((state) => state.dek);
  const unlockMethod = useVaultStore((state) => state.unlockMethod);
  const [backupReady, setBackupReady] = useState(false);
  const [backupData, setBackupData] = useState<string | null>(null);
  const [passphraseCredential, setPassphraseCredential] = useState("");
  const [kdfCredential, setKdfCredential] = useState("");
  const [recoveryCredential, setRecoveryCredential] = useState("");
  const [rollbackCurrentCredential, setRollbackCurrentCredential] = useState("");
  const [newPassphrase, setNewPassphrase] = useState("");
  const [confirmPassphrase, setConfirmPassphrase] = useState("");
  const [recoveryDraft, setRecoveryDraft] = useState("");
  const [recoverySaved, setRecoverySaved] = useState(false);
  const [rollbackCredential, setRollbackCredential] = useState("");
  const [deviceUnlockSecret, setDeviceUnlockSecret] = useState("");
  const [deviceUnlockEnabled, setDeviceUnlockEnabled] = useState(false);
  const [idleMinutes, setIdleMinutes] = useState(() => Number(localStorage.getItem("vault-tree.idle-minutes") ?? "15") || 15);
  const [lockOnHide, setLockOnHide] = useState(() => localStorage.getItem("vault-tree.lock-on-hide") === "true");
  const [events, setEvents] = useState<SecurityEvent[]>([]);
  const [eventsError, setEventsError] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    try {
      setDeviceUnlockEnabled(hasDeviceUnlock(userId));
    } catch (cause) {
      setError(errorText(cause));
    }
  }, [userId]);

  useEffect(() => {
    if (!dek) return;
    let active = true;
    void readSecurityEvents(userId, dek).then((value) => {
      if (active) setEvents(value);
    }).catch((cause: unknown) => {
      if (active) setEventsError(errorText(cause));
    });
    return () => { active = false; };
  }, [dek, userId]);

  async function recordEvent(candidateDek: CryptoKey, action: SecurityEvent["action"]) {
    try {
      setEvents(await appendSecurityEvent(userId, candidateDek, { action, createdAt: new Date().toISOString() }));
      setEventsError("");
    } catch (cause) {
      setEventsError(`Key change succeeded, but the local event could not be saved: ${errorText(cause)}`);
    }
  }

  async function prepareEncryptedBackup() {
    setError("");
    setNotice("");
    try {
      await flushPendingEditorSave();
      const [freshMeta, freshRows] = await Promise.all([getVaultMeta(userId), fetchAllNodesForBackup()]);
      if (!freshMeta) throw new Error("Vault metadata could not be loaded for backup");
      const backup = {
        format: "vault-tree-encrypted-backup-v1",
        created_at: new Date().toISOString(),
        vault_meta: freshMeta,
        nodes: freshRows
      };
      setBackupData(JSON.stringify(backup));
    } catch (cause) {
      setError(`Could not create encrypted backup: ${errorText(cause)}`);
      setBackupReady(false);
    }
  }

  function downloadEncryptedBackup() {
    if (!backupData) return;
    const url = URL.createObjectURL(new Blob([backupData], { type: "application/json" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `vault-tree-encrypted-backup-${new Date().toISOString().slice(0, 10)}.json`;
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setBackupReady(true);
    setBackupData(null);
  }

  async function unwrapCurrentCredential(value: string): Promise<{ kek: CryptoKey; dek: CryptoKey; usingRecovery: boolean }> {
    if (!value) throw new Error("Enter your current vault secret key");
    const mainKek = await deriveKek(value, meta.kdf_params);
    if (await verifyPassphrase(mainKek, { ciphertext: meta.verifier_ciphertext, iv: meta.verifier_iv })) {
      const currentDek = await unwrapDek(mainKek, { ciphertext: meta.wrapped_dek, iv: meta.dek_iv });
      return { kek: mainKek, dek: currentDek, usingRecovery: false };
    }

    if (meta.recovery_kdf_params && meta.recovery_wrapped_dek && meta.recovery_dek_iv
      && meta.recovery_verifier_ciphertext && meta.recovery_verifier_iv) {
      const code = normalizeRecoveryCode(value);
      if (/^[\dA-F]{32}$/.test(code)) {
        const recoveryKek = await deriveKek(code, meta.recovery_kdf_params);
        if (await verifyPassphrase(recoveryKek, {
          ciphertext: meta.recovery_verifier_ciphertext,
          iv: meta.recovery_verifier_iv
        })) {
          const currentDek = await unwrapDek(recoveryKek, {
            ciphertext: meta.recovery_wrapped_dek,
            iv: meta.recovery_dek_iv
          });
          return { kek: recoveryKek, dek: currentDek, usingRecovery: true };
        }
      }
    }
    throw new Error("The current secret key or recovery code is incorrect");
  }

  async function enableDeviceUnlock(event: FormEvent) {
    event.preventDefault();
    if (!deviceUnlockSecret) return setError("Enter your current vault secret key to enable device unlock.");
    setBusy(true);
    setError("");
    setNotice("");
    let rawDek: Uint8Array | null = null;
    try {
      const kek = await deriveKek(deviceUnlockSecret, meta.kdf_params);
      if (!await verifyPassphrase(kek, { ciphertext: meta.verifier_ciphertext, iv: meta.verifier_iv })) {
        throw new Error("Incorrect vault secret key.");
      }
      rawDek = await unwrapDekBytes(kek, { ciphertext: meta.wrapped_dek, iv: meta.dek_iv });
      await registerDeviceUnlock(userId, rawDek);
      setDeviceUnlockEnabled(true);
      setDeviceUnlockSecret("");
      setNotice("Device unlock is enabled on this browser. Keep your vault secret key and recovery code as backups.");
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      rawDek?.fill(0);
      setBusy(false);
    }
  }

  function disableDeviceUnlock() {
    try {
      removeDeviceUnlock(userId);
      setDeviceUnlockEnabled(false);
      setNotice("Device unlock was removed from this browser.");
      setError("");
    } catch (cause) {
      setError(errorText(cause));
    }
  }

  async function verifySamplePage(candidateDek: CryptoKey, currentRows: NodeRow[]) {
    const sample = currentRows[0];
    if (sample) {
      await workerDecryptPage(candidateDek, sample.id, {
        ciphertext: sample.ciphertext,
        iv: sample.iv,
        version: sample.version
      });
      return;
    }
    const testEnvelope = await encryptPage(candidateDek, "key-change-verification", {
      title: "Key verification",
      icon: null,
      cover_color: null,
      tags: [],
      sort_key: "a0",
      template_id: null,
      content: { type: "doc", content: [{ type: "paragraph" }] },
      blocks: [],
      schema_version: 2
    });
    await decryptPage(candidateDek, "key-change-verification", testEnvelope);
  }

  async function commitKeyUpdate(
    updates: Pick<VaultMetaRow, "kdf_params" | "wrapped_dek" | "dek_iv" | "verifier_ciphertext" | "verifier_iv">,
    candidateDek: CryptoKey,
    action: KeyAction,
    nextPassphrase?: string
  ): Promise<boolean> {
    const currentRows = await fetchNodes();
    await verifySamplePage(candidateDek, currentRows);
    const nextMeta = await updateVaultMeta(userId, meta, {
      ...updates,
      previous_kdf_params: meta.kdf_params,
      previous_wrapped_dek: meta.wrapped_dek,
      previous_dek_iv: meta.dek_iv,
      previous_verifier_ciphertext: meta.verifier_ciphertext,
      previous_verifier_iv: meta.verifier_iv,
      previous_key_valid_until: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString()
    });
    onMetaChange(nextMeta);
    useVaultStore.getState().setUnlocked(userId, candidateDek, "passphrase");
    let sessionSecretSaved = true;
    if (nextPassphrase) {
      try {
        rememberSecret(nextPassphrase);
      } catch {
        sessionSecretSaved = false;
        try { clearSecret(); } catch { /* The vault remains unlocked in memory. */ }
      }
    }
    await recordEvent(candidateDek, action);
    return sessionSecretSaved;
  }

  async function changePassphrase(event: FormEvent) {
    event.preventDefault();
    setError("");
    setNotice("");
    if (!backupReady) return setError("Download an encrypted backup before changing keys.");
    if (newPassphrase !== confirmPassphrase) return setError("The new secret keys do not match.");
    if (newPassphrase === passphraseCredential) return setError("Choose a secret key that differs from the current one.");
    if (zxcvbn(newPassphrase).score < 3) return setError("The new secret key is too weak.");
    setBusy(true);
    try {
      const current = await unwrapCurrentCredential(passphraseCredential);
      const params = createKdfParams({
        memory: Math.max(65536, meta.kdf_params.memory),
        iterations: Math.max(3, meta.kdf_params.iterations),
        parallelism: meta.kdf_params.parallelism,
        hashLength: meta.kdf_params.hashLength
      });
      const nextKek = await deriveKek(newPassphrase, params);
      const wrapped = await rewrapDek(current.kek, {
        ciphertext: current.usingRecovery ? meta.recovery_wrapped_dek! : meta.wrapped_dek,
        iv: current.usingRecovery ? meta.recovery_dek_iv! : meta.dek_iv
      }, nextKek);
      const verifier = await createVerifier(nextKek);
      const checkedKek = await deriveKek(newPassphrase, params);
      if (!await verifyPassphrase(checkedKek, verifier)) throw new Error("New key verification failed");
      const checkedDek = await unwrapDek(checkedKek, wrapped);
      const sessionSecretSaved = await commitKeyUpdate({
        kdf_params: params,
        wrapped_dek: wrapped.ciphertext,
        dek_iv: wrapped.iv,
        verifier_ciphertext: verifier.ciphertext,
        verifier_iv: verifier.iv
      }, checkedDek, "passphrase_changed", newPassphrase);
      setPassphraseCredential("");
      setNewPassphrase("");
      setConfirmPassphrase("");
      setNotice(`Secret key changed. Other open sessions may remain unlocked; after they lock, they must unlock with the new key.${sessionSecretSaved ? "" : " This browser could not remember the new key, so you will need to enter it next time."}`);
      setBackupReady(false);
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy(false);
    }
  }

  async function upgradeKdf(event: FormEvent) {
    event.preventDefault();
    setError("");
    setNotice("");
    if (!backupReady) return setError("Download an encrypted backup before upgrading key protection.");
    if (unlockMethod === "recovery") return setError("Set a new vault secret key before upgrading its KDF.");
    if (!kdfCredential) return setError("Enter your current vault secret key.");
    setBusy(true);
    try {
      const current = await unwrapCurrentCredential(kdfCredential);
      if (current.usingRecovery) throw new Error("KDF upgrade requires the current vault secret key.");
      const params = createKdfParams({ memory: 131072, iterations: 4 });
      const nextKek = await deriveKek(kdfCredential, params);
      const wrapped = await rewrapDek(current.kek, { ciphertext: meta.wrapped_dek, iv: meta.dek_iv }, nextKek);
      const verifier = await createVerifier(nextKek);
      const checkedKek = await deriveKek(kdfCredential, params);
      if (!await verifyPassphrase(checkedKek, verifier)) throw new Error("KDF upgrade verification failed");
      const checkedDek = await unwrapDek(checkedKek, wrapped);
      const sessionSecretSaved = await commitKeyUpdate({
        kdf_params: params,
        wrapped_dek: wrapped.ciphertext,
        dek_iv: wrapped.iv,
        verifier_ciphertext: verifier.ciphertext,
        verifier_iv: verifier.iv
      }, checkedDek, "kdf_upgraded", kdfCredential);
      setKdfCredential("");
      setBackupReady(false);
      setNotice(`Key protection upgraded. Your page ciphertext was not changed.${sessionSecretSaved ? "" : " This browser could not remember the key, so you will need to enter it next time."}`);
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy(false);
    }
  }

  async function stageRecoveryCode() {
    setError("");
    setNotice("");
    if (!backupReady) return setError("Download an encrypted backup before changing the recovery code.");
    setRecoveryDraft(newRecoveryCode());
    setRecoverySaved(false);
  }

  async function regenerateRecovery(event: FormEvent) {
    event.preventDefault();
    setError("");
    setNotice("");
    if (!backupReady) return setError("Download an encrypted backup before changing the recovery code.");
    if (!recoveryDraft || !recoverySaved) return setError("Confirm that you saved the new recovery code offline.");
    setBusy(true);
    try {
      const current = await unwrapCurrentCredential(recoveryCredential);
      const recoveryCode = normalizeRecoveryCode(recoveryDraft);
      const params = createKdfParams();
      const recoveryKek = await deriveKek(recoveryCode, params);
      const wrapped = await rewrapDek(current.kek, {
        ciphertext: current.usingRecovery ? meta.recovery_wrapped_dek! : meta.wrapped_dek,
        iv: current.usingRecovery ? meta.recovery_dek_iv! : meta.dek_iv
      }, recoveryKek);
      const verifier = await createVerifier(recoveryKek);
      if (!await verifyPassphrase(await deriveKek(recoveryCode, params), verifier)) {
        throw new Error("New recovery code verification failed");
      }
      const checkedDek = await unwrapDek(recoveryKek, wrapped);
      const currentRows = await fetchNodes();
      await verifySamplePage(checkedDek, currentRows);
      const nextMeta = await updateVaultMeta(userId, meta, {
        recovery_kdf_params: params,
        recovery_wrapped_dek: wrapped.ciphertext,
        recovery_dek_iv: wrapped.iv,
        recovery_verifier_ciphertext: verifier.ciphertext,
        recovery_verifier_iv: verifier.iv
      });
      onMetaChange(nextMeta);
      useVaultStore.getState().setUnlocked(userId, checkedDek, current.usingRecovery ? "recovery" : "passphrase");
      await recordEvent(checkedDek, "recovery_regenerated");
      setNotice("Recovery code replaced. The previous recovery code no longer unlocks this vault.");
      setRecoveryDraft("");
      setRecoverySaved(false);
      setRecoveryCredential("");
      setBackupReady(false);
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy(false);
    }
  }

  async function revertKeyChange(event: FormEvent) {
    event.preventDefault();
    setError("");
    setNotice("");
    if (!backupReady) return setError("Download an encrypted backup before reverting key changes.");
    if (!meta.previous_key_valid_until || Date.parse(meta.previous_key_valid_until) <= Date.now()) {
      return setError("The seven-day key rollback window has expired.");
    }
    if (!meta.previous_kdf_params || !meta.previous_wrapped_dek || !meta.previous_dek_iv
      || !meta.previous_verifier_ciphertext || !meta.previous_verifier_iv) {
      return setError("There is no complete previous key to restore.");
    }
    setBusy(true);
    try {
      await unwrapCurrentCredential(rollbackCurrentCredential);
      const previousKek = await deriveKek(rollbackCredential, meta.previous_kdf_params);
      const valid = await verifyPassphrase(previousKek, {
        ciphertext: meta.previous_verifier_ciphertext,
        iv: meta.previous_verifier_iv
      });
      if (!valid) throw new Error("Previous secret key is incorrect");
      const previousDek = await unwrapDek(previousKek, {
        ciphertext: meta.previous_wrapped_dek,
        iv: meta.previous_dek_iv
      });
      const currentRows = await fetchNodes();
      await verifySamplePage(previousDek, currentRows);
      const nextMeta = await updateVaultMeta(userId, meta, {
        kdf_params: meta.previous_kdf_params,
        wrapped_dek: meta.previous_wrapped_dek,
        dek_iv: meta.previous_dek_iv,
        verifier_ciphertext: meta.previous_verifier_ciphertext,
        verifier_iv: meta.previous_verifier_iv,
        previous_kdf_params: null,
        previous_wrapped_dek: null,
        previous_dek_iv: null,
        previous_verifier_ciphertext: null,
        previous_verifier_iv: null,
        previous_key_valid_until: null
      }, { requireUnexpiredPreviousKey: true });
      onMetaChange(nextMeta);
      useVaultStore.getState().setUnlocked(userId, previousDek, "passphrase");
      let sessionSecretSaved = true;
      try {
        rememberSecret(rollbackCredential);
      } catch {
        sessionSecretSaved = false;
        try { clearSecret(); } catch { /* The vault remains unlocked in memory. */ }
      }
      await recordEvent(previousDek, "key_change_reverted");
      setRollbackCredential("");
      setBackupReady(false);
      setNotice(`Previous key restored. The newer key is no longer active.${sessionSecretSaved ? "" : " This browser could not remember the restored key, so you will need to enter it next time."}`);
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy(false);
    }
  }

  const rollbackAvailable = Boolean(
    meta.previous_key_valid_until
    && Date.parse(meta.previous_key_valid_until) > Date.now()
    && meta.previous_kdf_params
    && meta.previous_wrapped_dek
  );
  const kdfBelowRecommendation = meta.kdf_params.memory < 131072 || meta.kdf_params.iterations < 4;

  return (
    <section className="settings-page security-keys-page">
      <header className="settings-page-heading">
        <div>
          <div className="breadcrumb">Settings <span>/</span> Security <span>/</span> Keys</div>
          <h1>Security keys</h1>
          <p>Key operations happen in this browser. Supabase receives only encrypted key material.</p>
          <p className="settings-inline-warning">Changing the passphrase does not rotate the data-encryption key. If you suspect that key or an unlocked device was exposed, this passphrase update does not revoke copied data; data-key rotation is not available yet.</p>
        </div>
        <button className="settings-close" onClick={onClose}>Back to workspace</button>
      </header>

      <div className="security-backup-callout">
        <div><strong>Encrypted backup required</strong><span>Download a complete encrypted snapshot before each key operation. It contains ciphertext, not decrypted page content.</span></div>
        <button
          type="button"
          onClick={() => backupData ? downloadEncryptedBackup() : void prepareEncryptedBackup()}
          disabled={busy}
        >
          {backupData ? "Download encrypted backup" : backupReady ? "Download another backup" : "Prepare encrypted backup"}
        </button>
      </div>
      {backupData && <p className="settings-inline-success" role="status">Backup prepared. Download it before continuing.</p>}
      {backupReady && <p className="settings-inline-success" role="status">Encrypted backup downloaded for this operation.</p>}
      {error && <p className="settings-inline-error" role="alert">{error}</p>}
      {notice && <section className="settings-success-screen" role="status"><strong>Key settings updated</strong><p>{notice}</p></section>}

      <div className="security-key-cards">
        <form className="settings-card" onSubmit={(event) => void changePassphrase(event)}>
          <h2>Change secret key</h2>
          <p>Re-wrap the existing data key. Your pages are not re-encrypted.</p>
          <label>Current secret key or recovery code<input type="password" autoComplete="current-password" value={passphraseCredential} onChange={(event) => setPassphraseCredential(event.target.value)} required /></label>
          <label>New secret key<input type="password" autoComplete="new-password" value={newPassphrase} onChange={(event) => setNewPassphrase(event.target.value)} required /></label>
          <label>Confirm new secret key<input type="password" autoComplete="new-password" value={confirmPassphrase} onChange={(event) => setConfirmPassphrase(event.target.value)} required /></label>
          <button className="settings-primary" disabled={busy || !backupReady}>{busy ? "Updating…" : "Change secret key"}</button>
        </form>

        <form className="settings-card" onSubmit={(event) => void upgradeKdf(event)}>
          <h2>Upgrade key protection</h2>
          <p>Raises Argon2id to 128 MiB and 4 iterations. Existing page data stays unchanged.</p>
          {kdfBelowRecommendation && <p className="settings-inline-warning">Your current key settings are below this recommendation.</p>}
          <label>Current secret key<input type="password" autoComplete="current-password" value={kdfCredential} onChange={(event) => setKdfCredential(event.target.value)} required disabled={unlockMethod === "recovery"} /></label>
          <button className="settings-primary" disabled={busy || !backupReady || !kdfBelowRecommendation || unlockMethod === "recovery"}>
            {busy ? "Upgrading…" : "Upgrade KDF"}
          </button>
        </form>

        <form className="settings-card" onSubmit={(event) => void regenerateRecovery(event)}>
          <h2>Recovery code</h2>
          <p>{meta.recovery_wrapped_dek ? "Replace the existing recovery code; the old code is invalidated." : "Create an offline recovery code for this vault."}</p>
          {!recoveryDraft ? (
            <button type="button" className="settings-secondary" disabled={!backupReady || busy} onClick={() => void stageRecoveryCode()}>
              Generate recovery code
            </button>
          ) : (
            <>
              <output className="recovery-code-output" aria-label="New recovery code">{recoveryDraft}</output>
              <label>Re-enter your current secret key or recovery code<input type="password" autoComplete="current-password" value={recoveryCredential} onChange={(event) => setRecoveryCredential(event.target.value)} required /></label>
              <label className="settings-check"><input type="checkbox" checked={recoverySaved} onChange={(event) => setRecoverySaved(event.target.checked)} />I saved this code offline</label>
              <button className="settings-primary" disabled={busy || !backupReady || !recoverySaved}>{busy ? "Saving…" : "Save new recovery code"}</button>
            </>
          )}
        </form>

        {rollbackAvailable && (
          <form className="settings-card settings-danger-card" onSubmit={(event) => void revertKeyChange(event)}>
            <h2>Revert key change</h2>
            <p>Available until {new Date(meta.previous_key_valid_until!).toLocaleString()}. This requires explicitly entering the previous key.</p>
            <label>Current active secret key or recovery code<input type="password" autoComplete="current-password" value={rollbackCurrentCredential} onChange={(event) => setRollbackCurrentCredential(event.target.value)} required /></label>
            <label>Previous secret key<input type="password" autoComplete="current-password" value={rollbackCredential} onChange={(event) => setRollbackCredential(event.target.value)} required /></label>
            <button className="settings-secondary" disabled={busy || !backupReady}>{busy ? "Reverting…" : "Restore previous key"}</button>
          </form>
        )}
      </div>

      <section className="settings-card device-unlock-card">
        <h2>Auto-lock &amp; session safety</h2>
        <p>Control how quickly Vault Tree locks when idle or when you switch to another app or tab.</p>
        <div className="session-lock-controls">
          <label>
            Idle auto-lock timeout
            <select
              value={idleMinutes}
              onChange={(event) => {
                const next = Number(event.target.value);
                setIdleMinutes(next);
                localStorage.setItem("vault-tree.idle-minutes", String(next));
                window.dispatchEvent(new Event("vault-tree:lock-settings-changed"));
              }}
            >
              <option value={5}>5 minutes</option>
              <option value={15}>15 minutes (recommended)</option>
              <option value={30}>30 minutes</option>
              <option value={60}>60 minutes</option>
            </select>
          </label>
          <label className="settings-check">
            <input
              type="checkbox"
              checked={lockOnHide}
              onChange={(event) => {
                const checked = event.target.checked;
                setLockOnHide(checked);
                localStorage.setItem("vault-tree.lock-on-hide", String(checked));
                window.dispatchEvent(new Event("vault-tree:lock-settings-changed"));
              }}
            />
            Lock immediately when switching tabs or minimizing the app
          </label>
        </div>
      </section>

      <section className="settings-card device-unlock-card">
        <h2>Device unlock</h2>
        <p>Use this browser's platform authenticator (biometric when available, otherwise device PIN). Only a locally encrypted copy of the data key is stored here; it is never uploaded. Keep your secret key or recovery code for other devices and recovery.</p>
        {deviceUnlockEnabled ? (
          <div className="device-unlock-enabled">
            <span>Device unlock is enabled on this browser.</span>
            <button type="button" className="settings-secondary" onClick={disableDeviceUnlock}>Remove device unlock</button>
          </div>
        ) : (
          <form onSubmit={(event) => void enableDeviceUnlock(event)}>
            <label>Current vault secret key<input type="password" autoComplete="current-password" value={deviceUnlockSecret} onChange={(event) => setDeviceUnlockSecret(event.target.value)} required /></label>
            <button className="settings-primary" disabled={busy}>{busy ? "Setting up…" : "Enable device unlock"}</button>
          </form>
        )}
      </section>

      <section className="settings-card security-event-card">
        <h2>Security events on this device</h2>
        <p>Encrypted locally with the vault data key. These events are not sent to Supabase.</p>
        {eventsError && <p className="settings-inline-error">{eventsError}</p>}
        {!eventsError && events.length === 0 && <p>No key events recorded yet.</p>}
        {events.length > 0 && <ul>{events.map((item, index) => (
          <li key={`${item.createdAt}-${index}`}><span>{item.action.replaceAll("_", " ")}</span><time>{new Date(item.createdAt).toLocaleString()}</time></li>
        ))}</ul>}
      </section>
    </section>
  );
}
