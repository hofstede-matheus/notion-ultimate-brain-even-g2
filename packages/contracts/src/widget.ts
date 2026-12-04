/**
 * Wire shapes for the Dashboard widget (apps/glasses/public/widget/). The widget is declarative:
 * the Even phone app calls the server and binds these fields straight into text containers, so
 * every string here is already display-ready — widget bindings can't format or compute.
 */

/** `POST /api/widget/token` — a sealed copy of the tenant config the widget sends back as `?token=`. */
export interface WidgetTokenResponse {
  token: string;
}

/** `GET /api/widget/inbox` — the Tasks Inbox, one string per text row. */
export interface WidgetInboxResponse {
  title: string;
  rows: string[];
}
