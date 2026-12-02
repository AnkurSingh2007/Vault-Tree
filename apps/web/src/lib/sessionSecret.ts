const KEY = "vault-tree.secret-key";

export function rememberSecret(passphrase: string): void {
  sessionStorage.setItem(KEY, passphrase);
}

export function readSecret(): string | null {
  return sessionStorage.getItem(KEY);
}

export function clearSecret(): void {
  sessionStorage.removeItem(KEY);
}
