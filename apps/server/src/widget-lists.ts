/**
 * The Dashboard widget's lists: which Notion query each one runs, and how it reads on the card.
 *
 * Keyed by @notion-ub/contracts's WidgetListId, so adding an id to WIDGET_LISTS doesn't compile
 * until it has a source here. Each list mirrors the app screen of the same name — the widget is a
 * glance at that screen, never a different definition of it.
 */

import { DEFAULT_WIDGET_LIST, isWidgetListId, type WidgetListId } from '@notion-ub/contracts';
import { type NotionPage, pageToTask } from './mappers';
import type { TenantDb } from './tenant';
import { TASK_VIEWS, type ViewConfig } from './views';
import { TASK_MARKER } from './widget-format';

export interface WidgetListSource {
  /** Card title, before the count: `INBOX (3)`. */
  title: string;
  /** The first row when the list is empty. */
  emptyMessage: string;
  dbKey: keyof TenantDb;
  view: ViewConfig;
  toItem: (page: NotionPage) => { name: string };
  /** Prefix for each item row. */
  marker: string;
}

function taskView(path: string): ViewConfig {
  const view = TASK_VIEWS.find((v) => v.path === path);
  if (!view) throw new Error(`No task view "${path}"`);
  return view;
}

/**
 * The app's TODAY'S TASKS screen: not done, due exactly today. The app gets there by fetching the
 * `today` view (due today *or earlier*) and keeping `dueDate === today` on the device
 * (glasses/modules/tasks/helpers.ts's getTodayFlatTasks). The widget has no device code, so the
 * same cut is made in the query — `equals: 'today'`, resolved in the tenant's time zone like the
 * `tomorrow` view's `equals: 'tomorrow'`. That also keeps today's tasks on the first page when
 * there are 100+ overdue ones, which sort first. Same sorts as the app's view.
 *
 * Deliberately not in TASK_VIEWS: that would also publish it as a /api/tasks/* route. Its
 * properties must stay a subset of the `today` view's, so db-roles-drift.test.ts's guard on that
 * view still covers it (pinned in widget-lists.test.ts).
 */
export const TODAY_WIDGET_VIEW: ViewConfig = {
  path: 'widget-today',
  filter: {
    and: [
      { property: 'Status', status: { does_not_equal: 'Done' } },
      { property: 'Due', date: { equals: 'today' } },
    ],
  },
  sorts: taskView('today').sorts,
};

export const WIDGET_LIST_SOURCES: Record<WidgetListId, WidgetListSource> = {
  inbox: {
    title: 'INBOX',
    emptyMessage: 'Inbox is empty',
    dbKey: 'tasks',
    view: taskView('inbox'),
    toItem: pageToTask,
    marker: TASK_MARKER,
  },
  today: {
    title: 'TODAY',
    emptyMessage: 'Nothing due today',
    dbKey: 'tasks',
    view: TODAY_WIDGET_VIEW,
    toItem: pageToTask,
    marker: TASK_MARKER,
  },
};

/**
 * `?list=` as the widget sent it. Absent or empty means the wearer never picked one (the setting
 * is optional, and widgets installed before it existed don't send it): the default list. Anything
 * else must be a known id — null otherwise, for a 400.
 */
export function resolveWidgetList(raw: string | undefined): WidgetListId | null {
  if (!raw) return DEFAULT_WIDGET_LIST;
  return isWidgetListId(raw) ? raw : null;
}
