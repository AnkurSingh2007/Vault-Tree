import { create } from "zustand";
import type { PagePayload } from "@vault-tree/crypto";
import type { NodeRow } from "../lib/nodes";

interface TreeState {
  rows: NodeRow[];
  payloads: Map<string, PagePayload>;
  expanded: Set<string>;
  selectedId: string | null;
  setData: (rows: NodeRow[], payloads: Map<string, PagePayload>) => void;
  setSelected: (id: string | null) => void;
  toggleExpanded: (id: string) => void;
  upsertRow: (row: NodeRow, payload: PagePayload) => void;
  removeRows: (ids: Set<string>) => void;
}

export const useTreeStore = create<TreeState>((set, get) => ({
  rows: [],
  payloads: new Map(),
  expanded: new Set(),
  selectedId: null,
  setData: (rows, payloads) => set({ rows, payloads }),
  setSelected: (id) => set({ selectedId: id }),
  toggleExpanded: (id) => {
    const expanded = new Set(get().expanded);
    expanded.has(id) ? expanded.delete(id) : expanded.add(id);
    set({ expanded });
  },
  upsertRow: (row, payload) => {
    const rows = get().rows.filter((item) => item.id !== row.id);
    rows.push(row);
    const payloads = new Map(get().payloads);
    payloads.set(row.id, payload);
    set({ rows, payloads });
  },
  removeRows: (ids) => {
    const payloads = new Map(get().payloads);
    ids.forEach((id) => payloads.delete(id));
    set({
      rows: get().rows.filter((row) => !ids.has(row.id)),
      payloads
    });
  }
}));
