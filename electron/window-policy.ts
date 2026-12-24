export type AppUrlKind = "same-origin" | "external" | "blocked";

export function parseHttpUrl(raw: string): URL | null {
  try {
    const url = new URL(raw);
    return url.protocol === "http:" || url.protocol === "https:" ? url : null;
  } catch {
    return null;
  }
}

export function classifyAppUrl(raw: string, appOrigin: string): AppUrlKind {
  const url = parseHttpUrl(raw);
  if (!url) return "blocked";
  return url.origin === appOrigin ? "same-origin" : "external";
}
