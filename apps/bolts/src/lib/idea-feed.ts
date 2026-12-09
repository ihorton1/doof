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
