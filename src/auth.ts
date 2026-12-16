import { timingSafeEqual } from "node:crypto";
// Replace this boundary with OAuth validation before handing requests to MCP.
export function authorized(request: Request, secret?: string) {
  if (!secret) return false;
  const encode = new TextEncoder();
  const actual = encode.encode(request.headers.get("Authorization") ?? "");
  const expected = encode.encode("Bearer " + secret);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}
