import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DomUtils, parseDocument } from "htmlparser2";
import nextHeaders from "next/headers";
import nextCache from "next/cache";
import { RequestCookies } from "next/dist/compiled/@edge-runtime/cookies";
import { RequestCookiesAdapter } from "next/dist/server/web/spec-extension/adapters/request-cookies";
import { londonDayAfter, londonDayStart, snoozeDays } from "../apps/bolts/src/lib/idea-schedule";
import {
  getIdeaLabels, getIdeaPage, getOpenTodoPage, ideaPageArgs, ideaPageRequestSchema,
  openTodoPageArgs, searchQuerySchema, type IdeaPageRequest, type OpenTodoPage,
} from "../apps/bolts/src/lib/idea-feed";
import { IdeaList } from "../apps/bolts/src/components/idea-list";
import { IdeaDetail } from "../apps/bolts/src/components/idea-detail";
import SearchPage from "../apps/bolts/src/app/search/page";
import NewIdeaPage from "../apps/bolts/src/app/ideas/new/page";
import IdeasLayout from "../apps/bolts/src/app/ideas/layout";
import { createSessionCookieValue, SESSION_COOKIE_NAME } from "../apps/bolts/src/lib/auth";
import { getPrisma } from "../apps/bolts/src/lib/prisma";
import { Prisma, type Idea } from "../apps/bolts/src/generated/prisma/client";
import type { IdeaSummary } from "../apps/bolts/src/lib/ideas";
import { addEntry, archiveIdea, archiveIdeaAndReturn, createIdea, dismissIdea, loadIdeaPage, reactivateIdea, snoozeIdea, updateIdeaLabels, updateIdeaTitle } from "../apps/bolts/src/app/actions";

const ideaId = "cmivnlm9w0000356l5ih14d7z";
const dueRequest: IdeaPageRequest = { kind: "due", asOf: "2026-11-19T12:00:00.000Z", cursor: null };
const record = {
  id: ideaId, title: "A thought", labels: [], createdAt: new Date("2026-01-01T00:00:00Z"),
  updatedAt: new Date("2026-01-01T00:00:00Z"), deletedAt: null, archivedAt: null,
  dueAt: new Date("2026-01-01T00:00:00Z"), snoozeCount: 0, pendingDismissal: true,
};

test("snooze sequence expands to 60 days and stays capped", () => {
  assert.deepEqual(Array.from({ length: 9 }, (_, i) => snoozeDays(i)), [1, 3, 7, 14, 30, 60, 60, 60, 60]);
  for (const invalid of [-1, 0.5, NaN, Infinity]) assert.throws(() => snoozeDays(invalid));
});

test("calendar scheduling uses London midnight across DST, year and month boundaries", () => {
  const examples = [
    ["2026-11-19T23:59:59Z", 1, "2026-11-20T00:00:00.000Z"],
    ["2026-06-01T23:30:00Z", 1, "2026-06-02T23:00:00.000Z"],
    ["2026-03-28T12:00:00Z", 1, "2026-03-29T00:00:00.000Z"],
    ["2026-03-29T12:00:00Z", 1, "2026-03-29T23:00:00.000Z"],
    ["2026-10-24T12:00:00Z", 1, "2026-10-24T23:00:00.000Z"],
    ["2026-10-25T12:00:00Z", 1, "2026-10-26T00:00:00.000Z"],
    ["2026-12-31T12:00:00Z", 1, "2027-01-01T00:00:00.000Z"],
    ["2028-02-28T12:00:00Z", 1, "2028-02-29T00:00:00.000Z"],
    ["2026-03-01T12:00:00Z", 30, "2026-03-30T23:00:00.000Z"],
    ["2026-09-01T12:00:00Z", 60, "2026-10-31T00:00:00.000Z"],
  ] as const;
  for (const [now, days, expected] of examples) {
    assert.equal(londonDayAfter(new Date(now), days).toISOString(), expected);
  }
  assert.throws(() => londonDayAfter(new Date("invalid"), 1));
  assert.throws(() => londonDayAfter(new Date(), 0));
});

test("today's priority starts at London midnight, including DST transition days", () => {
  for (const [now, expected] of [
    ["2026-06-01T23:30:00Z", "2026-06-01T23:00:00.000Z"],
    ["2026-03-29T12:00:00Z", "2026-03-29T00:00:00.000Z"],
    ["2026-10-25T12:00:00Z", "2026-10-24T23:00:00.000Z"],
    ["2026-12-31T23:59:59Z", "2026-12-31T00:00:00.000Z"],
  ]) {
    assert.equal(londonDayStart(new Date(now)).toISOString(), expected);
  }
  assert.throws(() => londonDayStart(new Date("invalid")));
});

test("due query has a fixed cutoff and lexicographic timestamp/ID cursor, not an offset", () => {
  const cursor = { dueAt: "2026-11-18T00:00:00.000Z", createdAt: "2026-11-01T00:00:00.000Z", id: ideaId };
  const args = ideaPageArgs({ ...dueRequest, cursor });
  assert.equal(args.take, 11);
  assert.deepEqual(args.orderBy, [{ dueAt: "asc" }, { createdAt: "asc" }, { id: "asc" }]);
  assert.deepEqual(args.where.AND, [
    { deletedAt: null },
    { archivedAt: null, dueAt: { lte: new Date(dueRequest.asOf) }, createdAt: { lt: new Date("2026-11-19T00:00:00Z") } },
    { OR: [
      { dueAt: { gt: new Date(cursor.dueAt) } },
      { dueAt: new Date(cursor.dueAt), createdAt: { gt: new Date(cursor.createdAt) } },
      { dueAt: new Date(cursor.dueAt), createdAt: new Date(cursor.createdAt), id: { gt: ideaId } },
    ] },
  ]);
});

test("new-today query uses the fixed London day and descending creation-time/ID cursor", () => {
  const cursor = { dueAt: "2026-06-01T23:10:00.000Z", createdAt: "2026-06-01T23:10:00.000Z", id: ideaId };
  const asOf = "2026-06-01T23:30:00.000Z";
  const args = ideaPageArgs({ kind: "due", asOf, cursor }, true);
  assert.deepEqual(args.orderBy, [{ createdAt: "desc" }, { id: "desc" }]);
  assert.deepEqual(args.where.AND, [
    { deletedAt: null },
    { archivedAt: null, dueAt: { lte: new Date(asOf) }, createdAt: {
      gte: new Date("2026-06-01T23:00:00Z"), lte: new Date(asOf),
    } },
    { OR: [
      { createdAt: { lt: new Date(cursor.createdAt) } },
      { createdAt: new Date(cursor.createdAt), id: { lt: ideaId } },
    ] },
  ]);
});

test("search matches literal titles and any entry, includes future bolts, and excludes deletions", () => {
  const args = ideaPageArgs({ kind: "search", query: "50%_\\", cursor: null });
  assert.deepEqual(args.where.AND, [
    { deletedAt: null },
    { OR: [
      { title: { contains: "50\\%\\_\\\\", mode: "insensitive" } },
      { entries: { some: { content: { contains: "50\\%\\_\\\\", mode: "insensitive" } } } },
    ] },
  ]);
  assert.equal(searchQuerySchema.parse("  some words  "), "some words");
  assert.equal(searchQuerySchema.safeParse("x".repeat(201)).success, false);
  assert.equal(ideaPageRequestSchema.safeParse({ kind: "search", query: " ", cursor: null }).success, false);
  assert.equal(ideaPageRequestSchema.safeParse({ ...dueRequest, asOf: "not a date" }).success, false);
  assert.equal(ideaPageRequestSchema.safeParse({ ...dueRequest, cursor: { id: ideaId } }).success, false);
});

async function setup(t: TestContext, authenticated = true) {
  for (const [key, value] of Object.entries({
    BOLTS_DATABASE_URL: "postgresql://localhost:1/bolts_schedule_test",
    BOLTS_COOKIE_SECRET: "test-only-bolts-schedule-secret",
  })) {
    const previous = process.env[key];
    process.env[key] = value;
    t.after(() => {
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    });
  }
  const headers = new Headers({ origin: "http://localhost:3001" });
  if (authenticated) headers.set("cookie", `${SESSION_COOKIE_NAME}=${createSessionCookieValue()}`);
  t.mock.method(nextHeaders, "cookies", async () => RequestCookiesAdapter.seal(new RequestCookies(headers)));
  t.mock.method(nextHeaders, "headers", async () => headers);
  const revalidate = t.mock.method(nextCache, "revalidatePath", () => {});
  const prisma = getPrisma();
  const groupBy = t.mock.fn<(_args: Prisma.IdeaGroupByArgs) => Promise<{ labels: string[] }[]>>(async () => [
    { labels: ["Places", "\u{1f4da}"] }, { labels: ["\u{1f4da}"] },
  ]);
  const findUnique = t.mock.fn<(_args: Prisma.IdeaFindUniqueArgs) => Promise<Idea | null>>(async () => ({ ...record }));
  const findMany = t.mock.fn<(_args: Prisma.IdeaFindManyArgs) => Promise<IdeaSummary[]>>(async () => Array.from({ length: 11 }, (_, i) => ({
    ...record, id: `${ideaId}${i}`, _count: { entries: 0 }, entries: [],
  })));
  const updateMany = t.mock.fn<(_args: Prisma.IdeaUpdateManyArgs) => Promise<{ count: number }>>(async () => ({ count: 1 }));
  const update = t.mock.fn<(_args: Prisma.IdeaUpdateArgs) => Promise<Idea>>(async () => ({ ...record }));
  const create = t.mock.fn<(_args: Prisma.IdeaCreateArgs) => Promise<Idea>>(async () => ({ ...record }));
  for (const [key, value] of Object.entries({ findUnique, findMany, updateMany, update, create, groupBy })) {
    const original = Reflect.get(prisma.idea, key);
    Object.defineProperty(prisma.idea, key, { value, configurable: true, writable: true });
    t.after(() => Object.defineProperty(prisma.idea, key, { value: original, configurable: true, writable: true }));
  }
  const todoFindMany = t.mock.fn<(_args: Prisma.IdeaEntryFindManyArgs) => Promise<OpenTodoPage["entries"]>>(async () => []);
  const original = prisma.ideaEntry.findMany;
  Object.defineProperty(prisma.ideaEntry, "findMany", { value: todoFindMany, configurable: true, writable: true });
  t.after(() => Object.defineProperty(prisma.ideaEntry, "findMany", { value: original, configurable: true, writable: true }));
  return { findUnique, findMany, updateMany, update, create, revalidate, groupBy, todoFindMany };
}

test("pagination returns exactly ten items and a cursor for the last returned item", async (t) => {
  const { findMany } = await setup(t);
  const first = await getIdeaPage(dueRequest);
  assert.equal(first.ideas.length, 10);
  assert.equal(first.nextCursor?.id, `${ideaId}9`);
  assert.equal(first.nextCursor?.dueAt, record.dueAt.toISOString());
  findMany.mock.mockImplementation(async () => []);
  assert.deepEqual(await getIdeaPage({ ...dueRequest, cursor: first.nextCursor }), { ideas: [], nextCursor: null });
});

test("pagination fills the new-to-normal boundary without reusing the new-bolt cursor", async (t) => {
  const { findMany } = await setup(t);
  const newRows: IdeaSummary[] = [0, 1, 2].map((i) => ({
    ...record, id: `${ideaId}${i}`, createdAt: new Date(`2026-11-19T0${3 - i}:00:00Z`),
    dueAt: new Date("2026-11-19T00:00:00Z"), _count: { entries: 0 }, entries: [],
  }));
  const oldRows: IdeaSummary[] = Array.from({ length: 8 }, (_, i) => ({
    ...record, id: `${ideaId}old${i}`, _count: { entries: 0 }, entries: [],
  }));
  findMany.mock.mockImplementationOnce(async () => newRows, 0);
  findMany.mock.mockImplementationOnce(async () => oldRows, 1);
  const first = await getIdeaPage(dueRequest);
  assert.deepEqual(first.ideas.map((idea) => idea.id), [...newRows, ...oldRows.slice(0, 7)].map((idea) => idea.id));
  assert.equal(first.nextCursor?.id, oldRows[6].id);
  assert.equal(findMany.mock.calls[1].arguments[0].take, 8);

  findMany.mock.mockImplementationOnce(async () => [], 2);
  findMany.mock.mockImplementationOnce(async () => oldRows, 3);
  await getIdeaPage({ ...dueRequest, cursor: {
    id: newRows[2].id, createdAt: newRows[2].createdAt.toISOString(), dueAt: newRows[2].dueAt.toISOString(),
  } });
  const normalFilters = findMany.mock.calls[3].arguments[0].where?.AND;
  assert.ok(Array.isArray(normalFilters));
  assert.equal(normalFilters.length, 2, "Crossing from new bolts must start at the beginning of normal due bolts");
});

test("bolt layout renders the real due feed behind an inert, screen-reader-hidden preview", async (t) => {
  const { findMany } = await setup(t);
  const document = parseDocument(renderToStaticMarkup(await IdeasLayout({
    children: createElement("main", null, "Current bolt"),
  })));
  const preview = DomUtils.findOne((node) => node.attribs.class === "swipe-home-preview", document.children)!;
  assert.equal(preview.attribs["aria-hidden"], "true");
  assert.equal(preview.attribs.inert, "");
  assert.match(DomUtils.textContent(preview), /Your bolts/);
  assert.match(DomUtils.textContent(preview), /A thought/);
  assert.doesNotMatch(DomUtils.textContent(preview), /Current bolt/);
  const filters = findMany.mock.calls[0].arguments[0].where?.AND;
  assert.ok(Array.isArray(filters));
  assert.deepEqual(filters[0], { deletedAt: null });
  assert.equal(filters[1].archivedAt, null);
  assert.ok(filters[1].dueAt);
});

test("scheduling and pagination actions authenticate before touching the database", async (t) => {
  const { findUnique, findMany, updateMany } = await setup(t, false);
  await assert.rejects(() => snoozeIdea(ideaId, record.dueAt.toISOString()), /NEXT_REDIRECT/);
  await assert.rejects(() => dismissIdea(ideaId), /NEXT_REDIRECT/);
  await assert.rejects(() => loadIdeaPage(dueRequest), /NEXT_REDIRECT/);
  await assert.rejects(() => archiveIdea(ideaId), /NEXT_REDIRECT/);
  await assert.rejects(() => reactivateIdea(ideaId), /NEXT_REDIRECT/);
  assert.equal(findUnique.mock.callCount(), 0);
  assert.equal(findMany.mock.callCount(), 0);
  assert.equal(updateMany.mock.callCount(), 0);
});

test("snoozes persist every step from today and cap the counter", async (t) => {
  const { findUnique, updateMany, revalidate } = await setup(t);
  for (let count = 0; count <= 7; count++) {
    findUnique.mock.mockImplementation(async () => ({ ...record, snoozeCount: count }));
    assert.deepEqual(await snoozeIdea(ideaId, record.dueAt.toISOString()), { saved: true });
    const args = updateMany.mock.calls.at(-1)!.arguments[0];
    assert.deepEqual(args.data, {
      dueAt: londonDayAfter(new Date(), snoozeDays(count)),
      snoozeCount: Math.min(count + 1, 5),
      pendingDismissal: false,
    });
    assert.ok(args.where);
    assert.equal(args.where.deletedAt, null);
    assert.equal(args.where.snoozeCount, count);
    assert.equal(args.where.updatedAt, record.updatedAt);
  }
  assert.deepEqual(revalidate.mock.calls.slice(0, 3).map((call) => call.arguments[0]), [
    "/bolts/", "/bolts/search", `/bolts/ideas/${ideaId}`,
  ]);
});

test("dismissal schedules tomorrow, resets snoozes, and returns to the due feed", async (t) => {
  const { findUnique, updateMany } = await setup(t);
  findUnique.mock.mockImplementation(async () => ({ ...record, snoozeCount: 4 }));
  await assert.rejects(() => dismissIdea(ideaId), /NEXT_REDIRECT/);
  assert.deepEqual(updateMany.mock.calls[0].arguments[0].data, {
    dueAt: londonDayAfter(new Date(), 1), snoozeCount: 0, pendingDismissal: false,
  });
});

test("invalid, deleted, stale and uncontributed bolts cannot be rescheduled", async (t) => {
  const { findUnique, updateMany } = await setup(t);
  assert.ok((await snoozeIdea("invalid", "")).error);
  assert.equal(findUnique.mock.callCount(), 0);
  assert.ok((await snoozeIdea(ideaId, "stale")).error);
  findUnique.mock.mockImplementation(async () => ({ ...record, pendingDismissal: false }));
  assert.ok((await dismissIdea(ideaId)).error);
  findUnique.mock.mockImplementation(async () => null);
  assert.ok((await snoozeIdea(ideaId, record.dueAt.toISOString())).error);
  assert.equal(updateMany.mock.callCount(), 0);
});

test("concurrent reschedules and database failures are surfaced without success", async (t) => {
  const { updateMany, revalidate, findUnique } = await setup(t);
  updateMany.mock.mockImplementation(async () => ({ count: 0 }));
  assert.match((await snoozeIdea(ideaId, record.dueAt.toISOString())).error!, /changed/);
  assert.equal(revalidate.mock.callCount(), 0);
  findUnique.mock.mockImplementation(async () => { throw new Error("test database unavailable"); });
  const log = t.mock.method(console, "error", () => {});
  assert.match((await dismissIdea(ideaId)).error!, /could not be saved/);
  assert.equal(log.mock.callCount(), 1);
});

test("contribution enables dismissal but does not silently change the due time", async (t) => {
  const { update } = await setup(t);
  const data = new FormData();
  data.set("content", "Something to develop");
  assert.deepEqual(await addEntry(ideaId, {}, data), { saved: true });
  const args = update.mock.calls[0].arguments[0];
  assert.equal(args.data.pendingDismissal, true);
  assert.equal("dueAt" in args.data, false);
  assert.equal("snoozeCount" in args.data, false);
});

test("new bolts are immediately due", async (t) => {
  const now = new Date("2026-06-01T23:30:00Z");
  t.mock.timers.enable({ apis: ["Date"], now });
  const { create } = await setup(t);
  const data = new FormData();
  data.set("title", "A fresh idea");
  data.set("content", "First entry");
  await assert.rejects(() => createIdea({}, data), /NEXT_REDIRECT/);
  const dueAt = create.mock.calls[0].arguments[0].data.dueAt;
  assert.ok(dueAt instanceof Date);
  assert.equal(dueAt.toISOString(), now.toISOString());
  assert.equal(create.mock.calls[0].arguments[0].data.pendingDismissal, true);
  assert.deepEqual(create.mock.calls[0].arguments[0].data.entries, { create: { content: "First entry", isTodo: false } });
});

test("a bolt can be created with an entry only but not with both fields empty", async (t) => {
  const { create } = await setup(t);
  const data = new FormData();
  data.set("content", "  Start typing  ");
  await assert.rejects(() => createIdea({}, data), /NEXT_REDIRECT/);
  assert.equal(create.mock.calls[0].arguments[0].data.title, "");
  assert.deepEqual(create.mock.calls[0].arguments[0].data.entries, { create: { content: "Start typing", isTodo: false } });
  data.set("content", " ");
  assert.match((await createIdea({}, data)).error!, /Add a title/);
  data.set("title", " \n ");
  data.set("content", " [] \n ");
  assert.match((await createIdea({}, data)).error!, /Add a title/);
  data.set("content", "Entry");
  data.set("title", "a".repeat(201));
  assert.match((await createIdea({}, data)).error!, /200 characters/);
  assert.equal(create.mock.callCount(), 1);
});

test("title-only bolts save without creating an empty entry and keep the new-bolt schedule", async (t) => {
  const now = new Date("2026-06-01T23:30:00Z");
  t.mock.timers.enable({ apis: ["Date"], now });
  const { create, revalidate } = await setup(t);
  for (const content of [undefined, "", " \n ", " [] "]) {
    const data = new FormData();
    data.set("title", "  A thought for later  ");
    if (content !== undefined) data.set("content", content);
    await assert.rejects(() => createIdea({}, data), /NEXT_REDIRECT/);
    assert.deepEqual(create.mock.calls.at(-1)!.arguments[0].data, {
      title: "A thought for later", labels: [], dueAt: now, pendingDismissal: true,
    });
  }
  assert.deepEqual(revalidate.mock.calls.slice(0, 3).map((call) => call.arguments[0]), [
    "/bolts/", "/bolts/search", `/bolts/ideas/${ideaId}`,
  ]);
  const data = new FormData();
  data.set("title", "A valid title");
  data.set("content", "a".repeat(20001));
  assert.match((await createIdea({}, data)).error!, /20,000 characters/);
  assert.equal(create.mock.callCount(), 4);
  data.set("content", "");
  const log = t.mock.method(console, "error", () => {});
  create.mock.mockImplementation(async () => { throw new Error("test database unavailable"); });
  assert.match((await createIdea({}, data)).error!, /could not be saved/);
  assert.equal(log.mock.callCount(), 1);
});

test("adding, editing and removing a title does not change entries or scheduling", async (t) => {
  const { update, revalidate } = await setup(t);
  for (const [submitted, expected] of [["  A title  ", "A title"], ["A new title", "A new title"], [" ", ""]]) {
    const data = new FormData();
    data.set("title", submitted);
    assert.deepEqual(await updateIdeaTitle(ideaId, {}, data), { saved: true });
    const args = update.mock.calls.at(-1)!.arguments[0];
    assert.deepEqual(args.where, { id: ideaId, deletedAt: null });
    assert.deepEqual(args.data, { title: expected });
  }
  assert.deepEqual(revalidate.mock.calls.slice(0, 3).map((call) => call.arguments[0]), [
    "/bolts/", "/bolts/search", `/bolts/ideas/${ideaId}`,
  ]);
});

test("invalid titles and IDs cannot update a bolt, and save failures are surfaced", async (t) => {
  const { update, revalidate } = await setup(t);
  const data = new FormData();
  data.set("title", "a".repeat(201));
  assert.match((await updateIdeaTitle(ideaId, {}, data)).error!, /200 characters/);
  data.set("title", "Valid title");
  assert.ok((await updateIdeaTitle("invalid", {}, data)).error);
  assert.equal(update.mock.callCount(), 0);
  update.mock.mockImplementation(async () => { throw new Error("test database unavailable"); });
  const log = t.mock.method(console, "error", () => {});
  assert.match((await updateIdeaTitle(ideaId, {}, data)).error!, /could not be saved/);
  assert.equal(log.mock.callCount(), 1);
  assert.equal(revalidate.mock.callCount(), 0);
});

test("creating bolts and changing titles requires a session", async (t) => {
  const { create, update } = await setup(t, false);
  const data = new FormData();
  data.set("content", "Entry");
  data.set("title", "Title");
  await assert.rejects(() => createIdea({}, data), /NEXT_REDIRECT/);
  await assert.rejects(() => updateIdeaTitle(ideaId, {}, data), /NEXT_REDIRECT/);
  assert.equal(create.mock.callCount(), 0);
  assert.equal(update.mock.callCount(), 0);
});

test("feed shows snooze duration, separate search navigation, and pagination fallback", () => {
  const html = renderToStaticMarkup(createElement(IdeaList, {
    page: {
      ideas: [{ ...record, snoozeCount: 2, _count: { entries: 0 }, entries: [] }],
      nextCursor: { id: ideaId, dueAt: record.dueAt.toISOString(), createdAt: record.createdAt.toISOString() },
    },
    request: dueRequest,
  }));
  assert.match(html, /Snooze A thought for 7 days/);
  assert.match(html, /aria-label="Archive A thought"/);
  assert.match(html, /aria-label="Actions for A thought"/);
  assert.match(html, /aria-expanded="false"/);
  assert.match(html, new RegExp(`aria-controls="bolt-actions-${ideaId}"`));
  assert.match(html, new RegExp(`id="bolt-actions-${ideaId}"`));
  assert.doesNotMatch(html, /card-arrow/);
  assert.match(html, /href="\/search"/);
  assert.match(html, /Load more/);
  assert.doesNotMatch(html, /All bolts/);
});

test("done-for-now is available for saved contributions, not an untouched bolt", () => {
  for (const pendingDismissal of [false, true]) {
    const html = renderToStaticMarkup(createElement(IdeaDetail, { idea: { ...record, pendingDismissal, entries: [] } }));
    assert.equal(html.includes("Done for now"), pendingDismissal);
    assert.doesNotMatch(html, /Ready to let this thought rest|midnight London time/);
    if (pendingDismissal) {
      const document = parseDocument(html);
      const done = DomUtils.findOne((node) => node.name === "button" && DomUtils.textContent(node) === "Done for now", document.children);
      const add = DomUtils.findOne((node) => node.name === "button" && DomUtils.textContent(node) === "Add entry", document.children);
      assert.ok(done);
      assert.ok(add);
      assert.equal(done.parent, add.parent);
      assert.equal(done.attribs.formnovalidate, "");
      assert.equal(done.parent?.type, "tag");
    }
  }
});

test("archive preserves the schedule and entries while removing pending dismissal", async (t) => {
  const { updateMany, revalidate } = await setup(t);
  assert.deepEqual(await archiveIdea(ideaId), { saved: true });
  const args = updateMany.mock.calls[0].arguments[0];
  assert.deepEqual(args.where, { id: ideaId, deletedAt: null, archivedAt: null });
  assert.ok(args.data.archivedAt instanceof Date);
  assert.equal(args.data.pendingDismissal, false);
  assert.deepEqual(Object.keys(args.data).sort(), ["archivedAt", "pendingDismissal"]);
  assert.deepEqual(revalidate.mock.calls.map((call) => call.arguments[0]), [
    "/bolts/", "/bolts/search", `/bolts/ideas/${ideaId}`,
  ]);
});

test("reactivating makes an archived bolt immediately due with a fresh snooze sequence", async (t) => {
  const { updateMany } = await setup(t);
  const before = Date.now();
  assert.deepEqual(await reactivateIdea(ideaId), { saved: true });
  const args = updateMany.mock.calls[0].arguments[0];
  assert.deepEqual(args.where, { id: ideaId, deletedAt: null, archivedAt: { not: null } });
  assert.ok(args.data.dueAt instanceof Date);
  assert.ok(args.data.dueAt.getTime() >= before && args.data.dueAt.getTime() <= Date.now());
  assert.deepEqual({ ...args.data, dueAt: undefined }, {
    archivedAt: null, dueAt: undefined, snoozeCount: 0, pendingDismissal: false,
  });
});

test("archiving from detail returns to the feed only after a successful archive", async (t) => {
  const { updateMany } = await setup(t);
  await assert.rejects(() => archiveIdeaAndReturn(ideaId), /NEXT_REDIRECT/);
  assert.equal(updateMany.mock.callCount(), 1);
  updateMany.mock.mockImplementation(async () => ({ count: 0 }));
  assert.ok((await archiveIdeaAndReturn(ideaId)).error);
});

test("detail archive requires authentication before database access", async (t) => {
  const { updateMany } = await setup(t, false);
  await assert.rejects(() => archiveIdeaAndReturn(ideaId), /NEXT_REDIRECT/);
  assert.equal(updateMany.mock.callCount(), 0);
});

test("active bolts expose archive in their header options menu, even when untitled", () => {
  for (const title of ["A thought", ""]) {
    const document = parseDocument(renderToStaticMarkup(createElement(IdeaDetail, {
      idea: { ...record, title, entries: [] },
    })));
    const article = DomUtils.findOne((node) => node.name === "article", document.children)!;
    const children = DomUtils.findAll((node) => node.parent === article, article.children);
    const header = children.find((node) => node.attribs.class === "detail-header")!;
    const options = DomUtils.findOne((node) => node.name === "details", header.children)!;
    const archive = DomUtils.findOne((node) => node.name === "form", options.children)!;
    assert.equal(archive.name, "form");
    assert.equal(archive.attribs.class, "bolt-archive-menu-form");
    assert.equal(options.attribs.open, undefined);
    assert.equal(DomUtils.findAll((node) => node.name === "form" && node.attribs.class === "bolt-archive-menu-form", article.children).length, 1);
    const button = DomUtils.findOne((node) => node.name === "button", archive.children)!;
    assert.equal(button.attribs["aria-label"], `Archive ${title || "Untitled bolt"}`);
    assert.equal(DomUtils.textContent(button).trim(), "Archive");
    assert.equal(children.at(-1)?.attribs.class, "delete-idea");
  }
});

test("archive and reactivation reject invalid, deleted or already changed records", async (t) => {
  const { updateMany, revalidate } = await setup(t);
  assert.ok((await archiveIdea("invalid")).error);
  assert.ok((await reactivateIdea("../invalid")).error);
  assert.equal(updateMany.mock.callCount(), 0);
  updateMany.mock.mockImplementation(async () => ({ count: 0 }));
  assert.ok((await archiveIdea(ideaId)).error);
  assert.ok((await reactivateIdea(ideaId)).error);
  assert.equal(revalidate.mock.callCount(), 0);
});

test("archive and reactivation failures are logged and surfaced without success", async (t) => {
  const { updateMany, revalidate } = await setup(t);
  updateMany.mock.mockImplementation(async () => { throw new Error("test archive database failure"); });
  const log = t.mock.method(console, "error", () => {});
  assert.match((await archiveIdea(ideaId)).error!, /could not be archived/);
  assert.match((await reactivateIdea(ideaId)).error!, /could not be reactivated/);
  assert.equal(log.mock.callCount(), 2);
  assert.equal(revalidate.mock.callCount(), 0);
});

test("archived bolts cannot be snoozed or dismissed by a stale feed", async (t) => {
  const { findUnique, updateMany } = await setup(t);
  findUnique.mock.mockImplementation(async () => ({ ...record, archivedAt: new Date() }));
  assert.match((await snoozeIdea(ideaId, record.dueAt.toISOString())).error!, /archived/);
  assert.match((await dismissIdea(ideaId)).error!, /archived/);
  assert.equal(updateMany.mock.callCount(), 0);
});

test("archived details offer reactivation rather than done-for-now", () => {
  const html = renderToStaticMarkup(createElement(IdeaDetail, {
    idea: { ...record, archivedAt: new Date(), entries: [] },
  }));
  assert.match(html, /Archived/);
  assert.match(html, /Reactivate/);
  assert.match(html, /Add entry/);
  assert.doesNotMatch(html, /Done for now/);
  assert.doesNotMatch(html, /bolt-archive-menu-form/);
});

test("search page prompts before searching and uses a base-path-aware GET form", async (t) => {
  const { findMany } = await setup(t);
  const html = renderToStaticMarkup(await SearchPage({ searchParams: Promise.resolve({}) }));
  assert.match(html, /action="\/bolts\/search\/"/);
  assert.match(html, /method="get"/);
  assert.match(html, /name="q"/);
  assert.doesNotMatch(html, /class="idea-card"/);
  assert.equal(findMany.mock.callCount(), 0);
});

test("the new-bolt page loads existing label suggestions for its chip editor", async (t) => {
  const { groupBy } = await setup(t);
  const page = await NewIdeaPage();
  assert.equal(groupBy.mock.callCount(), 1);
  assert.match(renderToStaticMarkup(page), /aria-label="Add labels"/);
  assert.match(renderToStaticMarkup(page), /role="combobox"/);
});

test("multiple emoji and text labels can be created, changed and removed without rescheduling", async (t) => {
  const { create, update, revalidate } = await setup(t);
  const data = new FormData();
  data.set("title", "Recommended book");
  data.append("labels", "  \u{1f4da}  ");
  data.append("labels", "Books, essays");
  data.append("labels", "\u{1f4da}");
  data.append("labels", " ");
  await assert.rejects(() => createIdea({}, data), /NEXT_REDIRECT/);
  assert.deepEqual(create.mock.calls[0].arguments[0].data.labels, ["\u{1f4da}", "Books, essays"]);
  for (const submitted of [[" \u{1f4d6} ", "Books & essays"], ["Books & essays"], []]) {
    data.delete("labels");
    for (const label of submitted) data.append("labels", label);
    assert.deepEqual(await updateIdeaLabels(ideaId, {}, data), { saved: true });
    assert.deepEqual(update.mock.calls.at(-1)!.arguments[0], {
      where: { id: ideaId, deletedAt: null }, data: { labels: submitted.map((label) => label.trim()) },
    });
  }
  assert.deepEqual(revalidate.mock.calls.slice(-3).map((call) => call.arguments[0]), [
    "/bolts/", "/bolts/search", `/bolts/ideas/${ideaId}`,
  ]);
});

test("invalid labels and missing bolts report errors without saving", async (t) => {
  const { create, update, revalidate } = await setup(t);
  const data = new FormData();
  data.set("title", "Book");
  data.append("labels", "\u{1f4da}");
  data.append("labels", "a".repeat(81));
  assert.match((await createIdea({}, data)).error!, /80 characters/);
  assert.match((await updateIdeaLabels(ideaId, {}, data)).error!, /80 characters/);
  data.set("labels", "\u{1f4da}");
  assert.ok((await updateIdeaLabels("invalid", {}, data)).error);
  assert.equal(create.mock.callCount(), 0);
  assert.equal(update.mock.callCount(), 0);
  update.mock.mockImplementation(async () => {
    throw new Prisma.PrismaClientKnownRequestError("Missing bolt", { code: "P2025", clientVersion: "test" });
  });
  const log = t.mock.method(console, "error", () => {});
  assert.match((await updateIdeaLabels(ideaId, {}, data)).error!, /no longer exists/);
  update.mock.mockImplementation(async () => { throw new Error("test database unavailable"); });
  assert.match((await updateIdeaLabels(ideaId, {}, data)).error!, /could not be saved/);
  assert.equal(log.mock.callCount(), 2);
  assert.equal(revalidate.mock.callCount(), 0);
});

test("label changes authenticate before database access", async (t) => {
  const { update } = await setup(t, false);
  const data = new FormData();
  data.set("labels", "\u{1f4da}");
  await assert.rejects(() => updateIdeaLabels(ideaId, {}, data), /NEXT_REDIRECT/);
  assert.equal(update.mock.callCount(), 0);
});

test("label-only and combined searches preserve exact labels through pagination without excluding archived bolts", async () => {
  const label = "\u{1f4da} 50%_\\";
  const cursor = { dueAt: record.dueAt.toISOString(), createdAt: record.createdAt.toISOString(), id: ideaId };
  const request = ideaPageRequestSchema.parse({ kind: "search", query: "", label: ` ${label} `, cursor });
  assert.ok(request.kind === "search");
  const args = ideaPageArgs(request);
  assert.deepEqual(args.where.AND.slice(0, 2), [{ deletedAt: null }, { labels: { has: label } }]);
  assert.equal(args.where.AND.length, 3, "The cursor must be applied alongside the label");
  const combined = ideaPageArgs({ ...request, query: "50%" });
  assert.deepEqual(combined.where.AND.slice(0, 3), [
    { deletedAt: null }, { labels: { has: label } },
    { OR: [
      { title: { contains: "50\\%", mode: "insensitive" } },
      { entries: { some: { content: { contains: "50\\%", mode: "insensitive" } } } },
    ] },
  ]);
  assert.equal(ideaPageRequestSchema.safeParse({ kind: "search", query: "", label: " ", cursor: null }).success, false);
});

test("label browsing lists distinct nonempty labels from non-deleted bolts, including archived ones", async (t) => {
  const { groupBy } = await setup(t);
  assert.deepEqual(await getIdeaLabels(), ["\u{1f4da}", "Places"]);
  assert.deepEqual(groupBy.mock.calls[0].arguments[0], {
    by: ["labels"], where: { deletedAt: null, labels: { isEmpty: false } },
  });
});

test("search lists emoji labels below the form and keeps the selected label when searching text", async (t) => {
  const { findMany } = await setup(t);
  const label = "\u{1f4da}";
  const document = parseDocument(renderToStaticMarkup(await SearchPage({
    searchParams: Promise.resolve({ label, q: "a & b" }),
  })));
  const form = DomUtils.findOne((node) => node.name === "form", document.children)!;
  const nav = DomUtils.findOne((node) => node.name === "nav" && node.attribs["aria-label"] === "Search filters", document.children)!;
  assert.ok(form && nav);
  assert.equal(form.nextSibling, nav);
  const hidden = DomUtils.findOne((node) => node.name === "input" && node.attribs.name === "label", form.children)!;
  assert.equal(hidden.attribs.value, label);
  const links = DomUtils.findAll((node) => node.name === "a", nav.children);
  const selected = links.find((node) => DomUtils.textContent(node) === label)!;
  assert.equal(selected.attribs["aria-current"], "true");
  assert.equal(selected.attribs.href, `/search?${new URLSearchParams({ q: "a & b", label })}`);
  assert.equal(links[0].attribs.href, `/search?${new URLSearchParams({ q: "a & b" })}`);
  assert.deepEqual(findMany.mock.calls[0].arguments[0].where?.AND, [
    { deletedAt: null }, { labels: { has: label } },
    { OR: [
      { title: { contains: "a & b", mode: "insensitive" } },
      { entries: { some: { content: { contains: "a & b", mode: "insensitive" } } } },
    ] },
  ]);
});

test("selecting a label without text loads bolts, while invalid label parameters display an error", async (t) => {
  const { findMany } = await setup(t);
  await SearchPage({ searchParams: Promise.resolve({ label: "\u{1f4da}" }) });
  assert.equal(findMany.mock.callCount(), 1);
  for (const label of ["x".repeat(81), ["Books", "Places"]]) {
    const html = renderToStaticMarkup(await SearchPage({ searchParams: Promise.resolve({ label }) }));
    assert.match(html, /role="alert"/);
  }
  assert.equal(findMany.mock.callCount(), 1);
});

test("invalid pagination requests and database read failures display errors", async (t) => {
  const { findMany } = await setup(t);
  assert.ok((await loadIdeaPage({ ...dueRequest, asOf: "bad" })).error);
  assert.equal(findMany.mock.callCount(), 0);
  findMany.mock.mockImplementation(async () => { throw new Error("test read failure"); });
  const log = t.mock.method(console, "error", () => {});
  assert.ok((await loadIdeaPage(dueRequest)).error);
  assert.equal(log.mock.callCount(), 1);
});

test("open to-do search filters entries themselves, combines parent labels and escapes literal text", () => {
  const args = openTodoPageArgs({ query: "50%_\\", label: "\u{1f4da}", cursor: null });
  assert.deepEqual(args.where.AND, [
    { isTodo: true, completedAt: null, idea: { deletedAt: null, labels: { has: "\u{1f4da}" } } },
    { OR: [
      { content: { contains: "50\\%\\_\\\\", mode: "insensitive" } },
      { idea: { title: { contains: "50\\%\\_\\\\", mode: "insensitive" } } },
    ] },
  ]);
  assert.deepEqual(openTodoPageArgs({ query: "", cursor: null }).where.AND, [
    { isTodo: true, completedAt: null, idea: { deletedAt: null } },
  ]);
  assert.equal(args.take, 11);
  assert.deepEqual(args.orderBy, [{ createdAt: "desc" }, { id: "desc" }]);
});

test("open to-do pagination counts entries, including siblings, and uses a stable timestamp/ID cursor", async (t) => {
  const { todoFindMany } = await setup(t);
  const rows: OpenTodoPage["entries"] = Array.from({ length: 11 }, (_, i) => ({
    id: `${ideaId}${i}`, content: `Open task ${i}`, linkedIdeaId: null, createdAt: record.createdAt,
    images: [], idea: { id: ideaId, title: record.title, archivedAt: null },
  }));
  todoFindMany.mock.mockImplementation(async () => rows);
  const page = await getOpenTodoPage({ query: "", label: "Books", cursor: null });
  assert.deepEqual(page.entries, rows.slice(0, 10));
  assert.deepEqual(page.nextCursor, { createdAt: record.createdAt.toISOString(), id: rows[9].id });
  assert.deepEqual(openTodoPageArgs({ query: "", label: "Books", cursor: page.nextCursor }).where.AND, [
    { isTodo: true, completedAt: null, idea: { deletedAt: null, labels: { has: "Books" } } },
    { OR: [
      { createdAt: { lt: record.createdAt } },
      { createdAt: record.createdAt, id: { lt: rows[9].id } },
    ] },
  ]);
  todoFindMany.mock.mockImplementation(async () => [rows[10]]);
  assert.deepEqual(await getOpenTodoPage({ query: "", label: "Books", cursor: page.nextCursor }), {
    entries: [rows[10]], nextCursor: null,
  });
});

test("the To-dos filter works without text or labels and can be selected before any search", async (t) => {
  const { findMany, todoFindMany } = await setup(t);
  const initial = parseDocument(renderToStaticMarkup(await SearchPage({ searchParams: Promise.resolve({}) })));
  const toggle = DomUtils.findOne((node) => node.name === "a" && DomUtils.textContent(node).includes("To-dos"), initial.children)!;
  assert.equal(toggle.attribs.href, "/search?openTodos=1");
  assert.equal(todoFindMany.mock.callCount(), 0);
  const filtered = renderToStaticMarkup(await SearchPage({ searchParams: Promise.resolve({ openTodos: "1" }) }));
  assert.match(filtered, /No matching open to-dos/);
  assert.doesNotMatch(filtered, /No matching bolts|Include completed/);
  assert.equal(todoFindMany.mock.callCount(), 1);
  assert.equal(findMany.mock.callCount(), 0);
});

test("to-do results show individual entries with parent links, attachments and persistent combined filters", async (t) => {
  const { findMany, todoFindMany } = await setup(t);
  const query = "a & b";
  const label = "\u{1f4da}";
  todoFindMany.mock.mockImplementation(async () => Array.from({ length: 11 }, (_, i) => ({
    id: `${ideaId}${i}`, content: `Open **task** ${i} https://example.com`, linkedIdeaId: null,
    createdAt: record.createdAt, images: i === 0 ? [{ id: `${ideaId}image` }] : [],
    idea: { id: ideaId, title: "", archivedAt: record.createdAt },
  })));
  const document = parseDocument(renderToStaticMarkup(await SearchPage({
    searchParams: Promise.resolve({ q: query, label, openTodos: "1" }),
  })));
  const results = DomUtils.findOne((node) => node.attribs["aria-label"] === "Open to-do search results", document.children)!;
  const items = DomUtils.findAll((node) => node.name === "li", results.children);
  assert.equal(items.length, 10, "Multiple tasks in one bolt must remain distinct results");
  assert.match(DomUtils.textContent(items[0]), /Untitled bolt.*Archived.*Open task 0/);
  assert.equal(DomUtils.findAll((node) => node.name === "a" && node.attribs.href === `/ideas/${ideaId}`, results.children).length, 10);
  assert.ok(DomUtils.findOne((node) => node.name === "strong" && DomUtils.textContent(node) === "task", results.children));
  assert.ok(DomUtils.findOne((node) => node.name === "img", results.children));
  assert.ok(DomUtils.findOne((node) => node.name === "a" && node.attribs.href === "https://example.com", results.children));
  const form = DomUtils.findOne((node) => node.name === "form", document.children)!;
  const hidden = DomUtils.findAll((node) => node.name === "input" && node.attribs.type === "hidden", form.children);
  assert.deepEqual(hidden.map((node) => [node.attribs.name, node.attribs.value]), [["label", label], ["openTodos", "1"]]);
  const nav = DomUtils.findOne((node) => node.attribs["aria-label"] === "Search filters", document.children)!;
  const links = DomUtils.findAll((node) => node.name === "a", nav.children);
  const toggle = links.find((node) => DomUtils.textContent(node).includes("To-dos"))!;
  assert.equal(toggle.attribs["aria-current"], "true");
  assert.equal(toggle.attribs.href, `/search?${new URLSearchParams({ q: query, label })}`);
  assert.equal(links[0].attribs.href, `/search?${new URLSearchParams({ q: query, openTodos: "1" })}`);
  const places = links.find((node) => DomUtils.textContent(node) === "Places")!;
  assert.equal(places.attribs.href, `/search?${new URLSearchParams({ q: query, label: "Places", openTodos: "1" })}`);
  const next = DomUtils.findOne((node) => node.name === "a" && DomUtils.textContent(node) === "Next page", document.children)!;
  const nextParams = new URL(next.attribs.href, "http://localhost").searchParams;
  assert.deepEqual(Object.fromEntries(nextParams), {
    q: query, label, openTodos: "1", before: record.createdAt.toISOString(), entry: `${ideaId}9`,
  });
  await SearchPage({ searchParams: Promise.resolve(Object.fromEntries(nextParams)) });
  assert.deepEqual(todoFindMany.mock.calls[1].arguments[0], openTodoPageArgs({
    query, label, cursor: { createdAt: record.createdAt.toISOString(), id: `${ideaId}9` },
  }));
  assert.equal(findMany.mock.callCount(), 0);
});

test("invalid to-do filters and page cursors show errors without querying entries", async (t) => {
  const { todoFindMany, findMany } = await setup(t);
  for (const params of [
    { openTodos: "yes" }, { openTodos: ["1", "1"] },
    { openTodos: "1", before: "invalid", entry: ideaId },
    { openTodos: "1", before: record.createdAt.toISOString() },
    { openTodos: "1", entry: ideaId },
    { openTodos: "1", before: [record.createdAt.toISOString()], entry: ideaId },
    { openTodos: "1", before: record.createdAt.toISOString(), entry: "invalid" },
    { openTodos: "1", q: "x".repeat(201) },
    { openTodos: "1", label: ["Books", "Places"] },
  ]) {
    const html = renderToStaticMarkup(await SearchPage({ searchParams: Promise.resolve(params) }));
    assert.match(html, /role="alert"/);
  }
  assert.equal(todoFindMany.mock.callCount(), 0);
  assert.equal(findMany.mock.callCount(), 0);
});
