// Where to send someone after sign-in or joining. The value comes from the
// URL, so only same-site paths are allowed: "@evil.com", "//evil.com" and
// "/\evil.com" would all otherwise leave the site.
export function safePath(raw: string | null | undefined, fallback = "/dashboard"): string {
  if (!raw || !raw.startsWith("/")) return fallback;
  try {
    const base = "https://bigboard.invalid";
    const url = new URL(raw, base);
    if (url.origin !== base || url.pathname.startsWith("//")) return fallback;
    return url.pathname + url.search + url.hash;
  } catch {
    return fallback;
  }
}
