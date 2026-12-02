"use client";

import React, { useRef } from "react";
import Link from "next/link";
import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkBreaks from "remark-breaks";
import { entryLinkHref } from "../lib/entry-links";

const components: Components = {
  a: ({ href, children }) => href ? (
    <a href={href} className="entry-link" target="_blank" rel="noopener noreferrer">{children}</a>
  ) : <>{children}</>,
  img: ({ src, alt }) => typeof src === "string" && src ? (
    <a href={src} className="entry-link" target="_blank" rel="noopener noreferrer">{alt || src}</a>
  ) : <>{alt}</>,
  table: ({ children }) => <div className="entry-table"><table>{children}</table></div>,
};
const boltComponents: Components = {
  ...components,
  a: ({ children }) => <>{children}</>,
  img: ({ alt }) => <>{alt}</>,
  input: ({ checked }) => <span aria-hidden="true">{checked ? "[x]" : "[ ]"}</span>,
};

export function EntryText({ text, linkedIdeaId }: { text: string; linkedIdeaId?: string | null }) {
  const lastTap = useRef<{ time: number; x: number; y: number } | null>(null);
  const content = <Markdown remarkPlugins={[remarkGfm, remarkBreaks]} components={linkedIdeaId ? boltComponents : components}
    urlTransform={(url, _key, node) => entryLinkHref(url,
      node.children.length === 1 && node.children[0].type === "text" ? node.children[0].value : undefined) ?? ""
    }>{text || (linkedIdeaId ? "Untitled bolt" : "")}</Markdown>;
  if (linkedIdeaId) {
    return (
      <div className="entry-markdown">
      <Link href={`/ideas/${linkedIdeaId}`} className="entry-link entry-bolt-link" title="Double-tap to open bolt"
        onClick={(event) => {
          if (event.detail === 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
          const previous = lastTap.current;
          lastTap.current = { time: event.timeStamp, x: event.clientX, y: event.clientY };
          if (event.detail >= 2 || (previous && event.timeStamp - previous.time <= 350
            && Math.hypot(event.clientX - previous.x, event.clientY - previous.y) <= 20)) {
            lastTap.current = null;
            return;
          }
          event.preventDefault();
        }}>
        <span aria-hidden="true">&#9889;</span>{" "}{content}
      </Link>
      </div>
    );
  }
  return <div className="entry-markdown">{content}</div>;
}
