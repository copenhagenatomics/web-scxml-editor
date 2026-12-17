/**
 * Per-deployment settings, read from `<basePath>/config.json` when the page starts.
 *
 * Every host gets the same release build. The file next to it decides the mode:
 * - `{ "readOnly": false }` (committed in public/, so it ships in every build): the editor.
 * - `{ "readOnly": true }` (written by Plots' fetch script and deploy-plots.ps1): the viewer.
 *
 * A missing or invalid file means read-only, so a mistake never unlocks editing. The
 * address is fixed at build time: no URL param, host API call or stored setting can point
 * it elsewhere or change the mode.
 *
 * This is a UI guarantee, not a security boundary: the viewer has nowhere to save to
 * (no draft autosave, no GitHub, no host commands), so anything changed by tampering
 * with the running page is lost on reload.
 */
export interface RuntimeConfig {
  readOnly: boolean;
  /** config.json couldn't be loaded or is invalid; `readOnly` is the fallback, not a choice. */
  loadFailed: boolean;
}

declare global {
  interface Window {
    __SCXML_CONFIG__?: Promise<unknown>;
  }
}

const FALLBACK: RuntimeConfig = { readOnly: true, loadFailed: true };

/** How long to wait for config.json before falling back to read-only. */
const CONFIG_TIMEOUT_MS = 5000;

// Set once by RuntimeConfigGate, before anything that reads it is mounted.
let current: RuntimeConfig = FALLBACK;

export function setRuntimeConfig(config: RuntimeConfig): void {
  current = config;
}

export function getRuntimeConfig(): RuntimeConfig {
  return current;
}

/**
 * Whether this deployment is the read-only viewer. Call it while rendering or in a
 * handler, never at module level: modules load before config.json has arrived.
 */
export function isReadOnly(): boolean {
  return current.readOnly;
}

/**
 * Inline script (embedded by src/app/layout.tsx) that starts the request while the bundle
 * is still downloading, so waiting for it normally adds no visible delay. `no-store`
 * because hosts cache-bust index.html at most, never this file.
 */
export function runtimeConfigScript(basePath: string): string {
  const url = JSON.stringify(`${basePath}/config.json`);
  return `(function(){try{var p=fetch(${url},{cache:'no-store',signal:AbortSignal.timeout(${CONFIG_TIMEOUT_MS})}).then(function(r){if(!r.ok)throw new Error('HTTP '+r.status);return r.json();});p.catch(function(){});window.__SCXML_CONFIG__=p;}catch(e){}})();`;
}

/** Only a literal boolean counts: `"false"`, `0` or a missing key must not unlock editing. */
export function parseRuntimeConfig(raw: unknown): RuntimeConfig {
  const readOnly = (raw as { readOnly?: unknown } | null | undefined)?.readOnly;
  return typeof readOnly === 'boolean' ? { readOnly, loadFailed: false } : FALLBACK;
}

/** Resolves the request started by `runtimeConfigScript`. Never rejects. */
export async function loadRuntimeConfig(): Promise<RuntimeConfig> {
  try {
    const config = parseRuntimeConfig(await window.__SCXML_CONFIG__);
    if (config.loadFailed) console.error('config.json is missing a boolean "readOnly"; falling back to read-only.');
    return config;
  } catch (error) {
    console.error('config.json could not be loaded; falling back to read-only.', error);
    return FALLBACK;
  }
}
