/**
 * public/widget/ — the Dashboard widget's declarative files. No code of ours runs for the widget:
 * the Even phone app parses these JSON files, so this test (plus `evenhub pack`'s validator) is
 * the only check they get before a phone. Rules from the widget docs (CLI 0.3.x validation):
 * ≤ 8 text containers per view, unique names, inside the view, text height a multiple of 28,
 * interval ≥ 60 s, legacy keys equal to the new ones, initial content ≤ 32 bytes.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { WIDGET_LISTS } from '@notion-ub/contracts';
import { describe, expect, it } from 'vitest';
import { WIDGET_LIST_KEY } from '../../web/services/widget-list';
import { WIDGET_TOKEN_KEY } from '../../web/services/widget-token';

interface TextObject {
  containerID: number;
  containerName: string;
  xPosition: number;
  yPosition: number;
  width: number;
  height: number;
  content: string;
}

interface View {
  containerTotalNum: number;
  textObject: TextObject[];
  imageObject: unknown[];
}

function readJson<T>(relative: string): T {
  return JSON.parse(readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf-8'));
}

const layout = readJson<Record<'card' | 'expanded', View>>('../../../public/widget/layout.json');
const manifest = readJson<{
  layout: string;
  config: {
    token: { source: { localStorage: string }; required: boolean };
    list: { type: string; source: { localStorage: string }; required?: boolean; enum: string[] };
  };
  interval: { seconds: number };
  data: {
    interval: number;
    endpoint: string;
    request: { method: string; url: string; query: Record<string, { from: string }> };
    responseMap: Record<string, string>;
  };
  defaultData: { response: Record<string, unknown> };
  bindings: Record<string, { from: string }>;
}>('../../../public/widget/manifest.json');
const fixture = readJson<{ response: Record<string, unknown> }>(
  '../../../public/widget/fixture.json',
);
const appJson = readJson<{
  min_sdk_version: string;
  permissions: { name: string; whitelist?: string[] }[];
}>('../../../app.json');

const VIEW_SIZE = { card: { w: 352, h: 288 }, expanded: { w: 576, h: 288 } };
const LINE_HEIGHT = 28;
const ROWS = 7; // apps/server/src/widget-format.ts's WIDGET_ROWS

describe('widget layout.json', () => {
  for (const name of ['card', 'expanded'] as const) {
    describe(name, () => {
      const view = layout[name];

      it('declares its container count and stays within 8 text / 4 image containers', () => {
        expect(view.containerTotalNum).toBe(view.textObject.length + view.imageObject.length);
        expect(view.textObject.length).toBeLessThanOrEqual(8);
        expect(view.imageObject.length).toBeLessThanOrEqual(4);
      });

      it('has a title plus one container per server row', () => {
        expect(view.textObject.map((t) => t.containerName)).toEqual([
          'ub-w-title',
          ...Array.from({ length: ROWS }, (_, i) => `ub-w-row${i + 1}`),
        ]);
      });

      it('uses unique IDs and names of at most 16 characters', () => {
        const ids = view.textObject.map((t) => t.containerID);
        const names = view.textObject.map((t) => t.containerName);
        expect(new Set(ids).size).toBe(ids.length);
        expect(new Set(names).size).toBe(names.length);
        for (const n of names) expect(n.length).toBeLessThanOrEqual(16);
      });

      it('keeps every container inside the view, one line tall, without overlaps', () => {
        const { w, h } = VIEW_SIZE[name];
        const sorted = [...view.textObject].sort((a, b) => a.yPosition - b.yPosition);
        sorted.forEach((t, i) => {
          expect(t.xPosition).toBeGreaterThanOrEqual(0);
          expect(t.yPosition).toBeGreaterThanOrEqual(0);
          expect(t.xPosition + t.width).toBeLessThanOrEqual(w);
          expect(t.yPosition + t.height).toBeLessThanOrEqual(h);
          // One line exactly: a longer name clips instead of wrapping into the next row.
          expect(t.height).toBe(LINE_HEIGHT);
          const next = sorted[i + 1];
          if (next) expect(t.yPosition + t.height).toBeLessThanOrEqual(next.yPosition);
        });
      });

      it('keeps initial content within 32 UTF-8 bytes', () => {
        for (const t of view.textObject) {
          expect(Buffer.byteLength(t.content, 'utf8')).toBeLessThanOrEqual(32);
        }
      });
    });
  }

  it('uses the same container names in both views, so they share bindings', () => {
    const names = (v: View) => v.textObject.map((t) => t.containerName);
    expect(names(layout.expanded)).toEqual(names(layout.card));
  });
});

describe('widget manifest.json', () => {
  it('points at layout.json', () => {
    expect(manifest.layout).toBe('layout.json');
  });

  it('reads the token from the key the plugin saves it under', () => {
    expect(manifest.config.token.source.localStorage).toBe(WIDGET_TOKEN_KEY);
    expect(manifest.config.token.required).toBe(true);
  });

  it('reads the chosen list from the key Settings saves it under', () => {
    expect(manifest.config.list.type).toBe('string');
    expect(manifest.config.list.source.localStorage).toBe(WIDGET_LIST_KEY);
  });

  it('offers exactly the lists Settings offers', () => {
    expect(manifest.config.list.enum).toEqual(WIDGET_LISTS.map((list) => list.id));
  });

  it('leaves the list optional, so a widget nobody configured still shows the Inbox', () => {
    // A missing *required* setting stops every request; the server defaults an absent ?list=.
    expect(manifest.config.list.required).not.toBe(true);
  });

  it('GETs /api/widget/list with the token as ?token= and the choice as ?list=', () => {
    expect(manifest.data.request.method).toBe('GET');
    expect(new URL(manifest.data.endpoint).pathname).toBe('/api/widget/list');
    expect(manifest.data.request.query).toEqual({
      token: { from: 'config.token' },
      list: { from: 'config.list' },
    });
  });

  it('calls an HTTPS host the app is already allowed to reach', () => {
    const endpoint = new URL(manifest.data.endpoint);
    const whitelist = appJson.permissions.find((p) => p.name === 'network')?.whitelist ?? [];
    expect(endpoint.protocol).toBe('https:');
    expect(whitelist).toContain(endpoint.origin);
  });

  it('keeps the legacy copies equal to the new keys, and refreshes no faster than 60 s', () => {
    expect(manifest.data.request.url).toBe(manifest.data.endpoint);
    expect(manifest.interval.seconds).toBe(manifest.data.interval);
    expect(manifest.data.interval).toBeGreaterThanOrEqual(60);
  });

  it('maps every server field to itself and binds every container', () => {
    // Identity on purpose: the phone's preview skips responseMap (see the preview test below),
    // so data.<field> has to mean the same thing with or without it.
    expect(manifest.data.responseMap).toEqual({
      title: '$.title',
      ...Object.fromEntries(
        Array.from({ length: ROWS }, (_, i) => [`row${i + 1}`, `$.row${i + 1}`]),
      ),
    });
    const containers = layout.card.textObject.map((t) => t.containerName);
    expect(Object.keys(manifest.bindings).sort()).toEqual([...containers].sort());
    for (const { from } of Object.values(manifest.bindings)) {
      expect(Object.keys(manifest.data.responseMap)).toContain(from.replace(/^data\./, ''));
    }
  });

  it('gives defaultData and the fixture the server response shape', () => {
    const fields = ['title', ...Array.from({ length: ROWS }, (_, i) => `row${i + 1}`)];
    for (const { response } of [manifest.defaultData, fixture]) {
      expect(Object.keys(response)).toEqual(fields);
    }
  });

  // Regression: Even Hub's widget preview rejected the first release with "card.ub-w-row1:
  // binding data.row1 resolved to nothing". It resolves `data.<path>` straight against the
  // fixture/defaultData `response`, without applying responseMap — so a row reached only through
  // `$.rows[0]` was missing. Every binding must resolve there, to a non-empty string.
  it('resolves every binding directly against the preview data, as the phone preview does', () => {
    for (const [source, { response }] of [
      ['defaultData', manifest.defaultData],
      ['fixture', fixture],
    ] as const) {
      for (const [container, { from }] of Object.entries(manifest.bindings)) {
        const value = response[from.replace(/^data\./, '')];
        expect(typeof value, `${source}: ${container} ← ${from}`).toBe('string');
        expect(value, `${source}: ${container} ← ${from}`).not.toBe('');
      }
    }
  });
});

describe('app.json', () => {
  it('requires an SDK new enough for widgets (0.0.16)', () => {
    const [major, minor, patch] = appJson.min_sdk_version.split('.').map(Number);
    expect([major, minor, patch]).toEqual([0, 0, expect.any(Number)]);
    expect(patch).toBeGreaterThanOrEqual(16);
  });
});
