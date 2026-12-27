import { create } from "zustand";
import { clearSecret } from "../lib/sessionSecret";
import { useTreeStore } from "./tree";
import { resetCryptoWorker } from "../lib/cryptoWorker";
import { clearGmailSession } from "../lib/gmailSubscriptions";

interface VaultState {
  authenticatedUserId: string | null;
  setAuthenticatedUser: (userId: string | null) => void;
  dek: CryptoKey | null;
  userId: string | null;
  unlocked: boolean;
  unlockMethod: "passphrase" | "recovery" | "device" | null;
  setUnlocked: (userId: string, dek: CryptoKey, method?: "passphrase" | "recovery" | "device") => void;
  lock: () => void;
}

export const useVaultStore = create<VaultState>((set, get) => ({
  authenticatedUserId: null,
  setAuthenticatedUser: (authenticatedUserId) => {
    if (get().authenticatedUserId !== authenticatedUserId) get().lock();
    set({ authenticatedUserId });
  },
  dek: null,
  userId: null,
  unlocked: false,
  unlockMethod: null,
  setUnlocked: (userId, dek, method = "passphrase") => {
    if (get().authenticatedUserId !== userId) return;
    useTreeStore.getState().activate(userId);
    set({ userId, dek, unlocked: true, unlockMethod: method });
  },
  lock: () => {
    clearSecret();
    resetCryptoWorker();
    useTreeStore.getState().clear();
    clearGmailSession();
    set({ dek: null, userId: null, unlocked: false, unlockMethod: null });
  }
}));
