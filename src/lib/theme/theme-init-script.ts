/**
 * Inline script that applies the theme before first paint (see decisions/ui-ux.md #3),
 * embedded by src/app/layout.tsx.
 *
 * - Editor builds: the persisted choice (localStorage 'theme'), else the system preference.
 * - Read-only viewer build: the host's `?theme=dark|light` URL param, else the system
 *   preference. It never reads or writes localStorage — the viewer is served from the
 *   host's origin, and it has no theme toggle of its own.
 */
export function themeInitScript(readOnly: boolean): string {
  const preferred = readOnly
    ? `new URLSearchParams(location.search).get('theme')`
    : `localStorage.getItem('theme')`;
  return `(function(){try{var t=${preferred};var d=t==='dark'||t==='light'?t==='dark':window.matchMedia('(prefers-color-scheme: dark)').matches;if(d)document.documentElement.classList.add('dark');}catch(e){}})();`;
}
