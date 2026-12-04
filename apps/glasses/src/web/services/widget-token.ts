/**
 * The Dashboard widget's credential (public/widget/manifest.json).
 *
 * The widget runs none of our code: the Even phone app calls the server itself and can only send
 * values the plugin saved with `bridge.setLocalStorage`. So the plugin trades its tenant config
 * for a sealed token (server: widget-token.ts) and saves it under the key the widget manifest's
 * `config.token.source.localStorage` names. Bridge-only on purpose — the widget reads the host's
 * storage, never the WebView's `window.localStorage`.
 *
 * Best-effort like web/services/config.ts: a failure leaves the widget on its "open the app"
 * placeholder, and the next Save or launch tries again.
 */

import { fetchWidgetToken } from '../../api';
import { registerSecret } from '../../logging/redact';
import { trace } from '../../logging/trace';
import { getBridge } from '../../state';

/** Must match `config.token.source.localStorage` in public/widget/manifest.json. */
export const WIDGET_TOKEN_KEY = 'notionultimatebrain:widget-token';

/** Mint a token for the current tenant config and save it for the widget. */
export async function refreshWidgetToken(): Promise<void> {
  const bridge = getBridge();
  if (!bridge) return;
  try {
    const token = await fetchWidgetToken();
    registerSecret(token);
    const saved = await bridge.setLocalStorage(WIDGET_TOKEN_KEY, token);
    if (saved) trace.info('CFG', 'widget token saved');
    else trace.warn('CFG', 'widget token not saved: storage refused it');
  } catch (err) {
    trace.warn('CFG', 'widget token not refreshed', {
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

/** Mint a token only when none is saved yet — covers configs saved before the widget existed. */
export async function ensureWidgetToken(): Promise<void> {
  const bridge = getBridge();
  if (!bridge) return;
  try {
    if (await bridge.getLocalStorage(WIDGET_TOKEN_KEY)) return;
  } catch {
    return;
  }
  await refreshWidgetToken();
}
