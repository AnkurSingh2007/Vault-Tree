import type { DocumentNode } from "./schemas.js";

export interface DocumentField {
  label: string;
  value: string;
  secret: boolean;
  kind: string;
}

export interface EnvironmentBlock {
  language: string;
  code: string;
  rows: Array<{ key: string; value: string; secret: boolean }>;
}

function attrsOf(node: DocumentNode): Record<string, unknown> {
  return node.attrs ?? {};
}

function childrenOf(node: DocumentNode): DocumentNode[] {
  return node.content ?? [];
}

function walk(node: DocumentNode, visit: (node: DocumentNode) => void): void {
  visit(node);
  childrenOf(node).forEach((child) => walk(child, visit));
}

function rowsOf(attrs: Record<string, unknown>): Array<Record<string, unknown>> {
  return Array.isArray(attrs.rows)
    ? attrs.rows.filter((row): row is Record<string, unknown> => typeof row === "object" && row !== null && !Array.isArray(row))
    : [];
}

export function extractDocumentText(document: DocumentNode, includeSecrets = false): string {
  function visit(node: DocumentNode): string[] {
    if (!includeSecrets && node.marks?.some((mark) => mark.type === "secret")) return [];
    const attrs = attrsOf(node);
    if (node.type === "secretField" && !includeSecrets) return [];
    if (node.type === "secretField") {
      return [typeof attrs.label === "string" ? attrs.label : "", typeof attrs.value === "string" ? attrs.value : ""];
    }
    if (node.type === "environmentBlock" || node.type === "keyValueTable") {
      return rowsOf(attrs).flatMap((row) => [
        typeof row.key === "string" ? row.key : "",
        includeSecrets || !row.secret ? (typeof row.value === "string" ? row.value : "") : ""
      ]);
    }
    if (node.type === "property") {
      if (node.text) return [node.text];
      if (!includeSecrets && attrs.secret) return [typeof attrs.label === "string" ? attrs.label : ""];
      return [typeof attrs.label === "string" ? attrs.label : "", typeof attrs.value === "string" ? attrs.value : ""];
    }
    if (node.type === "toggle") {
      return [typeof attrs.title === "string" ? attrs.title : "", ...childrenOf(node).flatMap(visit)];
    }
    if (node.type === "mathBlock") {
      return [typeof attrs.expression === "string" ? attrs.expression : ""];
    }
    if (node.type === "subscriptionTable") {
      return rowsOf(attrs).flatMap((row) => [
        typeof row.service === "string" ? row.service : "",
        typeof row.email === "string" ? row.email : "",
        typeof row.status === "string" ? row.status : "",
        typeof row.cycle === "string" ? row.cycle : "",
        typeof row.notes === "string" ? row.notes : ""
      ]);
    }
    return [node.text ?? "", ...childrenOf(node).flatMap(visit)];
  }
  return visit(document).filter(Boolean).join(" ");
}

/**
 * Recursively collects referenced page IDs from `pageLink` nodes anywhere in a document.
 */
export function collectPageLinks(document: DocumentNode): string[] {
  const ids = new Set<string>();
  walk(document, (node) => {
    if (node.type === "pageLink" && typeof node.attrs?.pageId === "string" && node.attrs.pageId) {
      ids.add(node.attrs.pageId);
    }
  });
  return [...ids];
}

export function extractEnvironmentBlocks(document: DocumentNode): EnvironmentBlock[] {
  const found: EnvironmentBlock[] = [];
  walk(document, (node) => {
    if (node.type !== "environmentBlock") return;
    const attrs = attrsOf(node);
    found.push({
      language: typeof attrs.language === "string" ? attrs.language : "dotenv",
      code: typeof attrs.code === "string" ? attrs.code : "",
      rows: rowsOf(attrs).map((row) => ({
        key: typeof row.key === "string" ? row.key : "",
        value: typeof row.value === "string" ? row.value : "",
        secret: Boolean(row.secret)
      }))
    });
  });
  return found;
}

export function extractDocumentFields(document: DocumentNode, includeSecrets = false): DocumentField[] {
  const fields: DocumentField[] = [];
  walk(document, (node) => {
    if (node.type !== "secretField" && node.type !== "property") return;
    const attrs = attrsOf(node);
    const secret = Boolean(attrs.secret);
    fields.push({
      label: typeof attrs.label === "string" ? attrs.label : "",
      value: secret && !includeSecrets ? "" : typeof attrs.value === "string" ? attrs.value : "",
      secret,
      kind: typeof attrs.kind === "string" ? attrs.kind : node.type
    });
  });
  return fields;
}
