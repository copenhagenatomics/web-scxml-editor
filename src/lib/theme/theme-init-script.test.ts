import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { themeInitScript } from './theme-init-script';

const run = () => new Function(themeInitScript())();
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

  describe('without a ?theme param', () => {
    it('applies the persisted theme', () => {
      window.localStorage.setItem('theme', 'dark');
      run();
      expect(isDark()).toBe(true);
    });

    it('lets a persisted light theme win over a dark system preference', () => {
      setSystemDark(true);
      window.localStorage.setItem('theme', 'light');
      run();
      expect(isDark()).toBe(false);
    });

    it('falls back to the system preference', () => {
      setSystemDark(true);
      run();
      expect(isDark()).toBe(true);
    });
  });

  describe('with a ?theme param from the host', () => {
    it('applies the host theme from ?theme=dark', () => {
      window.history.replaceState(null, '', '/?theme=dark');
      run();
      expect(isDark()).toBe(true);
    });

    it('lets ?theme=light win over a dark system preference', () => {
      setSystemDark(true);
      window.history.replaceState(null, '', '/?theme=light');
      run();
      expect(isDark()).toBe(false);
    });

    it('lets the host theme win over the persisted one, without changing it', () => {
      window.localStorage.setItem('theme', 'dark');
      window.history.replaceState(null, '', '/?theme=light');
      run();
      expect(isDark()).toBe(false);
      expect(window.localStorage.getItem('theme')).toBe('dark');
    });

    it('uses the persisted theme when ?theme is not a theme', () => {
      window.localStorage.setItem('theme', 'dark');
      window.history.replaceState(null, '', '/?theme=purple');
      run();
      expect(isDark()).toBe(true);
    });

    it('falls back to the system preference without a valid ?theme', () => {
      setSystemDark(true);
      window.history.replaceState(null, '', '/?theme=purple');
      run();
      expect(isDark()).toBe(true);
    });
  });
});
