import { create } from "zustand";

interface VaultState {
  dek: CryptoKey | null;
  userId: string | null;
  unlocked: boolean;
  unlockMethod: "passphrase" | "recovery" | null;
  setUnlocked: (userId: string, dek: CryptoKey, method?: "passphrase" | "recovery") => void;
  lock: () => void;
}

export const useVaultStore = create<VaultState>((set) => ({
  dek: null,
  userId: null,
  unlocked: false,
  unlockMethod: null,
  setUnlocked: (userId, dek, method = "passphrase") => set({ userId, dek, unlocked: true, unlockMethod: method }),
  lock: () => set({ dek: null, userId: null, unlocked: false, unlockMethod: null })
}));
