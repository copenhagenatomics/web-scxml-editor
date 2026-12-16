import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { themeInitScript } from './theme-init-script';

const run = (readOnly: boolean) => new Function(themeInitScript(readOnly))();
const isDark = () => document.documentElement.classList.contains('dark');

function setSystemDark(dark: boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: dark, media: query }));
}

describe('themeInitScript', () => {
  beforeEach(() => {
    document.documentElement.classList.remove('dark');
    window.localStorage.clear();
    window.history.replaceState(null, '', '/');
    setSystemDark(false);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    document.documentElement.classList.remove('dark');
    window.localStorage.clear();
    window.history.replaceState(null, '', '/');
  });

  describe('editor build', () => {
    it('applies the persisted theme', () => {
      window.localStorage.setItem('theme', 'dark');
      run(false);
      expect(isDark()).toBe(true);
    });

    it('lets a persisted light theme win over a dark system preference', () => {
      setSystemDark(true);
      window.localStorage.setItem('theme', 'light');
      run(false);
      expect(isDark()).toBe(false);
    });

    it('falls back to the system preference', () => {
      setSystemDark(true);
      run(false);
      expect(isDark()).toBe(true);
    });

    it('ignores a ?theme param', () => {
      window.history.replaceState(null, '', '/?theme=dark');
      run(false);
      expect(isDark()).toBe(false);
    });
  });

  describe('read-only build', () => {
    it('applies the host theme from ?theme=dark', () => {
      window.history.replaceState(null, '', '/?theme=dark');
      run(true);
      expect(isDark()).toBe(true);
    });

    it('lets ?theme=light win over a dark system preference', () => {
      setSystemDark(true);
      window.history.replaceState(null, '', '/?theme=light');
      run(true);
      expect(isDark()).toBe(false);
    });

    it('ignores the persisted theme, which belongs to the host origin', () => {
      window.localStorage.setItem('theme', 'dark');
      run(true);
      expect(isDark()).toBe(false);
    });

    it('falls back to the system preference without a valid ?theme', () => {
      setSystemDark(true);
      window.history.replaceState(null, '', '/?theme=purple');
      run(true);
      expect(isDark()).toBe(true);
    });
  });
});
