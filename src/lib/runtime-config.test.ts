import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getRuntimeConfig,
  isReadOnly,
  loadRuntimeConfig,
  parseRuntimeConfig,
  runtimeConfigScript,
  setRuntimeConfig,
} from './runtime-config';

const FALLBACK = { readOnly: true, loadFailed: true };

// Runs the same script layout.tsx embeds, then resolves its request like the gate does.
function load(basePath = '/scxml-editor') {
  new Function(runtimeConfigScript(basePath))();
  return loadRuntimeConfig();
}

describe('runtime config', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    delete window.__SCXML_CONFIG__;
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    fetchMock.mockReset();
    delete window.__SCXML_CONFIG__;
  });

  it.each([true, false])('uses readOnly: %j from config.json', async (readOnly) => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ readOnly })));
    await expect(load()).resolves.toEqual({ readOnly, loadFailed: false });
  });

  it.each([
    ['', '/config.json'],
    ['/scxml-editor', '/scxml-editor/config.json'],
  ])('requests the file under basePath %j, bypassing the cache', async (basePath, url) => {
    fetchMock.mockResolvedValue(new Response('{"readOnly":false}'));
    await load(basePath);
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(url, expect.objectContaining({ cache: 'no-store' }));
  });

  describe('embedding in an inline <script>', () => {
    // Built with fromCharCode so no raw separator character sits in this source file.
    const SEPARATORS = String.fromCharCode(0x2028, 0x2029);
    const HOSTILE_BASE_PATH = `/x</script><script>alert(1)</script>${SEPARATORS}`;

    it('never contains a character that could close the script tag or break the line', () => {
      const script = runtimeConfigScript(HOSTILE_BASE_PATH);
      expect(script).not.toMatch(/<\/script/i);
      for (const ch of ['<', '>', ...SEPARATORS]) {
        expect(script).not.toContain(ch);
      }
    });

    it('still requests the exact path at runtime', async () => {
      fetchMock.mockResolvedValue(new Response('{"readOnly":false}'));
      await load(HOSTILE_BASE_PATH);
      expect(fetchMock.mock.calls[0][0]).toBe(`${HOSTILE_BASE_PATH}/config.json`);
    });
  });

  it('takes nothing from the page URL', async () => {
    window.history.replaceState(null, '', '/?readOnly=false&config=/other.json#readOnly=false');
    fetchMock.mockResolvedValue(new Response('{"readOnly":true}'));
    await expect(load()).resolves.toEqual({ readOnly: true, loadFailed: false });
    expect(fetchMock.mock.calls[0][0]).toBe('/scxml-editor/config.json');
    window.history.replaceState(null, '', '/');
  });

  it('falls back to read-only when the file is missing', async () => {
    fetchMock.mockResolvedValue(new Response('{"readOnly":false}', { status: 404 }));
    await expect(load()).resolves.toEqual(FALLBACK);
  });

  it('falls back to read-only when the request fails or times out', async () => {
    fetchMock.mockRejectedValue(new DOMException('timed out', 'TimeoutError'));
    await expect(load()).resolves.toEqual(FALLBACK);
  });

  it('falls back to read-only when the host answers with an HTML page', async () => {
    fetchMock.mockResolvedValue(new Response('<!doctype html><title>Login</title>'));
    await expect(load()).resolves.toEqual(FALLBACK);
  });

  it('falls back to read-only when the script never ran', async () => {
    await expect(loadRuntimeConfig()).resolves.toEqual(FALLBACK);
  });

  it.each([null, undefined, {}, [], 'false', false, { readOnly: 'false' }, { readOnly: 0 }, { readOnly: null }])(
    'does not accept %j as a config',
    (raw) => {
      expect(parseRuntimeConfig(raw)).toEqual(FALLBACK);
    }
  );

  it('is read-only until a config has been set', async () => {
    vi.resetModules();
    const fresh = await import('./runtime-config');
    expect(fresh.isReadOnly()).toBe(true);
  });

  it('isReadOnly follows the config that was set', () => {
    const before = getRuntimeConfig();
    setRuntimeConfig({ readOnly: true, loadFailed: false });
    expect(isReadOnly()).toBe(true);
    setRuntimeConfig({ readOnly: false, loadFailed: false });
    expect(isReadOnly()).toBe(false);
    setRuntimeConfig(before);
  });
});
