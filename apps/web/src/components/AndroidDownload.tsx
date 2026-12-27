import { useEffect, useState } from "react";
import { ANDROID_RELEASES_PAGE, fetchAndroidRelease, type AndroidRelease } from "../lib/androidRelease";

type Lookup = { status: "loading" | "empty" | "error" } | { status: "ready"; release: AndroidRelease };

export function AndroidDownload() {
  const [lookup, setLookup] = useState<Lookup>({status: "loading"});
  useEffect(() => {
    const abort = new AbortController();
    let active = true;
    const timeout = window.setTimeout(() => abort.abort(), 6000);
    void fetchAndroidRelease(abort.signal).then(release => {
      if (active) setLookup(release ? {status: "ready", release} : {status: "empty"});
    }).catch(() => {
      if (active) setLookup({status: "error"});
    }).finally(() => window.clearTimeout(timeout));
    return () => { active = false; window.clearTimeout(timeout); abort.abort(); };
  }, []);
  const release = lookup.status === "ready" ? lookup.release : null;
  return <aside className="android-download" aria-label="Vault Tree Android app">
    <div className="android-download-copy">
      <span className="android-download-kicker">NATIVE APP</span>
      <strong>Vault Tree for Android</strong>
      <span role="status" aria-live="polite">{release?.kind === "qa" ? `QA preview · ${release.transport === "usb-device" ? "USB test device" : "Emulator"} · Local testing only. Never use real secrets.` : release?.kind === "stable" ? `Stable release · ${release.tag.slice(9)}` : lookup.status === "loading" ? "Checking published APKs…" : lookup.status === "empty" ? "No matching Android APK release yet." : "Couldn't check the latest APK."}</span>
    </div>
    <div className="android-download-actions">
      {release && <a className="android-download-button" href={release.url} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">{release.kind === "qa" ? "Download QA APK" : "Download APK"} <span aria-hidden="true">↗</span></a>}
      <a className="android-download-releases" href={ANDROID_RELEASES_PAGE} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">View GitHub releases <span aria-hidden="true">↗</span></a>
    </div>
  </aside>;
}
