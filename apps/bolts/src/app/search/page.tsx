import React from "react";
import Link from "next/link";
import { IdeaCards } from "../../components/idea-cards";
import { getIdeaLabels, getIdeaPage, searchQuerySchema, type IdeaPageRequest } from "../../lib/idea-feed";
import { ideaLabelSchema } from "../../lib/ideas";
import { appPath } from "../../lib/paths";

export const dynamic = "force-dynamic";

export default async function SearchPage({ searchParams }: {
  searchParams: Promise<{ q?: string | string[]; label?: string | string[] }>;
}) {
  const { q, label } = await searchParams;
  const parsed = searchQuerySchema.safeParse(q ?? "");
  const parsedLabel = ideaLabelSchema.safeParse(label ?? "");
  const query = parsed.success ? parsed.data : "";
  const selectedLabel = parsedLabel.success ? parsedLabel.data : "";
  const request: IdeaPageRequest = { kind: "search", query, label: selectedLabel, cursor: null };
  const [labels, page] = await Promise.all([
    getIdeaLabels(),
    parsed.success && parsedLabel.success && (query || selectedLabel) ? getIdeaPage(request) : null,
  ]);
  const searchHref = (value: string) => {
    const params = new URLSearchParams();
    if (query) params.set("q", query);
    if (value) params.set("label", value);
    return `/search${params.size ? `?${params}` : ""}`;
  };
  return (
    <main className="home-sheet">
      <Link href="/" className="back-link">&larr; Due bolts</Link>
      <h1>Search bolts</h1>
      <p className="search-intro">Find any bolt by its title or entry text, including snoozed and archived bolts.</p>
      <form action={appPath("/search/")} method="get" className="idea-form search-form">
        {selectedLabel && <input type="hidden" name="label" value={selectedLabel} />}
        <label htmlFor="bolt-query">Title or entry text</label>
        <input id="bolt-query" type="search" name="q" defaultValue={query} maxLength={200} placeholder="Search your bolts..." />
        <button className="button button-primary">Search</button>
      </form>
      {(labels.length > 0 || selectedLabel) && (
        <nav className="label-list" aria-label="Bolt labels">
          {selectedLabel && <Link href={searchHref("")} className="button button-secondary">Clear label filter</Link>}
          {(selectedLabel && !labels.includes(selectedLabel) ? [selectedLabel, ...labels] : labels).map((value) => (
            <Link key={value} href={searchHref(value)} className="button button-secondary label-chip"
              aria-current={value === selectedLabel ? "true" : undefined}>{value}</Link>
          ))}
        </nav>
      )}
      {!parsed.success && <p role="alert" className="form-error">{parsed.error.issues[0].message}</p>}
      {!parsedLabel.success && <p role="alert" className="form-error">{parsedLabel.error.issues[0].message}</p>}
      {page && <IdeaCards key={JSON.stringify([query, selectedLabel])} initialPage={page} request={request} />}
    </main>
  );
}
