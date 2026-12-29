import { describe, expect, it } from 'bun:test';
import { isKnownAppPath, isSafeHttpMethod } from '@/lib/known-app-paths';

describe('isKnownAppPath', () => {
  it('allows the home page and real app routes', () => {
    expect(isKnownAppPath('/')).toBe(true);
    expect(isKnownAppPath('/shows')).toBe(true);
    expect(isKnownAppPath('/episode/some-slug')).toBe(true);
    expect(isKnownAppPath('/api/live/current')).toBe(true);
    expect(isKnownAppPath('/login')).toBe(true);
    expect(isKnownAppPath('/hosts/gilles-peterson')).toBe(true);
  });

  it('rejects legacy WordPress and unknown paths that trigger /_not-found actions', () => {
    expect(isKnownAppPath('/show/ron-trent')).toBe(false);
    expect(isKnownAppPath('/collection/radiomatique-mixtapes')).toBe(false);
    expect(isKnownAppPath('/morning-maris-album-of-the-week-march-26-30')).toBe(false);
    expect(isKnownAppPath('/wp-login.php')).toBe(false);
    expect(isKnownAppPath('/this-path-does-not-exist')).toBe(false);
  });
});

describe('isSafeHttpMethod', () => {
  it('treats read methods as safe', () => {
    expect(isSafeHttpMethod('GET')).toBe(true);
    expect(isSafeHttpMethod('HEAD')).toBe(true);
    expect(isSafeHttpMethod('OPTIONS')).toBe(true);
  });

  it('treats mutating methods as unsafe', () => {
    expect(isSafeHttpMethod('POST')).toBe(false);
    expect(isSafeHttpMethod('PUT')).toBe(false);
    expect(isSafeHttpMethod('PATCH')).toBe(false);
    expect(isSafeHttpMethod('DELETE')).toBe(false);
  });
});
