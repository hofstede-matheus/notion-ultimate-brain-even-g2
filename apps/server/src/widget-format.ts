/**
 * Turns one widget list (widget-lists.ts) into the Dashboard widget's display strings.
 *
 * This is formatting on the server, against the "server is a proxy" rule — deliberately. The
 * widget runs no code of ours: the Even phone app binds response fields straight into text
 * containers, and its bindings can't count, truncate or branch. So the server is the only place
 * this can happen. Keep it to display strings; which query runs is widget-lists.ts's business.
 */

import type { WidgetListResponse } from '@notion-ub/contracts';

/** Text rows under the title — layout.json has exactly this many (`row1`…`row7`). */
export const WIDGET_ROWS = 7;

// A row is one 28px text container, so a longer name clips at the edge rather than wrapping
// into the next row. The cap just keeps each value far below the widget's 512-byte limit.
const MAX_ROW_CHARS = 80;

// A space, not '': it renders the same, but the phone's widget preview rejects bindings that
// resolve to nothing, and an empty string may count as nothing. Never worth finding out on a phone.
export const BLANK_ROW = ' ';

// An open circle before each task, like the G2's own Reminders list — so the rows read as a list
// of things still to do. Only task rows get it; `+N more`, the empty message and blanks don't.
// U+25CB is in the G2 font's supported Geometric Shapes; if a widget ever can't draw it, `- `.
export const TASK_MARKER = '○ ';

function truncate(name: string): string {
  const chars = Array.from(name);
  return chars.length > MAX_ROW_CHARS ? `${chars.slice(0, MAX_ROW_CHARS - 1).join('')}…` : name;
}

/** How a list reads on the card — the display half of a widget-lists.ts source. */
export interface WidgetListDisplay {
  title: string;
  emptyMessage: string;
  marker: string;
}

/**
 * `items` is the first page of the list's query; `hasMore` means Notion has more past it, so the
 * counts are shown as lower bounds (`100+`).
 */
export function formatWidgetList(
  display: WidgetListDisplay,
  items: { name: string }[],
  hasMore: boolean,
): WidgetListResponse {
  const plus = hasMore ? '+' : '';
  const title = `${display.title} (${items.length}${plus})`;
  const itemRow = (item: { name: string }) => display.marker + truncate(item.name);

  let rows: string[];
  if (items.length === 0) {
    rows = [display.emptyMessage];
  } else if (items.length > WIDGET_ROWS) {
    const shown = items.slice(0, WIDGET_ROWS - 1);
    rows = [...shown.map(itemRow), `+${items.length - shown.length}${plus} more`];
  } else {
    rows = items.map(itemRow);
  }

  // Unused rows are sent as BLANK_ROW so the containers clear instead of keeping stale text.
  const padded = [...rows, ...Array<string>(WIDGET_ROWS - rows.length).fill(BLANK_ROW)];
  return {
    title,
    ...Object.fromEntries(padded.map((row, i) => [`row${i + 1}`, row])),
  } as WidgetListResponse;
}
