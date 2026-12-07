import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { GithubRepoSummary, GithubBranchSummary } from '@/lib/github/types';

export interface GithubLinkedRepo {
  owner: string;
  repo: string;
  branch: string;
  path: string;          // file path within the repo, e.g. "flows/main.scxml"
  lastKnownSha: string | null; // blob sha from the last successful pull/push; null = file doesn't exist yet, push will create it
}

export interface GithubUser {
  login: string;
  avatarUrl: string;
}

/** The user/verification-URL pair shown while a Device Flow sign-in is in progress. */
export interface GithubDeviceCode {
  userCode: string;
  verificationUri: string;
}

/**
 * The in-progress repo/branch/path picker of the GitHub panel (connected but
 * not yet linked). Lives in the store rather than component state because
 * the code and visual tabs each mount their own GithubPanel - switching tabs
 * remounts it, and local state would throw away the user's selection.
 * Transient: not persisted, and reset on sign-out and once a link is made.
 * Also acts as the cache for the repo/branch lists, so a tab switch doesn't
 * re-request them (the panel's refresh button re-fetches on demand).
 */
export interface GithubLinkDraft {
  repos: GithubRepoSummary[];
  hasInstallation: boolean | null; // null = not checked yet
  selectedFullName: string;
  branches: GithubBranchSummary[];
  branchesFor: string; // fullName of the repo `branches` was fetched for; '' = none
  selectedBranch: string;
  path: string;
  pathChecking: boolean;
  pathNote: 'exists' | 'create' | null;
  lastKnownSha: string | null; // sha found by the path existence check
}

export const initialLinkDraft: GithubLinkDraft = {
  repos: [],
  hasInstallation: null,
  selectedFullName: '',
  branches: [],
  branchesFor: '',
  selectedBranch: '',
  path: '',
  pathChecking: false,
  pathNote: null,
  lastKnownSha: null,
};

interface GithubState {
  accessToken: string | null;
  // The next three are null for a non-expiring token (e.g. a GitHub App
  // config with "Expire user authorization tokens" turned off) - getValidAccessToken()
  // treats a null tokenExpiresAt as "never needs refreshing".
  refreshToken: string | null;
  tokenExpiresAt: number | null; // epoch ms
  refreshTokenExpiresAt: number | null; // epoch ms
  user: GithubUser | null;
  linkedRepo: GithubLinkedRepo | null;
  isConnecting: boolean;   // true while a Device Flow sign-in is being requested/polled
  isSyncing: boolean;      // true while a push or pull is in flight
  error: string | null;
  deviceCode: GithubDeviceCode | null; // set once a device code has been requested; shown to the user to complete sign-in
  linkDraft: GithubLinkDraft;
}

interface GithubActions {
  setAuth: (
    token: string,
    user: GithubUser,
    refreshToken?: string,
    expiresIn?: number,
    refreshTokenExpiresIn?: number
  ) => void;
  updateTokens: (
    token: string,
    refreshToken?: string,
    expiresIn?: number,
    refreshTokenExpiresIn?: number
  ) => void;
  clearAuth: () => void;
  setLinkedRepo: (repo: GithubLinkedRepo) => void;
  updateLinkedRepoSha: (sha: string) => void;
  clearLinkedRepo: () => void;
  setConnecting: (v: boolean) => void;
  setSyncing: (v: boolean) => void;
  setError: (message: string | null) => void;
  setDeviceCode: (deviceCode: GithubDeviceCode | null) => void;
  updateLinkDraft: (patch: Partial<GithubLinkDraft>) => void;
  resetLinkDraft: () => void;
}

const initialState: GithubState = {
  accessToken: null,
  refreshToken: null,
  tokenExpiresAt: null,
  refreshTokenExpiresAt: null,
  user: null,
  linkedRepo: null,
  isConnecting: false,
  isSyncing: false,
  error: null,
  deviceCode: null,
  linkDraft: initialLinkDraft,
};

/** undefined (no expiry info) -> null; a number of seconds -> an absolute epoch-ms deadline. */
function toExpiryTimestamp(expiresInSeconds: number | undefined): number | null {
  return expiresInSeconds === undefined ? null : Date.now() + expiresInSeconds * 1000;
}

export const useGithubStore = create<GithubState & GithubActions>()(
  persist(
    (set, get) => ({
      ...initialState,

      setAuth: (
        token: string,
        user: GithubUser,
        refreshToken?: string,
        expiresIn?: number,
        refreshTokenExpiresIn?: number
      ) => {
        set({
          accessToken: token,
          user,
          refreshToken: refreshToken ?? null,
          tokenExpiresAt: toExpiryTimestamp(expiresIn),
          refreshTokenExpiresAt: toExpiryTimestamp(refreshTokenExpiresIn),
        });
      },

      // Updates the token pair after a successful refresh - leaves user/linkedRepo untouched.
      updateTokens: (
        token: string,
        refreshToken?: string,
        expiresIn?: number,
        refreshTokenExpiresIn?: number
      ) => {
        set({
          accessToken: token,
          refreshToken: refreshToken ?? null,
          tokenExpiresAt: toExpiryTimestamp(expiresIn),
          refreshTokenExpiresAt: toExpiryTimestamp(refreshTokenExpiresIn),
        });
      },

      // Clears accessToken + tokens + user + linkedRepo (no auth => no valid link).
      // Used both for a manual "Sign out" action and for the 401
      // expired/revoked-token handler.
      clearAuth: () => {
        set({
          accessToken: null,
          refreshToken: null,
          tokenExpiresAt: null,
          refreshTokenExpiresAt: null,
          user: null,
          linkedRepo: null,
          linkDraft: initialLinkDraft,
        });
      },

      // The picker draft has served its purpose once linked; Disconnect
      // starts from a fresh picker.
      setLinkedRepo: (repo: GithubLinkedRepo) => {
        set({ linkedRepo: repo, linkDraft: initialLinkDraft });
      },

      // Updates linkedRepo.lastKnownSha after a successful push or pull.
      // No-op if linkedRepo is currently null, since that shouldn't happen
      // in practice.
      updateLinkedRepoSha: (sha: string) => {
        const { linkedRepo } = get();
        if (!linkedRepo) return;
        set({ linkedRepo: { ...linkedRepo, lastKnownSha: sha } });
      },

      // "Disconnect" - clears ONLY linkedRepo, keeps accessToken/user.
      clearLinkedRepo: () => {
        set({ linkedRepo: null });
      },

      setConnecting: (v: boolean) => {
        set({ isConnecting: v });
      },

      setSyncing: (v: boolean) => {
        set({ isSyncing: v });
      },

      setError: (message: string | null) => {
        set({ error: message });
      },

      setDeviceCode: (deviceCode: GithubDeviceCode | null) => {
        set({ deviceCode });
      },

      updateLinkDraft: (patch: Partial<GithubLinkDraft>) => {
        set({ linkDraft: { ...get().linkDraft, ...patch } });
      },

      resetLinkDraft: () => {
        set({ linkDraft: initialLinkDraft });
      },
    }),
    {
      name: 'scxml-github-store',
      version: 1,
      // Only persist durable identity/link state. isConnecting, isSyncing,
      // and error are transient and must reset to their defaults on every
      // page load - a stale "isSyncing: true" surviving a reload would be a
      // real bug, since the sync it referred to is definitely not still
      // running.
      partialize: (state) => ({
        accessToken: state.accessToken,
        refreshToken: state.refreshToken,
        tokenExpiresAt: state.tokenExpiresAt,
        refreshTokenExpiresAt: state.refreshTokenExpiresAt,
        user: state.user,
        linkedRepo: state.linkedRepo,
      }),
    }
  )
);
