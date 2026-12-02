import { NextRequest, NextResponse } from "next/server";
import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { isValidSessionCookie, SESSION_COOKIE_NAME } from "@/lib/auth";
import { duplicateDishQuerySchema } from "@/lib/dish-duplicates";
import { dishImagePath, getDishIdsWithImages } from "@/lib/dish-images";

export async function POST(request: NextRequest) {
  if (!isValidSessionCookie(request.cookies.get(SESSION_COOKIE_NAME)?.value)) {
    return NextResponse.json({ error: "Sign in before checking for duplicate dishes." }, { status: 401 });
  }
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid duplicate-check request." }, { status: 400 });
  }
  const input = duplicateDishQuerySchema.safeParse(body);
  if (!input.success) {
    return NextResponse.json({ error: "Enter a recipe title of up to 200 characters or a link of up to 500 characters." }, { status: 400 });
  }
  const { name, sourceUrl, excludeId } = input.data;
  const matches: Prisma.DishWhereInput[] = [];
  if (name) matches.push({ name: { equals: name, mode: "insensitive" } });
  if (sourceUrl) matches.push({ sourceUrl });
  try {
    const dishes = await prisma.dish.findMany({
      where: { OR: matches, ...(excludeId ? { id: { not: excludeId } } : {}) },
      select: { id: true, name: true, updatedAt: true },
      orderBy: [{ name: "asc" }, { id: "asc" }],
    });
    const imageIds = dishes.length ? await getDishIdsWithImages() : new Set<string>();
    return NextResponse.json({
      dishes: dishes.map(dish => ({
        id: dish.id,
        name: dish.name,
        ...(imageIds.has(dish.id) ? { imageUrl: dishImagePath(dish.id, dish.updatedAt) } : {}),
      })),
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Could not check for duplicate dishes", error);
    return NextResponse.json({ error: "Could not check for duplicate dishes. Please try again." }, { status: 500 });
  }
}
