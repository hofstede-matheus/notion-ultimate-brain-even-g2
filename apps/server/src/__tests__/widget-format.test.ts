import type { Task, WidgetListResponse } from '@notion-ub/contracts';
import { describe, expect, it } from 'vitest';
import { formatWidgetList, TASK_MARKER, WIDGET_ROWS } from '../widget-format';
import { WIDGET_LIST_SOURCES } from '../widget-lists';

/** The Inbox list's formatting — the cases below are the widget's original, Inbox-only ones. */
function formatInboxWidget(items: Task[], hasMore: boolean): WidgetListResponse {
  return formatWidgetList(WIDGET_LIST_SOURCES.inbox, items, hasMore);
}

function tasks(count: number): Task[] {
  return Array.from({ length: count }, (_, i) => ({ id: `t${i + 1}`, name: `Task ${i + 1}` }));
}

/** row1…row7 in order, for asserting on the rows as a list. */
function rowsOf(response: WidgetListResponse): string[] {
  return Array.from(
    { length: WIDGET_ROWS },
    (_, i) => response[`row${i + 1}` as keyof WidgetListResponse],
  );
}

describe('formatInboxWidget', () => {
  it('returns a flat title + row1…row7, one string field per layout container', () => {
    // Flat, not an array: the phone's widget preview binds data.row1 straight against the
    // response, without applying responseMap — an array there previewed as "resolved to nothing".
    for (const count of [0, 1, 7, 8, 100]) {
      const response = formatInboxWidget(tasks(count), false);
      expect(Object.keys(response)).toEqual([
        'title',
        ...Array.from({ length: WIDGET_ROWS }, (_, i) => `row${i + 1}`),
      ]);
      // Non-empty too: the preview may treat '' as "resolved to nothing"; blanks are a space.
      for (const value of Object.values(response)) {
        expect(typeof value).toBe('string');
        expect(value).not.toBe('');
      }
    }
  });

  it('marks every task row with an open circle, and nothing else', () => {
    expect(TASK_MARKER).toBe('○ ');
    const short = formatInboxWidget(tasks(3), false);
    expect(rowsOf(short)).toEqual(['○ Task 1', '○ Task 2', '○ Task 3', ' ', ' ', ' ', ' ']);
    expect(short.title.startsWith(TASK_MARKER)).toBe(false);

    const long = rowsOf(formatInboxWidget(tasks(9), false));
    for (const row of long.slice(0, 6)) expect(row.startsWith(TASK_MARKER)).toBe(true);
    expect(long[6]).toBe('+3 more');

    expect(formatInboxWidget([], false).row1).toBe('Inbox is empty');
  });

  it('shows an empty inbox as a message, with the other rows blank', () => {
    const response = formatInboxWidget([], false);
    expect(response.title).toBe('INBOX (0)');
    expect(rowsOf(response)).toEqual(['Inbox is empty', ' ', ' ', ' ', ' ', ' ', ' ']);
  });

  it('lists one task and blanks the rest', () => {
    const response = formatInboxWidget(tasks(1), false);
    expect(response.title).toBe('INBOX (1)');
    expect(rowsOf(response)).toEqual(['○ Task 1', ' ', ' ', ' ', ' ', ' ', ' ']);
  });

  it('lists exactly seven tasks with no overflow row', () => {
    const response = formatInboxWidget(tasks(7), false);
    expect(response.title).toBe('INBOX (7)');
    expect(rowsOf(response)).toEqual([
      '○ Task 1',
      '○ Task 2',
      '○ Task 3',
      '○ Task 4',
      '○ Task 5',
      '○ Task 6',
      '○ Task 7',
    ]);
  });

  it('turns the last row into "+N more" past seven tasks, keeping the query order', () => {
    const response = formatInboxWidget(tasks(8), false);
    expect(response.title).toBe('INBOX (8)');
    expect(rowsOf(response)).toEqual([
      '○ Task 1',
      '○ Task 2',
      '○ Task 3',
      '○ Task 4',
      '○ Task 5',
      '○ Task 6',
      '+2 more',
    ]);
  });

  it('marks counts as lower bounds when Notion has more past the first page', () => {
    const response = formatInboxWidget(tasks(100), true);
    expect(response.title).toBe('INBOX (100+)');
    expect(response.row7).toBe('+94+ more');
  });

  it('cuts a long name to 80 characters with an ellipsis', () => {
    const long = 'x'.repeat(200);
    const row = formatInboxWidget([{ id: 't', name: long }], false).row1;
    expect(row).toBe(`○ ${'x'.repeat(79)}…`);
  });

  it('leaves an 80-character name untouched', () => {
    const exact = 'y'.repeat(80);
    expect(formatInboxWidget([{ id: 't', name: exact }], false).row1).toBe(`○ ${exact}`);
  });

  it('counts characters, not UTF-16 units, so an emoji is never split', () => {
    const name = '🧠'.repeat(100);
    const row = formatInboxWidget([{ id: 't', name }], false).row1;
    expect(row).toBe(`○ ${'🧠'.repeat(79)}…`);
    // Far below the widget's 512-byte limit for bound text.
    expect(Buffer.byteLength(row, 'utf8')).toBeLessThanOrEqual(512);
  });
});

describe('formatWidgetList — Today', () => {
  const today = (items: Task[], hasMore = false) =>
    formatWidgetList(WIDGET_LIST_SOURCES.today, items, hasMore);

  it('titles the card TODAY with the count', () => {
    expect(today(tasks(2)).title).toBe('TODAY (2)');
    expect(today(tasks(100), true).title).toBe('TODAY (100+)');
  });

  it('marks each task with the same open circle as the Inbox', () => {
    expect(rowsOf(today(tasks(2)))).toEqual(['○ Task 1', '○ Task 2', ' ', ' ', ' ', ' ', ' ']);
  });

  it('says so when nothing is due today', () => {
    const response = today([]);
    expect(response.title).toBe('TODAY (0)');
    expect(rowsOf(response)).toEqual(['Nothing due today', ' ', ' ', ' ', ' ', ' ', ' ']);
  });

  it('overflows into "+N more" the same way', () => {
    expect(today(tasks(10)).row7).toBe('+4 more');
  });
});

describe('formatWidgetList — any list', () => {
  it('takes its title, empty message and marker from the list it is given', () => {
    const display = { title: 'NOTES', emptyMessage: 'No notes', marker: '• ' };
    expect(formatWidgetList(display, [], false)).toMatchObject({
      title: 'NOTES (0)',
      row1: 'No notes',
    });
    expect(formatWidgetList(display, [{ name: 'Idea' }], false).row1).toBe('• Idea');
  });
});
