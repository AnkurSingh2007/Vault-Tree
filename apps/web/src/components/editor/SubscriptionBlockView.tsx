import { NodeViewWrapper, type NodeViewProps } from "@tiptap/react";
import { useMemo, useState } from "react";
import type { BillingCycle, SubscriptionRow, SubscriptionStatus } from "../../lib/gmailSubscriptions";
import { GmailScannerModal } from "./GmailScannerModal";

const CURRENCY_SYMBOLS: Record<string, string> = {
  USD: "$",
  INR: "₹",
  EUR: "€",
  GBP: "£",
  CAD: "CA$",
  AUD: "A$"
};

function monthlyMultiplier(cycle: BillingCycle): number {
  switch (cycle) {
    case "monthly": return 1;
    case "yearly": return 1 / 12;
    case "quarterly": return 1 / 3;
    case "weekly": return 52 / 12;
    case "one-time": return 0;
  }
}

function formatMoney(currency: string, value: number): string {
  const sym = CURRENCY_SYMBOLS[currency] ?? `${currency} `;
  return `${sym}${value.toFixed(2)}`;
}

function daysUntil(dateIso: string): number | null {
  if (!dateIso) return null;
  const target = new Date(`${dateIso}T00:00:00`);
  if (Number.isNaN(target.getTime())) return null;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return Math.round((target.getTime() - today.getTime()) / (24 * 60 * 60 * 1000));
}

function safeHref(url: string): string | null {
  if (!url.trim()) return null;
  try {
    const parsed = new URL(url.trim());
    return ["http:", "https:"].includes(parsed.protocol) ? parsed.href : null;
  } catch {
    return null;
  }
}

export function SubscriptionBlockView({ node, updateAttributes }: NodeViewProps) {
  const [scannerOpen, setScannerOpen] = useState(false);
  const [statusFilter, setStatusFilter] = useState<SubscriptionStatus | "all">("all");
  const [emailFilter, setEmailFilter] = useState<string>("all");
  const [search, setSearch] = useState("");
  const [sortBy, setSortBy] = useState<"renewal" | "cost" | "name">("renewal");

  const rows: SubscriptionRow[] = Array.isArray(node.attrs.rows)
    ? (node.attrs.rows as SubscriptionRow[])
    : [];

  const distinctEmails = useMemo(() => {
    const set = new Set<string>();
    rows.forEach((r) => {
      if (r.email.trim()) set.add(r.email.trim());
    });
    return [...set].sort();
  }, [rows]);

  const summary = useMemo(() => {
    const monthlyTotals = new Map<string, number>();
    let activeCount = 0;
    let dueSoonCount = 0;

    for (const row of rows) {
      if (row.status === "active" || row.status === "trial") {
        activeCount++;
        const amount = Number(row.amount);
        if (!Number.isNaN(amount) && amount > 0) {
          const curr = row.currency || "USD";
          monthlyTotals.set(curr, (monthlyTotals.get(curr) ?? 0) + amount * monthlyMultiplier(row.cycle));
        }
        const delta = daysUntil(row.nextRenewal);
        if (delta !== null && delta >= 0 && delta <= 7) dueSoonCount++;
      }
    }

    const monthlyText = [...monthlyTotals.entries()].map(([c, v]) => formatMoney(c, v)).join(" + ") || "$0.00";
    const yearlyText = [...monthlyTotals.entries()].map(([c, v]) => formatMoney(c, v * 12)).join(" + ") || "$0.00";
    return { activeCount, dueSoonCount, monthlyText, yearlyText };
  }, [rows]);

  const visibleRows = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return rows
      .filter((row) => {
        if (statusFilter !== "all" && row.status !== statusFilter) return false;
        if (emailFilter !== "all" && row.email.trim() !== emailFilter) return false;
        if (needle && !`${row.service} ${row.email} ${row.notes}`.toLowerCase().includes(needle)) return false;
        return true;
      })
      .sort((a, b) => {
        if (sortBy === "name") return a.service.localeCompare(b.service);
        if (sortBy === "cost") {
          const av = (Number(a.amount) || 0) * monthlyMultiplier(a.cycle);
          const bv = (Number(b.amount) || 0) * monthlyMultiplier(b.cycle);
          return bv - av;
        }
        if (!a.nextRenewal && !b.nextRenewal) return 0;
        if (!a.nextRenewal) return 1;
        if (!b.nextRenewal) return -1;
        return a.nextRenewal.localeCompare(b.nextRenewal);
      });
  }, [rows, statusFilter, emailFilter, search, sortBy]);

  function updateRow(id: string, patch: Partial<SubscriptionRow>) {
    updateAttributes({
      rows: rows.map((row) => (row.id === id ? { ...row, ...patch } : row))
    });
  }

  function addEmptyRow() {
    const newRow: SubscriptionRow = {
      id: crypto.randomUUID(),
      service: "",
      email: emailFilter !== "all" ? emailFilter : (distinctEmails[0] ?? ""),
      amount: "",
      currency: "USD",
      cycle: "monthly",
      nextRenewal: "",
      status: "active",
      autoRenew: true,
      manageUrl: "",
      notes: ""
    };
    updateAttributes({ rows: [...rows, newRow] });
  }

  function removeRow(id: string) {
    updateAttributes({ rows: rows.filter((row) => row.id !== id) });
  }

  return (
    <NodeViewWrapper className="subs-block" contentEditable={false}>
      <div className="subs-header">
        <div>
          <h3>Subscriptions Tracker</h3>
          <p>Encrypted subscription log across your Gmail &amp; service accounts</p>
        </div>
        <div className="subs-header-actions">
          <button type="button" className="subs-scan-btn" onClick={() => setScannerOpen(true)}>
            ✉ Scan Gmail / Import
          </button>
          <button type="button" className="subs-add-btn" onClick={addEmptyRow}>
            ＋ Add subscription
          </button>
        </div>
      </div>

      <div className="subs-summary-grid">
        <div className="subs-stat">
          <span>Active / Trial</span>
          <strong>{summary.activeCount}</strong>
        </div>
        <div className="subs-stat">
          <span>Est. Monthly</span>
          <strong>{summary.monthlyText}</strong>
        </div>
        <div className="subs-stat">
          <span>Est. Yearly</span>
          <strong>{summary.yearlyText}</strong>
        </div>
        <div className={`subs-stat ${summary.dueSoonCount > 0 ? "warn" : ""}`}>
          <span>Due in 7 days</span>
          <strong>{summary.dueSoonCount}</strong>
        </div>
      </div>

      <div className="subs-filters">
        <input
          type="search"
          aria-label="Filter subscriptions"
          placeholder="Filter by service, Gmail, or note…"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        <select aria-label="Filter by status" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value as SubscriptionStatus | "all")}>
          <option value="all">All statuses</option>
          <option value="active">Active</option>
          <option value="trial">Trial</option>
          <option value="paused">Paused</option>
          <option value="cancelled">Cancelled</option>
        </select>
        {distinctEmails.length > 0 && (
          <select aria-label="Filter by email" value={emailFilter} onChange={(event) => setEmailFilter(event.target.value)}>
            <option value="all">All emails ({distinctEmails.length})</option>
            {distinctEmails.map((em) => (
              <option key={em} value={em}>{em}</option>
            ))}
          </select>
        )}
        <select aria-label="Sort subscriptions" value={sortBy} onChange={(event) => setSortBy(event.target.value as "renewal" | "cost" | "name")}>
          <option value="renewal">Sort: Next renewal</option>
          <option value="cost">Sort: Highest cost</option>
          <option value="name">Sort: Service A–Z</option>
        </select>
      </div>

      {visibleRows.length === 0 ? (
        <div className="subs-empty">
          {rows.length === 0
            ? "No subscriptions yet. Click \"Scan Gmail / Import\" to pull subscriptions from your Gmail, or add one manually."
            : "No subscriptions match your current filters."}
        </div>
      ) : (
        <div className="subs-list">
          {visibleRows.map((row) => {
            const delta = daysUntil(row.nextRenewal);
            const url = safeHref(row.manageUrl);
            const dueBadge =
              row.status === "cancelled"
                ? null
                : delta === null
                  ? null
                  : delta < 0
                    ? { label: `${Math.abs(delta)}d ago`, tone: "overdue" }
                    : delta === 0
                      ? { label: "Due today", tone: "soon" }
                      : delta <= 7
                        ? { label: `In ${delta}d`, tone: "soon" }
                        : { label: `In ${delta}d`, tone: "ok" };

            return (
              <div key={row.id} className={`subs-row status-${row.status}`}>
                <div className="subs-cell subs-service">
                  <label>Service</label>
                  <input
                    aria-label="Service name"
                    value={row.service}
                    placeholder="e.g. Spotify, ChatGPT"
                    onChange={(event) => updateRow(row.id, { service: event.target.value })}
                  />
                </div>

                <div className="subs-cell subs-email">
                  <label>Gmail / Account</label>
                  <input
                    aria-label="Account email"
                    type="email"
                    value={row.email}
                    placeholder="you@gmail.com"
                    onChange={(event) => updateRow(row.id, { email: event.target.value })}
                  />
                </div>

                <div className="subs-cell subs-cost">
                  <label>Cost</label>
                  <div className="subs-cost-pair">
                    <select
                      aria-label="Currency"
                      value={row.currency}
                      onChange={(event) => updateRow(row.id, { currency: event.target.value })}
                    >
                      {["USD", "INR", "EUR", "GBP", "CAD", "AUD"].map((c) => (
                        <option key={c} value={c}>{CURRENCY_SYMBOLS[c] ?? c}</option>
                      ))}
                    </select>
                    <input
                      aria-label="Amount"
                      inputMode="decimal"
                      value={row.amount}
                      placeholder="0.00"
                      onChange={(event) => updateRow(row.id, { amount: event.target.value })}
                    />
                  </div>
                </div>

                <div className="subs-cell subs-cycle">
                  <label>Cycle</label>
                  <select
                    aria-label="Billing cycle"
                    value={row.cycle}
                    onChange={(event) => updateRow(row.id, { cycle: event.target.value as BillingCycle })}
                  >
                    <option value="monthly">Monthly</option>
                    <option value="yearly">Yearly</option>
                    <option value="quarterly">Quarterly</option>
                    <option value="weekly">Weekly</option>
                    <option value="one-time">One-time</option>
                  </select>
                </div>

                <div className="subs-cell subs-renewal">
                  <label>
                    Next renewal
                    {dueBadge && <span className={`subs-due-pill ${dueBadge.tone}`}>{dueBadge.label}</span>}
                  </label>
                  <input
                    aria-label="Next renewal date"
                    type="date"
                    value={row.nextRenewal}
                    onChange={(event) => updateRow(row.id, { nextRenewal: event.target.value })}
                  />
                </div>

                <div className="subs-cell subs-status">
                  <label>Status</label>
                  <select
                    aria-label="Subscription status"
                    value={row.status}
                    onChange={(event) => updateRow(row.id, { status: event.target.value as SubscriptionStatus })}
                  >
                    <option value="active">Active</option>
                    <option value="trial">Trial</option>
                    <option value="paused">Paused</option>
                    <option value="cancelled">Cancelled</option>
                  </select>
                </div>

                <div className="subs-cell subs-notes">
                  <label>Notes / Manage URL</label>
                  <div className="subs-notes-pair">
                    <input
                      aria-label="Subscription notes or manage URL"
                      value={row.notes || row.manageUrl}
                      placeholder="Plan details or billing link"
                      onChange={(event) => {
                        const val = event.target.value;
                        if (/^https?:\/\//i.test(val.trim())) updateRow(row.id, { manageUrl: val.trim(), notes: "" });
                        else updateRow(row.id, { notes: val });
                      }}
                    />
                    {url && (
                      <a href={url} target="_blank" rel="noopener noreferrer" title="Open billing / cancel page">
                        Manage ↗
                      </a>
                    )}
                  </div>
                </div>

                <div className="subs-row-actions">
                  <label className="subs-autorenew" title="Auto-renew enabled">
                    <input
                      type="checkbox"
                      checked={row.autoRenew}
                      onChange={(event) => updateRow(row.id, { autoRenew: event.target.checked })}
                    />
                    Auto
                  </label>
                  <button type="button" className="subs-remove" aria-label={`Remove ${row.service || "subscription"}`} onClick={() => removeRow(row.id)}>
                    ✕
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <GmailScannerModal
        open={scannerOpen}
        existingRows={rows}
        onClose={() => setScannerOpen(false)}
        onImportRows={(nextRows) => updateAttributes({ rows: nextRows })}
      />
    </NodeViewWrapper>
  );
}
