import { afterEach, describe, expect, it, vi } from 'vitest';
import { isReadOnlyBuild } from './read-only';

describe('isReadOnlyBuild', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('is true only when NEXT_PUBLIC_SCXML_READ_ONLY is exactly "true"', () => {
    vi.stubEnv('NEXT_PUBLIC_SCXML_READ_ONLY', 'true');
    expect(isReadOnlyBuild()).toBe(true);
  });

  it.each(['', 'false', '1', 'TRUE'])('is false for %j', (value) => {
    vi.stubEnv('NEXT_PUBLIC_SCXML_READ_ONLY', value);
    expect(isReadOnlyBuild()).toBe(false);
  });

  it('is false when unset (every normal build)', () => {
    vi.stubEnv('NEXT_PUBLIC_SCXML_READ_ONLY', undefined);
    expect(isReadOnlyBuild()).toBe(false);
  });
});
