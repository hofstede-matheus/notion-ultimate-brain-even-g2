/**
 * The Dashboard widget's token (web/services/widget-token.ts): minted from the current tenant
 * config and saved through the Even Hub bridge under the key the widget manifest reads.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  bridge: null as unknown,
  fetchWidgetToken: vi.fn(),
}));

vi.mock('../../state', () => ({
  getBridge: () => mocks.bridge,
}));

vi.mock('../../api', () => ({
  fetchWidgetToken: mocks.fetchWidgetToken,
}));

import { redact } from '../../logging/redact';
import {
  ensureWidgetToken,
  refreshWidgetToken,
  WIDGET_TOKEN_KEY,
} from '../../web/services/widget-token';

/** Stand-in for the Even Hub bridge's async key-value storage. */
function fakeBridge(initial: Record<string, string> = {}) {
  const store = new Map(Object.entries(initial));
  return {
    store,
    getLocalStorage: vi.fn(async (k: string) => store.get(k) ?? ''),
    setLocalStorage: vi.fn(async (k: string, v: string) => {
      store.set(k, v);
      return true;
    }),
  };
}

beforeEach(() => {
  mocks.bridge = null;
  mocks.fetchWidgetToken.mockResolvedValue('v1.sealed-token');
});
afterEach(() => {
  vi.clearAllMocks();
});

describe('refreshWidgetToken', () => {
  it('saves a freshly minted token under the widget manifest key', async () => {
    const bridge = fakeBridge({ [WIDGET_TOKEN_KEY]: 'v1.old-token' });
    mocks.bridge = bridge;

    await refreshWidgetToken();

    expect(mocks.fetchWidgetToken).toHaveBeenCalledTimes(1);
    expect(bridge.store.get('notionultimatebrain:widget-token')).toBe('v1.sealed-token');
  });

  it('treats the token as a secret, so it is scrubbed from any logged line', async () => {
    mocks.bridge = fakeBridge();
    mocks.fetchWidgetToken.mockResolvedValue('v1.do-not-log-me');

    await refreshWidgetToken();

    expect(redact('token=v1.do-not-log-me')).not.toContain('v1.do-not-log-me');
  });

  it('does nothing without a bridge — the widget only reads host storage', async () => {
    await refreshWidgetToken();
    expect(mocks.fetchWidgetToken).not.toHaveBeenCalled();
  });

  it('swallows a failed mint and keeps the token already saved', async () => {
    const bridge = fakeBridge({ [WIDGET_TOKEN_KEY]: 'v1.old-token' });
    mocks.bridge = bridge;
    mocks.fetchWidgetToken.mockRejectedValue(new Error('Request failed with status 503'));

    await expect(refreshWidgetToken()).resolves.toBeUndefined();
    expect(bridge.setLocalStorage).not.toHaveBeenCalled();
    expect(bridge.store.get(WIDGET_TOKEN_KEY)).toBe('v1.old-token');
  });

  it('swallows a storage failure', async () => {
    const bridge = fakeBridge();
    bridge.setLocalStorage.mockRejectedValue(new Error('bridge gone'));
    mocks.bridge = bridge;

    await expect(refreshWidgetToken()).resolves.toBeUndefined();
  });
});

describe('ensureWidgetToken', () => {
  it('mints when no token is saved yet', async () => {
    const bridge = fakeBridge();
    mocks.bridge = bridge;

    await ensureWidgetToken();

    expect(bridge.store.get(WIDGET_TOKEN_KEY)).toBe('v1.sealed-token');
  });

  it('leaves an existing token alone', async () => {
    const bridge = fakeBridge({ [WIDGET_TOKEN_KEY]: 'v1.existing' });
    mocks.bridge = bridge;

    await ensureWidgetToken();

    expect(mocks.fetchWidgetToken).not.toHaveBeenCalled();
    expect(bridge.store.get(WIDGET_TOKEN_KEY)).toBe('v1.existing');
  });

  it('does not mint when storage cannot be read', async () => {
    const bridge = fakeBridge();
    bridge.getLocalStorage.mockRejectedValue(new Error('bridge gone'));
    mocks.bridge = bridge;

    await expect(ensureWidgetToken()).resolves.toBeUndefined();
    expect(mocks.fetchWidgetToken).not.toHaveBeenCalled();
  });
});
