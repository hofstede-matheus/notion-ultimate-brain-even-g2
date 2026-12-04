import type { TenantConfig } from '@notion-ub/contracts';

export interface TenantDb {
  tasks: string;
  notes: string;
  projects: string;
  tags: string;
}

export interface Tenant {
  token: string;
  db: TenantDb;
  // IANA timezone of the requesting device; used to resolve relative date
  // keywords against the user's local calendar day. Absent → UTC.
  timeZone?: string;
  // Only ever `false` — set when the device says its Notes database has no `Content` relation
  // (TenantConfig.notesHasContent). Absent means "has it", so older configs keep today's filters.
  notesHasContent?: false;
}

// Wire shape carried in the X-Notion-Config header: a base64 JSON blob,
// field-for-field the shared TenantConfig — but every value starts out
// unknown until isNonEmptyString below validates it.
type TenantHeaderPayload = { [K in keyof TenantConfig]?: unknown };

function isNonEmptyString(v: unknown): v is string {
  return typeof v === 'string' && v.length > 0;
}

/**
 * Decode and validate the X-Notion-Config header into a Tenant. Returns null
 * on any missing/malformed field rather than throwing, so callers can
 * uniformly respond 401.
 */
export function parseTenant(headerValue: string | undefined | string[]): Tenant | null {
  if (typeof headerValue !== 'string' || !headerValue) return null;
  return tenantFromJson(Buffer.from(headerValue, 'base64').toString('utf-8'));
}

/**
 * Validate a TenantConfig JSON string into a Tenant — the header's payload, and
 * also what a widget token (widget-token.ts) seals. Null on any missing/malformed field.
 */
export function tenantFromJson(json: string): Tenant | null {
  let payload: TenantHeaderPayload;
  try {
    payload = JSON.parse(json);
  } catch {
    return null;
  }
  // `null` is valid JSON that can't be destructured; any other non-object just fails the checks.
  if (payload === null) return null;

  const { token, tasksDb, notesDb, projectsDb, tagsDb, timeZone, notesHasContent } = payload;
  if (
    !isNonEmptyString(token) ||
    !isNonEmptyString(tasksDb) ||
    !isNonEmptyString(notesDb) ||
    !isNonEmptyString(projectsDb) ||
    !isNonEmptyString(tagsDb)
  ) {
    return null;
  }

  return {
    token,
    db: {
      tasks: tasksDb,
      notes: notesDb,
      projects: projectsDb,
      tags: tagsDb,
    },
    ...(isNonEmptyString(timeZone) ? { timeZone } : {}),
    ...(notesHasContent === false ? { notesHasContent: false as const } : {}),
  };
}

/**
 * Extract a bare integration token from the X-Notion-Token header — used by
 * token-only routes (the database picker) where DB IDs aren't known yet, so
 * the full X-Notion-Config tenant header can't be built.
 */
export function parseToken(headerValue: string | undefined | string[]): string | null {
  return isNonEmptyString(headerValue) ? headerValue : null;
}

/** The inverse of tenantFromJson: a Tenant back to its TenantConfig JSON. */
export function tenantToJson(tenant: Tenant): string {
  const config: TenantConfig = {
    token: tenant.token,
    tasksDb: tenant.db.tasks,
    notesDb: tenant.db.notes,
    projectsDb: tenant.db.projects,
    tagsDb: tenant.db.tags,
    ...(tenant.timeZone ? { timeZone: tenant.timeZone } : {}),
    ...(tenant.notesHasContent === false ? { notesHasContent: false } : {}),
  };
  return JSON.stringify(config);
}
