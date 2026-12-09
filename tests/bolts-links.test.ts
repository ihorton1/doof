import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DomUtils, parseDocument } from "htmlparser2";
import { extractEntryLinks } from "../apps/bolts/src/lib/entry-links";
import { EntryText } from "../apps/bolts/src/components/entry-text";
import { IdeaLinks, IdeaViews } from "../apps/bolts/src/components/idea-views";
import type { IdeaDetail } from "../apps/bolts/src/lib/ideas";
import { EntryCard } from "../apps/bolts/src/components/entry-card";
import { IdeaList } from "../apps/bolts/src/components/idea-list";

function entry(id: string, content: string, date = "2026-11-22T10:00:00Z"): IdeaDetail["entries"][number] {
  return { id, content, linkedIdeaId: null, isTodo: false, completedAt: null, createdAt: new Date(date), images: [] };
}

test("entries render Markdown blocks and inline formatting while preserving ordinary line breaks", () => {
  const text = "# Heading\n\n**Bold** and *italic* and ~~removed~~ with `inline code`.\nNext line\n\n"
    + "- First\n- Second\n\n1. Ordered\n2. List\n\n> A quote\n\n```js\nconst x = 1;\n```\n\n"
    + "| Name | Value |\n| --- | --- |\n| Item | 2 |";
  const document = parseDocument(renderToStaticMarkup(createElement(EntryText, { text })));
  for (const tag of ["h1", "strong", "em", "del", "code", "br", "ul", "ol", "blockquote", "pre", "table", "th", "td"]) {
    assert.ok(DomUtils.findOne((node) => node.name === tag, document.children), `Missing ${tag}`);
  }
  const code = DomUtils.findOne((node) => node.name === "pre", document.children)!;
  assert.equal(DomUtils.textContent(code), "const x = 1;\n");
  assert.match(DomUtils.textContent(document), /Next line/);
});

test("Markdown links and references share labels and destinations with Links, excluding code and unsafe schemes", () => {
  const text = "[**Read** this](https://example.com/a_(b)) and [Reference][ref], www.example.org.\n\n"
    + "`https://code.example.com`\n\n```\nhttps://fenced.example.com\n```\n\n"
    + "[unsafe](javascript:alert%281%29) [relative](/settings) [mail](mailto:a@example.com)\n\n"
    + "[ref]: https://reference.example.com/path";
  const extracted = extractEntryLinks(text);
  assert.deepEqual(extracted.map(({ href, label }) => ({ href, label })), [
    { href: "https://example.com/a_(b)", label: "Read this" },
    { href: "https://reference.example.com/path", label: "Reference" },
    { href: "https://www.example.org", label: "www.example.org" },
  ]);
  for (const element of [
    createElement(EntryText, { text }),
    createElement(IdeaLinks, { entries: [entry("markdown", text)] }),
  ]) {
    const document = parseDocument(renderToStaticMarkup(element));
    const anchors = DomUtils.findAll((node) => node.name === "a", document.children);
    assert.deepEqual(anchors.map((anchor) => anchor.attribs.href), extracted.map((link) => link.href));
    for (const anchor of anchors) {
      assert.equal(anchor.attribs.target, "_blank");
      assert.equal(anchor.attribs.rel, "noopener noreferrer");
    }
  }
});

test("Markdown never executes HTML or loads external images and cannot nest links in a breakout", () => {
  const text = '<script>alert(1)</script>\n\n<img src="https://tracking.example.com/pixel" onerror="alert(1)">\n\n'
    + "![Diagram](https://example.com/image.png) [unsafe](data:text/html,test)\n\n**A bolt** [link](https://example.com)";
  const document = parseDocument(renderToStaticMarkup(createElement(EntryText, { text })));
  assert.equal(DomUtils.findAll((node) => ["script", "img", "iframe"].includes(node.name), document.children).length, 0);
  const links = DomUtils.findAll((node) => node.name === "a", document.children);
  assert.deepEqual(links.map((link) => link.attribs.href), ["https://example.com/image.png", "https://example.com"]);
  const breakout = parseDocument(renderToStaticMarkup(createElement(EntryText, { text, linkedIdeaId: "bolt-id" })));
  const anchors = DomUtils.findAll((node) => node.name === "a", breakout.children);
  assert.equal(anchors.length, 1);
  assert.equal(anchors[0].attribs.href, "/ideas/bolt-id");
  assert.ok(DomUtils.findOne((node) => node.name === "strong", anchors[0].children));
});

test("Markdown uses valid block containers in entries, to-dos and feed previews", () => {
  const saved = entry("markdown", "**Formatted**\n\n- A list\n- Another item");
  for (const isTodo of [false, true]) {
    const document = parseDocument(renderToStaticMarkup(createElement(EntryCard, {
      ideaId: "bolt-id", entry: { ...saved, isTodo, completedAt: isTodo ? new Date() : null },
    })));
    const markdown = DomUtils.findOne((node) => node.attribs.class === "entry-markdown", document.children)!;
    assert.equal(markdown.parent?.type, "tag");
    assert.ok(markdown.parent && "name" in markdown.parent && markdown.parent.name === "li");
    assert.ok(DomUtils.findOne((node) => node.name === "strong", markdown.children));
    assert.ok(DomUtils.findOne((node) => node.name === "ul", markdown.children));
  }
  const html = renderToStaticMarkup(createElement(IdeaList, {
    page: { ideas: [{
      id: "bolt-id", title: "Markdown", dueAt: new Date(), createdAt: new Date(), snoozeCount: 0,
      archivedAt: null, labels: [], _count: { entries: 1 }, entries: [saved],
    }], nextCursor: null },
    request: { kind: "due", asOf: new Date().toISOString(), cursor: null },
  }));
  assert.match(html, /<strong>Formatted<\/strong>/);
  assert.match(html, /class="entry-markdown"/);
  assert.doesNotMatch(html, /<p><div/);
});

test("link collection and inline entry text use identical URL parsing and punctuation rules", () => {
  const texts = [
    "See https://example.com/watch?v=1&list=2.\nAlso www.example.org.",
    "Try (https://example.com/a_(b)). Then [https://example.org/page]!",
    'HTTPS://example.com/a?q=1&b=2; and "www.example.org/path".',
    "javascript:alert(1) data:text/html,hi https:// <img onerror=alert(1)>",
    "Not a link. https://example.com/a_(b)), www.example.org/path!",
  ];
  for (const text of texts) {
    const links = extractEntryLinks(text);
    const document = parseDocument(renderToStaticMarkup(createElement(EntryText, { text })));
    const anchors = DomUtils.findAll((node) => node.name === "a", document.children);
    assert.deepEqual(links.map((link) => link.href), anchors.map((anchor) => anchor.attribs.href));
    assert.deepEqual(links.map((link) => link.label), anchors.map((anchor) => DomUtils.textContent(anchor)));
    for (const link of links) {
      assert.ok(["http:", "https:"].includes(new URL(link.href).protocol));
    }
    assert.equal(DomUtils.textContent(document), text);
  }
  assert.deepEqual(extractEntryLinks("No web addresses here."), []);
});

test("Links lists all saved entries in order, including repeated URLs and older entries", () => {
  const entries = [
    entry("old", "First https://example.com/a then www.example.org.", "2026-11-18T10:00:00Z"),
    entry("text-only", "Just a note."),
    { ...entry("image-only", ""), images: [{ id: "image" }] },
    entry("new", "Again https://example.com/a and https://example.net/new."),
  ];
  const document = parseDocument(renderToStaticMarkup(createElement(IdeaLinks, { entries })));
  const anchors = DomUtils.findAll((node) => node.name === "a", document.children);
  assert.deepEqual(anchors.map((anchor) => anchor.attribs.href), [
    "https://example.com/a", "https://www.example.org", "https://example.com/a", "https://example.net/new",
  ]);
  for (const anchor of anchors) {
    assert.equal(anchor.attribs.target, "_blank");
    assert.equal(anchor.attribs.rel, "noopener noreferrer");
    assert.equal(DomUtils.findAll((node) => node.name === "a", anchor.children).length, 0);
  }
  const dates = DomUtils.findAll((node) => node.name === "time", document.children);
  assert.deepEqual(dates.map((date) => DomUtils.textContent(date)), ["2026-11-18", "2026-11-18", "2026-11-22", "2026-11-22"]);
  assert.equal(dates[0].attribs.datetime, "2026-11-18T10:00:00.000Z");
  assert.match(DomUtils.textContent(document), /example\.net/);
  assert.doesNotMatch(DomUtils.textContent(document), /Just a note/);
});

test("Links provides an empty state and renders URL labels as text rather than markup", () => {
  for (const entries of [[], [entry("plain", "Just a note.")], [{ ...entry("image", ""), images: [{ id: "image" }] }]]) {
    const html = renderToStaticMarkup(createElement(IdeaLinks, { entries }));
    assert.match(html, /No links yet/);
    assert.match(html, /Links from your saved entries will appear here/);
    assert.doesNotMatch(html, /<a\b/);
  }
  const html = renderToStaticMarkup(createElement(IdeaLinks, {
    entries: [entry("escaped", "https://example.com/?a=1&b=2 <script>alert(1)</script>")],
  }));
  assert.match(html, /a=1&amp;b=2/);
  assert.doesNotMatch(html, /<script|alert\(1\)/);
});

test("bolt tabs default to Entries with connected, accessible panels and mounted entry content", () => {
  const document = parseDocument(renderToStaticMarkup(createElement(IdeaViews, {
    ideaId: "cmivnlm9w0000356l5ih14d7z",
    entries: [entry("linked", "https://example.com")],
  }, createElement("textarea", { name: "content", defaultValue: "Unsaved draft" }))));
  const tabs = DomUtils.findAll((node) => node.attribs.role === "tab", document.children);
  const panels = DomUtils.findAll((node) => node.attribs.role === "tabpanel", document.children);
  assert.deepEqual(tabs.map((tab) => DomUtils.textContent(tab)), ["Entries", "To-dos", "Links"]);
  assert.deepEqual(tabs.map((tab) => tab.attribs["aria-selected"]), ["true", "false", "false"]);
  assert.deepEqual(tabs.map((tab) => tab.attribs.tabindex), ["0", "-1", "-1"]);
  for (const [index, tab] of tabs.entries()) {
    assert.equal(tab.attribs["aria-controls"], panels[index].attribs.id);
    assert.equal(panels[index].attribs["aria-labelledby"], tab.attribs.id);
  }
  assert.equal(panels[0].attribs.hidden, undefined);
  assert.equal(panels[1].attribs.hidden, "");
  assert.equal(panels[2].attribs.hidden, "");
  assert.match(DomUtils.textContent(panels[0]), /Unsaved draft/);
  assert.match(DomUtils.textContent(panels[1]), /No to-dos yet/);
  assert.match(DomUtils.textContent(panels[2]), /https:\/\/example.com/);
});
