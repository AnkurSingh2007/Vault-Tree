import { create } from "zustand";

interface VaultState {
  dek: CryptoKey | null;
  userId: string | null;
  unlocked: boolean;
  setUnlocked: (userId: string, dek: CryptoKey) => void;
  lock: () => void;
}

export const useVaultStore = create<VaultState>((set) => ({
  dek: null,
  userId: null,
  unlocked: false,
  setUnlocked: (userId, dek) => set({ userId, dek, unlocked: true }),
  lock: () => set({ dek: null, userId: null, unlocked: false })
}));
