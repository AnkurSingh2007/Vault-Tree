import { create } from "zustand";
import type { PagePayload } from "@vault-tree/crypto";
import type { NodeRow } from "../lib/nodes";

interface TreeState {
  ownerId: string | null;
  loadState: "loading" | "ready" | "error";
  activate: (ownerId: string) => void;
  clear: () => void;
  setLoadState: (value: "loading" | "ready" | "error") => void;
  rows: NodeRow[];
  payloads: Map<string, PagePayload>;
  expanded: Set<string>;
  selectedId: string | null;
  recentIds: string[];
  setData: (rows: NodeRow[], payloads: Map<string, PagePayload>) => void;
  setSelected: (id: string | null) => void;
  toggleExpanded: (id: string) => void;
  expandAncestors: (id: string) => void;
  upsertRow: (row: NodeRow, payload: PagePayload) => void;
  removeRows: (ids: Set<string>) => void;
}

export const useTreeStore = create<TreeState>((set, get) => ({
  ownerId: null,
  loadState: "loading",
  activate: (ownerId) => {
    if (get().ownerId !== ownerId) set({ ownerId, loadState: "loading", rows: [], payloads: new Map(), expanded: new Set(), selectedId: null, recentIds: [] });
  },
  clear: () => set({ ownerId: null, loadState: "loading", rows: [], payloads: new Map(), expanded: new Set(), selectedId: null, recentIds: [] }),
  setLoadState: (loadState) => { if (get().ownerId) set({ loadState }); },
  rows: [],
  payloads: new Map(),
  expanded: new Set(),
  selectedId: null,
  recentIds: [],
  setData: (rows, payloads) => {
    if (!get().ownerId || rows.some(row => row.user_id !== get().ownerId)) return;
    const validIds = new Set(rows.map((row) => row.id));
    set((state) => ({
      rows,
      payloads,
      loadState: "ready",
      selectedId: state.selectedId && validIds.has(state.selectedId) ? state.selectedId : null,
      recentIds: state.recentIds.filter((id) => validIds.has(id))
    }));
  },
  setSelected: (id) => {
    if (!id) {
      set({ selectedId: null });
      return;
    }
    const { rows, expanded, recentIds, ownerId } = get();
    if (!ownerId || !rows.some(row => row.id === id)) return;
    const nextExpanded = new Set(expanded);
    const byId = new Map(rows.map((row) => [row.id, row]));
    let cursor = byId.get(id)?.parent_id ?? null;
    const seen = new Set<string>();
    while (cursor && !seen.has(cursor)) {
      seen.add(cursor);
      nextExpanded.add(cursor);
      cursor = byId.get(cursor)?.parent_id ?? null;
    }
    const nextRecent = [id, ...recentIds.filter((item) => item !== id)].slice(0, 12);
    set({ selectedId: id, expanded: nextExpanded, recentIds: nextRecent });
  },
  toggleExpanded: (id) => {
    const expanded = new Set(get().expanded);
    if (expanded.has(id)) expanded.delete(id);
    else expanded.add(id);
    set({ expanded });
  },
  expandAncestors: (id) => {
    const { rows, expanded } = get();
    const nextExpanded = new Set(expanded);
    const byId = new Map(rows.map((row) => [row.id, row]));
    let cursor = byId.get(id)?.parent_id ?? null;
    const seen = new Set<string>();
    while (cursor && !seen.has(cursor)) {
      seen.add(cursor);
      nextExpanded.add(cursor);
      cursor = byId.get(cursor)?.parent_id ?? null;
    }
    set({ expanded: nextExpanded });
  },
  upsertRow: (row, payload) => {
    if (!get().ownerId || row.user_id !== get().ownerId) return;
    const rows = get().rows.filter((item) => item.id !== row.id);
    rows.push(row);
    const payloads = new Map(get().payloads);
    payloads.set(row.id, payload);
    set({ rows, payloads });
  },
  removeRows: (ids) => {
    const payloads = new Map(get().payloads);
    ids.forEach((id) => payloads.delete(id));
    set((state) => ({
      rows: state.rows.filter((row) => !ids.has(row.id)),
      payloads,
      selectedId: state.selectedId && ids.has(state.selectedId) ? null : state.selectedId,
      recentIds: state.recentIds.filter((id) => !ids.has(id))
    }));
  }
}));
