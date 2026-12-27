import { MouseEvent as ReactMouseEvent, useEffect, useMemo, useRef, useState } from "react";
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

type SidebarTab = "pages" | "favorites" | "recents";

interface TreeSidebarProps {
  drawerOpen: boolean;
  onCloseDrawer: () => void;
  desktopCollapsed: boolean;
  onToggleDesktopCollapse: () => void;
  drawerTriggerRef: React.RefObject<HTMLButtonElement | null>;
}

function flushEditorSaves(): Promise<void> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      if (error) reject(error); else resolve();
    };
    const timer = window.setTimeout(() => finish(new Error("Sync confirmation timed out.")), 20_000);
    window.dispatchEvent(new CustomEvent("vault-tree:flush-pending-save", {
      detail: { resolve: () => finish(), reject: (error: Error) => finish(error) }
    }));
  });
}

export function TreeSidebar({
  drawerOpen,
  onCloseDrawer,
  desktopCollapsed,
  onToggleDesktopCollapse,
  drawerTriggerRef
}: TreeSidebarProps) {
  const dek = useVaultStore((state) => state.dek);
  const userId = useVaultStore((state) => state.userId);
  const tree = useTreeStore();
  const [locking, setLocking] = useState(false);
  const [lockWarning, setLockWarning] = useState(false);
  const [activeTab, setActiveTab] = useState<SidebarTab>("pages");
  const [filterText, setFilterText] = useState("");
  const [menu, setMenu] = useState<{ x: number; y: number; id: string } | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [moveTargetId, setMoveTargetId] = useState<string | null>(null);
  const [moveSearch, setMoveSearch] = useState("");
  const [deleteConfirmation, setDeleteConfirmation] = useState<{ id: string; x: number; y: number } | null>(null);
  const [undo, setUndo] = useState<{ ids: Set<string>; rows: NodeRow[]; payloads: Map<string, PagePayload> } | null>(null);
  const [isMobileLayout, setIsMobileLayout] = useState(() =>
    typeof window !== "undefined" ? window.matchMedia("(max-width: 899px)").matches : false
  );

  const deleteTimer = useRef<number | null>(null);
  const deletePopoverRef = useRef<HTMLDivElement | null>(null);
  const moveDialogRef = useRef<HTMLDialogElement | null>(null);
  const drawerRef = useRef<HTMLElement | null>(null);
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);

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
        if (active && useVaultStore.getState().dek === dek) tree.setData(nodesQuery.data!, payloads);
      })
      .catch(() => {
        if (active && useVaultStore.getState().dek === dek) tree.setLoadState("error");
      });
    return () => { active = false; };
  }, [dek, nodesQuery.data]);

  useEffect(() => {
    if (nodesQuery.isError) tree.setLoadState("error");
  }, [nodesQuery.isError]);

  useEffect(() => {
    const mq = window.matchMedia("(max-width: 899px)");
    const update = () => {
      setIsMobileLayout(mq.matches);
      if (!mq.matches && drawerOpen) onCloseDrawer();
    };
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, [drawerOpen, onCloseDrawer]);

  // Mobile navigation-drawer lifecycle (popover="manual" + inert background + Escape + focus return)
  useEffect(() => {
    const drawer = drawerRef.current;
    const scroller = scrollerRef.current;
    const sheet = sheetRef.current;
    const mainShell = document.getElementById("workspace-main-shell");
    const topbar = document.getElementById("workspace-topbar");

    if (!drawer || !isMobileLayout) {
      if (mainShell) mainShell.inert = false;
      if (topbar) topbar.inert = false;
      if (drawer && "hidePopover" in drawer) {
        try {
          if (drawer.matches(":popover-open")) drawer.hidePopover();
        } catch {
          // Ignore when not open.
        }
      }
      return;
    }

    if (drawerOpen) {
      if ("showPopover" in drawer) {
        try {
          if (!drawer.matches(":popover-open")) drawer.showPopover();
        } catch {
          // Fallback to fixed overlay styling handled by CSS class.
        }
      }
      if (mainShell) mainShell.inert = true;
      if (topbar) topbar.inert = true;
      drawer.setAttribute("aria-modal", "true");

      if (scroller && !CSS.supports("scroll-initial-target", "nearest")) {
        scroller.scrollTo({ left: scroller.offsetWidth, behavior: "instant" as ScrollBehavior });
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            scroller.scrollTo({ left: 0, behavior: "auto" });
          });
        });
      } else {
        scroller?.scrollTo({ left: 0, behavior: "auto" });
      }
      closeButtonRef.current?.focus({ preventScroll: true });
    } else {
      if (mainShell) mainShell.inert = false;
      if (topbar) topbar.inert = false;
      drawer.removeAttribute("aria-modal");
      if ("hidePopover" in drawer) {
        try {
          if (drawer.matches(":popover-open")) drawer.hidePopover();
        } catch {
          // Ignore.
        }
      }
    }

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && drawerOpen) {
        event.preventDefault();
        onCloseDrawer();
        drawerTriggerRef.current?.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown);

    let cleanupScroll: (() => void) | undefined;
    if (scroller && sheet && !CSS.supports("animation-timeline: scroll()")) {
      const onScroll = () => {
        const width = sheet.offsetWidth || 1;
        const ratio = Math.max(0, Math.min(1, 1 - scroller.scrollLeft / width));
        drawer.style.setProperty("--drawer-backdrop", String(ratio));
      };
      scroller.addEventListener("scroll", onScroll, { passive: true });
      cleanupScroll = () => scroller.removeEventListener("scroll", onScroll);
    }

    return () => {
      document.removeEventListener("keydown", onKeyDown);
      cleanupScroll?.();
    };
  }, [drawerOpen, isMobileLayout, onCloseDrawer, drawerTriggerRef]);

  // IntersectionObserver for swipe-away close on mobile drawer
  useEffect(() => {
    const drawer = drawerRef.current;
    const sheet = sheetRef.current;
    if (!drawer || !sheet || !isMobileLayout || !drawerOpen) return;

    const visibleThreshold = 1 / Math.max(320, window.innerWidth);
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries.at(-1);
        if (!entry) return;
        if (entry.intersectionRatio < visibleThreshold) {
          onCloseDrawer();
          drawerTriggerRef.current?.focus();
        }
      },
      { root: drawer, threshold: [visibleThreshold, 1] }
    );
    const timer = window.setTimeout(() => observer.observe(sheet), 220);
    return () => {
      window.clearTimeout(timer);
      observer.disconnect();
    };
  }, [drawerOpen, isMobileLayout, onCloseDrawer, drawerTriggerRef]);

  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenu(null);
    };
    window.addEventListener("click", close);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("click", close);
      window.removeEventListener("keydown", onKey);
    };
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

  useEffect(() => {
    const dialog = moveDialogRef.current;
    if (!dialog) return;
    if (moveTargetId && !dialog.open) dialog.showModal();
    else if (!moveTargetId && dialog.open) dialog.close();
  }, [moveTargetId]);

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

  const favoriteRows = useMemo(() =>
    tree.rows.filter((row) => tree.payloads.get(row.id)?.favorite === true),
  [tree.rows, tree.payloads]);

  const recentRows = useMemo(() =>
    tree.recentIds
      .map((id) => tree.rows.find((row) => row.id === id))
      .filter((row): row is NodeRow => Boolean(row)),
  [tree.recentIds, tree.rows]);

  const filteredFlatRows = useMemo(() => {
    const needle = filterText.trim().toLowerCase();
    if (!needle) return null;
    return tree.rows.filter((row) => {
      const payload = tree.payloads.get(row.id);
      if (!payload) return false;
      return payload.title.toLowerCase().includes(needle)
        || payload.tags.some((tag) => tag.toLowerCase().includes(needle));
    });
  }, [filterText, tree.rows, tree.payloads]);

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

  function selectPage(id: string) {
    tree.setSelected(id);
    if (isMobileLayout) onCloseDrawer();
  }

  async function addChild(parentId: string | null) {
    if (!dek || !userId) return;
    const row = await createNode(dek, userId, parentId, defaultPayload());
    const payload = tree.payloads.get(row.id) ?? defaultPayload();
    tree.upsertRow(row, payload);
    selectPage(row.id);
  }

  async function openSubscriptionsPage() {
    const existing = tree.rows.find((row) => {
      const p = tree.payloads.get(row.id);
      return p?.template_id === "subscriptions"
        || p?.content.content.some((node) => node.type === "subscriptionTable");
    });
    if (existing) {
      selectPage(existing.id);
      return;
    }
    if (!dek || !userId) return;
    const initial: PagePayload = {
      title: "Subscriptions",
      icon: "💳",
      cover_color: null,
      tags: ["subscriptions", "billing"],
      sort_key: "a0",
      template_id: "subscriptions",
      content: {
        type: "doc",
        content: [
          { type: "subscriptionTable", attrs: { rows: [] } },
          { type: "paragraph" }
        ]
      },
      blocks: [],
      schema_version: 2
    };
    const created = await createNode(dek, userId, null, initial);
    tree.upsertRow(created, initial);
    selectPage(created.id);
  }

  async function rename(id: string, title: string) {
    if (!dek) return;
    const row = tree.rows.find((item) => item.id === id);
    const payload = tree.payloads.get(id);
    const trimmed = title.trim() || "Untitled";
    if (!row || !payload || payload.title === trimmed) return;
    const next = { ...payload, title: trimmed };
    const updated = await updateNode(dek, row, next);
    tree.upsertRow(updated, next);
  }

  async function toggleFavorite(id: string) {
    if (!dek) return;
    const row = tree.rows.find((item) => item.id === id);
    const payload = tree.payloads.get(id);
    if (!row || !payload) return;
    const next = { ...payload, favorite: !payload.favorite };
    const updated = await updateNode(dek, row, next);
    tree.upsertRow(updated, next);
  }

  async function moveTo(id: string, parentId: string | null) {
    if (!dek || id === parentId) return;
    if (parentId && isDescendant(parentId, id)) return;
    const row = tree.rows.find((item) => item.id === id);
    const payload = tree.payloads.get(id);
    if (!row || !payload || row.parent_id === parentId) return;
    const nextRow = { ...row, parent_id: parentId };
    const nextPayload = { ...payload, sort_key: "a0" };
    const updated = await updateNode(dek, nextRow, nextPayload);
    tree.upsertRow(updated, nextPayload);
    tree.expandAncestors(id);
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
    const nextPayload = { ...structuredClone(payload), title: `${payload.title} copy` };
    const copy = await createNode(dek, userId, source.parent_id, nextPayload);
    tree.upsertRow(copy, nextPayload);
    selectPage(copy.id);
  }

  function openMenuAt(x: number, y: number, id: string) {
    const menuWidth = 176;
    const menuHeight = 220;
    const clampedX = Math.max(8, Math.min(x, window.innerWidth - menuWidth - 8));
    const clampedY = Math.max(8, Math.min(y, window.innerHeight - menuHeight - 8));
    setMenu({ x: clampedX, y: clampedY, id });
  }

  function openMenu(event: ReactMouseEvent, id: string) {
    event.preventDefault();
    event.stopPropagation();
    openMenuAt(event.clientX, event.clientY, id);
  }

  async function handleLockVault() {
    if (locking) return;
    const key = useVaultStore.getState().dek;
    setLockWarning(false);
    setLocking(true);
    try {
      await flushEditorSaves();
      if (useVaultStore.getState().dek === key) {
        clearSecret();
        useVaultStore.getState().lock();
      }
    } catch {
      if (useVaultStore.getState().dek === key) setLockWarning(true);
    } finally {setLocking(false);}
  }

  function renderFlatList(rows: NodeRow[], emptyText: string) {
    if (rows.length === 0) return <p className="tree-empty">{emptyText}</p>;
    return rows.map((row) => {
      const payload = tree.payloads.get(row.id);
      return (
        <div
          key={row.id}
          className={`tree-row ${tree.selectedId === row.id ? "selected" : ""}`}
          onClick={() => selectPage(row.id)}
          onContextMenu={(event) => openMenu(event, row.id)}
        >
          <span className="row-title">{payload?.icon ?? "📄"} {payload?.title || "Untitled"}</span>
          <button
            type="button"
            className="row-more"
            aria-label={`Actions for ${payload?.title ?? "page"}`}
            onClick={(event) => {
              event.stopPropagation();
              const rect = event.currentTarget.getBoundingClientRect();
              openMenuAt(rect.right - 160, rect.bottom + 4, row.id);
            }}
          >
            ⋯
          </button>
        </div>
      );
    });
  }

  function renderRows(parentId: string | null, depth = 0) {
    const items = children.get(parentId) ?? [];
    if (depth === 0 && items.length === 0) {
      return <p className="tree-empty">No pages yet. Click + to create your first page.</p>;
    }
    return items.map((row) => {
      const payload = tree.payloads.get(row.id);
      const title = payload?.title ?? "Decrypting...";
      const hasChildren = Boolean(children.get(row.id)?.length);
      const expanded = tree.expanded.has(row.id);
      return (
        <div key={row.id} role="treeitem" aria-expanded={hasChildren ? expanded : undefined}>
          <div
            className={`tree-row ${tree.selectedId === row.id ? "selected" : ""}`}
            style={{ paddingLeft: 8 + Math.min(depth, 6) * 14 }}
            draggable
            onDragStart={(event) => event.dataTransfer.setData("text/plain", row.id)}
            onDragOver={(event) => event.preventDefault()}
            onDrop={(event) => {
              event.preventDefault();
              event.stopPropagation();
              const dragged = event.dataTransfer.getData("text/plain");
              if (dragged) void moveTo(dragged, row.id);
            }}
            onContextMenu={(event) => openMenu(event, row.id)}
            onClick={() => selectPage(row.id)}
          >
            <button
              type="button"
              className="expand"
              aria-label={hasChildren ? (expanded ? "Collapse subpages" : "Expand subpages") : "Page"}
              onClick={(event) => {
                event.stopPropagation();
                if (hasChildren) tree.toggleExpanded(row.id);
              }}
            >
              {hasChildren ? (expanded ? "▾" : "▸") : "·"}
            </button>
            {renaming === row.id ? (
              <input
                className="inline-title"
                defaultValue={title}
                autoFocus
                onClick={(event) => event.stopPropagation()}
                onBlur={(event) => { setRenaming(null); void rename(row.id, event.target.value); }}
                onKeyDown={(event) => {
                  if (event.key === "Enter") event.currentTarget.blur();
                  if (event.key === "Escape") setRenaming(null);
                }}
              />
            ) : (
              <span className="row-title">
                {payload?.icon ?? "📄"} {title}
              </span>
            )}
            <div className="row-hover-actions">
              <button
                type="button"
                className="row-add"
                aria-label={`Add subpage under ${title}`}
                title="Add subpage"
                onClick={(event) => { event.stopPropagation(); void addChild(row.id); }}
              >
                ＋
              </button>
              <button
                type="button"
                className="row-more"
                aria-label={`More actions for ${title}`}
                title="Page actions"
                onClick={(event) => {
                  event.stopPropagation();
                  const rect = event.currentTarget.getBoundingClientRect();
                  openMenuAt(rect.right - 160, rect.bottom + 4, row.id);
                }}
              >
                ⋯
              </button>
            </div>
          </div>
          {expanded && renderRows(row.id, depth + 1)}
        </div>
      );
    });
  }

  const moveCandidates = useMemo(() => {
    if (!moveTargetId) return [];
    const blocked = descendants(moveTargetId);
    const needle = moveSearch.trim().toLowerCase();
    return tree.rows.filter((row) => {
      if (blocked.has(row.id)) return false;
      const title = tree.payloads.get(row.id)?.title ?? "Untitled";
      return !needle || title.toLowerCase().includes(needle);
    });
  }, [moveTargetId, moveSearch, tree.rows, tree.payloads]);

  const sidebarContent = (
    <>
      <div className="sidebar-header">
        <span className="section-caption">WORKSPACE</span>
        <div className="sidebar-header-actions">
          <button
            type="button"
            className="sidebar-add"
            aria-label="New root page"
            title="New page"
            onClick={() => void addChild(null)}
          >
            ＋
          </button>
          {isMobileLayout ? (
            <button
              ref={closeButtonRef}
              type="button"
              className="sidebar-close-btn"
              aria-label="Close navigation menu"
              onClick={() => {
                onCloseDrawer();
                drawerTriggerRef.current?.focus();
              }}
            >
              ✕
            </button>
          ) : (
            <button
              type="button"
              className="sidebar-collapse-btn"
              aria-label="Collapse sidebar"
              title="Collapse sidebar (Ctrl/Cmd+\)"
              onClick={onToggleDesktopCollapse}
            >
              ‹
            </button>
          )}
        </div>
      </div>

      <button type="button" className="vault-home-link" onClick={() => { tree.setSelected(null); onCloseDrawer(); }}>⌂ <span>Overview</span></button>
      <div className="sidebar-nav" role="group" aria-label="Workspace views">
        <button
          type="button"
          aria-pressed={activeTab === "pages"}
          className={`sidebar-nav-item ${activeTab === "pages" ? "active" : ""}`}
          onClick={() => setActiveTab("pages")}
        >
          <span aria-hidden="true">⌂</span> All pages
        </button>
        <button
          type="button"
          aria-pressed={activeTab === "favorites"}
          className={`sidebar-nav-item ${activeTab === "favorites" ? "active" : ""}`}
          onClick={() => setActiveTab("favorites")}
        >
          <span aria-hidden="true">★</span> Favorites
          {favoriteRows.length > 0 && <em className="nav-count">{favoriteRows.length}</em>}
        </button>
        <button
          type="button"
          aria-pressed={activeTab === "recents"}
          className={`sidebar-nav-item ${activeTab === "recents" ? "active" : ""}`}
          onClick={() => setActiveTab("recents")}
        >
          <span aria-hidden="true">◷</span> Recents
        </button>
        <button
          type="button"
          className="sidebar-nav-item"
          onClick={() => void openSubscriptionsPage()}
        >
          <span aria-hidden="true">💳</span> Subscriptions
        </button>
      </div>

      {activeTab === "pages" && (
        <div className="sidebar-filter">
          <input
            type="search"
            value={filterText}
            onChange={(event) => setFilterText(event.target.value)}
            placeholder="Filter pages…"
            aria-label="Filter pages"
          />
        </div>
      )}

      <div className="tree-heading">
        <span className="section-caption">
          {activeTab === "favorites" ? "FAVORITES" : activeTab === "recents" ? "RECENT PAGES" : "YOUR PAGES"}
        </span>
        <button type="button" className="sidebar-add" aria-label="Add page" onClick={() => void addChild(null)}>＋</button>
      </div>

      <div className="tree" role="tree" aria-label="Page hierarchy">
        {activeTab === "favorites"
          ? renderFlatList(favoriteRows, "Star any page to keep it in Favorites.")
          : activeTab === "recents"
            ? renderFlatList(recentRows, "Pages you open will appear here.")
            : filteredFlatRows
              ? renderFlatList(filteredFlatRows, "No matching pages found.")
              : renderRows(null)}
      </div>

      {nodesQuery.isError && (
        <button type="button" className="tree-load-error" onClick={() => void nodesQuery.refetch()}>
          Pages failed to load · Retry
        </button>
      )}

      <div className="sidebar-footer">
        <div className="footer-lock"><span className="security-status"><span /> Encrypted page contents</span></div>
        <button type="button" className="lock-button" disabled={locking} onClick={() => void handleLockVault()}>
          <span aria-hidden="true">⌑</span> {locking ? "Saving before lock…" : "Lock vault"}
        </button>
        {lockWarning && <div className="vault-lock-warning" role="alert">
          <p>Some changes could not be confirmed. Keep this vault open and retry, or lock now and risk losing unsynced edits.</p>
          <button type="button" className="settings-secondary" onClick={() => void handleLockVault()}>Retry and lock</button>
          <button type="button" className="settings-secondary" onClick={() => setLockWarning(false)}>Keep unlocked</button>
          <button type="button" className="settings-secondary" onClick={() => { clearSecret(); useVaultStore.getState().lock(); }}>Lock without saving</button>
        </div>}
      </div>
    </>
  );

  return (
    <>
      <aside
        ref={drawerRef}
        id="workspace-sidebar-drawer"
        className={`sidebar Drawer ${isMobileLayout ? "is-drawer" : ""} ${drawerOpen ? "drawer-open" : ""} ${desktopCollapsed && !isMobileLayout ? "desktop-collapsed" : ""}`}
        {...(isMobileLayout ? ({ popover: "manual" } as Record<string, string>) : {})}
        role={isMobileLayout ? "dialog" : undefined}
        aria-label={isMobileLayout ? "Navigation drawer" : "Workspace navigation"}
        onClick={(event) => {
          if (isMobileLayout && sheetRef.current && !sheetRef.current.contains(event.target as Node)) {
            onCloseDrawer();
            drawerTriggerRef.current?.focus();
          }
        }}
        onDragOver={(event) => event.preventDefault()}
        onDrop={(event) => {
          event.preventDefault();
          const dragged = event.dataTransfer.getData("text/plain");
          if (dragged) void moveTo(dragged, null);
        }}
      >
        <div ref={scrollerRef} className="Drawer-scroller">
          <div ref={sheetRef} className="Drawer-sheet">
            {sidebarContent}
          </div>
        </div>
      </aside>

      {menu && (
        <div className="context-menu" role="menu" style={{ left: menu.x, top: menu.y }}>
          <button type="button" role="menuitem" onClick={() => { setRenaming(menu.id); setMenu(null); }}>
            Rename
          </button>
          <button type="button" role="menuitem" onClick={() => { void toggleFavorite(menu.id); setMenu(null); }}>
            {tree.payloads.get(menu.id)?.favorite ? "Remove from Favorites" : "Add to Favorites"}
          </button>
          <button type="button" role="menuitem" onClick={() => { void addChild(menu.id); setMenu(null); }}>
            Add subpage
          </button>
          <button type="button" role="menuitem" onClick={() => { void duplicate(menu.id); setMenu(null); }}>
            Duplicate
          </button>
          <button type="button" role="menuitem" onClick={() => { setMoveSearch(""); setMoveTargetId(menu.id); setMenu(null); }}>
            Move to…
          </button>
          <button type="button" role="menuitem" className="danger" onClick={() => requestDelete(menu.id, menu.x, menu.y)}>
            Delete
          </button>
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
          <strong id="sidebar-delete-title">
            Delete {descendants(deleteConfirmation.id).size} page{descendants(deleteConfirmation.id).size === 1 ? "" : "s"}?
          </strong>
          <div>
            <button type="button" className="block-delete-cancel" onClick={() => setDeleteConfirmation(null)}>Cancel</button>
            <button type="button" className="block-delete-confirm" onClick={() => confirmDelete(deleteConfirmation.id)}>Delete</button>
          </div>
        </div>
      )}

      <dialog
        ref={moveDialogRef}
        className="vt-dialog"
        aria-labelledby="move-page-title"
        onClose={() => setMoveTargetId(null)}
        onClick={(event) => {
          if (event.target === moveDialogRef.current) setMoveTargetId(null);
        }}
      >
        <div className="vt-dialog-body">
          <h1 id="move-page-title">Move page</h1>
          <input
            type="search"
            className="vt-dialog-search"
            placeholder="Search destination page…"
            value={moveSearch}
            onChange={(event) => setMoveSearch(event.target.value)}
            autoFocus
          />
          <div className="vt-move-list">
            <button
              type="button"
              className="vt-move-option"
              onClick={() => {
                if (moveTargetId) void moveTo(moveTargetId, null);
                setMoveTargetId(null);
              }}
            >
              ⌂ Workspace root (top level)
            </button>
            {moveCandidates.map((row) => {
              const p = tree.payloads.get(row.id);
              return (
                <button
                  key={row.id}
                  type="button"
                  className="vt-move-option"
                  onClick={() => {
                    if (moveTargetId) void moveTo(moveTargetId, row.id);
                    setMoveTargetId(null);
                  }}
                >
                  {p?.icon ?? "📄"} {p?.title || "Untitled"}
                </button>
              );
            })}
          </div>
          <div className="vt-dialog-actions">
            <button type="button" className="settings-secondary" onClick={() => setMoveTargetId(null)}>Cancel</button>
          </div>
        </div>
      </dialog>

      {undo && (
        <div className="undo-toast" role="status">
          <span>{undo.ids.size} page{undo.ids.size === 1 ? "" : "s"} deleted</span>
          <button type="button" onClick={() => void undoDelete()}>Undo</button>
        </div>
      )}
    </>
  );
}
