import { z } from "zod";
import type { Prisma } from "../generated/prisma/client";
import { MAX_ENTRY_IMAGES } from "./entry-images";
import { parseEntryContent } from "./entry-todos";

export const ideaTitleSchema = z.string()
  .trim()
  .max(200, "Keep the title to 200 characters or fewer.");

export const ideaLabelSchema = z.string()
  .trim()
  .max(80, "Keep the label to 80 characters or fewer.");

export const ideaLabelsSchema = z.array(ideaLabelSchema)
  .transform((labels) => [...new Set(labels.filter(Boolean))]);

export function getLabelOptions(query: string, suggestions: string[], selected: string[]) {
  const value = query.trim();
  if (!value) return [];
  const options = suggestions
    .filter((label) => !selected.includes(label) && label.toLowerCase().includes(value.toLowerCase()))
    .slice(0, 8)
    .map((label) => ({ value: label, create: false }));
  if (!suggestions.includes(value) && !selected.includes(value)) {
    options.push({ value, create: true });
  }
  return options;
}

export function ideaLabel(title: string) {
  return title || "Untitled bolt";
}

export const ideaIdSchema = z.cuid("This idea could not be found. Return to your ideas and try again.");

export const activeIdeaWhere = { deletedAt: null } satisfies Prisma.IdeaWhereInput;

export const entryDraftSchema = z.object({
  content: z.string()
    .trim()
    .max(20000, "Keep each entry to 20,000 characters or fewer."),
  imageCount: z.number().int().min(0).max(MAX_ENTRY_IMAGES).default(0),
}).refine((entry) => parseEntryContent(entry.content).content.length > 0 || entry.imageCount > 0, {
  message: "Write something or paste an image to add to this idea.",
  path: ["content"],
});

export const entrySchema = entryDraftSchema.safeExtend({ ideaId: ideaIdSchema });

export const newIdeaDraftSchema = z.object({
  ...entryDraftSchema.shape,
  title: ideaTitleSchema,
}).refine((idea) => idea.title.length > 0 || parseEntryContent(idea.content).content.length > 0 || idea.imageCount > 0, {
  message: "Add a title, write an entry or paste an image to save this bolt.",
  path: ["content"],
});

export type SaveState = {
  error?: string;
  saved?: boolean;
};

export const ideaFeedSelect = {
  id: true,
  title: true,
  labels: true,
  dueAt: true,
  createdAt: true,
  snoozeCount: true,
  archivedAt: true,
  _count: { select: { entries: true } },
  entries: {
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: 1,
    select: {
      content: true,
      linkedIdeaId: true,
      isTodo: true,
      completedAt: true,
      createdAt: true,
      images: { orderBy: { position: "asc" }, take: 1, select: { id: true } },
    },
  },
} satisfies Prisma.IdeaSelect;

export type IdeaSummary = Prisma.IdeaGetPayload<{ select: typeof ideaFeedSelect }>;

export type IdeaDetail = {
  id: string;
  title: string;
  labels: string[];
  pendingDismissal: boolean;
  archivedAt: Date | null;
  entries: { id: string; content: string; linkedIdeaId: string | null; isTodo: boolean; completedAt: Date | null; createdAt: Date; images: { id: string }[] }[];
};
