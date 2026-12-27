import { headers } from "next/headers";

export async function siteUrl(path: string): Promise<string> {
  const host = (await headers()).get("host") ?? "";
  return `${host.startsWith("localhost") ? "http" : "https"}://${host}${path}`;
}

// A pool link that works for ANYONE in the chat. The plain pool URL is a
// dead end for a friend who isn't in the group yet; this one goes through
// the group's invite, then lands on the pool. Members skip straight there.
export async function poolShareUrl(inviteToken: string | null | undefined, path: string): Promise<string> {
  return inviteToken
    ? await siteUrl(`/join/${inviteToken}?to=${encodeURIComponent(path)}`)
    : await siteUrl(path);
}
