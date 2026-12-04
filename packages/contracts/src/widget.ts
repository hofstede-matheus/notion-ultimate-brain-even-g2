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
 * `GET /api/widget/inbox` — the Tasks Inbox, one field per text container. Flat on purpose: the
 * phone's widget preview binds `data.<field>` straight against fixture/defaultData `response`,
 * without applying `responseMap`, so each field must sit at the top level under the same name
 * the manifest's responseMap gives it. An array (`rows[0]`) previewed as "resolved to nothing".
 */
export interface WidgetInboxResponse {
  title: string;
  row1: string;
  row2: string;
  row3: string;
  row4: string;
  row5: string;
  row6: string;
  row7: string;
}
