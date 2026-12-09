import React from "react";
import Link from "next/link";
import { ideaSearchHref, type OpenTodoPage } from "../lib/idea-feed";
import { ideaLabel } from "../lib/ideas";
import { EntryImages } from "./entry-images";
import { EntryText } from "./entry-text";

export function OpenTodoResults({ page, query, label }: { page: OpenTodoPage; query: string; label: string }) {
  return (
    <>
      {page.entries.length === 0 && (
        <div className="empty-state">
          <h2>No matching open to-dos.</h2>
          <p>Try another label, bolt title or phrase from a to-do. Completed entries are excluded; snoozed and archived bolts are included.</p>
        </div>
      )}
      <ol className="entry-list" aria-label="Open to-do search results">
        {page.entries.map((entry) => (
          <li key={entry.id} className="entry-card">
            <Link href={`/ideas/${entry.idea.id}`} className="entry-link">{ideaLabel(entry.idea.title)}</Link>
            <div className="entry-heading">
              <time dateTime={entry.createdAt.toISOString()}>{entry.createdAt.toISOString().slice(0, 10)}</time>
              {entry.idea.archivedAt && <span className="archive-badge">Archived</span>}
            </div>
            <EntryText text={entry.content} linkedIdeaId={entry.linkedIdeaId} />
            <EntryImages images={entry.images} />
          </li>
        ))}
      </ol>
      {page.nextCursor && (
        <nav className="feed-pagination" aria-label="To-do result pages">
          <Link className="button button-secondary" href={ideaSearchHref({ query, label, openTodos: true, cursor: page.nextCursor })}>
            Next page
          </Link>
        </nav>
      )}
    </>
  );
}
