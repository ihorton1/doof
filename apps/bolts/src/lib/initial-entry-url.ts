export function initialEntryUrl(content: string): string | null {
  const text = content.trim();
  if (!/^(?:https?:\/\/|www\.)\S+$/i.test(text)) return null;
  const url = /^www\./i.test(text) ? `https://${text}` : text;
  return URL.canParse(url) ? new URL(url).href : null;
}
