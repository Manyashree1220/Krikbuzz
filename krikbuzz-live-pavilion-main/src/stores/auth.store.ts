import { create } from "zustand";

import type { AuthSession, User } from "@/contracts/api.types";

const STORAGE_KEY = "krikbuzz.session";

export type AuthPromptMode = "login" | "signup";

export interface AuthPrompt {
  mode: AuthPromptMode;
  /** Why the fan is being asked, e.g. "Log in to call the over." */
  reason: string | null;
}

interface AuthState {
  user: User | null;
  token: string | null;
  /** True once sessionStorage has been read in the browser. */
  hydrated: boolean;
  /** Set when the server rejected the stored token; cleared on the next sign-in or dismissal. */
  sessionExpired: boolean;
  prompt: AuthPrompt | null;

  hydrate: () => void;
  setSession: (session: AuthSession) => void;
  logout: () => void;
  expireSession: () => void;
  dismissExpiry: () => void;
  openPrompt: (mode: AuthPromptMode, reason?: string) => void;
  closePrompt: () => void;
}

function readStored(): AuthSession | null {
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<AuthSession> | null;
    if (
      !parsed ||
      typeof parsed.token !== "string" ||
      !parsed.user ||
      typeof parsed.user.id !== "string"
    )
      return null;
    return { token: parsed.token, user: parsed.user };
  } catch {
    return null;
  }
}

function writeStored(session: AuthSession | null): void {
  try {
    if (session) window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(session));
    else window.sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    // Storage can be unavailable (private mode); the in-memory session still works for this tab.
  }
}

/**
 * Single owner of the bearer token. Held in memory; mirrored to sessionStorage only so a
 * reload keeps the fan signed in for the tab's lifetime. Passwords are never stored.
 */
export const useAuthStore = create<AuthState>((set, get) => ({
  user: null,
  token: null,
  hydrated: false,
  sessionExpired: false,
  prompt: null,

  hydrate: () => {
    if (get().hydrated) return;
    const stored = readStored();
    set(stored ? { user: stored.user, token: stored.token, hydrated: true } : { hydrated: true });
  },
  setSession: (session) => {
    writeStored(session);
    set({
      user: session.user,
      token: session.token,
      sessionExpired: false,
      prompt: null,
      hydrated: true,
    });
  },
  logout: () => {
    writeStored(null);
    set({ user: null, token: null, sessionExpired: false });
  },
  expireSession: () => {
    if (!get().token) return;
    writeStored(null);
    set({ user: null, token: null, sessionExpired: true });
  },
  dismissExpiry: () => set({ sessionExpired: false }),
  openPrompt: (mode, reason) => set({ prompt: { mode, reason: reason ?? null } }),
  closePrompt: () => set({ prompt: null }),
}));

export const getAuthToken = (): string | null => useAuthStore.getState().token;
