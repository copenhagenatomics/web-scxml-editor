/**
 * Inline script that applies the theme before first paint (see decisions/ui-ux.md #3),
 * embedded by src/app/layout.tsx. In order of preference:
 *
 * 1. The host's `?theme=dark|light` URL param. Plots always passes it: the viewer has no
 *    toggle of its own.
 * 2. The persisted choice (localStorage 'theme').
 * 3. The system preference.
 *
 * It runs before config.json has arrived, so it can't depend on the mode. It only ever reads
 * localStorage, which in Plots belongs to the host's origin.
 */
export function themeInitScript(): string {
  return `(function(){try{var v=function(t){return t==='dark'||t==='light'?t:null;};var t=v(new URLSearchParams(location.search).get('theme'))||v(localStorage.getItem('theme'));var d=t?t==='dark':window.matchMedia('(prefers-color-scheme: dark)').matches;if(d)document.documentElement.classList.add('dark');}catch(e){}})();`;
}
