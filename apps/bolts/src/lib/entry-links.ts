import type { Nodes } from "mdast";
import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkGfm from "remark-gfm";

const parser = unified().use(remarkParse).use(remarkGfm);

export function entryLinkHref(url: string, label?: string) {
  const href = /^www\./i.test(url) ? `https://${url}`
    : label && /^www\./i.test(label) && url === `http://${label}` ? `https://${label}` : url;
  if (!URL.canParse(href)) return null;
  return ["http:", "https:"].includes(new URL(href).protocol) ? href : null;
}

function walk(node: Nodes, visit: (node: Nodes) => void) {
  visit(node);
  if ("children" in node) {
    for (const child of node.children) walk(child, visit);
  }
}

function labelText(node: Nodes): string {
  if ("children" in node) return node.children.map(labelText).join("");
  if ("value" in node) return node.value;
  return "alt" in node ? node.alt ?? "" : "";
}

export function extractEntryLinks(text: string) {
  const tree = parser.parse(text);
  const definitions = new Map<string, string>();
  walk(tree, (node) => {
    if (node.type === "definition" && !definitions.has(node.identifier)) definitions.set(node.identifier, node.url);
  });
  const links: { index: number; label: string; href: string }[] = [];
  walk(tree, (node) => {
    const url = node.type === "link" || node.type === "image" ? node.url
      : node.type === "linkReference" || node.type === "imageReference" ? definitions.get(node.identifier)
      : undefined;
    const label = labelText(node);
    const href = url ? entryLinkHref(url, label) : null;
    if (href && url) links.push({ index: links.length, label: label || url, href });
  });
  return links;
}
