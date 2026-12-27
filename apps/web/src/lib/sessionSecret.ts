// Remove the legacy plaintext value on startup and whenever a vault locks.
export function clearSecret(): void {
  try { sessionStorage.removeItem("vault-tree.secret-key"); } catch { /* Storage unavailable. */ }
}
clearSecret();
