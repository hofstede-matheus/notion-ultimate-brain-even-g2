import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { Tenant } from '../tenant';
import { sealTenant, unsealTenant, widgetKey } from '../widget-token';

const key = randomBytes(32);

const tenant: Tenant = {
  token: 'ntn_secret_token',
  db: { tasks: 'tasks-id', notes: 'notes-id', projects: 'projects-id', tags: 'tags-id' },
  timeZone: 'America/Sao_Paulo',
  notesHasContent: false,
};

/** Flip one bit of the sealed bytes at `index` (counted from the start of the base64url body). */
function tamper(token: string, index: number): string {
  const bytes = Buffer.from(token.slice(3), 'base64url');
  bytes[index] ^= 0x01;
  return `v1.${bytes.toString('base64url')}`;
}

describe('sealTenant / unsealTenant', () => {
  it('round-trips the tenant, including timeZone and notesHasContent', () => {
    expect(unsealTenant(sealTenant(tenant, key), key)).toEqual(tenant);
  });

  it('round-trips a tenant without the optional fields', () => {
    const plain: Tenant = { token: tenant.token, db: tenant.db };
    const unsealed = unsealTenant(sealTenant(plain, key), key);
    expect(unsealed).toEqual(plain);
    expect(unsealed).not.toHaveProperty('timeZone');
    expect(unsealed).not.toHaveProperty('notesHasContent');
  });

  it('never carries the Notion token in the clear', () => {
    const token = sealTenant(tenant, key);
    expect(token.startsWith('v1.')).toBe(true);
    expect(token).not.toContain(tenant.token);
    expect(Buffer.from(token.slice(3), 'base64url').toString('latin1')).not.toContain(tenant.token);
  });

  it('uses a fresh IV each time, so the same tenant seals to different tokens', () => {
    expect(sealTenant(tenant, key)).not.toBe(sealTenant(tenant, key));
  });

  it('is URL-safe', () => {
    expect(sealTenant(tenant, key)).toMatch(/^v1\.[A-Za-z0-9_-]+$/);
  });

  it('rejects a token sealed with another key', () => {
    expect(unsealTenant(sealTenant(tenant, key), randomBytes(32))).toBeNull();
  });

  it('rejects a tampered IV, ciphertext or auth tag', () => {
    const token = sealTenant(tenant, key);
    const length = Buffer.from(token.slice(3), 'base64url').length;
    expect(unsealTenant(tamper(token, 0), key)).toBeNull(); // IV
    expect(unsealTenant(tamper(token, 20), key)).toBeNull(); // ciphertext
    expect(unsealTenant(tamper(token, length - 1), key)).toBeNull(); // tag
  });

  it('rejects a missing, empty, unprefixed, unknown-version or truncated token', () => {
    const token = sealTenant(tenant, key);
    expect(unsealTenant(undefined, key)).toBeNull();
    expect(unsealTenant('', key)).toBeNull();
    expect(unsealTenant(token.slice(3), key)).toBeNull();
    expect(unsealTenant(`v2.${token.slice(3)}`, key)).toBeNull();
    expect(unsealTenant(token.slice(0, 20), key)).toBeNull();
    // Exactly IV + tag, no ciphertext.
    expect(unsealTenant(`v1.${randomBytes(28).toString('base64url')}`, key)).toBeNull();
  });
});

describe('widgetKey', () => {
  it('decodes a 32-byte base64 key', () => {
    const raw = randomBytes(32);
    expect(widgetKey({ WIDGET_TOKEN_KEY: raw.toString('base64') })).toEqual(raw);
  });

  it('is null when unset, empty, or not 32 bytes', () => {
    expect(widgetKey({})).toBeNull();
    expect(widgetKey({ WIDGET_TOKEN_KEY: '' })).toBeNull();
    expect(widgetKey({ WIDGET_TOKEN_KEY: randomBytes(16).toString('base64') })).toBeNull();
    expect(widgetKey({ WIDGET_TOKEN_KEY: randomBytes(33).toString('base64') })).toBeNull();
  });
});
