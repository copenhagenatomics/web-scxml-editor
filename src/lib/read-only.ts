/**
 * Whether this is the read-only viewer build (embedded in Plots' System Info page).
 *
 * Fixed at build time: `deploy-plots.ps1` builds with NEXT_PUBLIC_SCXML_READ_ONLY=true,
 * and Next.js inlines the value into the static bundle. There is deliberately no
 * runtime switch: no URL param, host API call or stored setting can turn editing
 * back on in that build. Every other build (LoopControl, standalone) leaves it unset
 * and stays a full editor.
 *
 * This is a UI guarantee, not a security boundary: the viewer has nowhere to save to
 * (no draft autosave, no GitHub, no host write path), so anything changed by
 * tampering with the running page is lost on reload.
 */
export function isReadOnlyBuild(): boolean {
  return process.env.NEXT_PUBLIC_SCXML_READ_ONLY === 'true';
}
