import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextRequest } from "next/server";
import { createSessionCookieValue, SESSION_COOKIE_NAME } from "../src/lib/auth";
import { findDuplicateDishes } from "../src/lib/dish-duplicates";
import { DuplicateDishDialog } from "../src/app/(app)/dishes/duplicate-dish-dialog";
import type { Prisma } from "../src/generated/prisma/client";

async function setup(t: TestContext) {
  const previousUrl = process.env.DATABASE_URL;
  const previousSecret = process.env.COOKIE_SECRET;
  process.env.DATABASE_URL = "postgresql://localhost:1/duplicates_test";
  process.env.COOKIE_SECRET = "test-only-duplicate-cookie-secret";
  t.after(() => {
    if (previousUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = previousUrl;
    if (previousSecret === undefined) delete process.env.COOKIE_SECRET;
    else process.env.COOKIE_SECRET = previousSecret;
  });
  const { prisma } = await import("../src/lib/prisma");
  const findMany = t.mock.fn<(_args: Prisma.DishFindManyArgs) => Promise<{ id: string; name: string; updatedAt: Date }[]>>(
    async () => [{ id: "dish-existing", name: "Tomato Stew", updatedAt: new Date("2026-12-01T12:00:00Z") }],
  );
  const imageRows = t.mock.fn(async (): Promise<{ id: string }[]> => []);
  const original = prisma.dish.findMany;
  const originalQuery = prisma.$queryRaw;
  Object.defineProperty(prisma.dish, "findMany", { value: findMany, configurable: true, writable: true });
  Object.defineProperty(prisma, "$queryRaw", { value: imageRows, configurable: true, writable: true });
  t.after(() => Object.defineProperty(prisma.dish, "findMany", { value: original, configurable: true, writable: true }));
  t.after(() => Object.defineProperty(prisma, "$queryRaw", { value: originalQuery, configurable: true, writable: true }));
  const { POST } = await import("../src/app/api/dishes/duplicates/route");
  const cookie = `${SESSION_COOKIE_NAME}=${createSessionCookieValue()}`;
  const request = (body: string, authenticated = true) => POST(new NextRequest("http://localhost/api/dishes/duplicates", {
    method: "POST",
    headers: authenticated ? { cookie } : {},
    body,
  }));
  return { request, findMany, imageRows };
}

test("duplicate lookup requires authentication before reading saved dishes", async (t) => {
  const { request, findMany } = await setup(t);
  const response = await request(JSON.stringify({ name: "Stew" }), false);
  assert.equal(response.status, 401);
  assert.equal(findMany.mock.callCount(), 0);
});

test("duplicate lookup matches trimmed case-insensitive titles or source links and excludes the edited dish", async (t) => {
  const { request, findMany } = await setup(t);
  const response = await request(JSON.stringify({
    name: "  tomato stew  ",
    sourceUrl: " https://example.com/stew ",
    excludeId: "dish-editing",
  }));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  assert.deepEqual(await response.json(), { dishes: [{ id: "dish-existing", name: "Tomato Stew" }] });
  assert.deepEqual(findMany.mock.calls[0].arguments[0], {
    where: {
      OR: [{ name: { equals: "tomato stew", mode: "insensitive" } }, { sourceUrl: "https://example.com/stew" }],
      id: { not: "dish-editing" },
    },
    select: { id: true, name: true, updatedAt: true },
    orderBy: [{ name: "asc" }, { id: "asc" }],
  });
});

test("duplicate thumbnails use versioned dish-image paths without reading stored image bytes", async (t) => {
  const { request, findMany, imageRows } = await setup(t);
  imageRows.mock.mockImplementation(async () => [{ id: "dish-existing" }]);
  const response = await request(JSON.stringify({ name: "Tomato Stew" }));
  assert.deepEqual(await response.json(), {
    dishes: [{
      id: "dish-existing",
      name: "Tomato Stew",
      imageUrl: `/api/dishes/dish-existing/image?v=${new Date("2026-12-01T12:00:00Z").getTime()}`,
    }],
  });
  assert.equal(findMany.mock.calls[0].arguments[0].select?.imageUrl, undefined);
});

test("title-only lookup supports AI and manual recipes without a source link", async (t) => {
  const { request, findMany } = await setup(t);
  findMany.mock.mockImplementation(async () => []);
  const response = await request(JSON.stringify({ name: "New dinner", sourceUrl: "" }));
  assert.deepEqual(await response.json(), { dishes: [] });
  assert.deepEqual(findMany.mock.calls[0].arguments[0].where, {
    OR: [{ name: { equals: "New dinner", mode: "insensitive" } }],
  });
});

test("duplicate lookup rejects malformed and oversized queries without a database read", async (t) => {
  const { request, findMany } = await setup(t);
  for (const body of [
    "{bad", "null", "{}", JSON.stringify({ name: " ", sourceUrl: "" }),
    JSON.stringify({ name: "a".repeat(201) }),
    JSON.stringify({ sourceUrl: "a".repeat(501) }),
    JSON.stringify({ name: "Stew", excludeId: "" }),
  ]) {
    assert.equal((await request(body)).status, 400);
  }
  assert.equal(findMany.mock.callCount(), 0);
});

test("database failures are logged and surfaced instead of reporting no duplicates", async (t) => {
  const { request, findMany } = await setup(t);
  const failure = new Error("Test database unavailable");
  findMany.mock.mockImplementation(async () => { throw failure; });
  const log = t.mock.method(console, "error", () => {});
  const response = await request(JSON.stringify({ name: "Stew" }));
  assert.equal(response.status, 500);
  assert.match((await response.json()).error, /Could not check/);
  assert.deepEqual(log.mock.calls[0].arguments, ["Could not check for duplicate dishes", failure]);
});

test("client lookup rejects expired sessions, server failures and malformed successful responses", async (t) => {
  const fetchMock = t.mock.method(globalThis, "fetch");
  for (const [status, body, message] of [
    [401, { error: "Sign in" }, /session has expired/],
    [500, { error: "Database unavailable" }, /Database unavailable/],
    [200, { dishes: "invalid" }, /invalid response/],
  ] as const) {
    fetchMock.mock.mockImplementation(async () => Response.json(body, { status }));
    await assert.rejects(() => findDuplicateDishes({ name: "Stew" }), message);
  }
});

test("duplicate dialog links open existing dishes without losing the unsaved form", () => {
  const html = renderToStaticMarkup(createElement(DuplicateDishDialog, {
    dishes: [{ id: "dish/one", name: "Tomato <stew>", imageUrl: "/api/dishes/dish%2Fone/image?v=1" }],
    onDecision() {},
  }));
  assert.match(html, /href="\/dishes\/dish%2Fone"/);
  assert.match(html, /target="_blank" rel="noopener noreferrer"/);
  assert.match(html, /Tomato &lt;stew&gt;/);
  assert.match(html, /<img[^>]*src="\/api\/dishes\/dish%2Fone\/image\?v=1"/);
  assert.match(html, /Open a dish in a new tab/);
  assert.doesNotMatch(html, /\(opens new tab\)/);
  assert.match(html, />Continue anyway<\/button>/);
  assert.doesNotMatch(html, />Cancel<\/button>/);
});
