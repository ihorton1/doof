import assert from "node:assert/strict";
import http from "node:http";
import https from "node:https";
import { test } from "node:test";
import { NextRequest } from "next/server";
import { POST } from "../apps/bolts/src/app/api/link-title/route";
import { extractPageMetadata } from "../apps/bolts/src/lib/page-metadata";
import { initialEntryUrl } from "../apps/bolts/src/lib/initial-entry-url";
import { createSessionCookieValue, SESSION_COOKIE_NAME } from "../apps/bolts/src/lib/auth";
import { publicLookup } from "../packages/web/fetch-page";

test("initial title lookup accepts only a single bare web link and leaves its source unchanged", () => {
  assert.equal(initialEntryUrl(" \n https://example.com/story#section \n "), "https://example.com/story#section");
  assert.equal(initialEntryUrl("www.example.com/story"), "https://www.example.com/story");
  for (const content of ["", "A note https://example.com", "https://a.com https://b.com", "[Article](https://a.com)", "[] https://a.com", "javascript:alert(1)", "https://"]) {
    assert.equal(initialEntryUrl(content), null, content);
  }
});

test("metadata prefers news and article headlines in JSON-LD graphs over social and HTML titles", () => {
  const html = `<title>Browser title</title><meta property="og:title" content="Social title">
    <script type="application/ld+json">${JSON.stringify({ "@graph": [
      { "@type": "Organization", name: "Publisher" },
      { "@type": ["Thing", "Article"], headline: "Article headline" },
      { "@type": "https://schema.org/NewsArticle", headline: "  News &amp; <em>analysis</em>\n today  " },
    ] })}</script>`;
  assert.deepEqual(extractPageMetadata(html), { title: "News & analysis today", kind: "news" });
  assert.deepEqual(extractPageMetadata('<script type="application/ld+json">[{"@type":"BlogPosting","headline":"A blog post"}]</script>'), {
    title: "A blog post", kind: "article",
  });
});

test("metadata falls back through Open Graph, Twitter and HTML without requiring an article classification", () => {
  assert.deepEqual(extractPageMetadata('<script type="application/ld+json">{bad}</script><meta property="OG:TITLE" content="  Fish &amp; chips "><title>Fallback</title>'), {
    title: "Fish & chips", kind: "page",
  });
  assert.deepEqual(extractPageMetadata('<meta property="og:type" content="article"><meta name="twitter:title" content="Twitter title"><title>Fallback</title>'), {
    title: "Twitter title", kind: "article",
  });
  assert.deepEqual(extractPageMetadata("<title>  Just\n a title  </title>"), { title: "Just a title", kind: "page" });
  assert.equal(extractPageMetadata('<meta property="og:title" content=" "><title> </title>'), null);
  assert.equal(extractPageMetadata(`<title>${"x".repeat(201)}</title>`)?.title.length, 200);
});

test("link title requests authenticate before fetching and reject malformed input explicitly", async (t) => {
  const previous = process.env.BOLTS_COOKIE_SECRET;
  process.env.BOLTS_COOKIE_SECRET = "test-only-link-title-secret";
  t.after(() => {
    if (previous === undefined) delete process.env.BOLTS_COOKIE_SECRET;
    else process.env.BOLTS_COOKIE_SECRET = previous;
  });
  const network = t.mock.method(https, "request", () => { throw new Error("No fetch should occur"); });
  const unauthenticated = await POST(new NextRequest("http://localhost/bolts/api/link-title/", {
    method: "POST", body: JSON.stringify({ url: "https://example.com" }),
  }));
  assert.equal(unauthenticated.status, 401);
  const cookie = `${SESSION_COOKIE_NAME}=${createSessionCookieValue()}`;
  for (const body of ["{bad", "{}", JSON.stringify({ url: 123 }), JSON.stringify({ url: "https://example.com/" + "x".repeat(500) })]) {
    const response = await POST(new NextRequest("http://localhost/bolts/api/link-title/", { method: "POST", headers: { cookie }, body }));
    assert.equal(response.status, 400);
    assert.equal(typeof (await response.json()).error, "string");
  }
  assert.equal(network.mock.callCount(), 0);
});

test("authenticated lookups extract metadata through protected redirects and report blocked or missing titles", async (t) => {
  const previous = process.env.BOLTS_COOKIE_SECRET;
  process.env.BOLTS_COOKIE_SECRET = "test-only-link-title-secret";
  t.after(() => {
    if (previous === undefined) delete process.env.BOLTS_COOKIE_SECRET;
    else process.env.BOLTS_COOKIE_SECRET = previous;
  });
  const server = http.createServer((request, response) => {
    response.setHeader("Content-Type", "text/html");
    if (request.url === "/redirect") response.writeHead(302, { Location: "/article" }).end();
    else if (request.url === "/private") response.writeHead(302, { Location: "http://127.0.0.1/" }).end();
    else if (request.url === "/blocked") response.writeHead(403).end();
    else if (request.url === "/untitled") response.end("<p>No title here.</p>");
    else response.end('<meta property="og:type" content="article"><meta property="og:title" content="An article &amp; its title">');
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  });
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const request = http.request;
  const calls: string[] = [];
  t.mock.method(https, "request", (url: URL, options: https.RequestOptions, callback: (response: http.IncomingMessage) => void) => {
    assert.equal(options.lookup, publicLookup);
    assert.equal(options.rejectUnauthorized, true);
    assert.equal(options.headers && "Cookie" in options.headers, false);
    calls.push(url.pathname);
    return request(new URL(`http://127.0.0.1:${address.port}${url.pathname}`), options, callback);
  });
  const cookie = `${SESSION_COOKIE_NAME}=${createSessionCookieValue()}`;
  const lookup = (url: string) => POST(new NextRequest("http://localhost/bolts/api/link-title/", {
    method: "POST", headers: { cookie }, body: JSON.stringify({ url }),
  }));
  const response = await lookup("https://example.com/redirect");
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Cache-Control"), "private, no-store");
  assert.deepEqual(await response.json(), { title: "An article & its title", kind: "article" });
  assert.deepEqual(calls, ["/redirect", "/article"]);
  for (const [url, message] of [
    ["https://example.com/private", /public internet address/],
    ["http://127.0.0.1", /public internet address/],
    ["https://example.com/blocked", /HTTP 403/],
    ["https://example.com/untitled", /No page title/],
  ] as const) {
    const failed = await lookup(url);
    assert.equal(failed.status, 422);
    assert.match((await failed.json()).error, message);
  }
});
