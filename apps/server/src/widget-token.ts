/**
 * Sealed widget tokens.
 *
 * The Dashboard widget is declarative: the Even phone app calls GET /api/widget/inbox on its own,
 * and it can send no headers, so X-Notion-Config can't reach us. What it can send is a query param
 * filled from a value the plugin saved. That value is this token: the tenant config, encrypted and
 * authenticated with a server key (AES-256-GCM), so the Notion token never rides in a URL in the
 * clear and a tampered token is rejected. The server still stores no credentials — the token is
 * the credential, kept on the phone.
 *
 * Format: `v1.<base64url(iv | ciphertext | auth tag)>`. The version prefix leaves room to rotate
 * keys; rotating WIDGET_TOKEN_KEY invalidates every outstanding token.
 */

import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { type Tenant, tenantFromJson, tenantToJson } from './tenant';

const PREFIX = 'v1.';
const ALGORITHM = 'aes-256-gcm';
const IV_BYTES = 12;
const TAG_BYTES = 16;
const KEY_BYTES = 32;

/** The sealing key from WIDGET_TOKEN_KEY (base64, 32 bytes), or null when unset or malformed. */
export function widgetKey(env: NodeJS.ProcessEnv = process.env): Buffer | null {
  const raw = env.WIDGET_TOKEN_KEY;
  if (!raw) return null;
  const key = Buffer.from(raw, 'base64');
  return key.length === KEY_BYTES ? key : null;
}

export function sealTenant(tenant: Tenant, key: Buffer): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, key, iv);
  const ciphertext = Buffer.concat([cipher.update(tenantToJson(tenant), 'utf8'), cipher.final()]);
  return PREFIX + Buffer.concat([iv, ciphertext, cipher.getAuthTag()]).toString('base64url');
}

/** Null on anything but an intact token sealed with this key — same contract as parseTenant. */
export function unsealTenant(token: string | undefined, key: Buffer): Tenant | null {
  if (typeof token !== 'string' || !token.startsWith(PREFIX)) return null;
  // A truncated token needs no length check: a short IV or auth tag makes decipher throw.
  const sealed = Buffer.from(token.slice(PREFIX.length), 'base64url');
  const iv = sealed.subarray(0, IV_BYTES);
  const ciphertext = sealed.subarray(IV_BYTES, sealed.length - TAG_BYTES);
  const tag = sealed.subarray(sealed.length - TAG_BYTES);
  try {
    const decipher = createDecipheriv(ALGORITHM, key, iv);
    decipher.setAuthTag(tag);
    const json = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
    return tenantFromJson(json);
  } catch {
    return null;
  }
}
