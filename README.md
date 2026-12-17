<img src="assets/icon.svg" width="64" height="64" alt="">

# Job Tracker MCP

Ask your assistant which applications have gone quiet, then have it schedule a follow-up on the same record. This single-user [MCP](https://modelcontextprotocol.io/) server runs on Cloudflare Workers and stores applications and their status history in D1.

The demo has 24 fictional entries. Production has its own database and starts empty. Both serve Streamable HTTP at `/mcp` and use OAuth for all seven tools.

## Try it locally with the dev-only token

Use Node.js 24.12+ or 26, npm and OpenSSL. Run these commands from the repository root. The local smoke test needs no Cloudflare account or GitHub app. The static token fallback only works on loopback with `ALLOW_STATIC_TOKEN=true`. Both deployed environments disable it. Skip token generation if your ignored `.dev.vars.demo` already contains `TRACKER_TOKEN`.

```sh
npm ci
(umask 077 && printf 'TRACKER_TOKEN=%s\n' "$(openssl rand -hex 32)" >> .dev.vars.demo)
npx wrangler d1 migrations apply DB --env demo --local
npm run seed -- --local
npm run dev -- --var ALLOW_STATIC_TOKEN:true
```

In a second terminal, run the scripted MCP client against the freshly seeded Worker on port 8787.

```sh
npm run smoke
npm run seed -- --local
```

The client checks unauthorized requests, lists the seven tools, reads the dashboard, logs the same role twice and verifies its status history. The second command resets demo after the test. **Seeding erases all demo applications and events** and rebuilds them relative to today in Los Angeles. Never point the demo binding at production.

For a local Inspector session with this flag, use Streamable HTTP at `http://127.0.0.1:8787/mcp` and the bearer field with the local token. Restart without the flag when finished.

## Connecting with OAuth

Add a Streamable HTTP connector using just the URL below. Leave credentials blank. Check the client name and return address, choose **Continue with GitHub**, and sign in as `prophen`. Approval lets the client read and update the whole tracker. Choose **Deny** if you don’t recognize the request.

| Environment | Connector URL                                               | GitHub OAuth app callback                                        |
| ----------- | ----------------------------------------------------------- | ---------------------------------------------------------------- |
| Demo        | `https://job-tracker-mcp-demo.nikema.workers.dev/mcp`       | `https://job-tracker-mcp-demo.nikema.workers.dev/callback`       |
| Production  | `https://job-tracker-mcp-production.nikema.workers.dev/mcp` | `https://job-tracker-mcp-production.nikema.workers.dev/callback` |

Try asking your assistant these questions.

- “Which applications haven't heard back in two weeks? Show the oldest first.”
- “What's due this week? Separate interviews from follow-ups and flag anything overdue.”
- “Log that I applied to Quiet Comet for the Technical Writer role today.” The demo already has this pair, so you should get the existing record.
- “Northwind Labs replied. Move the Developer Advocate role to in conversation and clear the follow-up.”

## Deploy to Cloudflare

### One-time setup

In [GitHub Developer settings](https://github.com/settings/applications/new), register two **OAuth Apps**, Job Tracker Demo and Job Tracker Production. For each homepage use the corresponding connector URL above without `/mcp`. Enter the matching callback URL exactly. Leave device flow off. Generate a client secret for each app and save it with its client ID in a password manager. Only the Worker needs these credentials.

Use the Cloudflare account that owns both Workers. Keep the existing private config and D1 IDs. The copy command skips an existing file.

```sh
npm ci
npx wrangler login
npx wrangler whoami
cp -n wrangler.jsonc wrangler.remote.jsonc
npx wrangler kv namespace create OAUTH_KV --env demo --no-update-config
npx wrangler kv namespace create OAUTH_KV --env production --no-update-config
```

In the ignored `wrangler.remote.jsonc`, put each returned KV ID in the corresponding environment’s `kv_namespaces` entry for `OAUTH_KV`. Use distinct namespaces so grants stay separate. If upgrading an older config, mirror the compatibility flags, `vars` and `kv_namespaces` from [wrangler.jsonc](wrangler.jsonc). Confirm `GITHUB_ALLOWED_USER` is `prophen` and `ALLOW_STATIC_TOKEN` is `"false"` in both. Keep real IDs out of the tracked template.

<details>
<summary>New installations only — create databases before deploying</summary>

Skip this section for the existing Workers. OAuth requires no D1 migration or seed.

```sh
npx wrangler d1 create job-tracker-demo --env demo --no-update-config
npx wrangler d1 create job-tracker-production --env production --no-update-config
```

Replace the private config’s placeholder D1 IDs with their matching UUIDs, then initialize each database. The seed command erases demo data.

```sh
npx wrangler d1 migrations apply DB --config wrangler.remote.jsonc --env demo --remote
npx wrangler d1 migrations apply DB --config wrangler.remote.jsonc --env production --remote
npm run seed -- --remote
```

</details>

Enter each app’s values at the matching secret prompts. These commands can publish a Worker version. Repeat only when rotating credentials.

```sh
npx wrangler secret put GITHUB_CLIENT_ID --config wrangler.remote.jsonc --env demo
npx wrangler secret put GITHUB_CLIENT_SECRET --config wrangler.remote.jsonc --env demo
npx wrangler secret put GITHUB_CLIENT_ID --config wrangler.remote.jsonc --env production
npx wrangler secret put GITHUB_CLIENT_SECRET --config wrangler.remote.jsonc --env production
```

### Redeploy and verify

Deploy demo first. Run Inspector in an interactive terminal, follow the sign-in link, and confirm it lists seven tools. Repeat for production. The old `TRACKER_TOKEN` secret is ignored on both hosts.

```sh
npm run check
npm test
npx wrangler deploy --config wrangler.remote.jsonc --env demo
npx @modelcontextprotocol/inspector --cli https://job-tracker-mcp-demo.nikema.workers.dev/mcp --method tools/list
npx wrangler deploy --config wrangler.remote.jsonc --env production
npx @modelcontextprotocol/inspector --cli https://job-tracker-mcp-production.nikema.workers.dev/mcp --method tools/list
```

For local OAuth, use a separate development OAuth app with callback `http://127.0.0.1:8787/callback`. Add its `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET` to the ignored `.dev.vars.demo`. Run `npm run dev`, then `npx @modelcontextprotocol/inspector --cli http://127.0.0.1:8787/mcp --method tools/list` in another terminal.

## Import your tracker

Keep the CSV outside the repository. Use UTF-8, ISO dates (`YYYY-MM-DD`) and these headers in any order.

```csv
date,company,role,type,location,comp_listed,status,status_date,featured_project,link,notes
2026-11-25,Quiet Comet,Technical Writer,application,Remote,,applied - no response,2026-11-25,,,Fictional example
```

```sh
# Optional local rehearsal with a fictional file
npx wrangler d1 migrations apply DB --env production --local
npm run import -- --local "/path/to/example.csv"

# Once production is ready, explicitly target the remote database
npm run import -- --remote "/path/to/applications.csv"
```

The importer validates the file before sending any rows. It accepts the stages and channels below plus [tracker phrases](scripts/csv.ts) such as `DM sent - no reply`, `drafted - send not confirmed` and `X DM to hiring contact`. An unknown value stops the import. Blank status dates use the original date. For applied, in-conversation, offer and rejected entries, the original date counts as the application date. Conversation and offer imply a reply. Other stages carry no inferred submission date. Each imported record starts with one event on its status date. Duplicate company and role pairs are skipped, so reimporting won't overwrite edits. The script briefly writes a protected temporary SQL file and removes it on exit.

## Tool reference

Tools return a short text answer and JSON in `structuredContent`. Dates use Pacific calendar days. A company lookup is exact, case-insensitive for ASCII. Ambiguous matches return candidates for the assistant to choose with you.

| Tool                        | What to pass and what comes back                                                                                                                                                                                                                                           |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `list_applications`         | Optional `stage` (one or an array), `channel`, `since` (inclusive applied date), `search` (company or role), `limit` (25 by default, up to 100), `sort` (`recent_activity`, `applied_on`, `due`). Returns a count of rows shown and compact applications.                  |
| `get_application`           | Supply `id` or `company` with optional `role`. Returns the full application and ordered events.                                                                                                                                                                            |
| `find_waiting_on_reply`     | Defaults to `days: 14`. Includes applied records with no response, oldest first. Optional `include_drafts` adds unsent drafts measured from last activity.                                                                                                                 |
| `list_due`                  | `window` accepts `today`, `this_week` (default) or `next_7_days`. Both week choices run from today through day six. See the breakdown below.                                                                                                                               |
| `get_pipeline_summary`      | Optional `weeks` from 1 to 52, default 8. Returns one complete dashboard snapshot.                                                                                                                                                                                         |
| `log_application`           | Requires `company` and `role`. Defaults to applied today. Optional `stage`, `channel`, `applied_on`, `location`, `comp_listed`, `link`, `featured_project`, `notes` and scheduling fields. Returns `{created: true, application}` or `{created: false, existing}`.         |
| `update_application_status` | Same lookup as get, plus required `stage`. Optional `note`, `happened_on` (last activity through today), `response_received` and scheduling fields. Returns the updated application and new event. Entering conversation or offer implies a reply unless explicitly false. |

Scheduling fields are `next_action`, `next_action_due` and `deadline`. Omit to preserve, pass `null` to clear. Clear both action fields after completing a task. Channels are `application`, `x_dm`, `email_outreach`, `recruiter` and `referral`.

### Dashboard contract

- `as_of` is today's Pacific date. `total` includes every record. `active` excludes rejected, closed and archived records.
- `by_stage` contains `{stage, count}` for saved, drafting, applied, in_conversation, offer, rejected, closed and archived, including zeros.
- `waiting_over_14_days` counts unanswered applications aged **14 days or more**, including day 14.
- `due_this_week` matches `list_due`. It has inclusive `from` and `to`, a count of upcoming items, and arrays for `follow_ups`, `interviews`, `deadlines` and separately `overdue`. Each item contains `id`, `company`, `role`, `kind`, `next_action`, `due` and `days_waiting` (null after a reply or before applying). Actions containing “interview” are interviews. A deadline and a scheduled action can both count.
- `per_week` contains `{week_start, applied}` in chronological order, including empty weeks and the current partial week. Mondays start each week. Stage changes preserve the first application date.
- `response_rate` is the fraction of all submitted entries with a recorded reply, or null before the first application. A rejection alone doesn't imply a recorded reply.

## Design notes

[Cloudflare's stateless MCP handler](https://developers.cloudflare.com/agents/model-context-protocol/apis/handler-api/) creates a fresh SDK v2 server per request. D1 provides persistence. A unique company/role pair makes retries safe, with the tradeoff that repeat applications for an identical title share one record. SQLite triggers record creation and updates atomically. Every status update appends an event, even a same-stage note. Archive entries to retire them. There is no delete tool.

The dashboard reads compact rows once and computes all metrics from that snapshot. This suits a personal tracker. For a large shared service, move aggregation into SQL and scope every query to an authenticated owner.

I moved from a shared static token to OAuth because real clients shouldn’t need secrets pasted into their config. [Cloudflare’s OAuth provider](https://developers.cloudflare.com/agents/model-context-protocol/authorization/) handles discovery, dynamic registration at `/register`, S256 PKCE and token validation. [The Worker](src/oauth.ts) checks the GitHub login before granting access. It uses the GitHub token once to read the profile. KV stores grants and tracker token records. Access tokens last an hour and rotating refresh tokens have a 30-day lifetime.

## Development

`npm run check` generates Wrangler types and checks TypeScript. `npm test` runs Vitest against the calendar logic, CSV mapping, auth and migration. Use the local smoke test above for the real Worker, D1 and MCP transport.

See the Cloudflare references for [D1 commands](https://developers.cloudflare.com/d1/cli-commands/) and [Worker secrets](https://developers.cloudflare.com/workers/configuration/secrets/).

[MIT license](LICENSE)
