import { describe, expect, it } from 'vitest';
import { DEFAULT_WIDGET_LIST, isWidgetListId, WIDGET_LISTS } from '../widget';

describe('WIDGET_LISTS', () => {
  it('offers Inbox and Today, Inbox first', () => {
    expect(WIDGET_LISTS).toEqual([
      { id: 'inbox', label: 'Inbox' },
      { id: 'today', label: 'Today' },
    ]);
  });

  it('defaults to Inbox — what the widget showed before there was a choice', () => {
    expect(DEFAULT_WIDGET_LIST).toBe('inbox');
  });
});

describe('isWidgetListId', () => {
  it('accepts every listed id', () => {
    for (const { id } of WIDGET_LISTS) expect(isWidgetListId(id)).toBe(true);
  });

  it('rejects anything else', () => {
    for (const value of ['', 'Inbox', 'overdue', undefined, null, 1]) {
      expect(isWidgetListId(value)).toBe(false);
    }
  });
});
