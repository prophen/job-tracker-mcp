import { afterAll, beforeAll, expect, it } from "vitest";
import { build } from "esbuild";
import {
  convertV4MiniflareOptions,
  Miniflare,
  Response as WorkerResponse,
} from "miniflare";
import { createHash } from "node:crypto";

const origin = "https://tracker.example";
const resource = origin + "/mcp";
const redirect_uri = "http://127.0.0.1:6276/oauth/callback";
const verifier = "v".repeat(43);
const challenge = (value: string) =>
  createHash("sha256").update(value).digest("base64url");
let mf: Miniflare;
let client_id: string;
let login = "prophen";
let upstreamChallenge: string;
beforeAll(async () => {
  const bundle = await build({
    stdin: {
      contents: `import {protect} from "./src/oauth.ts"; export default protect(async()=> new Response("connected"));`,
      resolveDir: process.cwd(),
    },
    bundle: true,
    write: false,
    format: "esm",
    platform: "node",
    external: ["cloudflare:*"],
  });
  mf = new Miniflare(
    convertV4MiniflareOptions({
      modules: true,
      script: bundle.outputFiles[0].text,
      compatibilityDate: "2026-12-10",
      compatibilityFlags: ["nodejs_compat", "global_fetch_strictly_public"],
      kvNamespaces: ["OAUTH_KV"],
      bindings: {
        GITHUB_CLIENT_ID: "fixture",
        GITHUB_CLIENT_SECRET: "fixture",
        GITHUB_ALLOWED_USER: "prophen",
        TRACKER_TOKEN: "local",
      },
      outboundService: async (req) => {
        if (req.url === "https://github.com/login/oauth/access_token") {
          const body = new URLSearchParams(await req.text());
          if (
            challenge(body.get("code_verifier")!) !== upstreamChallenge ||
            body.get("redirect_uri") !== origin + "/callback"
          )
            return new WorkerResponse(null, { status: 400 });
          return WorkerResponse.json({ access_token: "github-only" });
        }
        if (
          req.url === "https://api.github.com/user" &&
          req.headers.get("Authorization") === "Bearer github-only"
        )
          return WorkerResponse.json({ login, id: 42 });
        return new WorkerResponse(null, { status: 404 });
      },
    }),
  );
  const res = await mf.dispatchFetch(origin + "/register", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      client_name: "Test <client>",
      redirect_uris: [redirect_uri],
      token_endpoint_auth_method: "none",
      grant_types: ["authorization_code", "refresh_token"],
    }),
  });
  expect(res.status).toBe(201);
  client_id = ((await res.json()) as { client_id: string }).client_id;
});
afterAll(() => mf?.dispose());

it("challenges unauthenticated clients and publishes discovery at both resource paths", async () => {
  const res = await mf.dispatchFetch(resource, {
    headers: { Authorization: "Bearer local" },
  });
  expect(res.status).toBe(401);
  expect(res.headers.get("WWW-Authenticate")).toContain(
    origin + "/.well-known/oauth-protected-resource/mcp",
  );
  for (const suffix of ["", "/mcp"])
    expect(
      await (
        await mf.dispatchFetch(
          origin + "/.well-known/oauth-protected-resource" + suffix,
        )
      ).json(),
    ).toMatchObject({ resource, authorization_servers: [origin] });
  expect(
    await (
      await mf.dispatchFetch(origin + "/.well-known/oauth-authorization-server")
    ).json(),
  ).toMatchObject({
    registration_endpoint: origin + "/register",
    code_challenge_methods_supported: ["S256"],
  });
});
function authorize(pkce = true) {
  const query = new URLSearchParams({
    client_id,
    redirect_uri,
    response_type: "code",
    state: "client-state",
    resource,
    ...(pkce
      ? { code_challenge: challenge(verifier), code_challenge_method: "S256" }
      : {}),
  });
  return mf.dispatchFetch(origin + "/authorize?" + query, {
    redirect: "manual",
  });
}
async function consent(decision: string) {
  const page = await authorize();
  const html = await page.text();
  expect(html).toContain("Test &lt;client&gt;");
  const handle = html.match(/name="handle" value="([^"]+)"/)![1];
  return mf.dispatchFetch(origin + "/authorize", {
    method: "POST",
    redirect: "manual",
    headers: {
      Origin: origin,
      Cookie: page.headers.get("Set-Cookie")!.split(";")[0],
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({ handle, decision }).toString(),
  });
}
async function callback(user: string) {
  login = user;
  const approved = await consent("allow");
  const github = new URL(approved.headers.get("Location")!);
  upstreamChallenge = github.searchParams.get("code_challenge")!;
  const url =
    origin +
    "/callback?code=fixture&state=" +
    encodeURIComponent(github.searchParams.get("state")!);
  const cookie = approved.headers
    .getSetCookie()
    .map((value) => value.split(";")[0])
    .join("; ");
  expect((await mf.dispatchFetch(url, { redirect: "manual" })).status).toBe(
    400,
  );
  return mf.dispatchFetch(url, {
    headers: { Cookie: cookie },
    redirect: "manual",
  });
}
it("rejects missing PKCE and returns denial to the registered client", async () => {
  const invalid = await authorize(false);
  expect(
    invalid.status === 400 ||
      invalid.headers.get("Location")?.includes("error=invalid_request"),
  ).toBe(true);
  const denied = await consent("deny");
  expect(denied.headers.get("Location")).toContain("error=access_denied");
});
it("blocks other GitHub accounts", async () => {
  const res = await callback("someone-else");
  expect(res.status).toBe(403);
  expect(await res.text()).toContain("Not authorized");
});
async function token(fields: Record<string, string>) {
  const res = await mf.dispatchFetch(origin + "/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id, resource, ...fields }).toString(),
  });
  expect(res.status).toBe(200);
  return (await res.json()) as {
    access_token: string;
    refresh_token: string;
    expires_in: number;
  };
}
it("exchanges a browser-bound approval and refreshes access", async () => {
  const res = await callback("Prophen");
  const returned = new URL(res.headers.get("Location")!);
  expect(returned.searchParams.get("state")).toBe("client-state");
  const first = await token({
    grant_type: "authorization_code",
    code: returned.searchParams.get("code")!,
    redirect_uri,
    code_verifier: verifier,
  });
  expect(first.expires_in).toBe(3600);
  expect(first.refresh_token).toBeTruthy();
  const next = await token({
    grant_type: "refresh_token",
    refresh_token: first.refresh_token,
  });
  expect(next.access_token).not.toBe(first.access_token);
  const connected = await mf.dispatchFetch(resource, {
    headers: { Authorization: "Bearer " + next.access_token },
  });
  expect(await connected.text()).toBe("connected");
});
