import { MouseEvent, useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { PagePayload } from "@vault-tree/crypto";
import { useVaultStore } from "../store/vault";
import { useTreeStore } from "../store/tree";
import {
  createNode,
  decryptSkeleton,
  defaultPayload,
  deleteNodes,
  fetchNodes,
  updateNode,
  type NodeRow
} from "../lib/nodes";
import { clearSecret } from "../lib/sessionSecret";

export function TreeSidebar() {
  const dek = useVaultStore((state) => state.dek);
  const userId = useVaultStore((state) => state.userId);
  const tree = useTreeStore();
  const [menu, setMenu] = useState<{ x: number; y: number; id: string } | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [deleteConfirmation, setDeleteConfirmation] = useState<{ id: string; x: number; y: number } | null>(null);
  const [undo, setUndo] = useState<{ ids: Set<string>; rows: NodeRow[]; payloads: Map<string, PagePayload> } | null>(null);
  const deleteTimer = useRef<number | null>(null);
  const deletePopoverRef = useRef<HTMLDivElement | null>(null);

  const nodesQuery = useQuery({
    queryKey: ["nodes", userId],
    queryFn: fetchNodes,
    enabled: Boolean(dek && userId),
    staleTime: 0,
    refetchOnWindowFocus: false,
    retry: false
  });

  useEffect(() => {
    if (!dek || !nodesQuery.data) return;
    let active = true;
    decryptSkeleton(dek, nodesQuery.data)
      .then((payloads) => {
        if (active) tree.setData(nodesQuery.data!, payloads);
      })
      .catch(() => {
        if (active) tree.setData(nodesQuery.data!, new Map());
      });
    return () => { active = false; };
  }, [dek, nodesQuery.data]);

  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    window.addEventListener("click", close);
    return () => window.removeEventListener("click", close);
  }, [menu]);

  useEffect(() => {
    if (!deleteConfirmation) return;
    const dismissOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !deletePopoverRef.current?.contains(event.target)) {
        setDeleteConfirmation(null);
      }
    };
    const dismissEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setDeleteConfirmation(null);
    };
    document.addEventListener("pointerdown", dismissOutside);
    document.addEventListener("keydown", dismissEscape);
    deletePopoverRef.current?.querySelector("button")?.focus();
    return () => {
      document.removeEventListener("pointerdown", dismissOutside);
      document.removeEventListener("keydown", dismissEscape);
    };
  }, [deleteConfirmation]);

  const children = useMemo(() => {
    const result = new Map<string | null, NodeRow[]>();
    for (const row of tree.rows) {
      const key = row.parent_id;
      result.set(key, [...(result.get(key) ?? []), row]);
    }
    for (const [key, rows] of result) {
      result.set(key, [...rows].sort((a, b) => {
        const ap = tree.payloads.get(a.id)?.sort_key ?? "z";
        const bp = tree.payloads.get(b.id)?.sort_key ?? "z";
        return ap.localeCompare(bp);
      }));
    }
    return result;
  }, [tree.rows, tree.payloads]);

  function descendants(rootId: string): Set<string> {
    const ids = new Set<string>([rootId]);
    let changed = true;
    while (changed) {
      changed = false;
      for (const row of tree.rows) {
        if (row.parent_id && ids.has(row.parent_id) && !ids.has(row.id)) {
          ids.add(row.id);
          changed = true;
        }
      }
    }
    return ids;
  }

  function isDescendant(parentId: string, candidateId: string): boolean {
    return descendants(candidateId).has(parentId);
  }

  async function addChild(parentId: string | null) {
    if (!dek || !userId) return;
    const row = await createNode(dek, userId, parentId, defaultPayload());
    const payload = tree.payloads.get(row.id) ?? defaultPayload();
    tree.upsertRow(row, payload);
    tree.setSelected(row.id);
  }

  async function rename(id: string, title: string) {
    if (!dek) return;
    const row = tree.rows.find((item) => item.id === id);
    const payload = tree.payloads.get(id);
    if (!row || !payload || payload.title === title) return;
    const next = { ...payload, title };
    const updated = await updateNode(dek, row, next);
    tree.upsertRow(updated, next);
  }

  async function moveTo(id: string, parentId: string | null) {
    if (!dek) return;
    if (parentId && isDescendant(parentId, id)) return;
    const row = tree.rows.find((item) => item.id === id);
    const payload = tree.payloads.get(id);
    if (!row || !payload || row.parent_id === parentId) return;
    const nextRow = { ...row, parent_id: parentId };
    const nextPayload = { ...payload, sort_key: "a0" };
    const updated = await updateNode(dek, nextRow, nextPayload);
    tree.upsertRow(updated, nextPayload);
  }

  function requestDelete(id: string, x: number, y: number) {
    setDeleteConfirmation({ id, x, y });
    setMenu(null);
  }

  function confirmDelete(id: string) {
    const ids = descendants(id);
    setDeleteConfirmation(null);
    const removedRows = tree.rows.filter((row) => ids.has(row.id));
    const removedPayloads = new Map<string, PagePayload>();
    removedRows.forEach((row) => {
      const payload = tree.payloads.get(row.id);
      if (payload) removedPayloads.set(row.id, payload);
    });
    tree.removeRows(ids);
    setUndo({ ids, rows: removedRows, payloads: removedPayloads });
    if (deleteTimer.current) window.clearTimeout(deleteTimer.current);
    deleteTimer.current = window.setTimeout(async () => {
      setUndo((current) => current?.ids === ids ? null : current);
      await deleteNodes([...ids]);
      deleteTimer.current = null;
    }, 10_000);
  }

  function undoDelete() {
    if (!undo) return;
    if (deleteTimer.current) {
      window.clearTimeout(deleteTimer.current);
      deleteTimer.current = null;
    }
    for (const row of undo.rows) {
      const payload = undo.payloads.get(row.id);
      if (payload) tree.upsertRow(row, payload);
    }
    setUndo(null);
  }

  async function duplicate(id: string) {
    if (!dek || !userId) return;
    const source = tree.rows.find((row) => row.id === id);
    const payload = tree.payloads.get(id);
    if (!source || !payload) return;
    const copy = await createNode(dek, userId, source.parent_id, {
      ...payload,
      title: `${payload.title} copy`
    });
    tree.upsertRow(copy, { ...payload, title: `${payload.title} copy` });
  }

  function openMenu(event: MouseEvent, id: string) {
    event.preventDefault();
    setMenu({ x: event.clientX, y: event.clientY, id });
  }

  function renderRows(parentId: string | null, depth = 0) {
    return (children.get(parentId) ?? []).map((row) => {
      const payload = tree.payloads.get(row.id);
      const title = payload?.title ?? "Decrypting...";
      const hasChildren = Boolean(children.get(row.id)?.length);
      const expanded = tree.expanded.has(row.id);
      return (
        <div key={row.id}>
          <div
            className={`tree-row ${tree.selectedId === row.id ? "selected" : ""}`}
            style={{ paddingLeft: 8 + depth * 14 }}
            draggable
            onDragStart={(event) => event.dataTransfer.setData("text/plain", row.id)}
            onDragOver={(event) => event.preventDefault()}
            onDrop={(event) => {
              event.preventDefault(); void moveTo(event.dataTransfer.getData("text/plain"), row.id);
            }}
            onContextMenu={(event) => openMenu(event, row.id)}
            onClick={() => tree.setSelected(row.id)}
          >
            <button
              className="expand"
              onClick={(event) => {
                event.stopPropagation();
                tree.toggleExpanded(row.id);
              }}
            >{hasChildren ? (expanded ? "▾" : "▸") : "·"}</button>
            {renaming === row.id ? (
              <input
                className="inline-title"
                defaultValue={title}
                autoFocus
                onBlur={(event) => { setRenaming(null); void rename(row.id, event.target.value); }}
                onKeyDown={(event) => {
                  if (event.key === "Enter") event.currentTarget.blur();
                  if (event.key === "Escape") setRenaming(null);
                }}
              />
            ) : <span className="row-title">{payload?.icon ?? "📄"} {title}</span>}
            <button className="row-add" onClick={(event) => { event.stopPropagation(); void addChild(row.id); }}>＋</button>
          </div>
          {expanded && renderRows(row.id, depth + 1)}
        </div>
      );
    });
  }

  return (
    <aside
      className="sidebar"
      onDragOver={(event) => event.preventDefault()}
      onDrop={(event) => { event.preventDefault(); void moveTo(event.dataTransfer.getData("text/plain"), null); }}
    >
      <div className="sidebar-header">
        <span className="section-caption">WORKSPACE</span>
        <button className="sidebar-add" aria-label="Add page" onClick={() => void addChild(null)}>＋</button>
      </div>
      <div className="sidebar-nav">
        <button className="sidebar-nav-item"><span>⌂</span> Overview</button>
        <button className="sidebar-nav-item"><span>☆</span> Favorites</button>
        <button className="sidebar-nav-item"><span>◷</span> Recents</button>
      </div>
      <div className="tree-heading">
        <span className="section-caption">YOUR PAGES</span>
        <button className="sidebar-add" aria-label="Add page" onClick={() => void addChild(null)}>＋</button>
      </div>
      <div className="tree">{renderRows(null)}</div>
      {nodesQuery.isError && <button className="tree-load-error" onClick={() => void nodesQuery.refetch()}>Pages failed to load · Retry</button>}
      <div className="sidebar-footer">
        <div className="footer-lock"><span className="security-status"><span /> RLS protected</span></div>
        <button className="lock-button" onClick={() => { clearSecret(); useVaultStore.getState().lock(); }}>
          <span>↗</span> Lock vault
        </button>
      </div>
      {menu && (
        <div className="context-menu" style={{ left: menu.x, top: menu.y }}>
          <button onClick={() => setRenaming(menu.id)}>Rename</button>
          <button onClick={() => void duplicate(menu.id)}>Duplicate</button>
          <button onClick={() => {
            const parent = window.prompt("Move under page ID (leave blank for root):");
            void moveTo(menu.id, parent?.trim() || null);
          }}>Move to...</button>
          <button className="danger" onClick={() => requestDelete(menu.id, menu.x, menu.y)}>Delete</button>
        </div>
      )}
      {deleteConfirmation && (
        <div
          ref={deletePopoverRef}
          className="sidebar-delete-popover"
          role="alertdialog"
          aria-modal="false"
          aria-labelledby="sidebar-delete-title"
          style={{
            left: Math.max(12, Math.min(deleteConfirmation.x, window.innerWidth - 250)),
            top: Math.max(12, Math.min(deleteConfirmation.y, window.innerHeight - 150))
          }}
          onClick={(event) => event.stopPropagation()}
        >
          <strong id="sidebar-delete-title">Delete {descendants(deleteConfirmation.id).size} page{descendants(deleteConfirmation.id).size === 1 ? "" : "s"}?</strong>
          <div>
            <button type="button" className="block-delete-cancel" onClick={() => setDeleteConfirmation(null)}>Cancel</button>
            <button type="button" className="block-delete-confirm" onClick={() => confirmDelete(deleteConfirmation.id)}>Delete</button>
          </div>
        </div>
      )}
      {undo && (
        <div className="undo-toast">
          {undo.ids.size} page{undo.ids.size === 1 ? "" : "s"} deleted
          <button onClick={() => void undoDelete()}>Undo</button>
        </div>
      )}
    </aside>
  );
}
