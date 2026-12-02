import { useEffect, useRef, useState } from "react";

interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
}

let deferredInstallPrompt: InstallPromptEvent | null = null;
const installPromptSubscribers = new Set<(event: InstallPromptEvent | null) => void>();

if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (event: Event) => {
    event.preventDefault();
    deferredInstallPrompt = event as InstallPromptEvent;
    installPromptSubscribers.forEach((subscriber) => subscriber(deferredInstallPrompt));
  });
  window.addEventListener("appinstalled", () => {
    deferredInstallPrompt = null;
    installPromptSubscribers.forEach((subscriber) => subscriber(null));
  });
}

function isStandaloneMode(): boolean {
  if (typeof window === "undefined") return false;
  return window.matchMedia("(display-mode: standalone)").matches
    || Boolean((window.navigator as Navigator & { standalone?: boolean }).standalone);
}

function isIosSafari(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent;
  const isIos = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const isSafari = /Safari/i.test(ua) && !/CriOS|FxiOS|EdgiOS/i.test(ua);
  return isIos && isSafari;
}

export function PwaInstallButton() {
  const [installPrompt, setInstallPrompt] = useState(deferredInstallPrompt);
  const [standalone, setStandalone] = useState(isStandaloneMode);
  const [iosHelpOpen, setIosHelpOpen] = useState(false);
  const [error, setError] = useState("");
  const dialogRef = useRef<HTMLDialogElement | null>(null);

  useEffect(() => {
    installPromptSubscribers.add(setInstallPrompt);
    const media = window.matchMedia("(display-mode: standalone)");
    const onChange = () => setStandalone(isStandaloneMode());
    media.addEventListener("change", onChange);
    return () => {
      installPromptSubscribers.delete(setInstallPrompt);
      media.removeEventListener("change", onChange);
    };
  }, []);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (iosHelpOpen && !dialog.open) dialog.showModal();
    else if (!iosHelpOpen && dialog.open) dialog.close();
  }, [iosHelpOpen]);

  async function install() {
    if (!installPrompt) return;
    setError("");
    try {
      await installPrompt.prompt();
      const choice = await installPrompt.userChoice;
      if (choice.outcome === "accepted") {
        deferredInstallPrompt = null;
        installPromptSubscribers.forEach((subscriber) => subscriber(null));
        setInstallPrompt(null);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not open the install prompt.");
    }
  }

  if (standalone) return null;
  if (!installPrompt && !isIosSafari()) return null;

  return (
    <>
      <button
        type="button"
        className="pwa-install-button"
        onClick={() => (installPrompt ? void install() : setIosHelpOpen(true))}
        title="Install Vault Tree app"
      >
        Install app
      </button>
      {error && <span className="pwa-install-error" role="status">{error}</span>}
      <dialog
        ref={dialogRef}
        className="vt-dialog"
        aria-labelledby="ios-install-title"
        onClose={() => setIosHelpOpen(false)}
        onClick={(event) => {
          if (event.target === dialogRef.current) setIosHelpOpen(false);
        }}
      >
        <div className="vt-dialog-body">
          <h1 id="ios-install-title">Install Vault Tree</h1>
          <p>To install Vault Tree on iOS or iPadOS:</p>
          <ol className="vt-install-steps">
            <li>Tap the <strong>Share</strong> button in Safari&apos;s toolbar.</li>
            <li>Scroll down and tap <strong>Add to Home Screen</strong>.</li>
            <li>Tap <strong>Add</strong> to launch Vault Tree as a standalone app.</li>
          </ol>
          <div className="vt-dialog-actions">
            <button type="button" className="settings-primary" onClick={() => setIosHelpOpen(false)} autoFocus>
              Done
            </button>
          </div>
        </div>
      </dialog>
    </>
  );
}
