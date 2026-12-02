import { DomUtils, parseDocument } from "htmlparser2";

export type PageMetadata = { title: string; kind: "news" | "article" | "page" };

function cleanTitle(value: unknown) {
  return typeof value === "string"
    ? DomUtils.textContent(parseDocument(value)).replace(/\s+/g, " ").trim().slice(0, 200)
    : "";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function extractPageMetadata(html: string): PageMetadata | null {
  const document = parseDocument(html);
  const meta = new Map<string, string>();
  for (const element of DomUtils.getElementsByTagName("meta", document.children)) {
    const key = (element.attribs.property || element.attribs.name)?.trim().toLowerCase();
    if (key && !meta.has(key) && element.attribs.content?.trim()) meta.set(key, element.attribs.content);
  }
  let kind: PageMetadata["kind"] = meta.get("og:type")?.trim().toLowerCase() === "article" ? "article" : "page";
  let newsTitle = "";
  let articleTitle = "";
  for (const script of DomUtils.getElementsByTagName("script", document.children)) {
    if (script.attribs.type?.trim().toLowerCase() !== "application/ld+json") continue;
    let data: unknown;
    try {
      data = JSON.parse(DomUtils.textContent(script));
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      continue; // Malformed optional metadata must not prevent Open Graph or HTML title extraction.
    }
    const pending: unknown[] = [data];
    while (pending.length) {
      const node = pending.pop();
      if (Array.isArray(node)) {
        for (let i = node.length - 1; i >= 0; i--) pending.push(node[i]);
      } else if (isRecord(node)) {
        const types = (Array.isArray(node["@type"]) ? node["@type"] : [node["@type"]])
          .filter((type): type is string => typeof type === "string")
          .map((type) => type.replace(/^https?:\/\/schema\.org\//, ""));
        if (types.includes("NewsArticle")) {
          kind = "news";
          newsTitle ||= cleanTitle(node.headline);
        } else if (types.some((type) => type === "Article" || type === "BlogPosting")) {
          if (kind !== "news") kind = "article";
          articleTitle ||= cleanTitle(node.headline);
        }
        for (const value of Object.values(node)) if (typeof value === "object" && value !== null) pending.push(value);
      }
    }
  }
  const titleElement = DomUtils.getElementsByTagName("title", document.children)[0];
  const title = newsTitle || articleTitle || cleanTitle(meta.get("og:title")) || cleanTitle(meta.get("twitter:title"))
    || cleanTitle(titleElement ? DomUtils.textContent(titleElement) : "");
  return title ? { title, kind } : null;
}
