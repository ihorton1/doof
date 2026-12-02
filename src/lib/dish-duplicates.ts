import { z } from "zod";

export const duplicateDishQuerySchema = z.object({
  name: z.string().trim().max(200).optional(),
  sourceUrl: z.string().trim().max(500).optional(),
  excludeId: z.string().trim().min(1).max(200).optional(),
}).refine(value => Boolean(value.name || value.sourceUrl), {
  message: "Enter a recipe title or link to check for duplicates.",
});

export const duplicateDishResponseSchema = z.object({
  dishes: z.array(z.object({
    id: z.string().min(1),
    name: z.string(),
    imageUrl: z.string().startsWith("/api/dishes/").optional(),
  })),
});

export type DuplicateDishQuery = z.infer<typeof duplicateDishQuerySchema>;
export type DuplicateDish = z.infer<typeof duplicateDishResponseSchema>["dishes"][number];
export type CheckDishDuplicates = (query: DuplicateDishQuery, signal?: AbortSignal) => Promise<boolean>;

export async function findDuplicateDishes(query: DuplicateDishQuery, signal?: AbortSignal): Promise<DuplicateDish[]> {
  const response = await fetch("/api/dishes/duplicates", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(query),
    signal,
  });
  if (response.redirected || response.status === 401) {
    throw new Error("Your session has expired. Sign in again before checking for duplicate dishes.");
  }
  const data: unknown = await response.json();
  if (!response.ok) {
    const failure = z.object({ error: z.string() }).safeParse(data);
    throw new Error(failure.success ? failure.data.error : "Could not check for duplicate dishes. Please try again.");
  }
  const result = duplicateDishResponseSchema.safeParse(data);
  if (!result.success) throw new Error("The duplicate check returned an invalid response. Please try again.");
  return result.data.dishes;
}
