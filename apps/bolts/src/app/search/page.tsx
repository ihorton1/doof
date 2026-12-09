import React from "react";
import Link from "next/link";
import { IdeaCards } from "../../components/idea-cards";
import { OpenTodoResults } from "../../components/open-todo-results";
import {
  getIdeaLabels, getIdeaPage, getOpenTodoPage, ideaSearchHref, openTodoCursorSchema,
  openTodoFilterSchema, searchQuerySchema, type IdeaPageRequest,
} from "../../lib/idea-feed";
import { ideaLabelSchema } from "../../lib/ideas";
import { appPath } from "../../lib/paths";

export const dynamic = "force-dynamic";

export default async function SearchPage({ searchParams }: {
  searchParams: Promise<{
    q?: string | string[]; label?: string | string[]; openTodos?: string | string[];
    before?: string | string[]; entry?: string | string[];
  }>;
}) {
  const { q, label, openTodos: todoFilter, before, entry } = await searchParams;
  const parsed = searchQuerySchema.safeParse(q ?? "");
  const parsedLabel = ideaLabelSchema.safeParse(label ?? "");
  const parsedTodoFilter = openTodoFilterSchema.safeParse(todoFilter ?? "");
  const openTodos = parsedTodoFilter.success && parsedTodoFilter.data === "1";
  const parsedCursor = openTodoCursorSchema.nullable().safeParse(
    before === undefined && entry === undefined ? null : { createdAt: before, id: entry },
  );
  const query = parsed.success ? parsed.data : "";
  const selectedLabel = parsedLabel.success ? parsedLabel.data : "";
  const request: IdeaPageRequest = { kind: "search", query, label: selectedLabel, cursor: null };
  const validSearch = parsed.success && parsedLabel.success && parsedTodoFilter.success;
  const [labels, page, todoPage] = await Promise.all([
    getIdeaLabels(),
    validSearch && !openTodos && (query || selectedLabel) ? getIdeaPage(request) : null,
    validSearch && openTodos && parsedCursor.success
      ? getOpenTodoPage({ query, label: selectedLabel, cursor: parsedCursor.data }) : null,
  ]);
  const searchHref = (value: string) => ideaSearchHref({ query, label: value, openTodos });
  return (
    <main className="home-sheet">
      <Link href="/" className="back-link">&larr; Due bolts</Link>
      <h1>Search bolts</h1>
      <p className="search-intro">{openTodos
        ? "Find unfinished to-do entries by their text or bolt title, including snoozed and archived bolts."
        : "Find any bolt by its title or entry text, including snoozed and archived bolts."}</p>
      <form action={appPath("/search/")} method="get" className="idea-form search-form">
        {selectedLabel && <input type="hidden" name="label" value={selectedLabel} />}
        {openTodos && <input type="hidden" name="openTodos" value="1" />}
        <label htmlFor="bolt-query">{openTodos ? "Bolt title or to-do text" : "Title or entry text"}</label>
        <input id="bolt-query" type="search" name="q" defaultValue={query} maxLength={200}
          placeholder={openTodos ? "Search open to-dos..." : "Search your bolts..."} />
        <button className="button button-primary">Search</button>
      </form>
        <nav className="label-list" aria-label="Search filters">
          {selectedLabel && <Link href={searchHref("")} className="button button-secondary">Clear label filter</Link>}
          <Link href={ideaSearchHref({ query, label: selectedLabel, openTodos: !openTodos })}
            className="button button-secondary label-chip" aria-current={openTodos ? "true" : undefined}>
            &#9745; To-dos
          </Link>
          {(selectedLabel && !labels.includes(selectedLabel) ? [selectedLabel, ...labels] : labels).map((value) => (
            <Link key={value} href={searchHref(value)} className="button button-secondary label-chip"
              aria-current={value === selectedLabel ? "true" : undefined}>{value}</Link>
          ))}
        </nav>
      {!parsed.success && <p role="alert" className="form-error">{parsed.error.issues[0].message}</p>}
      {!parsedLabel.success && <p role="alert" className="form-error">{parsedLabel.error.issues[0].message}</p>}
      {!parsedTodoFilter.success && <p role="alert" className="form-error">{parsedTodoFilter.error.issues[0].message}</p>}
      {openTodos && !parsedCursor.success && <p role="alert" className="form-error">This to-do results page is invalid. Select To-dos to start again.</p>}
      {page && <IdeaCards key={JSON.stringify([query, selectedLabel])} initialPage={page} request={request} />}
      {todoPage && <OpenTodoResults page={todoPage} query={query} label={selectedLabel} />}
    </main>
  );
}
