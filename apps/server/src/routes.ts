/**
 * Every route in the app.
 *
 * Handlers stay as close to a pass-through as the endpoint allows: attach the
 * tenant's token, call Notion, hand the response back. The app is free and
 * this server is the only part that costs anything to run, so work that could
 * happen on the device happens on the device — pagination loops, tree walks,
 * parsing and formatting all belong in the glasses app. Before adding logic
 * here, check whether the client could do it instead; it almost always can.
 * See "Why the server stays a proxy" in the README.
 *
 * The standing exceptions are the list-view mappers below, which trade a
 * little work here for a much smaller payload over a phone-tethered link, and
 * the Dashboard widget's display strings (widget-format.ts) — a widget runs no
 * client code, so there is no device to do that work on.
 */

import { ROLE_REQUIREMENTS } from '@notion-ub/contracts';
import type { Client } from '@notionhq/client';
import {
  APIErrorCode,
  APIResponseError,
  isNotionClientError,
  UnknownHTTPResponseError,
} from '@notionhq/client';
import { omitProperties, translateFilter } from './filters';
import type { NotionPage } from './mappers';
import {
  databaseToSummary,
  pageTitle,
  pageToNote,
  pageToProject,
  pageToTag,
  pageToTask,
} from './mappers';
import { createNotionClient } from './notion-client';
import type { Tenant, TenantDb } from './tenant';
import { parseTenant, parseToken } from './tenant';
import {
  NOTE_VIEWS,
  type NotionFilter,
  PROJECT_VIEWS,
  TAG_VIEWS,
  TASK_STATUS_DONE,
  TASK_STATUS_TODO,
  TASK_VIEWS,
  type ViewConfig,
} from './views';
import { formatWidgetList } from './widget-format';
import { resolveWidgetList, WIDGET_LIST_SOURCES } from './widget-lists';
import { sealTenant, unsealTenant, widgetKey } from './widget-token';

export interface RouteContext {
  params: Record<string, string>;
  body: unknown;
  // Present for every non-public route — the entry points guarantee a valid
  // tenant was resolved from the request before the handler runs.
  notion?: Client;
  db?: TenantDb;
  // IANA timezone of the requesting device; drives relative-date resolution.
  timeZone?: string;
  // False when the tenant's Notes database lacks the optional `Content` relation (issue #54).
  notesHasContent?: false;
  // Notion's opaque pagination cursor (?cursor=... query param), when the
  // caller is resuming a list-view query past its first page.
  cursor?: string;
  // The resolved tenant itself, for the one route that re-issues it (POST /api/widget/token).
  tenant?: Tenant;
  // ?list= on a 'widget'-auth request: which widget list to serve (widget-lists.ts).
  widgetList?: string;
}

export interface RouteResult {
  status: number;
  body: unknown;
  /**
   * A Notion API error code (`object_not_found`, `rate_limited`, …) when the
   * failure came from Notion. Log-only: both entry points serialize `body`
   * alone, so this never reaches the client. It exists so a failure can be
   * diagnosed from a category without logging the error *message*, which
   * quotes page IDs and titles. See `lambda/logger.ts`.
   */
  errorCode?: string;
}

// Context for handlers behind the tenant gate: `notion` and `db` are the
// resolved-tenant fields from RouteContext, narrowed to non-optional. Produced
// by `authed()` so handlers can use them without non-null assertions.
export interface AuthedContext extends RouteContext {
  notion: Client;
  db: TenantDb;
}

export interface Route {
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  path: string; // Express-style, e.g. '/api/tasks/:id/done'
  // 'tenant' (default, omit) requires the full X-Notion-Config header (token +
  // all 4 DB ids). 'token' requires only X-Notion-Token — for routes that run
  // before DB ids are known, like the settings form's database picker.
  // 'widget' requires a sealed widget token in ?token= (widget-token.ts) — the
  // Dashboard widget's requests come from the Even phone app, which sends no headers.
  auth?: 'tenant' | 'token' | 'widget';
  handler: (ctx: RouteContext) => Promise<RouteResult>;
}

/**
 * Wraps a handler that needs a resolved tenant. `runRoute` already 401s a
 * request with no tenant before the handler runs, so reaching here without
 * `notion`/`db` is an invariant violation — we throw (caught by the S1
 * boundary as a 500) rather than let a non-null assertion paper over it.
 */
function authed(
  handler: (ctx: AuthedContext) => Promise<RouteResult>,
): (ctx: RouteContext) => Promise<RouteResult> {
  return (ctx) => {
    if (!ctx.notion || !ctx.db) {
      throw new Error('Route requires a resolved tenant, but none was present');
    }
    return handler(ctx as AuthedContext);
  };
}

// Context for a 'token'-auth route: only `notion` is guaranteed (no `db` —
// the database picker runs before DB ids are known).
export interface TokenAuthedContext extends RouteContext {
  notion: Client;
}

/**
 * Like `authed()`, but for a 'token'-auth route: asserts only `ctx.notion`,
 * never `ctx.db`. `runRoute` guarantees `notion` is present before the
 * handler runs, so reaching here without it is an invariant violation.
 */
function tokenAuthed(
  handler: (ctx: TokenAuthedContext) => Promise<RouteResult>,
): (ctx: RouteContext) => Promise<RouteResult> {
  return (ctx) => {
    if (!ctx.notion) {
      throw new Error('Route requires a resolved Notion client, but none was present');
    }
    return handler(ctx as TokenAuthedContext);
  };
}

// The SDK's own `isHTTPResponseError` isn't part of its public export surface (only
// `./errors`, not the package root, exports it) — these two static guards are the exported
// equivalent, covering the same union of error classes (the ones that carry `.status`).
function hasHttpStatus(err: unknown): err is APIResponseError | UnknownHTTPResponseError {
  return (
    APIResponseError.isAPIResponseError(err) ||
    UnknownHTTPResponseError.isUnknownHTTPResponseError(err)
  );
}

/**
 * Single error-mapping boundary for both entry points (Express, Lambda) — the
 * one place a handler's thrown error becomes a RouteResult, so individual
 * handlers can stay straight-line "happy path" code.
 */
export async function invokeRoute(route: Route, ctx: RouteContext): Promise<RouteResult> {
  try {
    return await route.handler(ctx);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    // The message goes back to the device, which is the user's own data
    // returning to them. It must not be logged: Notion's error text quotes
    // page IDs and titles. `errorCode` is the loggable half — see
    // RouteResult.errorCode and lambda/logger.ts.
    const code = isNotionClientError(err) ? err.code : 'unhandled_error';
    // Notion's own status, when it gave one. A 400 validation_error is a user-fixable
    // configuration mistake (e.g. a sort on a property the chosen database doesn't have —
    // see @notion-ub/contracts's evaluateRoles, which exists to catch this before the request
    // is ever made). Flattening every failure to 500 made that indistinguishable from a real
    // server fault. Clamped to >=400 so a passthrough can never look like success.
    const status = hasHttpStatus(err) && err.status >= 400 ? err.status : 500;
    return { status, body: { error: message, code }, errorCode: code };
  }
}

/**
 * Shared dispatch for both entry points: parses the tenant (or, for a
 * 'token'-auth route, the bare token) header, 401s a request with no valid
 * credential, builds the handler ctx, and runs it through the S1 error
 * boundary. Express and Lambda keep only their transport-specific glue
 * (param/body extraction, response serialization).
 */
export async function runRoute(
  route: Route,
  {
    params,
    body,
    tenantHeader,
    tokenHeader,
    cursor,
    widgetToken,
    widgetList,
  }: {
    params: Record<string, string>;
    body: unknown;
    tenantHeader: string | string[] | undefined;
    tokenHeader?: string | string[] | undefined;
    cursor?: string;
    // ?token= and ?list= — only read by 'widget'-auth routes.
    widgetToken?: string;
    widgetList?: string;
  },
): Promise<RouteResult> {
  if (route.auth === 'token') {
    const token = parseToken(tokenHeader);
    if (!token) {
      return { status: 401, body: { error: 'Missing or invalid Notion token' } };
    }
    return invokeRoute(route, { params, body, notion: createNotionClient(token), cursor });
  }

  if (route.auth === 'widget') {
    const key = widgetKey();
    if (!key) return WIDGET_UNAVAILABLE;
    const tenant = unsealTenant(widgetToken, key);
    if (!tenant) {
      return { status: 401, body: { error: 'Missing or invalid widget token' } };
    }
    // No cursor: the widget shows the first page only.
    return invokeRoute(route, { ...tenantContext(tenant, { params, body }), widgetList });
  }

  const tenant = parseTenant(tenantHeader);
  if (!tenant) {
    return { status: 401, body: { error: 'Missing or invalid Notion configuration' } };
  }
  return invokeRoute(route, tenantContext(tenant, { params, body, cursor }));
}

function tenantContext(
  tenant: Tenant,
  { params, body, cursor }: Pick<RouteContext, 'params' | 'body' | 'cursor'>,
): RouteContext {
  return {
    params,
    body,
    notion: createNotionClient(tenant.token),
    db: tenant.db,
    timeZone: tenant.timeZone,
    notesHasContent: tenant.notesHasContent,
    cursor,
    tenant,
  };
}

// WIDGET_TOKEN_KEY is unset or malformed: the server can't seal or open widget tokens.
const WIDGET_UNAVAILABLE: RouteResult = {
  status: 503,
  body: { error: 'Widget is not configured on this server' },
};

type DbKey = keyof TenantDb;

/**
 * The notes role's optional properties (ROLE_REQUIREMENTS entries marked `optional`) — today just
 * `Content`. Read from the shared table rather than restated here, so the property Settings
 * checks for and the clause dropped below can't drift apart.
 */
const OPTIONAL_NOTES_PROPERTIES = new Set(
  ROLE_REQUIREMENTS.notes.filter((req) => req.optional).map((req) => req.names[0]),
);

/** The view's filter as this tenant's database can run it: a notes database without `Content`
 *  gets the view minus its "Content is empty" clause, rather than a filter Notion rejects. */
function filterFor(view: ViewConfig, dbKey: DbKey, ctx: AuthedContext): NotionFilter | undefined {
  if (dbKey === 'notes' && ctx.notesHasContent === false && view.filter) {
    return omitProperties(view.filter, OPTIONAL_NOTES_PROPERTIES);
  }
  return view.filter;
}

// The public databases.query params/results are far more precisely typed than
// the loose filter grammar (translateFilter) and page shape (NotionPage) this
// server works in. These aliases let us cast at that SDK boundary — the one
// place the two type worlds meet — without reaching for `any`.
type NotionQueryFilter = Parameters<Client['databases']['query']>[0]['filter'];

/** Runs one list view against this tenant's database — shared by the view routes and the widget. */
function queryView(ctx: AuthedContext, view: ViewConfig, dbKey: DbKey) {
  const filter = filterFor(view, dbKey, ctx);
  return ctx.notion.databases.query({
    database_id: ctx.db[dbKey],
    filter: (filter ? translateFilter(filter, ctx.timeZone) : undefined) as NotionQueryFilter,
    sorts: view.sorts,
    start_cursor: ctx.cursor,
    page_size: 100,
  });
}

function buildViewRoutes(
  domain: string,
  dbKey: DbKey,
  views: ViewConfig[],
  resultKey: string,
  toResult: (page: NotionPage) => unknown,
): Route[] {
  return views.map((view) => ({
    method: 'GET',
    path: `/api/${domain}/${view.path}`,
    handler: authed(async (ctx) => {
      const response = await queryView(ctx, view, dbKey);
      const pages = response.results as unknown as NotionPage[];
      return {
        status: 200,
        body: {
          [resultKey]: pages.map(toResult),
          hasMore: response.has_more,
          nextCursor: response.next_cursor,
        },
      };
    }),
  }));
}

// ---------------------------------------------------------------------------
// GET /api/tasks/for-project/:projectId/:status
// Tasks whose Project relation contains projectId, filtered to a single
// Status option — `status` is 'todo' (TASK_STATUS_TODO) or 'done'
// (TASK_STATUS_DONE). Filtering server-side, rather than fetching everything
// and splitting in JS, keeps a project with many Done tasks from crowding
// open tasks out of the page_size cap.
// ---------------------------------------------------------------------------
const tasksForProjectRoute: Route = {
  method: 'GET',
  path: '/api/tasks/for-project/:projectId/:status',
  handler: authed(async ({ params, notion, db, cursor }) => {
    const { projectId, status } = params;
    if (status !== 'todo' && status !== 'done') {
      return { status: 400, body: { error: 'Invalid status — expected "todo" or "done"' } };
    }
    const statusName = status === 'todo' ? TASK_STATUS_TODO : TASK_STATUS_DONE;
    const response = await notion.databases.query({
      database_id: db.tasks,
      filter: {
        and: [
          { property: 'Project', relation: { contains: projectId } },
          { property: 'Status', status: { equals: statusName } },
        ],
      },
      sorts: [{ property: 'Due', direction: 'ascending' }],
      start_cursor: cursor,
      page_size: 100,
    });
    const tasks = (response.results as unknown as NotionPage[]).map(pageToTask);
    return {
      status: 200,
      body: { tasks, hasMore: response.has_more, nextCursor: response.next_cursor },
    };
  }),
};

// ---------------------------------------------------------------------------
// GET /api/notes/for-project/:projectId
// Non-archived notes whose Project relation contains projectId.
// ---------------------------------------------------------------------------
const notesForProjectRoute: Route = {
  method: 'GET',
  path: '/api/notes/for-project/:projectId',
  handler: authed(async ({ params, notion, db, cursor }) => {
    const { projectId } = params;
    const response = await notion.databases.query({
      database_id: db.notes,
      filter: {
        and: [
          { property: 'Archived', checkbox: { equals: false } },
          { property: 'Project', relation: { contains: projectId } },
        ],
      },
      sorts: [{ property: 'Updated', direction: 'descending' }],
      start_cursor: cursor,
      page_size: 100,
    });
    const notes = (response.results as unknown as NotionPage[]).map(pageToNote);
    return {
      status: 200,
      body: { notes, hasMore: response.has_more, nextCursor: response.next_cursor },
    };
  }),
};

// ---------------------------------------------------------------------------
// GET /api/notes/for-tag/:tagId
// Non-archived notes whose Tag relation contains tagId.
// ---------------------------------------------------------------------------
const notesForTagRoute: Route = {
  method: 'GET',
  path: '/api/notes/for-tag/:tagId',
  handler: authed(async ({ params, notion, db, cursor }) => {
    const { tagId } = params;
    const response = await notion.databases.query({
      database_id: db.notes,
      filter: {
        and: [
          { property: 'Archived', checkbox: { equals: false } },
          { property: 'Tag', relation: { contains: tagId } },
        ],
      },
      sorts: [{ property: 'Updated', direction: 'descending' }],
      start_cursor: cursor,
      page_size: 100,
    });
    const notes = (response.results as unknown as NotionPage[]).map(pageToNote);
    return {
      status: 200,
      body: { notes, hasMore: response.has_more, nextCursor: response.next_cursor },
    };
  }),
};

// ---------------------------------------------------------------------------
// POST /api/tasks
// Create a new task in the Notion Tasks database
// Body: { name: string }
// ---------------------------------------------------------------------------
const createTaskRoute: Route = {
  method: 'POST',
  path: '/api/tasks',
  handler: authed(async ({ body, notion, db }) => {
    const { name } = (body as { name?: unknown }) ?? {};
    if (!name || typeof name !== 'string') {
      return { status: 400, body: { error: 'Missing "name" in request body' } };
    }

    const page = await notion.pages.create({
      parent: { database_id: db.tasks },
      properties: {
        Name: {
          title: [{ text: { content: name } }],
        },
      },
    });

    return { status: 200, body: { id: page.id, name } };
  }),
};

// ---------------------------------------------------------------------------
// PATCH /api/tasks/:id/done
// Mark a task Done in the Notion Tasks database
// ---------------------------------------------------------------------------
const markTaskDoneRoute: Route = {
  method: 'PATCH',
  path: '/api/tasks/:id/done',
  handler: authed(async ({ params, notion }) => {
    const { id } = params;
    if (!id) {
      return { status: 400, body: { error: 'Missing task id' } };
    }
    const page = await notion.pages.update({
      page_id: id,
      properties: { Status: { status: { name: 'Done' } } },
    });
    return { status: 200, body: { id: page.id } };
  }),
};

// ---------------------------------------------------------------------------
// PATCH /api/tasks/:id/due
// Set (or clear, when date is null) a task's due date in the Notion Tasks
// database. Body: { date: 'YYYY-MM-DD' | null }
// ---------------------------------------------------------------------------
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const setTaskDueRoute: Route = {
  method: 'PATCH',
  path: '/api/tasks/:id/due',
  handler: authed(async ({ params, body, notion }) => {
    const { id } = params;
    if (!id) {
      return { status: 400, body: { error: 'Missing task id' } };
    }
    const { date } = (body as { date?: unknown }) ?? {};
    if (date !== null && (typeof date !== 'string' || !DATE_RE.test(date))) {
      return { status: 400, body: { error: 'Invalid "date" — expected YYYY-MM-DD or null' } };
    }
    const page = await notion.pages.update({
      page_id: id,
      properties: { Due: { date: date ? { start: date } : null } },
    });
    return { status: 200, body: { id: page.id } };
  }),
};

// ---------------------------------------------------------------------------
// GET /api/pages/:id/details
// Fetch a page's Project (resolved name) and Due date, on demand. Generic
// over tasks and notes: both databases carry a Project relation, only tasks
// carry Due — reading a note's non-existent Due property just yields
// undefined, which the query below already treats as "no date" (`due: null`).
// The glasses app decides which fields to show for which kind of item.
// ---------------------------------------------------------------------------
const pageDetailsRoute: Route = {
  method: 'GET',
  path: '/api/pages/:id/details',
  handler: authed(async ({ params, notion }) => {
    const { id } = params;
    if (!id) {
      return { status: 400, body: { error: 'Missing page id' } };
    }
    const page = (await notion.pages.retrieve({ page_id: id })) as NotionPage;
    const due = page.properties?.Due?.date?.start ?? null;

    let project: string | null = null;
    const [firstRelation] = page.properties?.Project?.relation ?? [];
    if (firstRelation) {
      const projectPage = (await notion.pages.retrieve({
        page_id: firstRelation.id,
      })) as NotionPage;
      project = pageTitle(projectPage);
    }

    return { status: 200, body: { project, due } };
  }),
};

// ---------------------------------------------------------------------------
// PATCH /api/pages/:id/project
// Set (or clear, when projectId is null) a page's Project relation. Generic
// over tasks and notes — both databases carry a Project relation, and this
// always replaces rather than appends, matching "change project" rather than
// "add project". Body: { projectId: string | null }
// ---------------------------------------------------------------------------
const setPageProjectRoute: Route = {
  method: 'PATCH',
  path: '/api/pages/:id/project',
  handler: authed(async ({ params, body, notion }) => {
    const { id } = params;
    if (!id) {
      return { status: 400, body: { error: 'Missing page id' } };
    }
    const { projectId } = (body as { projectId?: unknown }) ?? {};
    if (projectId !== null && typeof projectId !== 'string') {
      return { status: 400, body: { error: 'Invalid "projectId" — expected a string or null' } };
    }
    const page = await notion.pages.update({
      page_id: id,
      properties: { Project: { relation: projectId ? [{ id: projectId }] : [] } },
    });
    return { status: 200, body: { id: page.id } };
  }),
};

// ---------------------------------------------------------------------------
// DELETE /api/pages/:id
// Move a page to the Notion Bin. Generic over tasks and notes — `pages.update`
// doesn't care which database a page belongs to, only the client decides
// what "delete" means for the item it's showing.
// ---------------------------------------------------------------------------
const deletePageRoute: Route = {
  method: 'DELETE',
  path: '/api/pages/:id',
  handler: authed(async ({ params, notion }) => {
    const { id } = params;
    if (!id) {
      return { status: 400, body: { error: 'Missing page id' } };
    }
    const page = await notion.pages.update({
      page_id: id,
      in_trash: true,
    });
    return { status: 200, body: { id: page.id } };
  }),
};

// ---------------------------------------------------------------------------
// GET /api/pages/:id/markdown
// GET /api/pages/:id
//
// Straight forwards of the two Notion endpoints the page reader needs. Both
// hand back Notion's own response untouched — turning the markdown into
// display text, and reading the Description-property fallback for a page
// with no body at all, both happen in the glasses app (see its
// page-loader.ts and glasses/markdown-to-pages.ts).
//
// The markdown endpoint isn't in the @notionhq/client SDK (installed at
// 2.3.0) yet, so it goes through the client's own generic `request()` — the
// same call the SDK's typed methods build on, so auth/retries/base-URL still
// come from the shared per-tenant Client. Verified against this workspace: no
// Notion-Version override is needed, so the rest of the API (created against
// the SDK's pinned 2022-06-28) is unaffected.
// ---------------------------------------------------------------------------
const pageMarkdownRoute: Route = {
  method: 'GET',
  path: '/api/pages/:id/markdown',
  handler: authed(async ({ params, notion }) => {
    const { id } = params;
    if (!id) {
      return { status: 400, body: { error: 'Missing page id' } };
    }
    const response = await notion.request({ path: `pages/${id}/markdown`, method: 'get' });
    return { status: 200, body: response };
  }),
};

const pageRoute: Route = {
  method: 'GET',
  path: '/api/pages/:id',
  handler: authed(async ({ params, notion }) => {
    const { id } = params;
    if (!id) {
      return { status: 400, body: { error: 'Missing page id' } };
    }
    const page = await notion.pages.retrieve({ page_id: id });
    return { status: 200, body: page };
  }),
};

// ---------------------------------------------------------------------------
// GET /api/databases
// Databases the integration token can see, for the settings form's database
// picker — run before any DB id is known, so this is 'token'-auth rather
// than the usual full-tenant gate. Loops on Notion's search pagination so an
// integration shared with >100 databases still gets a complete list.
//
// Notion's unfiltered search is not guaranteed to be complete: it once
// returned only three unrelated databases for a token that could read the
// Ultimate Brain ones. So the template's own databases are also searched by
// name, in parallel, and merged in. Each hit carries its `properties`, which
// is what lets the picker's fit check tell a same-named database (another
// "Tasks" or "Projects") from the real one.
// ---------------------------------------------------------------------------

/** The Ultimate Brain template's database names. Searched for on top of the plain listing. */
const TEMPLATE_DATABASE_NAMES = ['Tasks', 'Notes', 'Projects', 'Tags'];

const listDatabasesRoute: Route = {
  method: 'GET',
  path: '/api/databases',
  auth: 'token',
  handler: tokenAuthed(async ({ notion }) => {
    try {
      // Every page of one database search; `query` narrows it to a name.
      const searchDatabases = async (query?: string) => {
        const pages: Awaited<ReturnType<typeof notion.search>>[] = [];
        let cursor: string | undefined;
        do {
          const response = await notion.search({
            query,
            filter: { property: 'object', value: 'database' },
            page_size: 100,
            start_cursor: cursor,
          });
          pages.push(response);
          cursor = response.has_more ? (response.next_cursor ?? undefined) : undefined;
        } while (cursor);
        return pages;
      };

      const [listing, ...byName] = await Promise.all([
        searchDatabases(),
        // A failed by-name search must not fail the picker; only the plain listing can.
        ...TEMPLATE_DATABASE_NAMES.map((name) => searchDatabases(name).catch(() => [])),
      ]);

      const seen = new Set<string>();
      const databases: ReturnType<typeof databaseToSummary>[] = [];
      for (const response of [listing, ...byName].flat()) {
        for (const result of response.results) {
          if (result.object !== 'database' || !('title' in result) || seen.has(result.id)) continue;
          seen.add(result.id);
          databases.push(databaseToSummary(result));
        }
      }
      return { status: 200, body: { databases } };
    } catch (err) {
      // Distinguish "bad token" from a genuine server error, so the settings
      // form can show a token-specific message instead of a generic failure.
      if (isNotionClientError(err) && 'code' in err && err.code === APIErrorCode.Unauthorized) {
        return { status: 401, body: { error: 'Invalid Notion token' } };
      }
      throw err;
    }
  }),
};

// ---------------------------------------------------------------------------
// Dashboard widget (apps/glasses/public/widget/)
//
// POST /api/widget/token — the plugin trades its tenant config for a sealed
// token and saves it where the widget's config reads it.
// GET /api/widget/list?token=…&list=… — called by the Even phone app on the
// widget's refresh interval. Runs the chosen list's query (widget-lists.ts,
// one page) and returns it as display strings: see widget-format.ts for why
// that formatting lives here.
// ---------------------------------------------------------------------------

const widgetTokenRoute: Route = {
  method: 'POST',
  path: '/api/widget/token',
  handler: authed(async (ctx) => {
    const key = widgetKey();
    if (!key || !ctx.tenant) return WIDGET_UNAVAILABLE;
    return { status: 200, body: { token: sealTenant(ctx.tenant, key) } };
  }),
};

async function serveWidgetList(ctx: AuthedContext, rawList: string | undefined) {
  const list = resolveWidgetList(rawList);
  if (!list) return { status: 400, body: { error: 'Unknown widget list' } };
  const source = WIDGET_LIST_SOURCES[list];
  const response = await queryView(ctx, source.view, source.dbKey);
  const items = (response.results as unknown as NotionPage[]).map(source.toItem);
  return { status: 200, body: formatWidgetList(source, items, response.has_more) };
}

const widgetListRoute: Route = {
  method: 'GET',
  path: '/api/widget/list',
  auth: 'widget',
  handler: authed((ctx) => serveWidgetList(ctx, ctx.widgetList)),
};

// The 2.13.x widget's endpoint, from before the list was a choice. Installed copies keep calling
// it until they update, so it stays — always the Inbox. Remove once no 2.13.x is left installed.
const widgetInboxRoute: Route = {
  method: 'GET',
  path: '/api/widget/inbox',
  auth: 'widget',
  handler: authed((ctx) => serveWidgetList(ctx, 'inbox')),
};

export const ROUTES: Route[] = [
  ...buildViewRoutes('tasks', 'tasks', TASK_VIEWS, 'tasks', pageToTask),
  ...buildViewRoutes('notes', 'notes', NOTE_VIEWS, 'notes', pageToNote),
  ...buildViewRoutes('projects', 'projects', PROJECT_VIEWS, 'projects', pageToProject),
  ...buildViewRoutes('tags', 'tags', TAG_VIEWS, 'tags', pageToTag),
  tasksForProjectRoute,
  notesForProjectRoute,
  notesForTagRoute,
  createTaskRoute,
  markTaskDoneRoute,
  setTaskDueRoute,
  pageDetailsRoute,
  setPageProjectRoute,
  deletePageRoute,
  pageMarkdownRoute,
  pageRoute,
  listDatabasesRoute,
  widgetTokenRoute,
  widgetListRoute,
  widgetInboxRoute,
];
