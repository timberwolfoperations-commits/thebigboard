// Errors written FOR the player ("Picks are locked.").
//
// In production Next.js hides every server error's message from the browser
// and sends only its `digest`. UserError carries the message in the digest,
// so the friendly text survives. Anything thrown as a plain Error (database
// trouble, bugs) stays hidden, which is what we want.
const PREFIX = "BB_USER:";

export class UserError extends Error {
  digest: string;
  constructor(message: string) {
    super(message);
    this.name = "UserError";
    this.digest = PREFIX + message;
  }
}

// Text to show for a caught error, in the browser.
export function errorText(e: unknown, fallback = "That didn't go through. Try again."): string {
  const digest = (e as { digest?: unknown } | null)?.digest;
  if (typeof digest === "string" && digest.startsWith(PREFIX)) return digest.slice(PREFIX.length);
  return fallback;
}

// Database error -> thrown error. P0001 is a RAISE EXCEPTION we wrote
// ourselves in a migration, so its text is meant for players.
export function dbError(error: { message: string; code?: string }): Error {
  return error.code === "P0001" ? new UserError(error.message) : new Error(error.message);
}
