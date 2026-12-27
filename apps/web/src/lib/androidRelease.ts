export const ANDROID_RELEASES_PAGE = "https://github.com/AnkurSingh2007/Vault-Tree/releases";
export const ANDROID_RELEASES_API = "https://api.github.com/repos/AnkurSingh2007/Vault-Tree/releases?per_page=50";

export type AndroidRelease = { tag: string; kind: "qa" | "stable"; url: string; publishedAt: number; transport?: "emulator" | "usb-device" };
const qaTag = /^android-qa-([1-9]\d{0,19})-([1-9]\d{0,9})$/;
const stableTag = /^android-v(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/;
function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// Release titles and links are untrusted metadata. Accept only the repository's
// documented Android asset naming convention, never arbitrary asset links.
export function selectAndroidRelease(payload: unknown): AndroidRelease | null {
  if (!Array.isArray(payload) || payload.length > 50) return null;
  const candidates: AndroidRelease[] = [];
  for (const release of payload) {
    if (!record(release) || release.draft !== false || typeof release.tag_name !== "string" || typeof release.published_at !== "string" || !Array.isArray(release.assets) || release.assets.length > 200) continue;
    const tag = release.tag_name;
    const qa = qaTag.exec(tag);
    const stable = stableTag.test(tag);
    const kind = qa && release.prerelease === true ? "qa" : stable && release.prerelease === false ? "stable" : null;
    const publishedAt = Date.parse(release.published_at);
    if (!kind || !Number.isFinite(publishedAt)) continue;
    const matches: AndroidRelease[] = [];
    for (const asset of release.assets) {
      if (!record(asset) || typeof asset.name !== "string" || asset.state !== "uploaded" || typeof asset.size !== "number" || !Number.isSafeInteger(asset.size) || asset.size <= 0) continue;
      let transport: AndroidRelease["transport"];
      if (kind === "qa") {
        const prefix = `vault-tree-android-qa-${qa![1]}-${qa![2]}-`;
        if (asset.name === `${prefix}emulator.apk`) transport = "emulator";
        else if (asset.name === `${prefix}usb-device.apk`) transport = "usb-device";
        else continue;
      } else if (asset.name !== `vault-tree-${tag}.apk`) continue;
      const url = `${ANDROID_RELEASES_PAGE}/download/${tag}/${asset.name}`;
      if (asset.browser_download_url !== url) continue;
      matches.push({tag, kind, url, publishedAt, transport});
    }
    // The QA workflow emits one APK per release. Ambiguous release assets are rejected.
    if (matches.length === 1) candidates.push(matches[0]);
  }
  candidates.sort((a, b) => b.publishedAt - a.publishedAt || a.tag.localeCompare(b.tag));
  return candidates[0] ?? null;
}

export async function fetchAndroidRelease(signal: AbortSignal, fetcher: typeof fetch = fetch): Promise<AndroidRelease | null> {
  const response = await fetcher(ANDROID_RELEASES_API, { method: "GET", credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store", redirect: "error", signal });
  if (!response.ok) throw new Error("Release lookup unavailable");
  return selectAndroidRelease(await response.json());
}
