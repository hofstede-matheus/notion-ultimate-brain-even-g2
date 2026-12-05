/**
 * Turns the Tasks Inbox into the Dashboard widget's display strings.
 *
 * This is formatting on the server, against the "server is a proxy" rule — deliberately. The
 * widget runs no code of ours: the Even phone app binds response fields straight into text
 * containers, and its bindings can't count, truncate or branch. So the server is the only place
 * this can happen. Keep it to display strings; the query itself is the app's own inbox view.
 */

import type { Task, WidgetInboxResponse } from '@notion-ub/contracts';

/** Text rows under the title — layout.json has exactly this many (`row1`…`row7`). */
export const WIDGET_ROWS = 7;

// A row is one 28px text container, so a longer name clips at the edge rather than wrapping
// into the next row. The cap just keeps each value far below the widget's 512-byte limit.
const MAX_ROW_CHARS = 80;

export const EMPTY_INBOX_ROW = 'Inbox is empty';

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

function taskRow(task: Task): string {
  return TASK_MARKER + truncate(task.name);
}

/**
 * `tasks` is the first page of the inbox query; `hasMore` means Notion has more past it, so the
 * counts are shown as lower bounds (`100+`).
 */
export function formatInboxWidget(tasks: Task[], hasMore: boolean): WidgetInboxResponse {
  const plus = hasMore ? '+' : '';
  const title = `INBOX (${tasks.length}${plus})`;

  let rows: string[];
  if (tasks.length === 0) {
    rows = [EMPTY_INBOX_ROW];
  } else if (tasks.length > WIDGET_ROWS) {
    const shown = tasks.slice(0, WIDGET_ROWS - 1);
    rows = [...shown.map(taskRow), `+${tasks.length - shown.length}${plus} more`];
  } else {
    rows = tasks.map(taskRow);
  }

  // Unused rows are sent as BLANK_ROW so the containers clear instead of keeping stale text.
  const padded = [...rows, ...Array<string>(WIDGET_ROWS - rows.length).fill(BLANK_ROW)];
  return {
    title,
    ...Object.fromEntries(padded.map((row, i) => [`row${i + 1}`, row])),
  } as WidgetInboxResponse;
}
