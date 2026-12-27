import { describe, expect, it, vi } from "vitest";
import { ANDROID_RELEASES_API, ANDROID_RELEASES_PAGE, fetchAndroidRelease, selectAndroidRelease } from "./androidRelease";
function release(tag = "android-qa-123-2", date = "2026-12-27T06:00:00Z", kind = "qa") {
  const name = kind === "qa" ? `vault-tree-${tag}-usb-device.apk` : `vault-tree-${tag}.apk`;
  return {tag_name: tag, published_at: date, draft: false, prerelease: kind === "qa", assets: [{name, state:"uploaded", size:12831782, browser_download_url:`${ANDROID_RELEASES_PAGE}/download/${tag}/${name}`}]};
}
describe("Android public release discovery", () => {
  it("handles no release, malformed payloads and unrelated assets", () => {
    expect(selectAndroidRelease([])).toBeNull(); expect(selectAndroidRelease({message:"rate limited"})).toBeNull();
    expect(selectAndroidRelease([null, {}, release("web-v1.0.1")])).toBeNull(); expect(selectAndroidRelease([{...release(),assets:[]}])).toBeNull();
  });
  it("accepts exact QA release with physical-device label and safe URL", () => {
    const r = release(); expect(selectAndroidRelease([r])).toMatchObject({tag:r.tag_name,kind:"qa",transport:"usb-device",url:r.assets[0].browser_download_url});
  });
  it("updates on latest posted release irrespective of API order, distinguishes stable", () => {
    const older=release(); const newer=release("android-qa-124-1","2026-12-28T06:00:00Z"); const stable=release("android-v1.2.3","2026-12-29T06:00:00Z","stable");
    expect(selectAndroidRelease([older,newer])?.url).toBe(newer.assets[0].browser_download_url);
    expect(selectAndroidRelease([newer,older,stable])).toMatchObject({kind:"stable",tag:stable.tag_name,url:stable.assets[0].browser_download_url});
  });
  it("rejects draft, mismatched prerelease, invalid date, duplicate assets and nonpositive size", () => {
    const r=release(); const a=r.assets[0];
    for(const invalid of [{...r,draft:true},{...r,prerelease:false},{...r,published_at:"bad"},{...r,assets:[a,a]},{...r,assets:[{...a,size:0}]},{...r,assets:[{...a,state:"new"}]}]) expect(selectAndroidRelease([invalid])).toBeNull();
  });
  it("rejects spoofed URLs, wrong owner, unexpected path/query and random APK names", () => {
    const r=release();const a=r.assets[0];
    for(const url of ["https://evil.invalid/download.apk",a.browser_download_url.replace("Vault-Tree","other"),a.browser_download_url+"?token=secret",a.browser_download_url.replace("123-2","999-9")]) expect(selectAndroidRelease([{...r,assets:[{...a,browser_download_url:url}]}])).toBeNull();
    expect(selectAndroidRelease([{...r,assets:[{...a,name:"random.apk"}]}])).toBeNull();
  });
  it("makes a public GET only with no credentials, referrer or redirects", async () => {
    const fetcher=vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify([release()]),{status:200}));const abort=new AbortController();
    expect((await fetchAndroidRelease(abort.signal,fetcher))?.kind).toBe("qa");
    expect(fetcher).toHaveBeenCalledWith(ANDROID_RELEASES_API,{method:"GET",credentials:"omit",referrerPolicy:"no-referrer",cache:"no-store",redirect:"error",signal:abort.signal});
  });
  it("does not return a download on failed request or invalid JSON", async () => {
    const signal=new AbortController().signal;
    await expect(fetchAndroidRelease(signal,vi.fn<typeof fetch>().mockResolvedValue(new Response("",{status:403})))).rejects.toThrow();
    await expect(fetchAndroidRelease(signal,vi.fn<typeof fetch>().mockResolvedValue(new Response("bad json",{status:200})))).rejects.toThrow();
    await expect(fetchAndroidRelease(signal,vi.fn<typeof fetch>().mockRejectedValue(new Error("offline")))).rejects.toThrow();
  });
});
