/**
 * Which list the Dashboard widget shows (web/services/widget-list.ts): saved as the bare id under
 * the key the widget manifest's `config.list` reads, so the widget can send it as `?list=`.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ bridge: null as unknown }));

vi.mock('../../state', () => ({
  getBridge: () => mocks.bridge,
}));

import { loadWidgetList, saveWidgetList, WIDGET_LIST_KEY } from '../../web/services/widget-list';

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

function fakeLocalStorage() {
  const store = new Map<string, string>();
  return {
    store,
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => store.set(k, v),
  };
}

beforeEach(() => {
  mocks.bridge = null;
  vi.stubGlobal('window', { localStorage: fakeLocalStorage() });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('saveWidgetList', () => {
  it('saves the bare id — not JSON — under the widget manifest key', async () => {
    const bridge = fakeBridge();
    mocks.bridge = bridge;

    await saveWidgetList('today');

    expect(bridge.store.get('notionultimatebrain:widget-list')).toBe('today');
  });

  it('falls back to window.localStorage without a bridge', async () => {
    await saveWidgetList('today');
    expect(window.localStorage.getItem(WIDGET_LIST_KEY)).toBe('today');
  });

  it('swallows a storage failure', async () => {
    const bridge = fakeBridge();
    bridge.setLocalStorage.mockRejectedValue(new Error('bridge gone'));
    mocks.bridge = bridge;

    await expect(saveWidgetList('today')).resolves.toBeUndefined();
  });
});

describe('loadWidgetList', () => {
  it('reads back a saved id', async () => {
    mocks.bridge = fakeBridge({ [WIDGET_LIST_KEY]: 'today' });
    expect(await loadWidgetList()).toBe('today');
  });

  it('defaults to the Inbox when nothing was saved', async () => {
    mocks.bridge = fakeBridge();
    expect(await loadWidgetList()).toBe('inbox');
  });

  it('defaults to the Inbox for an id it does not know', async () => {
    mocks.bridge = fakeBridge({ [WIDGET_LIST_KEY]: '"today"' });
    expect(await loadWidgetList()).toBe('inbox');
  });

  it('defaults to the Inbox when storage cannot be read', async () => {
    const bridge = fakeBridge();
    bridge.getLocalStorage.mockRejectedValue(new Error('bridge gone'));
    mocks.bridge = bridge;
    expect(await loadWidgetList()).toBe('inbox');
  });

  it('reads window.localStorage without a bridge', async () => {
    window.localStorage.setItem(WIDGET_LIST_KEY, 'today');
    expect(await loadWidgetList()).toBe('today');
  });
});
