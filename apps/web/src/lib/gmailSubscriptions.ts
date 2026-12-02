export type BillingCycle = "monthly" | "yearly" | "weekly" | "quarterly" | "one-time";
export type SubscriptionStatus = "active" | "trial" | "paused" | "cancelled";

export interface SubscriptionRow {
  id: string;
  service: string;
  email: string;
  amount: string;
  currency: string;
  cycle: BillingCycle;
  nextRenewal: string;
  status: SubscriptionStatus;
  autoRenew: boolean;
  manageUrl: string;
  notes: string;
  lastDetectedAt?: string;
}

export interface DetectedSubscription {
  service: string;
  email: string;
  amount: string;
  currency: string;
  cycle: BillingCycle;
  nextRenewal: string;
  status: SubscriptionStatus;
  autoRenew: boolean;
  manageUrl: string;
  notes: string;
  confidence: "high" | "medium";
  sourceSubject: string;
  sourceDate: string;
}

export interface GmailScanProgress {
  phase: "profile" | "listing" | "fetching" | "parsing";
  done: number;
  total: number;
  email?: string;
}

const CLIENT_ID_STORAGE_KEY = "vault-tree.google-client-id";
const OAUTH_STATE_KEY = "vault-tree.gmail-oauth-state";
const OAUTH_PENDING_KEY = "vault-tree.gmail-oauth-pending";
const GMAIL_SCOPE = "https://www.googleapis.com/auth/gmail.readonly";

interface MemoryToken {
  accessToken: string;
  expiresAt: number;
}

let memoryToken: MemoryToken | null = null;

export function getSavedGoogleClientId(): string {
  const envId = (import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined)?.trim();
  const localId = localStorage.getItem(CLIENT_ID_STORAGE_KEY)?.trim();
  return localId || envId || "";
}

export function saveGoogleClientId(clientId: string): void {
  const trimmed = clientId.trim();
  if (trimmed) localStorage.setItem(CLIENT_ID_STORAGE_KEY, trimmed);
  else localStorage.removeItem(CLIENT_ID_STORAGE_KEY);
}

export function getGmailAccessToken(): string | null {
  if (!memoryToken) return null;
  if (Date.now() >= memoryToken.expiresAt - 15_000) {
    memoryToken = null;
    return null;
  }
  return memoryToken.accessToken;
}

export function clearGmailSession(): void {
  memoryToken = null;
}

export function consumeOAuthHashOnBoot(): { handledInPopup: boolean; tokenStored: boolean; error?: string } {
  if (typeof window === "undefined") return { handledInPopup: false, tokenStored: false };
  const hash = window.location.hash;
  if (!hash || (!hash.includes("access_token=") && !hash.includes("error="))) {
    return { handledInPopup: false, tokenStored: false };
  }

  const params = new URLSearchParams(hash.startsWith("#") ? hash.slice(1) : hash);
  const state = params.get("state");
  const expectedState = sessionStorage.getItem(OAUTH_STATE_KEY);

  if (window.opener && window.opener !== window) {
    try {
      window.opener.postMessage({ type: "vault-tree:gmail-oauth", hash }, window.location.origin);
    } catch {
      // Opener might have navigated away.
    }
    window.close();
    return { handledInPopup: true, tokenStored: false };
  }

  if (sessionStorage.getItem(OAUTH_PENDING_KEY) === "1" && state && expectedState && state === expectedState) {
    sessionStorage.removeItem(OAUTH_PENDING_KEY);
    sessionStorage.removeItem(OAUTH_STATE_KEY);
    window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}`);
    const err = params.get("error");
    if (err) {
      return { handledInPopup: false, tokenStored: false, error: `Google sign-in failed: ${err}` };
    }
    const token = params.get("access_token");
    const expiresIn = Number(params.get("expires_in") ?? "3600");
    if (token) {
      memoryToken = { accessToken: token, expiresAt: Date.now() + expiresIn * 1000 };
      return { handledInPopup: false, tokenStored: true };
    }
  }
  return { handledInPopup: false, tokenStored: false };
}

export function connectGmailOAuth(clientId: string): Promise<string> {
  const existing = getGmailAccessToken();
  if (existing) return Promise.resolve(existing);

  const trimmed = clientId.trim();
  if (!trimmed) {
    return Promise.reject(new Error("Enter your Google OAuth Client ID first."));
  }

  const state = crypto.randomUUID();
  sessionStorage.setItem(OAUTH_STATE_KEY, state);
  const redirectUri = `${window.location.origin}${window.location.pathname}`;
  const authUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  authUrl.searchParams.set("client_id", trimmed);
  authUrl.searchParams.set("redirect_uri", redirectUri);
  authUrl.searchParams.set("response_type", "token");
  authUrl.searchParams.set("scope", GMAIL_SCOPE);
  authUrl.searchParams.set("include_granted_scopes", "true");
  authUrl.searchParams.set("prompt", "select_account consent");
  authUrl.searchParams.set("state", state);

  const width = 520;
  const height = 660;
  const left = Math.max(0, Math.round(window.screenX + (window.outerWidth - width) / 2));
  const top = Math.max(0, Math.round(window.screenY + (window.outerHeight - height) / 2));
  const popup = window.open(
    authUrl.toString(),
    "vault-tree-gmail-oauth",
    `popup=yes,width=${width},height=${height},left=${left},top=${top}`
  );

  if (!popup) {
    sessionStorage.setItem(OAUTH_PENDING_KEY, "1");
    window.location.assign(authUrl.toString());
    return new Promise(() => {});
  }

  return new Promise<string>((resolve, reject) => {
    let settled = false;

    const cleanup = () => {
      window.removeEventListener("message", onMessage);
      window.clearInterval(closedPoll);
      window.clearTimeout(timeoutId);
      sessionStorage.removeItem(OAUTH_STATE_KEY);
    };

    const onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      const data = event.data as { type?: string; hash?: string } | null;
      if (data?.type !== "vault-tree:gmail-oauth" || typeof data.hash !== "string") return;

      const params = new URLSearchParams(data.hash.startsWith("#") ? data.hash.slice(1) : data.hash);
      if (params.get("state") !== state) return;
      settled = true;
      cleanup();

      const oauthError = params.get("error");
      if (oauthError) {
        reject(new Error(`Google authorization cancelled or failed (${oauthError}).`));
        return;
      }
      const token = params.get("access_token");
      const expiresIn = Number(params.get("expires_in") ?? "3600");
      if (!token) {
        reject(new Error("Google did not return an access token."));
        return;
      }
      memoryToken = { accessToken: token, expiresAt: Date.now() + expiresIn * 1000 };
      resolve(token);
    };

    const closedPoll = window.setInterval(() => {
      if (!settled && popup.closed) {
        settled = true;
        cleanup();
        reject(new Error("Sign-in window closed before completing authorization."));
      }
    }, 450);

    const timeoutId = window.setTimeout(() => {
      if (!settled) {
        settled = true;
        cleanup();
        reject(new Error("Google sign-in timed out."));
      }
    }, 180_000);

    window.addEventListener("message", onMessage);
  });
}

interface GmailMessagePart {
  mimeType?: string;
  body?: { data?: string };
  parts?: GmailMessagePart[];
}

interface GmailMessageResponse {
  id: string;
  internalDate?: string;
  snippet?: string;
  payload?: GmailMessagePart & {
    headers?: Array<{ name?: string; value?: string }>;
  };
}

function decodeBase64Url(input: string): string {
  const normalized = input.replace(/-/g, "+").replace(/_/g, "/");
  const pad = normalized.length % 4 === 0 ? "" : "=".repeat(4 - (normalized.length % 4));
  const binary = atob(normalized + pad);
  const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

function stripHtmlToText(html: string): string {
  const doc = new DOMParser().parseFromString(html, "text/html");
  doc.querySelectorAll("script,style").forEach((el) => el.remove());
  return (doc.body.textContent ?? "").replace(/\s+/g, " ").trim();
}

function extractBodyText(part?: GmailMessagePart): string {
  if (!part) return "";
  if (part.mimeType === "text/plain" && part.body?.data) {
    return decodeBase64Url(part.body.data);
  }
  if (part.parts?.length) {
    const plain = part.parts.map(extractBodyText).filter(Boolean).join("\n");
    if (plain) return plain;
  }
  if (part.mimeType === "text/html" && part.body?.data) {
    return stripHtmlToText(decodeBase64Url(part.body.data));
  }
  return "";
}

const KNOWN_SERVICES: Array<{ match: RegExp; name: string }> = [
  { match: /google\s*one|one\.google/i, name: "Google One" },
  { match: /youtube\s*(premium|music|tv)/i, name: "YouTube Premium" },
  { match: /google\s*(workspace|cloud|play)|payments-noreply@google\.com/i, name: "Google" },
  { match: /netflix/i, name: "Netflix" },
  { match: /spotify/i, name: "Spotify" },
  { match: /apple\.com|icloud\+|itunes/i, name: "Apple / iCloud+" },
  { match: /openai|chatgpt/i, name: "ChatGPT / OpenAI" },
  { match: /anthropic|claude\.ai/i, name: "Claude / Anthropic" },
  { match: /cursor\.sh|anysphere/i, name: "Cursor" },
  { match: /github/i, name: "GitHub" },
  { match: /vercel/i, name: "Vercel" },
  { match: /supabase/i, name: "Supabase" },
  { match: /cloudflare/i, name: "Cloudflare" },
  { match: /amazon\s*web\s*services|aws\.amazon/i, name: "AWS" },
  { match: /amazon\s*prime|primevideo/i, name: "Amazon Prime" },
  { match: /digitalocean/i, name: "DigitalOcean" },
  { match: /netlify/i, name: "Netlify" },
  { match: /notion/i, name: "Notion" },
  { match: /figma/i, name: "Figma" },
  { match: /canva/i, name: "Canva" },
  { match: /adobe/i, name: "Adobe Creative Cloud" },
  { match: /microsoft\s*365|office\s*365|xbox/i, name: "Microsoft" },
  { match: /discord/i, name: "Discord Nitro" },
  { match: /linkedin/i, name: "LinkedIn Premium" },
  { match: /dropbox/i, name: "Dropbox" },
  { match: /zoom\.us|zoom\s*video/i, name: "Zoom" },
  { match: /slack/i, name: "Slack" },
  { match: /1password/i, name: "1Password" },
  { match: /bitwarden/i, name: "Bitwarden" },
  { match: /proton/i, name: "Proton" },
  { match: /grammarly/i, name: "Grammarly" },
  { match: /disney\+|disneyplus|hotstar/i, name: "Disney+ / Hotstar" },
  { match: /crunchyroll/i, name: "Crunchyroll" },
  { match: /perplexity/i, name: "Perplexity Pro" },
  { match: /midjourney/i, name: "Midjourney" },
  { match: /linear\.app/i, name: "Linear" },
  { match: /render\.com/i, name: "Render" },
  { match: /railway\.app/i, name: "Railway" },
  { match: /nordvpn/i, name: "NordVPN" },
  { match: /expressvpn/i, name: "ExpressVPN" }
];

function cleanSenderName(fromHeader: string, subject: string, body: string): string {
  const combined = `${fromHeader} ${subject} ${body.slice(0, 400)}`;
  for (const entry of KNOWN_SERVICES) {
    if (entry.match.test(combined)) return entry.name;
  }

  const displayMatch = fromHeader.match(/^"?([^"<@]+?)"?\s*</);
  if (displayMatch) {
    const cleaned = displayMatch[1]
      .replace(/\b(billing|support|no-?reply|noreply|notifications?|team|payments?|receipts?|accounts?)\b/gi, "")
      .replace(/\s+/g, " ")
      .trim();
    if (cleaned.length >= 2 && cleaned.length <= 40) return cleaned;
  }

  const domainMatch = fromHeader.match(/@([a-z0-9.-]+\.[a-z]{2,})/i);
  if (domainMatch) {
    const parts = domainMatch[1].split(".");
    const core = parts.length >= 2 ? parts[parts.length - 2] : parts[0];
    return core.charAt(0).toUpperCase() + core.slice(1);
  }
  return "Subscription";
}

function extractMoney(text: string): { amount: string; currency: string } {
  const patterns: Array<{ regex: RegExp; currency: string | ((m: RegExpExecArray) => string) }> = [
    { regex: /(?:US\$|\$)\s?(\d{1,5}(?:[.,]\d{2})?)/i, currency: "USD" },
    { regex: /(?:₹|Rs\.?)\s?(\d{1,6}(?:,\d{2,3})*(?:\.\d{1,2})?)/i, currency: "INR" },
    { regex: /€\s?(\d{1,5}(?:[.,]\d{2})?)/i, currency: "EUR" },
    { regex: /£\s?(\d{1,5}(?:[.,]\d{2})?)/i, currency: "GBP" },
    { regex: /\b(USD|INR|EUR|GBP|CAD|AUD)\s?(\d{1,6}(?:,\d{3})*(?:\.\d{1,2})?)/i, currency: (m) => m[1].toUpperCase() }
  ];

  for (const { regex, currency } of patterns) {
    const match = regex.exec(text);
    if (match) {
      const curr = typeof currency === "function" ? currency(match) : currency;
      const rawNum = typeof currency === "function" ? match[2] : match[1];
      const normalized = rawNum.replace(/,/g, "");
      const num = Number(normalized);
      if (!Number.isNaN(num) && num > 0 && num < 50_000) {
        return { amount: num.toFixed(2).replace(/\.00$/, ""), currency: curr };
      }
    }
  }
  return { amount: "", currency: "USD" };
}

function detectCycle(text: string): BillingCycle {
  if (/\b(annual|annually|yearly|per\s*year|\/yr|12\s*months)\b/i.test(text)) return "yearly";
  if (/\b(quarterly|every\s*3\s*months|per\s*quarter)\b/i.test(text)) return "quarterly";
  if (/\b(weekly|per\s*week|\/wk|every\s*week)\b/i.test(text)) return "weekly";
  if (/\b(monthly|per\s*month|\/mo|every\s*month|month-to-month)\b/i.test(text)) return "monthly";
  return "monthly";
}

function detectStatus(text: string): SubscriptionStatus {
  if (/\b(cancel+ed|has\s+ended|subscription\s+ended|expired|terminated|won't\s+renew|will\s+not\s+renew)\b/i.test(text)) {
    return "cancelled";
  }
  if (/\b(payment\s+failed|past\s+due|action\s+required|paused|suspended|declined)\b/i.test(text)) {
    return "paused";
  }
  if (/\b(free\s+trial|trial\s+ends|trial\s+period|days\s+left\s+in\s+your\s+trial)\b/i.test(text)) {
    return "trial";
  }
  return "active";
}

function parseIsoDate(candidate: string): string | null {
  const parsed = new Date(candidate);
  if (Number.isNaN(parsed.getTime())) return null;
  const year = parsed.getFullYear();
  if (year < 2015 || year > 2040) return null;
  return parsed.toISOString().slice(0, 10);
}

function addCycleToDate(dateIso: string, cycle: BillingCycle): string {
  const date = new Date(`${dateIso}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return "";
  if (cycle === "weekly") date.setUTCDate(date.getUTCDate() + 7);
  else if (cycle === "monthly") date.setUTCMonth(date.getUTCMonth() + 1);
  else if (cycle === "quarterly") date.setUTCMonth(date.getUTCMonth() + 3);
  else if (cycle === "yearly") date.setUTCFullYear(date.getUTCFullYear() + 1);
  else return "";

  const now = new Date();
  let guard = 0;
  while (date.getTime() < now.getTime() - 24 * 60 * 60 * 1000 && guard < 36) {
    guard++;
    if (cycle === "weekly") date.setUTCDate(date.getUTCDate() + 7);
    else if (cycle === "monthly") date.setUTCMonth(date.getUTCMonth() + 1);
    else if (cycle === "quarterly") date.setUTCMonth(date.getUTCMonth() + 3);
    else if (cycle === "yearly") date.setUTCFullYear(date.getUTCFullYear() + 1);
  }
  return date.toISOString().slice(0, 10);
}

function extractRenewalDate(text: string, emailDateIso: string, cycle: BillingCycle, status: SubscriptionStatus): string {
  const renewalRegex = /(?:next\s+(?:billing|payment|charge|renewal)\s+date|renews?\s+on|will\s+be\s+charged\s+on|trial\s+ends\s+on|expires?\s+on)[:\s-]*([A-Z][a-z]{2,8}\s+\d{1,2},?\s+\d{4}|\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}\/\d{2,4})/i;
  const match = renewalRegex.exec(text);
  if (match) {
    const parsed = parseIsoDate(match[1]);
    if (parsed) return parsed;
  }
  if (status === "cancelled" || !emailDateIso) return "";
  return addCycleToDate(emailDateIso, cycle);
}

function extractManageUrl(text: string): string {
  const urls = text.match(/https:\/\/[^\s<>"')\]]+/gi) ?? [];
  const preferred = urls.find((u) => /billing|subscription|manage|account|settings|cancel|invoice/i.test(u));
  if (!preferred) return "";
  try {
    const parsed = new URL(preferred);
    return parsed.protocol === "https:" ? parsed.href : "";
  } catch {
    return "";
  }
}

function isLikelySubscriptionSignal(subject: string, body: string, amount: string): boolean {
  const text = `${subject}\n${body}`;
  const strongSignals = /\b(subscription|auto-?renew|renewal|recurring\s+payment|membership|monthly\s+plan|annual\s+plan|yearly\s+plan|free\s+trial|next\s+billing\s+date|manage\s+your\s+subscription|cancel\s+anytime|invoice\s+for|payment\s+receipt)\b/i;
  if (strongSignals.test(text)) return true;
  if (amount && /\b(plan|pro|plus|premium|team|cloud|storage|member)\b/i.test(text)) return true;
  return false;
}

export interface ParsedEmailInput {
  from: string;
  subject: string;
  dateIso: string;
  body: string;
}

export function extractSubscriptionsFromEmailInputs(
  emails: ParsedEmailInput[],
  accountEmail: string
): DetectedSubscription[] {
  const sorted = [...emails].sort((a, b) => b.dateIso.localeCompare(a.dateIso));
  const byService = new Map<string, DetectedSubscription>();

  for (const email of sorted) {
    const combined = `${email.subject}\n${email.body}`;
    const money = extractMoney(combined);
    if (!isLikelySubscriptionSignal(email.subject, email.body, money.amount)) continue;

    const service = cleanSenderName(email.from, email.subject, email.body);
    const key = `${service.toLowerCase()}::${accountEmail.toLowerCase()}`;
    if (byService.has(key)) continue;

    const cycle = detectCycle(combined);
    const status = detectStatus(combined);
    const nextRenewal = extractRenewalDate(combined, email.dateIso, cycle, status);
    const manageUrl = extractManageUrl(email.body);
    const confidence = money.amount || /\b(subscription|renewal|next\s+billing|trial|cancelled|canceled)\b/i.test(combined)
      ? "high"
      : "medium";

    byService.set(key, {
      service,
      email: accountEmail,
      amount: money.amount,
      currency: money.currency,
      cycle,
      nextRenewal,
      status,
      autoRenew: status !== "cancelled",
      manageUrl,
      notes: email.subject.slice(0, 110),
      confidence,
      sourceSubject: email.subject,
      sourceDate: email.dateIso
    });
  }

  return [...byService.values()].sort((a, b) => {
    if (a.status === "cancelled" && b.status !== "cancelled") return 1;
    if (a.status !== "cancelled" && b.status === "cancelled") return -1;
    return a.service.localeCompare(b.service);
  });
}

export async function scanGmailForSubscriptions(
  accessToken: string,
  options: { days?: number; maxMessages?: number; onProgress?: (progress: GmailScanProgress) => void } = {}
): Promise<{ accountEmail: string; scannedMessages: number; detected: DetectedSubscription[] }> {
  const days = options.days ?? 365;
  const maxMessages = options.maxMessages ?? 80;
  const headers = { Authorization: `Bearer ${accessToken}` };

  options.onProgress?.({ phase: "profile", done: 0, total: 1 });
  const profileRes = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/profile", { headers });
  if (profileRes.status === 401) {
    clearGmailSession();
    throw new Error("Gmail session expired. Please connect Gmail again.");
  }
  if (!profileRes.ok) {
    throw new Error(`Could not read Gmail profile (${profileRes.status}).`);
  }
  const profile = (await profileRes.json()) as { emailAddress?: string };
  const accountEmail = profile.emailAddress ?? "gmail";

  options.onProgress?.({ phase: "listing", done: 0, total: 1, email: accountEmail });
  const queryParts = [
    '(subscription OR renewal OR "auto-renew" OR recurring OR membership OR billing OR invoice OR receipt OR "free trial")',
    "-in:spam",
    "-in:trash"
  ];
  if (days > 0) queryParts.push(`newer_than:${days}d`);
  const listUrl = new URL("https://gmail.googleapis.com/gmail/v1/users/me/messages");
  listUrl.searchParams.set("q", queryParts.join(" "));
  listUrl.searchParams.set("maxResults", String(maxMessages));

  const listRes = await fetch(listUrl.toString(), { headers });
  if (!listRes.ok) {
    throw new Error(`Could not search Gmail messages (${listRes.status}).`);
  }
  const listData = (await listRes.json()) as { messages?: Array<{ id: string }> };
  const messageIds = (listData.messages ?? []).map((m) => m.id);

  const parsedInputs: ParsedEmailInput[] = [];
  const batchSize = 6;
  for (let i = 0; i < messageIds.length; i += batchSize) {
    const slice = messageIds.slice(i, i + batchSize);
    options.onProgress?.({ phase: "fetching", done: i, total: messageIds.length, email: accountEmail });
    const batch = await Promise.all(
      slice.map(async (id) => {
        const res = await fetch(`https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(id)}?format=full`, { headers });
        if (!res.ok) return null;
        return (await res.json()) as GmailMessageResponse;
      })
    );

    for (const msg of batch) {
      if (!msg) continue;
      const msgHeaders = msg.payload?.headers ?? [];
      const headerVal = (name: string) => msgHeaders.find((h) => h.name?.toLowerCase() === name)?.value ?? "";
      const from = headerVal("from");
      const subject = headerVal("subject");
      const rawDate = headerVal("date");
      const dateIso =
        parseIsoDate(rawDate)
        ?? (msg.internalDate ? new Date(Number(msg.internalDate)).toISOString().slice(0, 10) : "");
      const body = extractBodyText(msg.payload) || msg.snippet || "";
      parsedInputs.push({ from, subject, dateIso, body });
    }
  }

  options.onProgress?.({ phase: "parsing", done: messageIds.length, total: messageIds.length, email: accountEmail });
  return {
    accountEmail,
    scannedMessages: parsedInputs.length,
    detected: extractSubscriptionsFromEmailInputs(parsedInputs, accountEmail)
  };
}

export function parsePastedOrCsvSubscriptions(rawText: string, accountEmail: string): DetectedSubscription[] {
  const trimmed = rawText.trim();
  if (!trimmed) return [];

  const lines = trimmed.split(/\r?\n/).filter((l) => l.trim());
  const looksCsv = lines.length >= 2 && lines[0].includes(",") && /service|name|amount|price|cost/i.test(lines[0]);
  if (looksCsv) {
    const headers = lines[0].split(",").map((h) => h.trim().toLowerCase());
    const idx = (regex: RegExp) => headers.findIndex((h) => regex.test(h));
    const serviceIdx = idx(/service|name|merchant|app/);
    const emailIdx = idx(/email|account|gmail/);
    const amountIdx = idx(/amount|price|cost/);
    const currencyIdx = idx(/currency/);
    const cycleIdx = idx(/cycle|interval|billing/);
    const renewalIdx = idx(/renewal|next|date/);
    const statusIdx = idx(/status/);

    if (serviceIdx >= 0) {
      return lines.slice(1).map((line) => {
        const cols = line.split(",").map((c) => c.trim().replace(/^"|"$/g, ""));
        const cycleRaw = (cols[cycleIdx] ?? "monthly").toLowerCase();
        const cycle: BillingCycle = cycleRaw.includes("year")
          ? "yearly"
          : cycleRaw.includes("week")
            ? "weekly"
            : cycleRaw.includes("quarter")
              ? "quarterly"
              : cycleRaw.includes("one")
                ? "one-time"
                : "monthly";
        const statusRaw = (cols[statusIdx] ?? "active").toLowerCase();
        const status: SubscriptionStatus = statusRaw.includes("cancel")
          ? "cancelled"
          : statusRaw.includes("trial")
            ? "trial"
            : statusRaw.includes("pause")
              ? "paused"
              : "active";
        return {
          service: cols[serviceIdx] || "Subscription",
          email: cols[emailIdx] || accountEmail,
          amount: (cols[amountIdx] ?? "").replace(/[^0-9.]/g, ""),
          currency: (cols[currencyIdx] || "USD").toUpperCase(),
          cycle,
          nextRenewal: cols[renewalIdx] || "",
          status,
          autoRenew: status !== "cancelled",
          manageUrl: "",
          notes: "Imported from CSV",
          confidence: "high",
          sourceSubject: "CSV import",
          sourceDate: new Date().toISOString().slice(0, 10)
        };
      });
    }
  }

  // Split multi-email pasted text by common boundaries or treat blocks separated by blank lines/Subject:
  const chunks = trimmed.split(/(?=^From:\s|^Subject:\s|^---+$)/m).map((c) => c.trim()).filter(Boolean);
  const inputs: ParsedEmailInput[] = (chunks.length ? chunks : [trimmed]).map((chunk) => {
    const fromMatch = chunk.match(/^From:\s*(.+)$/im);
    const subjectMatch = chunk.match(/^Subject:\s*(.+)$/im);
    const dateMatch = chunk.match(/^Date:\s*(.+)$/im);
    return {
      from: fromMatch?.[1]?.trim() ?? "",
      subject: subjectMatch?.[1]?.trim() ?? chunk.split("\n")[0].slice(0, 80),
      dateIso: (dateMatch ? parseIsoDate(dateMatch[1]) : null) ?? new Date().toISOString().slice(0, 10),
      body: chunk
    };
  });

  const fromParser = extractSubscriptionsFromEmailInputs(inputs, accountEmail);
  if (fromParser.length > 0) return fromParser;

  // Fallback: single pasted line/receipt snippet
  const money = extractMoney(trimmed);
  const cycle = detectCycle(trimmed);
  const status = detectStatus(trimmed);
  return [{
    service: cleanSenderName("", inputs[0].subject, trimmed),
    email: accountEmail,
    amount: money.amount,
    currency: money.currency,
    cycle,
    nextRenewal: extractRenewalDate(trimmed, new Date().toISOString().slice(0, 10), cycle, status),
    status,
    autoRenew: status !== "cancelled",
    manageUrl: extractManageUrl(trimmed),
    notes: inputs[0].subject.slice(0, 110),
    confidence: "medium",
    sourceSubject: inputs[0].subject,
    sourceDate: new Date().toISOString().slice(0, 10)
  }];
}
