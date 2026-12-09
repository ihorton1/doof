"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { loadIdeaPage } from "../app/actions";
import type { IdeaPage, IdeaPageRequest } from "../lib/idea-feed";
import { EntryText } from "./entry-text";
import { SwipeIdeaCard } from "./swipe-idea-card";
import { EntryImages } from "./entry-images";
import { ideaLabel } from "../lib/ideas";
import { BoltLabels } from "./bolt-labels";

export function IdeaCards({ initialPage, request, preview = false }: { initialPage: IdeaPage; request: IdeaPageRequest; preview?: boolean }) {
  const [page, setPage] = useState(initialPage);
  const [snapshot] = useState(request);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const loadingRef = useRef(false);
  const sentinelRef = useRef<HTMLDivElement>(null);

  const loadMore = useCallback(async () => {
    if (loadingRef.current || !page.nextCursor) return;
    loadingRef.current = true;
    setLoading(true);
    setError("");
    try {
      const result = await loadIdeaPage({ ...snapshot, cursor: page.nextCursor });
      if (result.error !== undefined) {
        setError(result.error);
      } else {
        setPage((current) => {
          const ids = new Set(current.ideas.map((idea) => idea.id));
          return {
            ideas: [...current.ideas, ...result.page.ideas.filter((idea) => !ids.has(idea.id))],
            nextCursor: result.page.nextCursor,
          };
        });
      }
    } catch (failure) {
      console.error("Bolts: could not load more ideas", failure);
      setError("More bolts could not be loaded. Please try again.");
    } finally {
      loadingRef.current = false;
      setLoading(false);
    }
  }, [page.nextCursor, snapshot]);

  useEffect(() => {
    const sentinel = sentinelRef.current;
    if (preview || !sentinel || !page.nextCursor || error || !("IntersectionObserver" in window)) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) void loadMore();
    }, { rootMargin: "200px" });
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [preview, page.nextCursor, error, loadMore]);

  return (
    <>
      {page.ideas.length === 0 && !page.nextCursor && (
        <div className="empty-state">
          <h2>{request.kind === "due" ? "Nothing due right now." : "No matching bolts."}</h2>
          <p>{request.kind === "due"
            ? "Add a new bolt, search your bolts, or come back when another thought is ready to revisit."
            : "Try another label, title or a phrase from an entry. Snoozed and archived bolts are included."}</p>
        </div>
      )}
      <ul className="idea-list" aria-label={request.kind === "due" ? "Your bolts" : "Search results"} aria-busy={loading}>
        {page.ideas.map((idea) => {
          const latestEntry = idea.entries[0];
          const content = (
            <>
              {idea.title || request.kind !== "due" ? (
                <Link className="idea-card-title" href={`/ideas/${idea.id}`}>{ideaLabel(idea.title)}</Link>
              ) : (
                <Link className="idea-card-open" href={`/ideas/${idea.id}`} aria-label="Untitled bolt" />
              )}
              <BoltLabels labels={idea.labels} />
              {latestEntry && (
                <div className={`idea-card-preview${latestEntry.completedAt ? " todo-completed" : ""}`}>
                  <time dateTime={latestEntry.createdAt.toISOString()}>
                    {latestEntry.createdAt.toISOString().slice(0, 10)}
                  </time>
                  {latestEntry.isTodo && <span className="todo-status">{latestEntry.completedAt ? "Completed" : "To-do"}</span>}
                  {(latestEntry.content || latestEntry.linkedIdeaId) && <EntryText text={latestEntry.content} linkedIdeaId={latestEntry.linkedIdeaId} />}
                  <EntryImages images={latestEntry.images} compact />
                </div>
              )}
              <span className="idea-card-meta">
                <span>{idea._count.entries} {idea._count.entries === 1 ? "entry" : "entries"}</span>
                {idea.archivedAt && <span className="archive-badge">Archived</span>}
              </span>
            </>
          );
          return (
            <li key={idea.id}>
              {request.kind === "due" ? (
                <SwipeIdeaCard idea={idea} onRemoved={(action) => {
                    setPage((current) => ({ ...current, ideas: current.ideas.filter((item) => item.id !== idea.id) }));
                    setNotice(`"${ideaLabel(idea.title)}" ${action}.`);
                }}>
                  {content}
                </SwipeIdeaCard>
              ) : <article className="idea-card">{content}</article>}
            </li>
          );
        })}
      </ul>
      <p className="save-status feed-status" role="status">{notice}</p>
      {error && <p className="form-error" role="alert">{error}</p>}
      {page.nextCursor && (
        <div className="feed-pagination" ref={sentinelRef}>
          <button type="button" className="button button-secondary" disabled={loading} onClick={() => void loadMore()}>
            {loading ? "Loading..." : error ? "Try loading more" : "Load more"}
          </button>
        </div>
      )}
    </>
  );
}
