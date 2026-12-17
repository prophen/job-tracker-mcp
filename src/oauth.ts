import { authorized } from "./auth.ts";
import {
  AuthorizationError,
  OAuthProvider,
  type OAuthHelpers,
  type OAuthResourceContext,
  insufficientScope,
} from "@cloudflare/workers-oauth-provider";
import { randomBytes, createHash } from "node:crypto";

export interface TrackerEnv {
  DB: D1Database;
  OAUTH_KV: KVNamespace;
  GITHUB_ALLOWED_USER: string;
  GITHUB_CLIENT_ID?: string;
  GITHUB_CLIENT_SECRET?: string;
  ALLOW_STATIC_TOKEN?: string;
  TRACKER_TOKEN?: string;
}

function page(content: string, status: number, headers = new Headers()) {
  headers.set("Content-Type", "text/html; charset=utf-8");
  headers.set("Cache-Control", "no-store");
  headers.set("Referrer-Policy", "same-origin");
  headers.set(
    "Content-Security-Policy",
    "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
  );
  return new Response(
    `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
 <title>Job Tracker MCP</title><style>
 body{font:17px/1.5 system-ui;color:#192e36;background:#f4f7f6;margin:12vh auto;padding:1rem;max-width:28rem}
 main{background:white;padding:2rem;border:1px solid #d1ddda;border-radius:1rem;overflow-wrap:anywhere}
 h1{font-size:1.45rem;margin:.35rem 0}small{color:#46645e}button{font:inherit;padding:.55rem 1rem;border:0;border-radius:.5rem;cursor:pointer}
 button[value=allow]{background:#086251;color:white;margin-right:.5rem}</style>
 <main><small>Job Tracker MCP</small>${content}</main></html>`,
    { status, headers },
  );
}
const escapeText = (value: string) =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
function redirect(location: string, headers: Headers) {
  headers.set("Location", location);
  headers.set("Cache-Control", "no-store");
  headers.set("Referrer-Policy", "no-referrer");
  return new Response(null, { status: 303, headers });
}

async function signIn(request: Request, env: TrackerEnv) {
  const url = new URL(request.url);
  const oauth = (env as TrackerEnv & { OAUTH_PROVIDER: OAuthHelpers })
    .OAUTH_PROVIDER;
  const callback = url.origin + "/callback";
  const { GITHUB_CLIENT_ID: client_id, GITHUB_CLIENT_SECRET: client_secret } =
    env;
  if (!["/authorize", "/callback"].includes(url.pathname))
    return new Response("Not found", { status: 404 });
  if (!client_id || !client_secret || !env.GITHUB_ALLOWED_USER)
    return page("<h1>Sign-in isn’t configured yet.</h1>", 503);
  if (url.pathname === "/authorize" && request.method === "GET") {
    const auth = await oauth.parseAuthRequest(request);
    if (!auth.codeChallenge || auth.codeChallengeMethod !== "S256")
      return page("<h1>This connection needs S256 PKCE.</h1>", 400);
    const info = await oauth.describeConsent(auth);
    const { handle, headers } = await oauth.beginConsent(auth);
    return page(
      `<h1>Connect your tracker?</h1>
 <p><strong><bdi>${escapeText(info.clientName)}</bdi></strong> will be able to read and update your tracker, including application notes, stages and follow-ups.</p>
 <p><small>Client names are self-reported. Check where you’ll return before approving.</small><br><code>${escapeText(info.redirectUri)}</code></p>
 <form method="post" action="/authorize"><input type="hidden" name="handle" value="${escapeText(handle)}">
 <button name="decision" value="allow">Continue with GitHub</button><button name="decision" value="deny">Deny</button></form>`,
      200,
      headers,
    );
  }
  if (url.pathname === "/authorize" && request.method === "POST") {
    if (
      request.headers.get("Origin") !== url.origin ||
      !request.headers
        .get("Content-Type")
        ?.startsWith("application/x-www-form-urlencoded")
    )
      return page("<h1>Invalid approval request.</h1>", 403);
    const form = await request.formData();
    const handle = String(form.get("handle") ?? "");
    if (form.get("decision") !== "allow") {
      const denied = await oauth.denyConsent(request, handle);
      return redirect(denied.redirectTo, denied.headers);
    }
    const approved = await oauth.approveConsent(request, handle, {
      scope: ["tracker"],
    });
    const verifier = randomBytes(32).toString("base64url");
    const upstream = await oauth.beginUpstream(approved.request, {
      data: { verifier },
      headers: approved.headers,
    });
    const github = new URL("https://github.com/login/oauth/authorize");
    github.search = new URLSearchParams({
      client_id,
      redirect_uri: callback,
      state: upstream.state,
      scope: "",
      code_challenge_method: "S256",
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    }).toString();
    return redirect(github.href, upstream.headers);
  }
  if (url.pathname === "/callback" && request.method === "GET") {
    const resumed = await oauth.finishUpstream<{ verifier: string }>(request);
    const code = url.searchParams.get("code");
    if (!code)
      return page(
        "<h1>Sign-in canceled.</h1><p>Return to your assistant to try again.</p>",
        400,
        resumed.headers,
      );
    const token = await fetch("https://github.com/login/oauth/access_token", {
      method: "POST",
      headers: { Accept: "application/json" },
      body: new URLSearchParams({
        client_id,
        client_secret,
        code,
        redirect_uri: callback,
        code_verifier: resumed.data.verifier,
      }),
    });
    const { access_token } = await token.json<{ access_token?: string }>();
    if (!token.ok || !access_token) throw Error("GitHub exchange failed");
    const user = await fetch("https://api.github.com/user", {
      headers: {
        Authorization: "Bearer " + access_token,
        "User-Agent": "job-tracker-mcp",
        Accept: "application/vnd.github+json",
      },
    });
    if (!user.ok) throw Error("GitHub profile unavailable");
    const { login, id } = await user.json<{ login: string; id: number }>();
    if (
      !login ||
      !id ||
      login.toLowerCase() !== env.GITHUB_ALLOWED_USER.toLowerCase()
    )
      return page(
        "<h1>Not authorized</h1><p>This tracker is private. Sign in with the owner’s GitHub account to connect.</p>",
        403,
        resumed.headers,
      );
    const grant = await oauth.completeAuthorization({
      request: resumed.request,
      userId: String(id),
      metadata: { login },
      props: { login },
      scope: resumed.request.scope,
    });
    return redirect(grant.redirectTo, resumed.headers);
  }
  return new Response(null, { status: 405 });
}

export function protect(
  mcp: (
    request: Request,
    env: TrackerEnv,
    ctx: ExecutionContext,
  ) => Promise<Response>,
) {
  return {
    async fetch(request: Request, env: TrackerEnv, ctx: ExecutionContext) {
      const url = new URL(request.url);
      if (url.pathname === "/mcp" && authorized(request, env))
        return mcp(request, env, ctx);
      // RFC 9728 puts the resource path after the well-known prefix.
      if (url.pathname === "/.well-known/oauth-protected-resource")
        request = new Request(url.origin + url.pathname + "/mcp", request);
      const provider = new OAuthProvider<TrackerEnv>({
        apiRoute: "/mcp",
        authorizeEndpoint: "/authorize",
        tokenEndpoint: "/token",
        clientRegistrationEndpoint: "/register",
        accessTokenTTL: 3600,
        refreshTokenTTL: 30 * 86400,
        scopesSupported: ["tracker"],
        requiredScopes: ["tracker"],
        resourceMetadata: {
          resource: url.origin + "/mcp",
          authorization_servers: [url.origin],
          resource_name: "Job Tracker MCP",
        },
        apiHandler: {
          async fetch(req, bindings, context) {
            if (new URL(req.url).pathname !== "/mcp")
              return new Response(null, { status: 404 });
            const { auth, props } = context as OAuthResourceContext<{
              login: string;
            }>;
            if (!auth.scope.includes("tracker"))
              return insufficientScope(auth, ["tracker"]);
            if (
              !props.login ||
              props.login.toLowerCase() !==
                bindings.GITHUB_ALLOWED_USER?.toLowerCase()
            )
              return new Response("Not authorized", { status: 403 });
            return mcp(req, bindings, context);
          },
        },
        defaultHandler: {
          async fetch(req, bindings) {
            try {
              return await signIn(req, bindings);
            } catch (error) {
              if (error instanceof AuthorizationError)
                return error.redirectTo
                  ? redirect(error.redirectTo, new Headers())
                  : page(
                      "<h1>Invalid or expired request.</h1><p>Start again from your assistant.</p>",
                      400,
                    );
              return page(
                "<h1>Couldn’t complete sign-in.</h1><p>Please try again from your assistant.</p>",
                502,
              );
            }
          },
        },
      });
      return provider.fetch(request, { ...env }, ctx);
    },
  };
}
