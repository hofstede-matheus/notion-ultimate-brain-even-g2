import { WIDGET_LISTS } from '@notion-ub/contracts';
import { describe, expect, it } from 'vitest';
import { TASK_VIEWS, type ViewConfig } from '../views';
import { resolveWidgetList, TODAY_WIDGET_VIEW, WIDGET_LIST_SOURCES } from '../widget-lists';

function view(path: string): ViewConfig {
  const found = TASK_VIEWS.find((v) => v.path === path);
  if (!found) throw new Error(path);
  return found;
}

/** Every property a view's filter or sorts reference. */
function properties(v: ViewConfig): string[] {
  const names = new Set<string>();
  const walk = (node: ViewConfig['filter']) => {
    if (!node) return;
    if (node.property) names.add(node.property);
    for (const clause of [...(node.and ?? []), ...(node.or ?? [])]) walk(clause);
  };
  walk(v.filter);
  for (const sort of v.sorts ?? []) names.add(sort.property);
  return [...names].sort();
}

describe('WIDGET_LIST_SOURCES', () => {
  it('has a source for exactly the lists Settings offers', () => {
    expect(Object.keys(WIDGET_LIST_SOURCES).sort()).toEqual(WIDGET_LISTS.map((l) => l.id).sort());
  });

  it('runs the Inbox through the app’s own inbox view', () => {
    expect(WIDGET_LIST_SOURCES.inbox.view).toBe(view('inbox'));
    expect(WIDGET_LIST_SOURCES.inbox.dbKey).toBe('tasks');
  });

  it('runs Today against the tasks database', () => {
    expect(WIDGET_LIST_SOURCES.today.view).toBe(TODAY_WIDGET_VIEW);
    expect(WIDGET_LIST_SOURCES.today.dbKey).toBe('tasks');
  });
});

describe('TODAY_WIDGET_VIEW', () => {
  it('keeps not-done tasks due exactly today — not the app view’s "today or earlier"', () => {
    expect(TODAY_WIDGET_VIEW.filter).toEqual({
      and: [
        { property: 'Status', status: { does_not_equal: 'Done' } },
        { property: 'Due', date: { equals: 'today' } },
      ],
    });
  });

  it('uses only properties the app’s today view already uses, so the drift guard covers it', () => {
    expect(properties(TODAY_WIDGET_VIEW)).toEqual(properties(view('today')));
  });

  it('is not a public /api/tasks/* view', () => {
    expect(TASK_VIEWS).not.toContain(TODAY_WIDGET_VIEW);
  });
});

describe('resolveWidgetList', () => {
  it('passes a known id through', () => {
    expect(resolveWidgetList('inbox')).toBe('inbox');
    expect(resolveWidgetList('today')).toBe('today');
  });

  it('falls back to the Inbox when no list was sent', () => {
    expect(resolveWidgetList(undefined)).toBe('inbox');
    expect(resolveWidgetList('')).toBe('inbox');
  });

  it('rejects an unknown id', () => {
    expect(resolveWidgetList('overdue')).toBeNull();
    expect(resolveWidgetList('TODAY')).toBeNull();
  });
});
