import { etWallToUtc } from "./poker/schedule";

// A datetime-local value ("2026-12-25T13:00") read as Eastern wall-clock
// time. Never hard-code -04:00 here: that is daylight time only, and it
// made every lock set between November and March land an hour early.
// Returns null when the text isn't a real date and time.
export function parseEastern(raw: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::\d{2})?$/.exec(raw.trim());
  if (!m) return null;
  const [year, month, day, hour, minute] = m.slice(1).map(Number);
  const check = new Date(Date.UTC(year, month - 1, day, hour, minute));
  if (check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day || hour > 23 || minute > 59) {
    return null;
  }
  return etWallToUtc(year, month, day, hour, minute);
}
