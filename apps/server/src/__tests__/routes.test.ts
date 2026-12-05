import { randomBytes } from 'node:crypto';
import { APIErrorCode, APIResponseError, type Client, RequestTimeoutError } from '@notionhq/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Route, RouteContext } from '../routes';
import { invokeRoute, ROUTES } from '../routes';
import type { Tenant, TenantDb } from '../tenant';
import { unsealTenant } from '../widget-token';

const db: TenantDb = {
  tasks: 'tasks-db',
  notes: 'notes-db',
  projects: 'projects-db',
  tags: 'tags-db',
};

function route(method: Route['method'], path: string): Route {
  const r = ROUTES.find((r) => r.method === method && r.path === path);
  if (!r) throw new Error(`route ${method} ${path} not found`);
  return r;
}

/** Build a fake Notion client whose methods are vitest mocks. */
function fakeNotion() {
  return {
    databases: { query: vi.fn() },
    pages: { create: vi.fn(), update: vi.fn(), retrieve: vi.fn() },
    search: vi.fn(),
    // The generic escape hatch the markdown route uses — the SDK (installed
    // at 2.3.0) has no typed method for that endpoint yet.
    request: vi.fn(),
  };
}

function ctx(
  notion: ReturnType<typeof fakeNotion>,
  overrides: Partial<RouteContext> = {},
): RouteContext {
  return { params: {}, body: undefined, notion: notion as unknown as Client, db, ...overrides };
}

const titlePage = (id: string, name: string, extra: Record<string, unknown> = {}) => ({
  id,
  properties: { Name: { title: [{ plain_text: name }] }, ...extra },
});

// Silence the handlers' console.error/console.log noise.
beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('view routes', () => {
  it('queries the tenant database and maps results', async () => {
    const notion = fakeNotion();
    notion.databases.query.mockResolvedValue({
      results: [titlePage('t1', 'Task 1', { Status: { status: { name: 'Todo' } } })],
      has_more: false,
      next_cursor: null,
    });

    const res = await route('GET', '/api/tasks/inbox').handler(ctx(notion));

    expect(notion.databases.query).toHaveBeenCalledWith(
      expect.objectContaining({ database_id: 'tasks-db', page_size: 100, start_cursor: undefined }),
    );
    expect(res).toEqual({
      status: 200,
      body: {
        tasks: [{ id: 't1', name: 'Task 1', dueDate: undefined, status: 'Todo' }],
        hasMore: false,
        nextCursor: null,
      },
    });
  });

  it('forwards a cursor to resume a query, and surfaces the next one', async () => {
    const notion = fakeNotion();
    notion.databases.query.mockResolvedValue({
      results: [titlePage('t2', 'Task 2')],
      has_more: true,
      next_cursor: 'cursor-2',
    });

    const res = await route('GET', '/api/tasks/inbox').handler(ctx(notion, { cursor: 'cursor-1' }));

    expect(notion.databases.query).toHaveBeenCalledWith(
      expect.objectContaining({ start_cursor: 'cursor-1' }),
    );
    expect(res).toMatchObject({ body: { hasMore: true, nextCursor: 'cursor-2' } });
  });

  it('returns 500 with the error message when the query rejects', async () => {
    const notion = fakeNotion();
    notion.databases.query.mockRejectedValue(new Error('notion down'));

    const res = await invokeRoute(route('GET', '/api/tasks/inbox'), ctx(notion));

    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: 'notion down', code: 'unhandled_error' });
  });
});

describe('notes views without a Content relation (issue #54)', () => {
  const CONTENT_VIEWS = ['inbox', 'by-tag', 'notes', 'by-project'];

  /** The filter the route sent to Notion, as JSON, for a substring check on property names. */
  async function sentFilter(path: string, overrides: Partial<RouteContext> = {}): Promise<string> {
    const notion = fakeNotion();
    notion.databases.query.mockResolvedValue({ results: [], has_more: false, next_cursor: null });
    await route('GET', path).handler(ctx(notion, overrides));
    return JSON.stringify(notion.databases.query.mock.calls[0]?.[0].filter);
  }

  for (const view of CONTENT_VIEWS) {
    it(`drops the Content clause from notes/${view} when the database lacks it`, async () => {
      const filter = await sentFilter(`/api/notes/${view}`, { notesHasContent: false });
      expect(filter).not.toContain('"Content"');
      expect(filter).toContain('"Archived"'); // the rest of the view's filter is still sent
    });

    it(`still filters notes/${view} on Content when the flag is absent`, async () => {
      expect(await sentFilter(`/api/notes/${view}`)).toContain('"Content"');
    });
  }

  it('sends the notes inbox filter exactly as before, minus only the Content clause', async () => {
    const withContent = JSON.parse(await sentFilter('/api/notes/inbox'));
    const without = JSON.parse(await sentFilter('/api/notes/inbox', { notesHasContent: false }));
    expect(without.and).toEqual(
      withContent.and.filter((c: { property?: string }) => c.property !== 'Content'),
    );
  });
});

describe('invokeRoute status passthrough', () => {
  it('keeps a 400 validation_error as 400, not 500', async () => {
    const notion = fakeNotion();
    notion.databases.query.mockRejectedValue(
      new APIResponseError({
        code: APIErrorCode.ValidationError,
        status: 400,
        message: 'Could not find sort property with name or id: Meta',
        headers: new Headers(),
        rawBodyText: '',
      }),
    );

    const res = await invokeRoute(route('GET', '/api/projects/all'), ctx(notion));

    expect(res).toEqual({
      status: 400,
      body: {
        error: 'Could not find sort property with name or id: Meta',
        code: 'validation_error',
      },
      errorCode: 'validation_error',
    });
  });

  it('keeps a 404 object_not_found as 404', async () => {
    const notion = fakeNotion();
    notion.databases.query.mockRejectedValue(
      new APIResponseError({
        code: APIErrorCode.ObjectNotFound,
        status: 404,
        message: 'Could not find database',
        headers: new Headers(),
        rawBodyText: '',
      }),
    );

    const res = await invokeRoute(route('GET', '/api/projects/all'), ctx(notion));

    expect(res.status).toBe(404);
    expect(res.errorCode).toBe('object_not_found');
  });

  it('keeps a 429 rate_limited as 429', async () => {
    const notion = fakeNotion();
    notion.databases.query.mockRejectedValue(
      new APIResponseError({
        code: APIErrorCode.RateLimited,
        status: 429,
        message: 'Too many requests',
        headers: new Headers(),
        rawBodyText: '',
      }),
    );

    const res = await invokeRoute(route('GET', '/api/projects/all'), ctx(notion));

    expect(res.status).toBe(429);
  });

  it('falls back to 500 for a plain Error with no HTTP status', async () => {
    const notion = fakeNotion();
    notion.databases.query.mockRejectedValue(new Error('boom'));

    const res = await invokeRoute(route('GET', '/api/projects/all'), ctx(notion));

    expect(res.status).toBe(500);
    expect(res.errorCode).toBe('unhandled_error');
  });

  it('falls back to 500 for a Notion client error with no HTTP status (timeout)', async () => {
    const notion = fakeNotion();
    notion.databases.query.mockRejectedValue(new RequestTimeoutError('timed out'));

    const res = await invokeRoute(route('GET', '/api/projects/all'), ctx(notion));

    expect(res.status).toBe(500);
  });
});

describe('POST /api/tasks (create)', () => {
  it('rejects a missing name with 400', async () => {
    const notion = fakeNotion();
    const res = await route('POST', '/api/tasks').handler(ctx(notion, { body: {} }));
    expect(res.status).toBe(400);
    expect(notion.pages.create).not.toHaveBeenCalled();
  });

  it('creates a task in the tenant tasks db', async () => {
    const notion = fakeNotion();
    notion.pages.create.mockResolvedValue({ id: 'new-id' });

    const res = await route('POST', '/api/tasks').handler(
      ctx(notion, { body: { name: 'Buy milk' } }),
    );

    expect(notion.pages.create).toHaveBeenCalledWith(
      expect.objectContaining({
        parent: { database_id: 'tasks-db' },
        properties: { Name: { title: [{ text: { content: 'Buy milk' } }] } },
      }),
    );
    expect(res).toEqual({ status: 200, body: { id: 'new-id', name: 'Buy milk' } });
  });
});

describe('PATCH /api/tasks/:id/done', () => {
  it('marks the task Done', async () => {
    const notion = fakeNotion();
    notion.pages.update.mockResolvedValue({ id: 't1' });

    const res = await route('PATCH', '/api/tasks/:id/done').handler(
      ctx(notion, { params: { id: 't1' } }),
    );

    expect(notion.pages.update).toHaveBeenCalledWith({
      page_id: 't1',
      properties: { Status: { status: { name: 'Done' } } },
    });
    expect(res).toEqual({ status: 200, body: { id: 't1' } });
  });
});

describe('PATCH /api/tasks/:id/due', () => {
  it('sets the due date', async () => {
    const notion = fakeNotion();
    notion.pages.update.mockResolvedValue({ id: 't1' });

    const res = await route('PATCH', '/api/tasks/:id/due').handler(
      ctx(notion, { params: { id: 't1' }, body: { date: '2026-07-06' } }),
    );

    expect(notion.pages.update).toHaveBeenCalledWith({
      page_id: 't1',
      properties: { Due: { date: { start: '2026-07-06' } } },
    });
    expect(res).toEqual({ status: 200, body: { id: 't1' } });
  });

  it('clears the due date when date is null', async () => {
    const notion = fakeNotion();
    notion.pages.update.mockResolvedValue({ id: 't1' });

    const res = await route('PATCH', '/api/tasks/:id/due').handler(
      ctx(notion, { params: { id: 't1' }, body: { date: null } }),
    );

    expect(notion.pages.update).toHaveBeenCalledWith({
      page_id: 't1',
      properties: { Due: { date: null } },
    });
    expect(res.status).toBe(200);
  });

  it('rejects a malformed date with 400', async () => {
    const notion = fakeNotion();

    const res = await route('PATCH', '/api/tasks/:id/due').handler(
      ctx(notion, { params: { id: 't1' }, body: { date: 'not-a-date' } }),
    );

    expect(res.status).toBe(400);
    expect(notion.pages.update).not.toHaveBeenCalled();
  });

  it('rejects a missing date field with 400', async () => {
    const notion = fakeNotion();

    const res = await route('PATCH', '/api/tasks/:id/due').handler(
      ctx(notion, { params: { id: 't1' }, body: {} }),
    );

    expect(res.status).toBe(400);
    expect(notion.pages.update).not.toHaveBeenCalled();
  });
});

describe('PATCH /api/pages/:id/project', () => {
  it('sets the project relation', async () => {
    const notion = fakeNotion();
    notion.pages.update.mockResolvedValue({ id: 't1' });

    const res = await route('PATCH', '/api/pages/:id/project').handler(
      ctx(notion, { params: { id: 't1' }, body: { projectId: 'p1' } }),
    );

    expect(notion.pages.update).toHaveBeenCalledWith({
      page_id: 't1',
      properties: { Project: { relation: [{ id: 'p1' }] } },
    });
    expect(res).toEqual({ status: 200, body: { id: 't1' } });
  });

  it('clears the project relation when projectId is null', async () => {
    const notion = fakeNotion();
    notion.pages.update.mockResolvedValue({ id: 't1' });

    const res = await route('PATCH', '/api/pages/:id/project').handler(
      ctx(notion, { params: { id: 't1' }, body: { projectId: null } }),
    );

    expect(notion.pages.update).toHaveBeenCalledWith({
      page_id: 't1',
      properties: { Project: { relation: [] } },
    });
    expect(res.status).toBe(200);
  });

  it('rejects a non-string, non-null projectId with 400', async () => {
    const notion = fakeNotion();

    const res = await route('PATCH', '/api/pages/:id/project').handler(
      ctx(notion, { params: { id: 't1' }, body: { projectId: 42 } }),
    );

    expect(res.status).toBe(400);
    expect(notion.pages.update).not.toHaveBeenCalled();
  });

  it('rejects a missing id with 400', async () => {
    const notion = fakeNotion();

    const res = await route('PATCH', '/api/pages/:id/project').handler(
      ctx(notion, { params: {}, body: { projectId: 'p1' } }),
    );

    expect(res.status).toBe(400);
    expect(notion.pages.update).not.toHaveBeenCalled();
  });

  it('works for a note id exactly the same way', async () => {
    const notion = fakeNotion();
    notion.pages.update.mockResolvedValue({ id: 'n1' });

    const res = await route('PATCH', '/api/pages/:id/project').handler(
      ctx(notion, { params: { id: 'n1' }, body: { projectId: 'p1' } }),
    );

    expect(res.status).toBe(200);
  });
});

describe('DELETE /api/pages/:id', () => {
  it('moves the page to the trash', async () => {
    const notion = fakeNotion();
    notion.pages.update.mockResolvedValue({ id: 't1' });

    const res = await route('DELETE', '/api/pages/:id').handler(
      ctx(notion, { params: { id: 't1' } }),
    );

    expect(notion.pages.update).toHaveBeenCalledWith({ page_id: 't1', in_trash: true });
    expect(res).toEqual({ status: 200, body: { id: 't1' } });
  });

  it('works for a note id exactly the same way — the route has no notion of "task"', async () => {
    const notion = fakeNotion();
    notion.pages.update.mockResolvedValue({ id: 'n1' });

    const res = await route('DELETE', '/api/pages/:id').handler(
      ctx(notion, { params: { id: 'n1' } }),
    );

    expect(res).toEqual({ status: 200, body: { id: 'n1' } });
  });
});

describe('GET /api/pages/:id/details', () => {
  it('resolves the project relation name and due date', async () => {
    const notion = fakeNotion();
    notion.pages.retrieve
      .mockResolvedValueOnce({
        properties: {
          Due: { date: { start: '2026-07-01' } },
          Project: { relation: [{ id: 'p1' }] },
        },
      })
      .mockResolvedValueOnce(titlePage('p1', 'Website'));

    const res = await route('GET', '/api/pages/:id/details').handler(
      ctx(notion, { params: { id: 't1' } }),
    );

    expect(res).toEqual({ status: 200, body: { project: 'Website', due: '2026-07-01' } });
    expect(notion.pages.retrieve).toHaveBeenCalledTimes(2);
  });

  it('returns null project when there is no relation', async () => {
    const notion = fakeNotion();
    notion.pages.retrieve.mockResolvedValueOnce({
      properties: { Due: { date: { start: '2026-07-01' } }, Project: { relation: [] } },
    });

    const res = await route('GET', '/api/pages/:id/details').handler(
      ctx(notion, { params: { id: 't1' } }),
    );

    expect(res).toEqual({ status: 200, body: { project: null, due: '2026-07-01' } });
    expect(notion.pages.retrieve).toHaveBeenCalledTimes(1);
  });

  it('resolves a project for a note the same way — Notes carry a Project relation too', async () => {
    const notion = fakeNotion();
    notion.pages.retrieve
      .mockResolvedValueOnce({ properties: { Project: { relation: [{ id: 'p1' }] } } })
      .mockResolvedValueOnce(titlePage('p1', 'Website'));

    const res = await route('GET', '/api/pages/:id/details').handler(
      ctx(notion, { params: { id: 'n1' } }),
    );

    // Notes have no Due property at all — reading it off the page object is
    // just `undefined`, which the route already normalises to `due: null`.
    expect(res).toEqual({ status: 200, body: { project: 'Website', due: null } });
  });
});

describe('GET /api/tasks/for-project/:projectId/:status', () => {
  it('filters to the To Do status option, server-side', async () => {
    const notion = fakeNotion();
    notion.databases.query.mockResolvedValue({
      results: [titlePage('b', 'B', { Status: { status: { name: 'To Do' } } })],
    });

    const res = (await route('GET', '/api/tasks/for-project/:projectId/:status').handler(
      ctx(notion, { params: { projectId: 'p1', status: 'todo' } }),
    )) as { status: number; body: { tasks: { id: string }[] } };

    expect(notion.databases.query).toHaveBeenCalledWith(
      expect.objectContaining({
        filter: {
          and: [
            { property: 'Project', relation: { contains: 'p1' } },
            { property: 'Status', status: { equals: 'To Do' } },
          ],
        },
      }),
    );
    expect(res.body.tasks.map((t) => t.id)).toEqual(['b']);
  });

  it('filters to the Done status option, server-side', async () => {
    const notion = fakeNotion();
    notion.databases.query.mockResolvedValue({
      results: [titlePage('a', 'A', { Status: { status: { name: 'Done' } } })],
    });

    const res = (await route('GET', '/api/tasks/for-project/:projectId/:status').handler(
      ctx(notion, { params: { projectId: 'p1', status: 'done' } }),
    )) as { status: number; body: { tasks: { id: string }[] } };

    expect(notion.databases.query).toHaveBeenCalledWith(
      expect.objectContaining({
        filter: {
          and: [
            { property: 'Project', relation: { contains: 'p1' } },
            { property: 'Status', status: { equals: 'Done' } },
          ],
        },
      }),
    );
    expect(res.body.tasks.map((t) => t.id)).toEqual(['a']);
  });

  it('400s on an unrecognized status segment', async () => {
    const notion = fakeNotion();

    const res = await route('GET', '/api/tasks/for-project/:projectId/:status').handler(
      ctx(notion, { params: { projectId: 'p1', status: 'bogus' } }),
    );

    expect(res.status).toBe(400);
    expect(notion.databases.query).not.toHaveBeenCalled();
  });
});

describe('GET /api/notes/for-tag/:tagId', () => {
  it('filters non-archived notes by the Tag relation, server-side', async () => {
    const notion = fakeNotion();
    notion.databases.query.mockResolvedValue({
      results: [titlePage('n1', 'Design notes')],
      has_more: false,
      next_cursor: null,
    });

    const res = (await route('GET', '/api/notes/for-tag/:tagId').handler(
      ctx(notion, { params: { tagId: 'g1' } }),
    )) as { status: number; body: { notes: { id: string }[] } };

    expect(notion.databases.query).toHaveBeenCalledWith(
      expect.objectContaining({
        database_id: 'notes-db',
        filter: {
          and: [
            { property: 'Archived', checkbox: { equals: false } },
            { property: 'Tag', relation: { contains: 'g1' } },
          ],
        },
      }),
    );
    expect(res.body.notes.map((n) => n.id)).toEqual(['n1']);
  });
});

describe('GET /api/projects/* status filters', () => {
  it('doing filters to the Doing status option', async () => {
    const notion = fakeNotion();
    notion.databases.query.mockResolvedValue({ results: [titlePage('p1', 'Kitchen')] });

    await route('GET', '/api/projects/doing').handler(ctx(notion));

    expect(notion.databases.query).toHaveBeenCalledWith(
      expect.objectContaining({
        filter: {
          and: [
            { property: 'Archived', checkbox: { equals: false } },
            { property: 'Status', status: { equals: 'Doing' } },
          ],
        },
      }),
    );
  });

  it('ongoing filters to the Ongoing status option', async () => {
    const notion = fakeNotion();
    notion.databases.query.mockResolvedValue({ results: [titlePage('p2', 'Garage')] });

    await route('GET', '/api/projects/ongoing').handler(ctx(notion));

    expect(notion.databases.query).toHaveBeenCalledWith(
      expect.objectContaining({
        filter: {
          and: [
            { property: 'Archived', checkbox: { equals: false } },
            { property: 'Status', status: { equals: 'Ongoing' } },
          ],
        },
      }),
    );
  });

  it('on-hold filters to the On Hold status option', async () => {
    const notion = fakeNotion();
    notion.databases.query.mockResolvedValue({ results: [titlePage('p3', 'Backyard')] });

    await route('GET', '/api/projects/on-hold').handler(ctx(notion));

    expect(notion.databases.query).toHaveBeenCalledWith(
      expect.objectContaining({
        filter: {
          and: [
            { property: 'Archived', checkbox: { equals: false } },
            { property: 'Status', status: { equals: 'On Hold' } },
          ],
        },
      }),
    );
  });

  it('done filters to the Done status option', async () => {
    const notion = fakeNotion();
    notion.databases.query.mockResolvedValue({ results: [titlePage('p4', 'Deck')] });

    await route('GET', '/api/projects/done').handler(ctx(notion));

    expect(notion.databases.query).toHaveBeenCalledWith(
      expect.objectContaining({
        filter: {
          and: [
            { property: 'Archived', checkbox: { equals: false } },
            { property: 'Status', status: { equals: 'Done' } },
          ],
        },
      }),
    );
  });
});

// These two are pure forwards — the glasses app turns the markdown into
// display text, and reads the Description fallback — so the only thing to
// assert is that nothing is transformed on the way through, in either
// direction.
describe('GET /api/pages/:id/markdown', () => {
  it("hands back Notion's markdown response untouched", async () => {
    const notion = fakeNotion();
    const markdownResponse = {
      object: 'page_markdown',
      id: 'p1',
      markdown: '# Heading\n- a bullet',
      truncated: false,
      unknown_block_ids: [],
    };
    notion.request.mockResolvedValue(markdownResponse);

    const res = await route('GET', '/api/pages/:id/markdown').handler(
      ctx(notion, { params: { id: 'p1' } }),
    );

    // Goes through the SDK's generic request() rather than a typed method —
    // @notionhq/client (installed at 2.3.0) has no dedicated markdown method
    // yet, and this is the same call its typed methods build on.
    expect(notion.request).toHaveBeenCalledWith({ path: 'pages/p1/markdown', method: 'get' });
    expect(res).toEqual({ status: 200, body: markdownResponse });
  });
});

describe('GET /api/databases', () => {
  const databasePage = (id: string, name: string) => ({
    object: 'database',
    id,
    title: [{ plain_text: name }],
  });

  it('maps a single page of results', async () => {
    const notion = fakeNotion();
    notion.search.mockResolvedValue({
      results: [databasePage('d1', 'Tasks'), databasePage('d2', 'Notes')],
      has_more: false,
      next_cursor: null,
    });

    const res = await route('GET', '/api/databases').handler(ctx(notion));

    expect(notion.search).toHaveBeenCalledWith(
      expect.objectContaining({ filter: { property: 'object', value: 'database' } }),
    );
    expect(res).toEqual({
      status: 200,
      body: {
        databases: [
          { id: 'd1', name: 'Tasks' },
          { id: 'd2', name: 'Notes' },
        ],
      },
    });
  });

  /**
   * The route runs a plain listing plus one search per template name, all through
   * `notion.search`, so the mock answers by `query` (and `start_cursor`) rather than by call order.
   */
  function searchBy(
    notion: ReturnType<typeof fakeNotion>,
    answers: { query?: string; cursor?: string; results: unknown[]; next?: string }[],
  ) {
    notion.search.mockImplementation(
      ({ query, start_cursor }: { query?: string; start_cursor?: string }) => {
        const hit = answers.find((a) => a.query === query && a.cursor === start_cursor);
        return Promise.resolve({
          results: hit?.results ?? [],
          has_more: hit?.next !== undefined,
          next_cursor: hit?.next ?? null,
        });
      },
    );
  }

  it('loops across pages and concatenates results', async () => {
    const notion = fakeNotion();
    searchBy(notion, [
      { results: [databasePage('d1', 'Tasks')], next: 'cursor-2' },
      { cursor: 'cursor-2', results: [databasePage('d2', 'Notes')] },
    ]);

    const res = (await route('GET', '/api/databases').handler(ctx(notion))) as {
      body: { databases: { id: string }[] };
    };

    expect(notion.search).toHaveBeenCalledWith(
      expect.objectContaining({ start_cursor: 'cursor-2' }),
    );
    expect(res.body.databases.map((d) => d.id)).toEqual(['d1', 'd2']);
  });

  it('also searches each template database by name, with the same database filter', async () => {
    const notion = fakeNotion();
    searchBy(notion, []);

    await route('GET', '/api/databases').handler(ctx(notion));

    for (const query of ['Tasks', 'Notes', 'Projects', 'Tags']) {
      expect(notion.search).toHaveBeenCalledWith(
        expect.objectContaining({
          query,
          filter: { property: 'object', value: 'database' },
        }),
      );
    }
  });

  // Regression: Notion's plain listing once omitted databases the token could read; a search by
  // name still found them.
  it('lists a database the plain listing omitted but a search by name finds', async () => {
    const notion = fakeNotion();
    searchBy(notion, [
      { results: [databasePage('other', 'Rollup')] },
      { query: 'Tasks', results: [databasePage('tasks-db', 'Tasks')] },
    ]);

    const res = (await route('GET', '/api/databases').handler(ctx(notion))) as {
      body: { databases: { id: string }[] };
    };

    expect(res.body.databases.map((d) => d.id)).toEqual(['other', 'tasks-db']);
  });

  it('lists a database found by both the plain listing and a name search once', async () => {
    const notion = fakeNotion();
    searchBy(notion, [
      { results: [databasePage('tasks-db', 'Tasks')] },
      { query: 'Tasks', results: [databasePage('tasks-db', 'Tasks')] },
    ]);

    const res = (await route('GET', '/api/databases').handler(ctx(notion))) as {
      body: { databases: { id: string }[] };
    };

    expect(res.body.databases.map((d) => d.id)).toEqual(['tasks-db']);
  });

  it('keeps same-named databases apart, each with the properties the fit check needs', async () => {
    const notion = fakeNotion();
    const withProps = (id: string, props: Record<string, { type: string }>) => ({
      ...databasePage(id, 'Tasks'),
      properties: props,
    });
    searchBy(notion, [
      {
        query: 'Tasks',
        results: [
          withProps('real', { Name: { type: 'title' }, 'My Day': { type: 'checkbox' } }),
          withProps('lookalike', { 'Task name': { type: 'title' } }),
        ],
      },
    ]);

    const res = (await route('GET', '/api/databases').handler(ctx(notion))) as {
      body: { databases: { id: string; properties?: Record<string, string> }[] };
    };

    expect(res.body.databases).toEqual([
      { id: 'real', name: 'Tasks', properties: { Name: 'title', 'My Day': 'checkbox' } },
      { id: 'lookalike', name: 'Tasks', properties: { 'Task name': 'title' } },
    ]);
  });

  it('still answers when one search by name fails', async () => {
    const notion = fakeNotion();
    notion.search.mockImplementation(({ query }: { query?: string }) =>
      query === 'Notes'
        ? Promise.reject(new Error('notion hiccup'))
        : Promise.resolve({
            results: query === undefined ? [databasePage('d1', 'Rollup')] : [],
            has_more: false,
            next_cursor: null,
          }),
    );

    const res = await route('GET', '/api/databases').handler(ctx(notion));

    expect(res).toEqual({ status: 200, body: { databases: [{ id: 'd1', name: 'Rollup' }] } });
  });

  it('fails when the plain listing fails, even if the name searches succeed', async () => {
    const notion = fakeNotion();
    notion.search.mockImplementation(({ query }: { query?: string }) =>
      query === undefined
        ? Promise.reject(new Error('notion down'))
        : Promise.resolve({ results: [databasePage('d1', 'Tasks')], has_more: false }),
    );

    const res = await invokeRoute(route('GET', '/api/databases'), ctx(notion));

    expect(res.status).toBe(500);
  });

  it('skips a partial database result with no title', async () => {
    const notion = fakeNotion();
    notion.search.mockResolvedValue({
      results: [{ object: 'database', id: 'd1', properties: {} }, databasePage('d2', 'Notes')],
      has_more: false,
      next_cursor: null,
    });

    const res = (await route('GET', '/api/databases').handler(ctx(notion))) as {
      body: { databases: { id: string }[] };
    };

    expect(res.body.databases.map((d) => d.id)).toEqual(['d2']);
  });

  it('maps an unauthorized Notion error to a 401', async () => {
    const notion = fakeNotion();
    notion.search.mockRejectedValue(
      new APIResponseError({
        code: APIErrorCode.Unauthorized,
        status: 401,
        message: 'API token is invalid.',
        headers: new Headers(),
        rawBodyText: '',
      }),
    );

    const res = await route('GET', '/api/databases').handler(ctx(notion));

    expect(res).toEqual({ status: 401, body: { error: 'Invalid Notion token' } });
  });

  it('lets a non-auth error fall through to the 500 boundary', async () => {
    const notion = fakeNotion();
    notion.search.mockRejectedValue(new Error('notion down'));

    const res = await invokeRoute(route('GET', '/api/databases'), ctx(notion));

    // The message goes back to the caller; `errorCode` is the log-safe half
    // that never quotes IDs or titles (see lambda/logger.ts).
    expect(res).toEqual({
      status: 500,
      body: { error: 'notion down', code: 'unhandled_error' },
      errorCode: 'unhandled_error',
    });
  });
});

describe('GET /api/pages/:id', () => {
  it("hands back Notion's page object untouched", async () => {
    const notion = fakeNotion();
    const page = { object: 'page', id: 'p1', properties: { Description: { rich_text: [] } } };
    notion.pages.retrieve.mockResolvedValue(page);

    const res = await route('GET', '/api/pages/:id').handler(ctx(notion, { params: { id: 'p1' } }));

    expect(notion.pages.retrieve).toHaveBeenCalledWith({ page_id: 'p1' });
    expect(res).toEqual({ status: 200, body: page });
  });
});

describe('widget routes', () => {
  const key = randomBytes(32);
  const tenant: Tenant = { token: 'ntn_secret', db, timeZone: 'Europe/Lisbon' };

  beforeEach(() => {
    vi.stubEnv('WIDGET_TOKEN_KEY', key.toString('base64'));
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  describe('POST /api/widget/token', () => {
    it('seals the requesting tenant into a token the widget route can open', async () => {
      const res = await route('POST', '/api/widget/token').handler(ctx(fakeNotion(), { tenant }));

      expect(res.status).toBe(200);
      const { token } = res.body as { token: string };
      expect(token).not.toContain(tenant.token);
      expect(unsealTenant(token, key)).toEqual(tenant);
    });

    it('answers 503 when the server has no widget key', async () => {
      vi.stubEnv('WIDGET_TOKEN_KEY', '');
      const res = await route('POST', '/api/widget/token').handler(ctx(fakeNotion(), { tenant }));
      expect(res.status).toBe(503);
    });
  });

  describe('GET /api/widget/inbox', () => {
    it('sends exactly the query the app sends for the Tasks Inbox', async () => {
      const app = fakeNotion();
      const widget = fakeNotion();
      for (const notion of [app, widget]) {
        notion.databases.query.mockResolvedValue({
          results: [],
          has_more: false,
          next_cursor: null,
        });
      }

      await route('GET', '/api/tasks/inbox').handler(ctx(app, { timeZone: 'Europe/Lisbon' }));
      await route('GET', '/api/widget/inbox').handler(ctx(widget, { timeZone: 'Europe/Lisbon' }));

      expect(widget.databases.query.mock.calls[0][0]).toEqual(app.databases.query.mock.calls[0][0]);
      expect(widget.databases.query).toHaveBeenCalledWith(
        expect.objectContaining({
          database_id: 'tasks-db',
          page_size: 100,
          start_cursor: undefined,
        }),
      );
    });

    it('returns the inbox as widget display strings', async () => {
      const notion = fakeNotion();
      notion.databases.query.mockResolvedValue({
        results: [titlePage('t1', 'Buy milk'), titlePage('t2', 'Call the bank')],
        has_more: false,
        next_cursor: null,
      });

      const res = await route('GET', '/api/widget/inbox').handler(ctx(notion));

      expect(res).toEqual({
        status: 200,
        body: {
          title: 'INBOX (2)',
          row1: '○ Buy milk',
          row2: '○ Call the bank',
          row3: ' ',
          row4: ' ',
          row5: ' ',
          row6: ' ',
          row7: ' ',
        },
      });
    });
  });

  describe('GET /api/widget/list', () => {
    function emptyNotion() {
      const notion = fakeNotion();
      notion.databases.query.mockResolvedValue({ results: [], has_more: false, next_cursor: null });
      return notion;
    }

    afterEach(() => {
      vi.useRealTimers();
    });

    it('serves the Inbox with exactly the query the app sends for it', async () => {
      const app = emptyNotion();
      const widget = emptyNotion();

      await route('GET', '/api/tasks/inbox').handler(ctx(app, { timeZone: 'Europe/Lisbon' }));
      await route('GET', '/api/widget/list').handler(
        ctx(widget, { timeZone: 'Europe/Lisbon', widgetList: 'inbox' }),
      );

      expect(widget.databases.query.mock.calls[0][0]).toEqual(app.databases.query.mock.calls[0][0]);
    });

    it('defaults to the Inbox when no list was picked', async () => {
      for (const widgetList of [undefined, '']) {
        const inbox = emptyNotion();
        const unset = emptyNotion();
        await route('GET', '/api/widget/list').handler(ctx(inbox, { widgetList: 'inbox' }));
        const res = await route('GET', '/api/widget/list').handler(ctx(unset, { widgetList }));

        expect(unset.databases.query.mock.calls[0][0]).toEqual(
          inbox.databases.query.mock.calls[0][0],
        );
        expect(res).toMatchObject({ status: 200, body: { title: 'INBOX (0)' } });
      }
    });

    it("serves Today: not done, due exactly today in the tenant's time zone", async () => {
      // 23:30 UTC on Dec 5 is already Dec 6 in Auckland.
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date('2026-12-05T23:30:00Z'));
      const notion = emptyNotion();

      const res = await route('GET', '/api/widget/list').handler(
        ctx(notion, { timeZone: 'Pacific/Auckland', widgetList: 'today' }),
      );

      expect(notion.databases.query).toHaveBeenCalledWith(
        expect.objectContaining({
          database_id: 'tasks-db',
          filter: {
            and: [
              { property: 'Status', status: { does_not_equal: 'Done' } },
              { property: 'Due', date: { equals: '2026-12-06' } },
            ],
          },
          page_size: 100,
          start_cursor: undefined,
        }),
      );
      expect(res).toMatchObject({
        status: 200,
        body: { title: 'TODAY (0)', row1: 'Nothing due today' },
      });
    });

    it('sorts Today the way the app sorts its Today view', async () => {
      const app = emptyNotion();
      const widget = emptyNotion();
      await route('GET', '/api/tasks/today').handler(ctx(app));
      await route('GET', '/api/widget/list').handler(ctx(widget, { widgetList: 'today' }));

      expect(widget.databases.query.mock.calls[0][0].sorts).toEqual(
        app.databases.query.mock.calls[0][0].sorts,
      );
    });

    it('answers 400 for a list it does not know, without querying Notion', async () => {
      const notion = emptyNotion();
      const res = await route('GET', '/api/widget/list').handler(
        ctx(notion, { widgetList: 'overdue' }),
      );

      expect(res).toEqual({ status: 400, body: { error: 'Unknown widget list' } });
      expect(notion.databases.query).not.toHaveBeenCalled();
    });

    it('keeps /api/widget/inbox serving the Inbox for 2.13.x widgets, whatever ?list= says', async () => {
      const notion = emptyNotion();
      const res = await route('GET', '/api/widget/inbox').handler(
        ctx(notion, { widgetList: 'today' }),
      );
      expect(res).toMatchObject({ status: 200, body: { title: 'INBOX (0)' } });
    });
  });
});
