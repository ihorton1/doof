import assert from "node:assert/strict";
import path from "node:path";
import { after, test } from "node:test";
import { config } from "dotenv";
import { getPrisma } from "../apps/bolts/src/lib/prisma";
import { activeIdeaWhere, ideaFeedSelect } from "../apps/bolts/src/lib/ideas";
import { getIdeaLabels, getIdeaPage, getOpenTodoPage, type IdeaPageRequest, type OpenTodoPage } from "../apps/bolts/src/lib/idea-feed";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { parseEntryContent } from "../apps/bolts/src/lib/entry-todos";
import { moveEntryToBolt } from "../apps/bolts/src/lib/entry-breakout";

config({ path: path.resolve(import.meta.dirname, "../apps/bolts/.env"), quiet: true });
after(() => getPrisma().$disconnect());

test("open to-do search pages entries, filters their own text and parent labels, and excludes completed/deleted items", async () => {
  const prisma = getPrisma();
  const databases = await prisma.$queryRaw<{ name: string }[]>`SELECT current_database() AS name`;
  assert.equal(databases[0].name, "bolts_dev", "Refusing to write test data outside bolts_dev");
  const title = `To-do search ${randomUUID()}`;
  const label = `\u{1f4da} ${randomUUID()}`;
  const query = `${randomUUID()} 50%_\\`;
  const createdAt = new Date("2026-12-01T12:00:00Z");
  const task = { content: query, isTodo: true, createdAt };
  try {
    const parent = await prisma.idea.create({
      data: {
        title, labels: [label], dueAt: new Date("2100-01-01T00:00:00Z"),
        entries: { create: [
          ...Array.from({ length: 12 }, (_, i) => ({ ...task, content: `${query} ${i}` })),
          { ...task, content: "Nonmatching open sibling" },
          { ...task, completedAt: new Date() },
          { ...task, isTodo: false },
        ] },
      },
    });
    for (const data of [
      { labels: [label], archivedAt: new Date() },
      { labels: [label], deletedAt: new Date() },
      { labels: [] },
    ]) {
      await prisma.idea.create({ data: { title, ...data, entries: { create: task } } });
    }
    const first = await getOpenTodoPage({ query, label, cursor: null });
    assert.equal(first.entries.length, 10);
    assert.ok(first.nextCursor);
    const second = await getOpenTodoPage({ query, label, cursor: first.nextCursor });
    assert.equal(second.entries.length, 3);
    assert.equal(second.nextCursor, null);
    const rows = [...first.entries, ...second.entries];
    assert.equal(new Set(rows.map((entry) => entry.id)).size, 13);
    assert.equal(rows.filter((entry) => entry.idea.id === parent.id).length, 12);
    assert.ok(rows.some((entry) => entry.idea.archivedAt !== null));
    assert.ok(rows.every((entry) => entry.content.includes(query)));
    assert.equal((await getOpenTodoPage({ query: query.toUpperCase(), label, cursor: null })).entries.length, 10);
    const titlePage = await getOpenTodoPage({ query: title, label, cursor: null });
    const titleNext = await getOpenTodoPage({ query: title, label, cursor: titlePage.nextCursor });
    assert.equal([...titlePage.entries, ...titleNext.entries].length, 14, "Parent-title matches include all its open tasks, not notes or completed tasks");
    const empty: OpenTodoPage = await getOpenTodoPage({ query, label: "Missing " + label, cursor: null });
    assert.deepEqual(empty, { entries: [], nextCursor: null });
  } finally {
    await prisma.idea.deleteMany({ where: { title } });
  }
});

test("emoji labels persist and browse archived bolts while excluding deleted and differently labelled bolts", async () => {
  const prisma = getPrisma();
  const databases = await prisma.$queryRaw<{ name: string }[]>`SELECT current_database() AS name`;
  assert.equal(databases[0].name, "bolts_dev", "Refusing to write test data outside bolts_dev");
  const title = `Labels integration ${randomUUID()}`;
  const label = `\u{1f4da} ${randomUUID()}`;
  const secondLabel = `Recommended ${randomUUID()}`;
  const deletedLabel = `Deleted ${randomUUID()}`;
  try {
    for (const data of [
      { labels: [label, secondLabel], archivedAt: null },
      { labels: [secondLabel, label], archivedAt: new Date() },
      { labels: [label], deletedAt: new Date() },
      { labels: [deletedLabel], deletedAt: new Date() },
      { labels: [] },
    ]) {
      await prisma.idea.create({ data: { title, dueAt: new Date("2100-01-01T00:00:00Z"), ...data } });
    }
    const labels = await getIdeaLabels();
    assert.equal(labels.filter((value) => value === label).length, 1);
    assert.equal(labels.filter((value) => value === secondLabel).length, 1);
    assert.equal(labels.includes(deletedLabel), false);
    assert.equal(labels.includes(""), false);
    const page = await getIdeaPage({ kind: "search", query: "", label, cursor: null });
    assert.equal(page.ideas.length, 2);
    assert.ok(page.ideas.some((idea) => idea.archivedAt !== null));
    assert.equal((await getIdeaPage({ kind: "search", query: "", label: secondLabel, cursor: null })).ideas.length, 2);
    const archived = page.ideas.find((idea) => idea.archivedAt !== null)!;
    const saved = await prisma.idea.update({ where: { id: archived.id }, data: { labels: [secondLabel] } });
    assert.deepEqual(saved.labels, [secondLabel]);
    assert.equal(saved.archivedAt?.toISOString(), archived.archivedAt?.toISOString());
    assert.equal(saved.dueAt.toISOString(), archived.dueAt.toISOString());
    assert.equal((await getIdeaPage({ kind: "search", query: title, label, cursor: null })).ideas.length, 1);
  } finally {
    await prisma.idea.deleteMany({ where: { title } });
  }
});

test("multiple-label migration preserves existing emoji, punctuation and empty labels", async () => {
  const prisma = getPrisma();
  const databases = await prisma.$queryRaw<{ name: string }[]>`SELECT current_database() AS name`;
  assert.equal(databases[0].name, "bolts_dev", "Refusing to write test data outside bolts_dev");
  const sql = await readFile(path.join(import.meta.dirname, "..", "apps", "bolts", "prisma", "migrations", "20261209121500_multiple_bolt_labels", "migration.sql"), "utf8");
  await prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe('CREATE TEMP TABLE "Idea" ("id" TEXT, "label" VARCHAR(80) NOT NULL DEFAULT \'\') ON COMMIT DROP');
    await tx.$executeRaw`INSERT INTO "Idea" ("id", "label") VALUES ('emoji', ${"\u{1f4da}"}), ('punctuation', 'Books, essays'), ('empty', '')`;
    await tx.$executeRawUnsafe(sql);
    const rows = await tx.$queryRaw<{ id: string; labels: string[] }[]>`SELECT "id", "labels" FROM "Idea" ORDER BY "id"`;
    assert.deepEqual(rows, [
      { id: "emoji", labels: ["\u{1f4da}"] }, { id: "empty", labels: [] }, { id: "punctuation", labels: ["Books, essays"] },
    ]);
  });
});

test("breakout content migration restores automatic labels but preserves edited and ambiguous links", async () => {
  const prisma = getPrisma();
  const databases = await prisma.$queryRaw<{ name: string }[]>`SELECT current_database() AS name`;
  assert.equal(databases[0].name, "bolts_dev", "Refusing to write test data outside bolts_dev");
  const sql = await readFile(path.join(import.meta.dirname, "..", "apps", "bolts", "prisma", "migrations", "20261123193000_restore_breakout_content", "migration.sql"), "utf8");
  const rollback = new Error("Roll back migration test fixtures");
  await assert.rejects(prisma.$transaction(async (tx) => {
    const date = new Date("2026-11-01T12:00:00Z");
    const title = `Restore content ${randomUUID()}`;
    const target = await tx.idea.create({
      data: { title, entries: { create: { content: "Original text\nwith details", createdAt: date } } },
    });
    const ambiguous = await tx.idea.create({
      data: { title, entries: { create: [
        { content: "First candidate", createdAt: date }, { content: "Second candidate", createdAt: date },
      ] } },
    });
    const source = await tx.idea.create({
      data: { title, entries: { create: [
        { content: title, createdAt: date, linkedIdeaId: target.id },
        { content: "Untitled bolt", createdAt: date, linkedIdeaId: target.id },
        { content: "My edited label", createdAt: date, linkedIdeaId: target.id },
        { content: title, createdAt: date, linkedIdeaId: ambiguous.id },
      ] } },
      include: { entries: true },
    });
    await tx.$executeRawUnsafe(sql);
    const rows = await tx.ideaEntry.findMany({ where: { ideaId: source.id } });
    for (const original of source.entries) {
      const row = rows.find((entry) => entry.id === original.id)!;
      const shouldRestore = original.linkedIdeaId === target.id && original.content !== "My edited label";
      assert.equal(row.content, shouldRestore ? "Original text\nwith details" : original.content);
    }
    throw rollback;
  }), (error) => error === rollback);
});

test("entry breakouts preserve data, leave links, reject duplicates and roll back invalid moves", async () => {
  const prisma = getPrisma();
  const databases = await prisma.$queryRaw<{ name: string }[]>`SELECT current_database() AS name`;
  assert.equal(databases[0].name, "bolts_dev", "Refusing to write test data outside bolts_dev");
  const ids: string[] = [];
  const title = `Breakout integration ${randomUUID()}`;
  try {
    const source = await prisma.idea.create({
      data: {
        title, dueAt: new Date("2100-01-01T00:00:00Z"), pendingDismissal: false,
        entries: { create: [
          {
            content: "Read this\nhttps://example.com", isTodo: true,
            completedAt: new Date("2026-11-22T12:00:00Z"), createdAt: new Date("2026-11-01T12:00:00Z"),
            images: { create: [
              { position: 0, contentType: "image/png", data: new Uint8Array([1, 2, 3]) },
              { position: 1, contentType: "image/jpeg", data: new Uint8Array([4, 5, 6]) },
            ] },
          },
          { content: "Unchanged sibling", createdAt: new Date("2026-11-02T12:00:00Z") },
        ] },
      },
      include: { entries: { orderBy: { createdAt: "asc" }, include: { images: { orderBy: { position: "asc" } } } } },
    });
    ids.push(source.id);
    const original = source.entries[0];
    const newId = await moveEntryToBolt(prisma, source.id, original.id, title);
    ids.push(newId);
    const moved = await prisma.ideaEntry.findUniqueOrThrow({
      where: { id: original.id }, include: { images: { orderBy: { position: "asc" } } },
    });
    assert.deepEqual(moved, { ...original, ideaId: newId });
    const parent = await prisma.idea.findUniqueOrThrow({ where: { id: source.id }, include: { entries: { orderBy: { createdAt: "asc" } } } });
    assert.equal(parent.dueAt.toISOString(), source.dueAt.toISOString());
    assert.equal(parent.updatedAt.toISOString(), source.updatedAt.toISOString());
    assert.equal(parent.pendingDismissal, false);
    assert.equal(parent.entries.length, 2);
    const link = parent.entries[0];
    assert.equal(link.linkedIdeaId, newId);
    assert.equal(link.content, original.content);
    assert.equal(link.createdAt.toISOString(), original.createdAt.toISOString());
    assert.equal(link.isTodo, false);
    assert.equal(link.completedAt, null);
    assert.equal(parent.entries[1].content, "Unchanged sibling");
    const bolt = await prisma.idea.findUniqueOrThrow({ where: { id: newId } });
    assert.equal(bolt.title, title);
    assert.equal(bolt.pendingDismissal, true);
    assert.equal(bolt.archivedAt, null);
    assert.ok(bolt.dueAt <= new Date(), "A breakout must be immediately due");

    for (const id of [original.id, link.id, "cmivnlm9w0000356l5ih14d7z"]) {
      await assert.rejects(moveEntryToBolt(prisma, source.id, id, title), { code: "P2025" });
      assert.equal(await prisma.idea.count({ where: { title } }), 2, "Failed moves must roll back the newly created bolt");
    }
    await prisma.idea.update({ where: { id: source.id }, data: { deletedAt: new Date() } });
    await assert.rejects(moveEntryToBolt(prisma, source.id, parent.entries[1].id, title), { code: "P2025" });
    assert.equal(await prisma.idea.count({ where: { title } }), 2);
    await prisma.idea.delete({ where: { id: newId } });
    assert.equal((await prisma.ideaEntry.findUniqueOrThrow({ where: { id: link.id } })).linkedIdeaId, null);
  } finally {
    await prisma.idea.deleteMany({ where: { id: { in: ids } } });
  }
});

test("concurrent breakouts create exactly one new bolt and one source link", async () => {
  const prisma = getPrisma();
  const databases = await prisma.$queryRaw<{ name: string }[]>`SELECT current_database() AS name`;
  assert.equal(databases[0].name, "bolts_dev", "Refusing to write test data outside bolts_dev");
  const title = `Concurrent breakout ${randomUUID()}`;
  const source = await prisma.idea.create({
    data: { title, entries: { create: { content: "One entry" } } }, include: { entries: true },
  });
  try {
    const results = await Promise.allSettled([
      moveEntryToBolt(prisma, source.id, source.entries[0].id, title),
      moveEntryToBolt(prisma, source.id, source.entries[0].id, title),
    ]);
    assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
    assert.equal(results.filter((result) => result.status === "rejected").length, 1);
    assert.equal(await prisma.idea.count({ where: { title } }), 2);
    const links = await prisma.ideaEntry.findMany({ where: { ideaId: source.id } });
    assert.equal(links.length, 1);
    assert.ok(links[0].linkedIdeaId);
  } finally {
    await prisma.idea.deleteMany({ where: { title } });
  }
});

test("Bolts persists ideas and dated entries only in its isolated development database", async () => {
  const prisma = getPrisma();
  const ids: string[] = [];
  try {
    const databases = await prisma.$queryRaw<{ name: string }[]>`SELECT current_database() AS name`;
    assert.equal(databases[0].name, "bolts_dev", "Refusing to write test data outside bolts_dev");
    const originalDate = new Date("2026-01-01T00:00:00Z");
    const first = await prisma.idea.create({
      data: { title: "Integration test: first idea", updatedAt: originalDate },
    });

    ids.push(first.id);
    const second = await prisma.idea.create({ data: { title: "Integration test: second idea" } });
    ids.push(second.id);

    await prisma.idea.update({
      where: { id: first.id },
      data: {
        updatedAt: new Date(),
        entries: {
          create: [
            { content: "An earlier discovery", createdAt: originalDate },
            { content: "Another thought\nwith two lines." },
          ],
        },
      },
    });

    const reread = await prisma.idea.findUniqueOrThrow({
      where: { id: first.id },
      include: { entries: { orderBy: [{ createdAt: "asc" }, { id: "asc" }] } },
    });
    assert.equal(reread.title, first.title);
    assert.ok(reread.updatedAt > originalDate);
    assert.deepEqual(reread.entries.map((entry) => entry.content), [
      "An earlier discovery", "Another thought\nwith two lines.",
    ]);
    assert.ok(reread.entries[1].createdAt instanceof Date);
    assert.ok(reread.entries.every((entry) => !entry.isTodo && entry.completedAt === null));
    assert.ok(reread.entries[1].createdAt >= first.createdAt);
    assert.equal(await prisma.ideaEntry.count({ where: { ideaId: second.id } }), 0);

    const summary = await prisma.idea.findUniqueOrThrow({
      where: { id: first.id },
      select: ideaFeedSelect,
    });
    assert.equal(summary._count.entries, 2);
    assert.equal(summary.entries.length, 1);
    assert.equal(summary.entries[0].content, "Another thought\nwith two lines.");
    assert.equal(summary.entries[0].createdAt.toISOString(), reread.entries[1].createdAt.toISOString());
    const emptySummary = await prisma.idea.findUniqueOrThrow({
      where: { id: second.id },
      select: ideaFeedSelect,
    });
    assert.deepEqual(emptySummary.entries, []);

    const deletedAt = new Date();
    await prisma.idea.update({
      where: { id: first.id, ...activeIdeaWhere },
      data: { deletedAt },
    });
    const retained = await prisma.idea.findUniqueOrThrow({
      where: { id: first.id },
      include: { entries: { orderBy: [{ createdAt: "asc" }, { id: "asc" }] } },
    });
    assert.equal(retained.deletedAt?.toISOString(), deletedAt.toISOString());
    assert.deepEqual(retained.entries, reread.entries, "Soft deletion must retain all original entries");
    assert.equal(await prisma.idea.findUnique({ where: { id: first.id, ...activeIdeaWhere } }), null);
    const active = await prisma.idea.findMany({
      where: { id: { in: ids }, ...activeIdeaWhere },
      select: ideaFeedSelect,
    });
    assert.deepEqual(active.map((idea) => idea.id), [second.id]);
    await assert.rejects(prisma.idea.update({
      where: { id: first.id, ...activeIdeaWhere },
      data: { entries: { create: { content: "This stale entry must not be added" } } },
    }), { code: "P2025" });
    assert.equal(await prisma.ideaEntry.count({ where: { ideaId: first.id } }), 2);

    await prisma.idea.delete({ where: { id: first.id } });
    assert.equal(await prisma.ideaEntry.count({ where: { ideaId: first.id } }), 0);
  } finally {
    if (ids.length > 0) await prisma.idea.deleteMany({ where: { id: { in: ids } } });
  }
});

test("to-do completion persists independently of notes, links and bolt scheduling", async () => {
  const prisma = getPrisma();
  const databases = await prisma.$queryRaw<{ name: string }[]>`SELECT current_database() AS name`;
  assert.equal(databases[0].name, "bolts_dev", "Refusing to write test data outside bolts_dev");
  const idea = await prisma.idea.create({
    data: {
      title: `Todo integration ${randomUUID()}`,
      dueAt: new Date("2100-01-01T00:00:00Z"),
      pendingDismissal: true,
      entries: { create: [
        parseEntryContent("[] Read https://example.com/article"),
        { content: "Keep this note" },
      ] },
    },
    include: { entries: true },
  });
  try {
    const todo = idea.entries.find((entry) => entry.isTodo)!;
    const note = idea.entries.find((entry) => !entry.isTodo)!;
    const completedAt = new Date("2026-11-22T12:00:00Z");
    const where = { id: todo.id, ideaId: idea.id, isTodo: true, idea: activeIdeaWhere };
    assert.equal((await prisma.ideaEntry.updateMany({ where, data: { completedAt } })).count, 1);
    assert.equal((await prisma.ideaEntry.findUniqueOrThrow({ where: { id: todo.id } })).completedAt?.toISOString(), completedAt.toISOString());
    assert.equal((await prisma.ideaEntry.updateMany({ where: { ...where, id: note.id }, data: { completedAt } })).count, 0);
    const reread = await prisma.idea.findUniqueOrThrow({ where: { id: idea.id }, select: ideaFeedSelect });
    assert.equal(reread.dueAt.toISOString(), idea.dueAt.toISOString());
    const unchanged = await prisma.idea.findUniqueOrThrow({ where: { id: idea.id } });
    assert.equal(unchanged.updatedAt.toISOString(), idea.updatedAt.toISOString());
    assert.equal(unchanged.pendingDismissal, true);
    assert.equal((await prisma.ideaEntry.findUniqueOrThrow({ where: { id: note.id } })).completedAt, null);
    assert.equal((await prisma.ideaEntry.findUniqueOrThrow({ where: { id: todo.id } })).content, "Read https://example.com/article");
    assert.equal((await prisma.ideaEntry.updateMany({ where, data: { completedAt: null } })).count, 1);
    assert.equal((await prisma.ideaEntry.findUniqueOrThrow({ where: { id: todo.id } })).completedAt, null);
    await prisma.idea.update({ where: { id: idea.id }, data: { deletedAt: new Date() } });
    assert.equal((await prisma.ideaEntry.updateMany({ where, data: { completedAt } })).count, 0);
  } finally {
    await prisma.idea.delete({ where: { id: idea.id } });
  }
});

test("new bolts lead today's paged feed and return to normal ordering tomorrow", async () => {
  const prisma = getPrisma();
  const databases = await prisma.$queryRaw<{ name: string }[]>`SELECT current_database() AS name`;
  assert.equal(databases[0].name, "bolts_dev", "Refusing to write test data outside bolts_dev");
  const marker = `new-today-${randomUUID()}`;
  const asOf = new Date("1901-06-02T12:00:00Z");
  const start = new Date("1901-06-02T00:00:00Z");
  const tomorrow = new Date("1901-06-03T12:00:00Z");
  const request: IdeaPageRequest = { kind: "due", asOf: asOf.toISOString(), cursor: null };
  try {
    await prisma.idea.createMany({ data: [
      ...Array.from({ length: 13 }, (_, i) => ({
        title: `${marker} new ${i}`,
        createdAt: new Date(asOf.getTime() - Math.floor(i / 2) * 60000), dueAt: asOf,
      })),
      ...Array.from({ length: 12 }, (_, i) => ({
        title: `${marker} old ${i}`, createdAt: new Date("1899-01-01T00:00:00Z"),
        dueAt: new Date(i < 6 ? "1900-01-01T00:00:00Z" : "1900-01-02T00:00:00Z"),
      })),
      { title: `${marker} archived`, createdAt: asOf, dueAt: asOf, archivedAt: asOf },
      { title: `${marker} deleted`, createdAt: asOf, dueAt: asOf, deletedAt: asOf },
      { title: `${marker} snoozed`, createdAt: asOf, dueAt: new Date("1901-06-04T00:00:00Z") },
      { title: `${marker} dismissed`, createdAt: asOf, dueAt: new Date("1901-06-03T00:00:00Z") },
      { title: `${marker} after cutoff`, createdAt: new Date(asOf.getTime() + 60000), dueAt: asOf },
    ] });
    const newRows = await prisma.idea.findMany({
      where: { title: { startsWith: `${marker} new` } }, orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    });
    const oldRows = await prisma.idea.findMany({
      where: { title: { startsWith: `${marker} old` } }, orderBy: [{ dueAt: "asc" }, { createdAt: "asc" }, { id: "asc" }],
    });
    const expected = [...newRows, ...oldRows].map((idea) => idea.id);
    const first = await getIdeaPage(request);
    assert.deepEqual(first.ideas.map((idea) => idea.id), expected.slice(0, 10));
    assert.ok(first.ideas.every((idea) => idea.createdAt >= start));
    assert.ok(first.nextCursor);
    await prisma.idea.update({ where: { id: first.nextCursor.id }, data: { deletedAt: asOf } });
    const second = await getIdeaPage({ ...request, cursor: first.nextCursor });
    assert.deepEqual(second.ideas.map((idea) => idea.id), expected.slice(10, 20));
    assert.ok(second.nextCursor);
    await prisma.idea.update({ where: { id: second.nextCursor.id }, data: { dueAt: new Date("2100-01-01T00:00:00Z") } });
    const third = await getIdeaPage({ ...request, cursor: second.nextCursor });
    assert.deepEqual(third.ideas.map((idea) => idea.id), expected.slice(20));
    assert.equal(third.nextCursor, null);

    const tomorrowExpected = await prisma.idea.findMany({
      where: { title: { startsWith: marker }, deletedAt: null, archivedAt: null, dueAt: { lte: tomorrow } },
      orderBy: [{ dueAt: "asc" }, { createdAt: "asc" }, { id: "asc" }],
    });
    const tomorrowIds: string[] = [];
    let page = await getIdeaPage({ ...request, asOf: tomorrow.toISOString() });
    for (let count = 0; count < 5; count++) {
      tomorrowIds.push(...page.ideas.map((idea) => idea.id));
      if (!page.nextCursor) break;
      page = await getIdeaPage({ ...request, asOf: tomorrow.toISOString(), cursor: page.nextCursor });
    }
    assert.equal(page.nextCursor, null);
    assert.deepEqual(tomorrowIds, tomorrowExpected.map((idea) => idea.id));
    assert.equal(tomorrowIds[0], oldRows[0].id, "Untouched new bolts must lose priority tomorrow, not disappear");
  } finally {
    await prisma.idea.deleteMany({ where: { title: { startsWith: marker } } });
  }
});

test("due pagination and literal search stay complete across ties and removed cursor rows", async () => {
  const prisma = getPrisma();
  const ids: string[] = [];
  const marker = `schedule-${randomUUID()}`;
  try {
    const databases = await prisma.$queryRaw<{ name: string }[]>`SELECT current_database() AS name`;
    assert.equal(databases[0].name, "bolts_dev", "Refusing to write test data outside bolts_dev");
    for (let i = 0; i < 23; i++) {
      const idea = await prisma.idea.create({
        data: {
          title: `${marker} ${i}`,
          dueAt: new Date(i < 15 ? "1900-01-01T00:00:00Z" : "1900-01-02T00:00:00Z"),
          createdAt: new Date(i < 8 ? "1899-01-01T00:00:00Z" : "1899-01-02T00:00:00Z"),
        },
      });

      ids.push(idea.id);
    }
    const future = await prisma.idea.create({
      data: {
        title: `${marker} future`,
        dueAt: new Date("2100-01-01T00:00:00Z"),
        entries: { create: [
          { content: `${marker} literal 50%_\\ match`, createdAt: new Date("2020-01-01T00:00:00Z") },
          { content: "Latest entry does not contain the search phrase" },
        ] },
      },
    });
    ids.push(future.id);
    const expected = await prisma.idea.findMany({
      where: { id: { in: ids.slice(0, 23) } },
      orderBy: [{ dueAt: "asc" }, { createdAt: "asc" }, { id: "asc" }],
    });
    const request: IdeaPageRequest = { kind: "due", asOf: "1901-01-01T00:00:00.000Z", cursor: null };
    const first = await getIdeaPage(request);
    assert.equal(first.ideas.length, 10);
    assert.deepEqual(first.ideas.map((idea) => idea.id), expected.slice(0, 10).map((idea) => idea.id));
    assert.ok(first.nextCursor);
    const removedId = first.nextCursor.id;
    await prisma.idea.update({ where: { id: removedId }, data: { deletedAt: new Date() } });
    const second = await getIdeaPage({ ...request, cursor: first.nextCursor });
    assert.equal(second.ideas.length, 10);
    assert.ok(second.nextCursor);
    await prisma.idea.update({ where: { id: second.nextCursor.id }, data: { dueAt: new Date("2100-01-01T00:00:00Z") } });
    const third = await getIdeaPage({ ...request, cursor: second.nextCursor });
    assert.equal(third.ideas.length, 3);
    assert.equal(third.nextCursor, null);
    assert.deepEqual(
      [...first.ideas, ...second.ideas, ...third.ideas].map((idea) => idea.id),
      expected.map((idea) => idea.id),
    );
    const literal = await getIdeaPage({ kind: "search", query: `${marker.toUpperCase()} literal 50%_\\`, cursor: null });
    assert.deepEqual(literal.ideas.map((idea) => idea.id), [future.id]);
    assert.equal(literal.ideas[0].entries[0].content, "Latest entry does not contain the search phrase");
    const titles = await getIdeaPage({ kind: "search", query: marker.toUpperCase(), cursor: null });
    assert.equal(titles.ideas.length, 10);
    assert.ok(titles.nextCursor);
    assert.ok(titles.ideas.every((idea) => idea.id !== removedId));
    const match = await getIdeaPage({ kind: "search", query: `${marker} future`, cursor: null });
    assert.deepEqual(match.ideas.map((idea) => idea.id), [future.id]);
    await prisma.idea.update({
      where: { id: future.id },
      data: { archivedAt: new Date(), dueAt: new Date("1900-01-01T00:00:00Z") },
    });
    const archivedSearch = await getIdeaPage({ kind: "search", query: `${marker} future`, cursor: null });
    assert.deepEqual(archivedSearch.ideas.map((idea) => idea.id), [future.id]);
    assert.ok(archivedSearch.ideas[0].archivedAt instanceof Date);
    const dueIds: string[] = [];
    let remaining = await getIdeaPage(request);
    dueIds.push(...remaining.ideas.map((idea) => idea.id));
    while (remaining.nextCursor) {
      remaining = await getIdeaPage({ ...request, cursor: remaining.nextCursor });
      dueIds.push(...remaining.ideas.map((idea) => idea.id));
    }
    assert.ok(!dueIds.includes(future.id), "Archived bolts must not appear on any due page");
    const archivedDetail = await prisma.idea.findUniqueOrThrow({ where: { id: future.id }, include: { entries: true } });
    assert.equal(archivedDetail.entries.length, 2, "Archiving must retain all entries");
  } finally {
    if (ids.length > 0) await prisma.idea.deleteMany({ where: { id: { in: ids } } });
  }
});

test("entry images persist in order without entering feed payloads, survive archive and are hidden on deletion", async () => {
  const prisma = getPrisma();
  let ideaId: string | undefined;
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64");
  try {
    const databases = await prisma.$queryRaw<{ name: string }[]>`SELECT current_database() AS name`;
    assert.equal(databases[0].name, "bolts_dev", "Refusing to write test data outside bolts_dev");
    const idea = await prisma.idea.create({
      data: { title: `Image integration ${randomUUID()}`, pendingDismissal: true, entries: { create: {
        content: "",
        images: { create: [1, 0].map((position) => ({ contentType: "image/png", position, data: png })) },
      } } },
      include: { entries: { include: { images: { orderBy: { position: "asc" } } } } },
    });
    ideaId = idea.id;
    const images = idea.entries[0].images;
    assert.deepEqual(images.map((image) => image.position), [0, 1]);
    for (const image of images) assert.deepEqual(image.data, new Uint8Array(png));
    const summary = await prisma.idea.findUniqueOrThrow({ where: { id: idea.id }, select: ideaFeedSelect });
    assert.deepEqual(summary.entries[0].images, [{ id: images[0].id }]);
    assert.equal(summary.entries[0].content, "");
    const imageWhere = { id: images[0].id, entry: { idea: activeIdeaWhere } };
    await prisma.idea.update({ where: { id: idea.id }, data: { archivedAt: new Date() } });
    assert.ok(await prisma.ideaEntryImage.findFirst({ where: imageWhere }));
    await prisma.idea.update({ where: { id: idea.id }, data: { deletedAt: new Date() } });
    assert.equal(await prisma.ideaEntryImage.findFirst({ where: imageWhere }), null);
    assert.equal(await prisma.ideaEntryImage.count({ where: { entryId: idea.entries[0].id } }), 2);
    await prisma.idea.delete({ where: { id: idea.id } });
    assert.equal(await prisma.ideaEntryImage.count({ where: { entryId: idea.entries[0].id } }), 0);
  } finally {
    if (ideaId) await prisma.idea.deleteMany({ where: { id: ideaId } });
  }
});
