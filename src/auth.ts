import { timingSafeEqual } from "node:crypto";

export function authorized(
  request: Request,
  env: { ALLOW_STATIC_TOKEN?: string; TRACKER_TOKEN?: string },
) {
  const secret = env.TRACKER_TOKEN;
  if (
    !secret ||
    env.ALLOW_STATIC_TOKEN !== "true" ||
    !["localhost", "127.0.0.1", "[::1]"].includes(new URL(request.url).hostname)
  )
    return false;
  const encode = new TextEncoder();
  const actual = encode.encode(request.headers.get("Authorization") ?? "");
  const expected = encode.encode("Bearer " + secret);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}
