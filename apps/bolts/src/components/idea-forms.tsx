"use client";

import React, { useActionState, useEffect, useId, useRef, useState } from "react";
import Image from "next/image";
import { addEntry, archiveIdea, archiveIdeaAndReturn, createIdea, deleteIdea, dismissIdea, reactivateIdea, snoozeIdea, updateIdeaLabels } from "../app/actions";
import { ideaLabel, type IdeaSummary, type SaveState } from "../lib/ideas";
import { IdeaHeader } from "./idea-header";
import { snoozeDays } from "../lib/idea-schedule";
import { validateEntryImages } from "../lib/entry-images";
import { parseEntryContent } from "../lib/entry-todos";
import { initialEntryUrl } from "../lib/initial-entry-url";
import { appPath } from "../lib/paths";
import { BoltLabels } from "./bolt-labels";
import { LabelPicker } from "./label-picker";

export function NewIdeaForm({ labelSuggestions = [] }: { labelSuggestions?: string[] }) {
  const [title, setTitle] = useState("");
  return (
    <>
      <IdeaHeader />
      <NewEntryForm title={title} onTitleChange={setTitle} labelSuggestions={labelSuggestions} />
    </>
  );
}

export function NewEntryForm({ ideaId, title = "", onTitleChange, pendingDismissal = false, archived = false, labelSuggestions = [] }: {
  ideaId?: string; title?: string; onTitleChange?: (title: string) => void; pendingDismissal?: boolean; archived?: boolean; labelSuggestions?: string[];
}) {
  const [content, setContent] = useState("");
  const [labels, setLabels] = useState<string[]>([]);
  const [images, setImages] = useState<{ file: File; url: string }[]>([]);
  const imagesRef = useRef(images);
  const [imageError, setImageError] = useState("");
  const [failedImages, setFailedImages] = useState<string[]>([]);
  const [titleLookup, setTitleLookup] = useState<{ url: string; message: string } | null>(null);
  const titleEdited = useRef(false);
  const suggestedTitle = useRef<string | null>(null);
  const lookupRequest = useRef(0);

  useEffect(() => () => {
    for (const image of imagesRef.current) URL.revokeObjectURL(image.url);
  }, []);

  function updateImages(next: typeof images) {
    imagesRef.current = next;
    setImages(next);
  }

  function removeImage(url: string) {
    URL.revokeObjectURL(url);
    updateImages(imagesRef.current.filter((image) => image.url !== url));
    setFailedImages((current) => current.filter((failed) => failed !== url));
    setImageError("");
  }

  const [state, action, pending] = useActionState<SaveState, FormData>(
    async (previous, formData) => {
      for (const image of images) formData.append("images", image.file);
      const result = ideaId ? await addEntry(ideaId, previous, formData) : await createIdea(previous, formData);
      if (result.saved) {
        setContent("");
        for (const image of imagesRef.current) URL.revokeObjectURL(image.url);
        updateImages([]);
        setImageError("");
        setFailedImages([]);
      }
      return result;
    },
    {},
  );
  const [dismissState, dismissAction, dismissPending] = useActionState<SaveState, FormData>(dismissIdea.bind(null, ideaId ?? ""), {});
  const busy = pending || dismissPending;
  const entryUrl = !ideaId ? initialEntryUrl(content) : null;

  useEffect(() => {
    if (!entryUrl || title || titleEdited.current || busy || !onTitleChange) return;
    const controller = new AbortController();
    const request = ++lookupRequest.current;
    const timer = setTimeout(async () => {
      setTitleLookup({ url: entryUrl, message: "Looking up link title..." });
      try {
        const response = await fetch(appPath("/api/link-title/"), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ url: entryUrl }),
          signal: controller.signal,
        });
        const data: unknown = await response.json();
        if (controller.signal.aborted || request !== lookupRequest.current || titleEdited.current) return;
        if (!response.ok) {
          throw new Error(data && typeof data === "object" && "error" in data && typeof data.error === "string"
            ? data.error : "The link title could not be looked up.");
        }
        if (!data || typeof data !== "object" || !("title" in data) || typeof data.title !== "string"
          || !data.title.trim() || data.title.length > 200) {
          throw new Error("The website returned an invalid title.");
        }
        suggestedTitle.current = entryUrl;
        onTitleChange(data.title);
        setTitleLookup(null);
      } catch (error) {
        if (controller.signal.aborted || request !== lookupRequest.current || titleEdited.current) return;
        console.error("Bolts: link title suggestion failed", error instanceof Error ? error.name : "Unknown error");
        setTitleLookup({
          url: entryUrl,
          message: `${error instanceof Error ? error.message : "The link title could not be looked up."} You can still save this bolt.`,
        });
      }
    }, 400);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [entryUrl, content, title, busy, onTitleChange]);

  function changeContent(value: string) {
    lookupRequest.current++;
    setContent(value);
    if (suggestedTitle.current && initialEntryUrl(value) !== suggestedTitle.current && !titleEdited.current) {
      suggestedTitle.current = null;
      onTitleChange?.("");
    }
  }

  return (
    <form action={action} className="idea-form entry-form"
      onSubmit={() => { lookupRequest.current++; }}
      data-swipe-home-blocked={Boolean(content || images.length > 0 || (!ideaId && (title || labels.some(Boolean))) || busy)}
      onPaste={(event) => {
      const files = Array.from(event.clipboardData.files);
      if (files.length === 0) return;
      if (!event.clipboardData.getData("text/plain")) event.preventDefault();
      if (busy) return;
      const error = validateEntryImages([...images.map((image) => image.file), ...files]);
      if (error) {
        setImageError(error);
        return;
      }
      updateImages([...imagesRef.current, ...files.map((file) => ({ file, url: URL.createObjectURL(file) }))]);
      setImageError("");
    }}>
      {!ideaId && (
        <>
          <label htmlFor="new-idea-title" className="visually-hidden">Title</label>
          <input id="new-idea-title" name="title" placeholder="Title..."
            value={title} onChange={(event) => {
              titleEdited.current = true;
              lookupRequest.current++;
              setTitleLookup(null);
              onTitleChange?.(event.target.value);
            }} maxLength={200} disabled={busy}
            aria-invalid={Boolean(state.error)} aria-describedby={state.error ? "entry-error" : undefined} />
          {titleLookup && titleLookup.url === entryUrl && !busy && (
            <p className="save-status" role="status">{titleLookup.message}</p>
          )}
          <LabelPicker labels={labels} onChange={setLabels} suggestions={labelSuggestions} disabled={busy} />
        </>
      )}
      <label htmlFor="entry-content" className={ideaId ? undefined : "visually-hidden"}>{ideaId ? "Add to this idea" : "Entry"}</label>
      <textarea
        id="entry-content"
        name="content"
        placeholder="A note, a link, something you learned..."
        value={content}
        onChange={(event) => changeContent(event.target.value)}
        rows={3}
        autoFocus
        required={images.length === 0 && (Boolean(ideaId) || !title.trim())}
        maxLength={20000}
        disabled={busy}
        aria-invalid={Boolean(state.error)}
        aria-describedby={state.error ? "entry-error" : undefined}
      />
      {images.length > 0 && (
        <ul className="image-drafts" aria-label="Images to add">
          {images.map((image, index) => (
            <li key={image.url}>
              <Image src={image.url} alt={`Clipboard image ${index + 1} preview`} width={1200} height={900} unoptimized className="entry-image"
                onError={() => setFailedImages((current) => current.includes(image.url) ? current : [...current, image.url])} />
              <button type="button" className="button button-secondary image-draft-remove" disabled={busy} onClick={() => removeImage(image.url)} aria-label={`Remove image ${index + 1}`}>
                <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M3 6h18M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2M5 6l1 14h12l1-14M10 10v6m4-6v6" />
                </svg>
              </button>
            </li>
          ))}
        </ul>
      )}
      {imageError && <p role="alert" className="form-error">{imageError}</p>}
      {failedImages.length > 0 && <p role="alert" className="form-error">An image could not be displayed. Remove it and paste another image.</p>}
      {state.error && <p id="entry-error" role="alert" className="form-error">{state.error}</p>}
      {dismissState.error && <p role="alert" className="form-error">{dismissState.error}</p>}
      <div className={`form-footer entry-actions${ideaId ? "" : " new-idea-actions"}`}>
        {parseEntryContent(content).isTodo && <span className="todo-draft" role="status">To-do</span>}
        {ideaId && pendingDismissal && !archived && !content && images.length === 0 && (
          <button type="submit" formAction={dismissAction} formNoValidate className="button button-secondary done-for-now" disabled={busy}>
            {dismissPending ? "Saving..." : "Done for now"}
          </button>
        )}
        <button type="submit" className="button button-primary" disabled={busy || failedImages.length > 0}>
          {pending ? "Saving..." : ideaId ? "Add entry" : "Save"}
        </button>
      </div>
    </form>
  );
}

export function IdeaLabelsForm({ ideaId, labels, suggestions = [] }: { ideaId: string; labels: string[]; suggestions?: string[] }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(labels);
  const id = useId();
  const [state, action, pending] = useActionState<SaveState, FormData>(async (previous, data) => {
    const result = await updateIdeaLabels(ideaId, previous, data);
    if (result.saved) setEditing(false);
    return result;
  }, {});

  if (!editing) {
    return (
      <div className="bolt-label">
        <BoltLabels labels={labels} />
        <button type="button" className="button button-secondary" onClick={() => {
          setDraft(labels);
          setEditing(true);
        }}>{labels.length > 0 ? "Edit labels" : "Add labels"}</button>
      </div>
    );
  }
  return (
    <form action={action} className="idea-form bolt-label" data-swipe-home-blocked="true">
      <LabelPicker labels={draft} onChange={setDraft} suggestions={suggestions} disabled={pending} autoFocus errorId={state.error ? `${id}-error` : undefined} />
      {state.error && <p id={`${id}-error`} role="alert" className="form-error">{state.error}</p>}
      <div className="form-footer entry-actions">
        <button type="button" className="button button-secondary" disabled={pending} onClick={() => setEditing(false)}>Cancel</button>
        <button className="button button-primary" disabled={pending}>{pending ? "Saving..." : "Save labels"}</button>
      </div>
    </form>
  );
}

export function SnoozeIdeaForm({ idea, onSnoozed }: { idea: IdeaSummary; onSnoozed: () => void }) {
  const [state, action, pending] = useActionState<SaveState, FormData>(async () => {
    const result = await snoozeIdea(idea.id, idea.dueAt.toISOString());
    if (result.saved) onSnoozed();
    return result;
  }, {});
  const days = snoozeDays(idea.snoozeCount);
  return (
    <form action={action} className="swipe-action-form snooze-form">
      {state.error && <p role="alert" className="form-error">{state.error}</p>}
      <button className="button button-secondary" disabled={pending} aria-label={`Snooze ${ideaLabel(idea.title)} for ${days} ${days === 1 ? "day" : "days"}`}>
        <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75">
          <path d="M20.9 13A9 9 0 0 1 11 3.1 9 9 0 1 0 20.9 13Z" />
        </svg>
        <span>{pending ? "Snoozing..." : "Snooze"}</span>
        <span className="swipe-action-detail">{days} {days === 1 ? "day" : "days"}</span>
      </button>
    </form>
  );
}

export function ArchiveIdeaForm({ idea, onArchived }: { idea: Pick<IdeaSummary, "id" | "title">; onArchived?: () => void }) {
  const [state, action, pending] = useActionState<SaveState, FormData>(async () => {
    const result = await (onArchived ? archiveIdea(idea.id) : archiveIdeaAndReturn(idea.id));
    if (result.saved) onArchived?.();
    return result;
  }, {});
  return (
    <form action={action} className={onArchived ? "swipe-action-form archive-form" : "bolt-archive-menu-form"}>
      {state.error && <p role="alert" className="form-error">{state.error}</p>}
      <button className={onArchived ? "button button-archive" : "user-menu-item"} disabled={pending} aria-label={`Archive ${ideaLabel(idea.title)}`}>
        <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75">
          <path d="M4 8v12h16V8M3 3h18v5H3zM9 12h6" />
        </svg>
        <span>{pending ? "Archiving..." : "Archive"}</span>
      </button>
    </form>
  );
}

export function ReactivateIdeaForm({ ideaId }: { ideaId: string }) {
  const [state, action, pending] = useActionState<SaveState, FormData>(reactivateIdea.bind(null, ideaId), {});
  return (
    <form action={action} className="idea-form">
      {state.error && <p role="alert" className="form-error">{state.error}</p>}
      <button className="button button-secondary" disabled={pending}>{pending ? "Reactivating..." : "Reactivate"}</button>
    </form>
  );
}

export function DeleteIdeaForm({ ideaId }: { ideaId: string }) {
  const detailsRef = useRef<HTMLDetailsElement>(null);
  const [state, action, pending] = useActionState<SaveState, FormData>(deleteIdea.bind(null, ideaId), {});

  function cancel() {
    const details = detailsRef.current;
    if (details) {
      details.open = false;
      details.querySelector("summary")?.focus();
    }
  }

  return (
    <details className="delete-idea" ref={detailsRef}>
      <summary>Delete idea</summary>
      <form action={action} className="idea-form">
        <p className="delete-confirmation">Are you sure?</p>
        {state.error && <p role="alert" className="form-error">{state.error}</p>}
        <div className="form-footer">
          <button type="button" className="button button-secondary" disabled={pending} onClick={cancel}>Cancel</button>
          <button type="submit" className="button button-danger" disabled={pending}>
            {pending ? "Deleting..." : "Delete idea"}
          </button>
        </div>
      </form>
    </details>
  );
}
