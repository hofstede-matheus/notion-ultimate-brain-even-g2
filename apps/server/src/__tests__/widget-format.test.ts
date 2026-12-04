import type { Task } from '@notion-ub/contracts';
import { describe, expect, it } from 'vitest';
import { formatInboxWidget, WIDGET_ROWS } from '../widget-format';

function tasks(count: number): Task[] {
  return Array.from({ length: count }, (_, i) => ({ id: `t${i + 1}`, name: `Task ${i + 1}` }));
}

describe('formatInboxWidget', () => {
  it('always returns exactly one string per layout row', () => {
    for (const count of [0, 1, 7, 8, 100]) {
      expect(formatInboxWidget(tasks(count), false).rows).toHaveLength(WIDGET_ROWS);
    }
  });

  it('shows an empty inbox as a message, with the other rows cleared', () => {
    expect(formatInboxWidget([], false)).toEqual({
      title: 'INBOX (0)',
      rows: ['Inbox is empty', '', '', '', '', '', ''],
    });
  });

  it('lists one task and clears the rest', () => {
    expect(formatInboxWidget(tasks(1), false)).toEqual({
      title: 'INBOX (1)',
      rows: ['Task 1', '', '', '', '', '', ''],
    });
  });

  it('lists exactly seven tasks with no overflow row', () => {
    const { title, rows } = formatInboxWidget(tasks(7), false);
    expect(title).toBe('INBOX (7)');
    expect(rows).toEqual(['Task 1', 'Task 2', 'Task 3', 'Task 4', 'Task 5', 'Task 6', 'Task 7']);
  });

  it('turns the last row into "+N more" past seven tasks, keeping the query order', () => {
    const { title, rows } = formatInboxWidget(tasks(8), false);
    expect(title).toBe('INBOX (8)');
    expect(rows).toEqual(['Task 1', 'Task 2', 'Task 3', 'Task 4', 'Task 5', 'Task 6', '+2 more']);
  });

  it('marks counts as lower bounds when Notion has more past the first page', () => {
    const { title, rows } = formatInboxWidget(tasks(100), true);
    expect(title).toBe('INBOX (100+)');
    expect(rows[WIDGET_ROWS - 1]).toBe('+94+ more');
  });

  it('cuts a long name to 80 characters with an ellipsis', () => {
    const long = 'x'.repeat(200);
    const [row] = formatInboxWidget([{ id: 't', name: long }], false).rows;
    expect(row).toBe(`${'x'.repeat(79)}…`);
  });

  it('leaves an 80-character name untouched', () => {
    const exact = 'y'.repeat(80);
    expect(formatInboxWidget([{ id: 't', name: exact }], false).rows[0]).toBe(exact);
  });

  it('counts characters, not UTF-16 units, so an emoji is never split', () => {
    const name = '🧠'.repeat(100);
    const [row] = formatInboxWidget([{ id: 't', name }], false).rows;
    expect(row).toBe(`${'🧠'.repeat(79)}…`);
    // Far below the widget's 512-byte limit for bound text.
    expect(Buffer.byteLength(row, 'utf8')).toBeLessThanOrEqual(512);
  });
});
