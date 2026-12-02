import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { fetchHtmlPage, PageFetchError } from "../../../../../../packages/web/fetch-page";
import { isValidSessionCookie, SESSION_COOKIE_NAME } from "../../../lib/auth";
import { extractPageMetadata } from "../../../lib/page-metadata";

export const runtime = "nodejs";
const inputSchema = z.object({ url: z.string().trim().min(1).max(500) });
const headers = { "Cache-Control": "private, no-store" };

export async function POST(request: NextRequest) {
  if (!isValidSessionCookie(request.cookies.get(SESSION_COOKIE_NAME)?.value)) {
    return NextResponse.json({ error: "Sign in before looking up a link title." }, { status: 401, headers });
  }
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid link title request." }, { status: 400, headers });
  }
  const input = inputSchema.safeParse(body);
  if (!input.success) {
    return NextResponse.json({ error: "Use a link of 500 characters or fewer for title lookup." }, { status: 400, headers });
  }
  try {
    const page = await fetchHtmlPage(input.data.url, "Bolts/0.1 (link title lookup)");
    const metadata = extractPageMetadata(page.html);
    if (!metadata) {
      return NextResponse.json({ error: "No page title was found." }, { status: 422, headers });
    }
    return NextResponse.json(metadata, { headers });
  } catch (error) {
    if (error instanceof PageFetchError) return NextResponse.json({ error: error.message }, { status: 422, headers });
    console.error("Bolts: link title lookup failed", error instanceof Error ? error.name : "Unknown error");
    return NextResponse.json({ error: "The link title could not be looked up." }, { status: 500, headers });
  }
}
