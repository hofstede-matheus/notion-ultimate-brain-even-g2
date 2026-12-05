/**
 * Wire shapes for the Dashboard widget (apps/glasses/public/widget/). The widget is declarative:
 * the Even phone app calls the server and binds these fields straight into text containers, so
 * every string here is already display-ready — widget bindings can't format or compute.
 */

/** `POST /api/widget/token` — a sealed copy of the tenant config the widget sends back as `?token=`. */
export interface WidgetTokenResponse {
  token: string;
}

/**
 * The lists the widget can show, in the order Settings offers them. The wearer picks one in the
 * phone's Settings; the plugin saves the id where the widget's `config.list` reads it, and the
 * widget sends it back as `?list=`. Adding a list: an entry here, a source in the server's
 * widget-lists.ts (typed `Record<WidgetListId, …>`, so it won't compile without one), and the id
 * in public/widget/manifest.json's `config.list.enum` (pinned by widget-files.test.ts).
 */
export const WIDGET_LISTS = [
  { id: 'inbox', label: 'Inbox' },
  { id: 'today', label: 'Today' },
] as const;

export type WidgetListId = (typeof WIDGET_LISTS)[number]['id'];

/** What the widget shows until the wearer picks a list — what it showed before there was a choice. */
export const DEFAULT_WIDGET_LIST: WidgetListId = 'inbox';

export function isWidgetListId(value: unknown): value is WidgetListId {
  return WIDGET_LISTS.some((list) => list.id === value);
}

/**
 * `GET /api/widget/list` — one list, one field per text container. Flat on purpose: the
 * phone's widget preview binds `data.<field>` straight against fixture/defaultData `response`,
 * without applying `responseMap`, so each field must sit at the top level under the same name
 * the manifest's responseMap gives it. An array (`rows[0]`) previewed as "resolved to nothing".
 */
export interface WidgetListResponse {
  title: string;
  row1: string;
  row2: string;
  row3: string;
  row4: string;
  row5: string;
  row6: string;
  row7: string;
}
