import { useEffect, useState } from "react";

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
}

export function PwaInstallButton() {
  const [installPrompt, setInstallPrompt] = useState(deferredInstallPrompt);
  const [error, setError] = useState("");

  useEffect(() => {
    installPromptSubscribers.add(setInstallPrompt);
    return () => { installPromptSubscribers.delete(setInstallPrompt); };
  }, []);

  async function install() {
    if (!installPrompt) return;
    setError("");
    try {
      await installPrompt.prompt();
      await installPrompt.userChoice;
      deferredInstallPrompt = null;
      installPromptSubscribers.forEach((subscriber) => subscriber(null));
      setInstallPrompt(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not open the install prompt.");
    }
  }

  if (!installPrompt) return null;
  return (
    <>
      <button className="pwa-install-button" onClick={() => void install()}>Install app</button>
      {error && <span className="pwa-install-error" role="status">{error}</span>}
    </>
  );
}
