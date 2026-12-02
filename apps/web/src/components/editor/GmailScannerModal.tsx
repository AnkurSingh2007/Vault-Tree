import { useEffect, useRef, useState } from "react";
import {
  clearGmailSession,
  connectGmailOAuth,
  getGmailAccessToken,
  getSavedGoogleClientId,
  parsePastedOrCsvSubscriptions,
  saveGoogleClientId,
  scanGmailForSubscriptions,
  type BillingCycle,
  type DetectedSubscription,
  type GmailScanProgress,
  type SubscriptionRow,
  type SubscriptionStatus
} from "../../lib/gmailSubscriptions";

interface GmailScannerModalProps {
  open: boolean;
  existingRows: SubscriptionRow[];
  onClose: () => void;
  onImportRows: (rows: SubscriptionRow[]) => void;
}

export function GmailScannerModal({ open, existingRows, onClose, onImportRows }: GmailScannerModalProps) {
  const [tab, setTab] = useState<"gmail" | "manual">("gmail");
  const [clientId, setClientId] = useState(() => getSavedGoogleClientId());
  const [scanDays, setScanDays] = useState(365);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<GmailScanProgress | null>(null);
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");
  const [pasteEmail, setPasteEmail] = useState("");
  const [pasteText, setPasteText] = useState("");
  const [candidates, setCandidates] = useState<Array<DetectedSubscription & { selected: boolean }>>([]);
  const [uriCopied, setUriCopied] = useState(false);
  const dialogRef = useRef<HTMLDialogElement | null>(null);

  const redirectUri = typeof window !== "undefined" ? `${window.location.origin}${window.location.pathname}` : "";
  const hasToken = Boolean(getGmailAccessToken());

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      setError("");
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  function isAlreadyTracked(candidate: DetectedSubscription): boolean {
    return existingRows.some(
      (row) =>
        row.service.trim().toLowerCase() === candidate.service.trim().toLowerCase()
        && row.email.trim().toLowerCase() === candidate.email.trim().toLowerCase()
    );
  }

  async function runGmailScan() {
    setError("");
    setInfo("");
    setBusy(true);
    try {
      saveGoogleClientId(clientId);
      const token = await connectGmailOAuth(clientId);
      const result = await scanGmailForSubscriptions(token, {
        days: scanDays,
        maxMessages: 90,
        onProgress: setProgress
      });
      setCandidates(
        result.detected.map((item) => ({
          ...item,
          selected: item.status !== "cancelled" || isAlreadyTracked(item)
        }))
      );
      setInfo(
        result.detected.length > 0
          ? `Scanned ${result.scannedMessages} billing emails on ${result.accountEmail} and detected ${result.detected.length} subscription(s).`
          : `Scanned ${result.scannedMessages} billing emails on ${result.accountEmail}, but found no clear recurring subscriptions.`
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not scan Gmail.");
    } finally {
      setBusy(false);
      setProgress(null);
    }
  }

  function runPasteParse() {
    setError("");
    setInfo("");
    const parsed = parsePastedOrCsvSubscriptions(pasteText, pasteEmail.trim() || "gmail");
    if (parsed.length === 0) {
      setError("Paste email receipts, billing lines, or a CSV with Service/Amount columns.");
      return;
    }
    setCandidates(parsed.map((item) => ({ ...item, selected: true })));
    setInfo(`Extracted ${parsed.length} subscription entry/entries locally in your browser.`);
  }

  async function handleFileUpload(files: FileList | null) {
    if (!files || files.length === 0) return;
    const chunks = await Promise.all(Array.from(files).map((file) => file.text()));
    setPasteText((prev) => [prev, ...chunks].filter(Boolean).join("\n---\n"));
  }

  function updateCandidate(index: number, patch: Partial<DetectedSubscription & { selected: boolean }>) {
    setCandidates((prev) => prev.map((item, i) => (i === index ? { ...item, ...patch } : item)));
  }

  function commitSelected() {
    const chosen = candidates.filter((item) => item.selected);
    if (chosen.length === 0) return;

    const merged = [...existingRows];
    const nowIso = new Date().toISOString().slice(0, 10);

    for (const item of chosen) {
      const idx = merged.findIndex(
        (row) =>
          row.service.trim().toLowerCase() === item.service.trim().toLowerCase()
          && row.email.trim().toLowerCase() === item.email.trim().toLowerCase()
      );
      const nextRow: SubscriptionRow = {
        id: idx >= 0 ? merged[idx].id : crypto.randomUUID(),
        service: item.service.trim() || "Subscription",
        email: item.email.trim(),
        amount: item.amount,
        currency: item.currency || "USD",
        cycle: item.cycle,
        nextRenewal: item.nextRenewal,
        status: item.status,
        autoRenew: item.autoRenew,
        manageUrl: item.manageUrl,
        notes: item.notes,
        lastDetectedAt: nowIso
      };
      if (idx >= 0) merged[idx] = nextRow;
      else merged.push(nextRow);
    }

    onImportRows(merged);
    onClose();
  }

  return (
    <dialog
      ref={dialogRef}
      className="vt-dialog scanner-dialog"
      aria-labelledby="gmail-scanner-title"
      onClose={onClose}
      onClick={(event) => {
        if (event.target === dialogRef.current) onClose();
      }}
    >
      <div className="vt-dialog-body scanner-dialog-body">
        <div className="scanner-header">
          <div>
            <h1 id="gmail-scanner-title">Scan Gmail &amp; Import Subscriptions</h1>
            <p className="vt-dialog-subtitle">
              Emails are scanned directly in your browser. Tokens stay in memory only and never touch Vault Tree servers.
            </p>
          </div>
          <button type="button" className="scanner-close-x" aria-label="Close scanner" onClick={onClose}>×</button>
        </div>

        <div className="scanner-tabs" role="tablist" aria-label="Import source">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "gmail"}
            className={tab === "gmail" ? "active" : ""}
            onClick={() => setTab("gmail")}
          >
            Connect Gmail (OAuth)
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "manual"}
            className={tab === "manual" ? "active" : ""}
            onClick={() => setTab("manual")}
          >
            Paste Emails / Upload .eml or .csv
          </button>
        </div>

        {tab === "gmail" ? (
          <div className="scanner-panel">
            <div className="scanner-field-grid">
              <label className="vt-dialog-field">
                Google OAuth Client ID (Free, read-only)
                <input
                  type="text"
                  value={clientId}
                  onChange={(event) => setClientId(event.target.value)}
                  placeholder="1234567890-abc....apps.googleusercontent.com"
                />
              </label>
              <label className="vt-dialog-field">
                Scan window
                <select value={scanDays} onChange={(event) => setScanDays(Number(event.target.value))}>
                  <option value={90}>Last 90 days</option>
                  <option value={180}>Last 6 months</option>
                  <option value={365}>Last 1 year</option>
                  <option value={0}>All time</option>
                </select>
              </label>
            </div>

            <details className="scanner-setup-guide">
              <summary>How to get a free Google OAuth Client ID (60 sec setup)</summary>
              <ol>
                <li>Open Google Cloud Console → <strong>APIs &amp; Services → Library</strong> and enable <strong>Gmail API</strong>.</li>
                <li>Go to <strong>Google Auth Platform / OAuth consent screen</strong> → External (Testing mode) and add your Gmail under <strong>Test users</strong>.</li>
                <li>Create <strong>Credentials → OAuth client ID → Web application</strong>.</li>
                <li>
                  Add this exact Authorized JavaScript origin &amp; Redirect URI:
                  <div className="scanner-uri-row">
                    <code>{redirectUri}</code>
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard.writeText(redirectUri);
                        setUriCopied(true);
                        window.setTimeout(() => setUriCopied(false), 1500);
                      }}
                    >
                      {uriCopied ? "Copied!" : "Copy"}
                    </button>
                  </div>
                </li>
              </ol>
            </details>

            <div className="scanner-run-row">
              <button type="button" className="settings-primary" disabled={busy || !clientId.trim()} onClick={() => void runGmailScan()}>
                {busy
                  ? progress
                    ? `${progress.phase === "fetching" ? `Reading email ${progress.done}/${progress.total}…` : "Connecting to Gmail…"}`
                    : "Scanning…"
                  : hasToken
                    ? "Rescan connected Gmail"
                    : "Connect Gmail & Scan"}
              </button>
              {hasToken && (
                <button
                  type="button"
                  className="settings-secondary"
                  onClick={() => {
                    clearGmailSession();
                    setInfo("Disconnected Gmail session token from memory.");
                  }}
                >
                  Disconnect
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="scanner-panel">
            <div className="scanner-field-grid">
              <label className="vt-dialog-field">
                Gmail / Account label
                <input
                  type="email"
                  value={pasteEmail}
                  onChange={(event) => setPasteEmail(event.target.value)}
                  placeholder="you@gmail.com"
                />
              </label>
              <label className="vt-dialog-field">
                Upload .eml, .txt, or .csv files
                <input
                  type="file"
                  accept=".eml,.txt,.csv"
                  multiple
                  onChange={(event) => void handleFileUpload(event.target.files)}
                />
              </label>
            </div>
            <label className="vt-dialog-field">
              Paste billing emails or CSV lines
              <textarea
                rows={5}
                value={pasteText}
                onChange={(event) => setPasteText(event.target.value)}
                placeholder={"From: Spotify <no-reply@spotify.com>\nSubject: Your Spotify Premium receipt ($11.99/mo)\n..."}
              />
            </label>
            <button type="button" className="settings-primary" onClick={runPasteParse}>
              Extract subscriptions
            </button>
          </div>
        )}

        {error && <p className="settings-inline-error" role="alert">{error}</p>}
        {info && <p className="settings-inline-success" role="status">{info}</p>}

        {candidates.length > 0 && (
          <div className="scanner-results">
            <div className="scanner-results-head">
              <strong>Review detected subscriptions ({candidates.filter((c) => c.selected).length} selected)</strong>
              <div>
                <button type="button" onClick={() => setCandidates((prev) => prev.map((c) => ({ ...c, selected: true })))}>
                  Select all
                </button>
                <button type="button" onClick={() => setCandidates((prev) => prev.map((c) => ({ ...c, selected: false })))}>
                  None
                </button>
              </div>
            </div>
            <div className="scanner-results-list">
              {candidates.map((item, index) => (
                <div key={`${item.service}-${index}`} className={`scanner-candidate ${item.selected ? "selected" : ""}`}>
                  <input
                    type="checkbox"
                    aria-label={`Include ${item.service}`}
                    checked={item.selected}
                    onChange={(event) => updateCandidate(index, { selected: event.target.checked })}
                  />
                  <div className="scanner-candidate-fields">
                    <input
                      aria-label="Service"
                      value={item.service}
                      onChange={(event) => updateCandidate(index, { service: event.target.value })}
                    />
                    <input
                      aria-label="Amount"
                      value={item.amount}
                      placeholder="Amount"
                      onChange={(event) => updateCandidate(index, { amount: event.target.value })}
                    />
                    <select
                      aria-label="Currency"
                      value={item.currency}
                      onChange={(event) => updateCandidate(index, { currency: event.target.value })}
                    >
                      {["USD", "INR", "EUR", "GBP", "CAD", "AUD"].map((c) => (
                        <option key={c} value={c}>{c}</option>
                      ))}
                    </select>
                    <select
                      aria-label="Cycle"
                      value={item.cycle}
                      onChange={(event) => updateCandidate(index, { cycle: event.target.value as BillingCycle })}
                    >
                      <option value="monthly">Monthly</option>
                      <option value="yearly">Yearly</option>
                      <option value="quarterly">Quarterly</option>
                      <option value="weekly">Weekly</option>
                      <option value="one-time">One-time</option>
                    </select>
                    <select
                      aria-label="Status"
                      value={item.status}
                      onChange={(event) => updateCandidate(index, { status: event.target.value as SubscriptionStatus })}
                    >
                      <option value="active">Active</option>
                      <option value="trial">Trial</option>
                      <option value="paused">Paused</option>
                      <option value="cancelled">Cancelled</option>
                    </select>
                    <input
                      type="date"
                      aria-label="Next renewal"
                      value={item.nextRenewal}
                      onChange={(event) => updateCandidate(index, { nextRenewal: event.target.value })}
                    />
                  </div>
                  <div className="scanner-candidate-meta">
                    <span className={`scanner-badge ${isAlreadyTracked(item) ? "existing" : "new"}`}>
                      {isAlreadyTracked(item) ? "Updates existing" : "New"}
                    </span>
                    <small title={item.sourceSubject}>
                      {item.email} · {item.sourceDate} · {item.sourceSubject}
                    </small>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="vt-dialog-actions">
          <button type="button" className="settings-secondary" onClick={onClose}>Cancel</button>
          {candidates.length > 0 && (
            <button
              type="button"
              className="settings-primary"
              disabled={candidates.every((c) => !c.selected)}
              onClick={commitSelected}
            >
              Save {candidates.filter((c) => c.selected).length} to encrypted vault
            </button>
          )}
        </div>
      </div>
    </dialog>
  );
}
