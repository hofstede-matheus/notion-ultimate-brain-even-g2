/**
 * Which list the Dashboard widget shows (public/widget/manifest.json's `config.list`).
 *
 * Saved as the bare id (`today`), not JSON: the widget reads this key's raw string and sends it
 * as `?list=`. Its own key, not a TenantConfig field — that object rides in the X-Notion-Config
 * header of every request, and the widget's choice has no business there. Bridge first, falling
 * back to `window.localStorage` like voice-config.ts; only the bridge copy reaches the widget.
 */

import { DEFAULT_WIDGET_LIST, isWidgetListId, type WidgetListId } from '@notion-ub/contracts';
import { trace } from '../../logging/trace';
import { getBridge } from '../../state';

/** Must match `config.list.source.localStorage` in public/widget/manifest.json. */
export const WIDGET_LIST_KEY = 'notionultimatebrain:widget-list';

export async function loadWidgetList(): Promise<WidgetListId> {
  const b = getBridge();
  try {
    const raw = b
      ? await b.getLocalStorage(WIDGET_LIST_KEY)
      : window.localStorage.getItem(WIDGET_LIST_KEY);
    return isWidgetListId(raw) ? raw : DEFAULT_WIDGET_LIST;
  } catch {
    return DEFAULT_WIDGET_LIST;
  }
}

export async function saveWidgetList(list: WidgetListId): Promise<void> {
  const b = getBridge();
  try {
    if (b) await b.setLocalStorage(WIDGET_LIST_KEY, list);
    else window.localStorage.setItem(WIDGET_LIST_KEY, list);
    trace.info('CFG', `widget list saved (${list})`);
  } catch {
    // Best-effort, same as web/services/config.ts.
  }
}
