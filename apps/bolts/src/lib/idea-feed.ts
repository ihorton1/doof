import { z } from "zod";
import type { Prisma } from "../generated/prisma/client";
import { activeIdeaWhere, ideaFeedSelect, ideaIdSchema, ideaLabelSchema, type IdeaSummary } from "./ideas";
import { getPrisma } from "./prisma";
import { londonDayStart } from "./idea-schedule";

export const IDEA_PAGE_SIZE = 10;
export const searchQuerySchema = z.string().trim().max(200, "Keep your search to 200 characters or fewer.");
export const ideaCursorSchema = z.object({
  dueAt: z.iso.datetime(),
  createdAt: z.iso.datetime(),
  id: ideaIdSchema,
});
export type IdeaCursor = z.infer<typeof ideaCursorSchema>;

export const ideaPageRequestSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("due"), asOf: z.iso.datetime(), cursor: ideaCursorSchema.nullable() }),
  z.object({
    kind: z.literal("search"), query: searchQuerySchema,
    label: ideaLabelSchema.optional(), cursor: ideaCursorSchema.nullable(),
  }).refine((request) => Boolean(request.query || request.label), {
    message: "Enter a title, some entry text or select a label.",
  }),
]);
export type IdeaPageRequest = z.infer<typeof ideaPageRequestSchema>;
export type IdeaPage = { ideas: IdeaSummary[]; nextCursor: IdeaCursor | null };
export type IdeaPageResult = { page: IdeaPage; error?: never } | { error: string; page?: never };

export const openTodoFilterSchema = z.enum(["", "1"], { error: "Select To-dos to filter unfinished entries." });
export const openTodoCursorSchema = ideaCursorSchema.omit({ dueAt: true });
export type OpenTodoCursor = z.infer<typeof openTodoCursorSchema>;
type OpenTodoRequest = { query: string; label?: string; cursor: OpenTodoCursor | null };

const openTodoSelect = {
  id: true,
  content: true,
  linkedIdeaId: true,
  createdAt: true,
  images: { orderBy: { position: "asc" }, select: { id: true } },
  idea: { select: { id: true, title: true, archivedAt: true } },
} satisfies Prisma.IdeaEntrySelect;

export type OpenTodoPage = {
  entries: Prisma.IdeaEntryGetPayload<{ select: typeof openTodoSelect }>[];
  nextCursor: OpenTodoCursor | null;
};

export function ideaSearchHref({ query, label, openTodos, cursor }: {
  query: string; label?: string; openTodos?: boolean; cursor?: OpenTodoCursor | null;
}) {
  const params = new URLSearchParams();
  if (query) params.set("q", query);
  if (label) params.set("label", label);
  if (openTodos) {
    params.set("openTodos", "1");
    if (cursor) {
      params.set("before", cursor.createdAt);
      params.set("entry", cursor.id);
    }
  }
  return `/search${params.size ? `?${params}` : ""}`;
}

export function openTodoPageArgs({ query, label, cursor }: OpenTodoRequest) {
  const filters: Prisma.IdeaEntryWhereInput[] = [{
    isTodo: true,
    completedAt: null,
    idea: { ...activeIdeaWhere, ...(label ? { labels: { has: label } } : {}) },
  }];
  if (query) {
    const literal = query.replace(/[\\%_]/g, "\\$&");
    filters.push({ OR: [
      { content: { contains: literal, mode: "insensitive" } },
      { idea: { title: { contains: literal, mode: "insensitive" } } },
    ] });
  }
  if (cursor) {
    const createdAt = new Date(cursor.createdAt);
    filters.push({ OR: [
      { createdAt: { lt: createdAt } },
      { createdAt, id: { lt: cursor.id } },
    ] });
  }
  return {
    where: { AND: filters },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: IDEA_PAGE_SIZE + 1,
    select: openTodoSelect,
  } satisfies Prisma.IdeaEntryFindManyArgs;
}

export async function getOpenTodoPage(request: OpenTodoRequest): Promise<OpenTodoPage> {
  const rows = await getPrisma().ideaEntry.findMany(openTodoPageArgs(request));
  const entries = rows.slice(0, IDEA_PAGE_SIZE);
  const last = entries.at(-1);
  return {
    entries,
    nextCursor: rows.length > IDEA_PAGE_SIZE && last ? {
      createdAt: last.createdAt.toISOString(), id: last.id,
    } : null,
  };
}

export function ideaPageArgs(request: IdeaPageRequest, newToday = false) {
  const filters: Prisma.IdeaWhereInput[] = [activeIdeaWhere];
  if (request.kind === "due") {
    const asOf = new Date(request.asOf);
    const start = londonDayStart(asOf);
    filters.push({
      archivedAt: null, dueAt: { lte: asOf },
      createdAt: newToday ? { gte: start, lte: asOf } : { lt: start },
    });
  } else {
    if (request.label) filters.push({ labels: { has: request.label } });
    if (request.query) {
      const literal = request.query.replace(/[\\%_]/g, "\\$&");
      filters.push({
        OR: [
          { title: { contains: literal, mode: "insensitive" } },
          { entries: { some: { content: { contains: literal, mode: "insensitive" } } } },
        ],
      });
    }
  }
  if (request.cursor) {
    const { dueAt, createdAt, id } = request.cursor;
    filters.push(newToday ? {
      OR: [
        { createdAt: { lt: new Date(createdAt) } },
        { createdAt: new Date(createdAt), id: { lt: id } },
      ],
    } : {
      OR: [
        { dueAt: { gt: new Date(dueAt) } },
        { dueAt: new Date(dueAt), createdAt: { gt: new Date(createdAt) } },
        { dueAt: new Date(dueAt), createdAt: new Date(createdAt), id: { gt: id } },
      ],
    });
  }
  return {
    where: { AND: filters },
    orderBy: newToday
      ? [{ createdAt: "desc" }, { id: "desc" }]
      : [{ dueAt: "asc" }, { createdAt: "asc" }, { id: "asc" }],
    take: IDEA_PAGE_SIZE + 1,
    select: ideaFeedSelect,
  } satisfies Prisma.IdeaFindManyArgs;
}

export async function getIdeaLabels(): Promise<string[]> {
  const rows = await getPrisma().idea.groupBy({
    by: ["labels"],
    where: { ...activeIdeaWhere, labels: { isEmpty: false } },
  });
  return [...new Set(rows.flatMap((row) => row.labels))].sort((a, b) => a.localeCompare(b));
}

export async function getIdeaPage(request: IdeaPageRequest): Promise<IdeaPage> {
  const cursorIsNew = request.kind === "due" && request.cursor !== null
    && new Date(request.cursor.createdAt) >= londonDayStart(new Date(request.asOf));
  const rows: IdeaSummary[] = [];
  if (request.kind === "due" && (!request.cursor || cursorIsNew)) {
    rows.push(...await getPrisma().idea.findMany(ideaPageArgs(request, true)));
  }
  if (rows.length <= IDEA_PAGE_SIZE) {
    const remaining = cursorIsNew ? { ...request, cursor: null } : request;
    rows.push(...await getPrisma().idea.findMany({
      ...ideaPageArgs(remaining),
      take: IDEA_PAGE_SIZE + 1 - rows.length,
    }));
  }
  const ideas = rows.slice(0, IDEA_PAGE_SIZE);
  const last = ideas.at(-1);
  return {
    ideas,
    nextCursor: rows.length > IDEA_PAGE_SIZE && last ? {
      dueAt: last.dueAt.toISOString(),
      createdAt: last.createdAt.toISOString(),
      id: last.id,
    } : null,
  };
}
