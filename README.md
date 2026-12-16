<img src="assets/icon.svg" width="64" height="64" alt="">

# Job Tracker MCP

Ask your assistant which applications have gone quiet, then have it schedule a follow-up on the same record. This single-user [MCP](https://modelcontextprotocol.io/) server runs on Cloudflare Workers and stores applications and their status history in D1.

The demo has 24 fictional entries. Production has its own database and starts empty. Both serve Streamable HTTP at `/mcp` and require a bearer token for every tool.

## Try it locally in five minutes

Use Node.js 24.12+ or 26, npm and OpenSSL. Run these commands from the repository root. Local development needs no Cloudflare account.

```sh
npm ci
(umask 077 && printf 'TRACKER_TOKEN=%s\n' "$(openssl rand -hex 32)" > .dev.vars.demo)
npx wrangler d1 migrations apply DB --config wrangler.remote.jsonc --env demo --local
npm run seed -- --local
npm run dev
```

In a second terminal, run the scripted MCP client against the freshly seeded Worker on port 8787.

```sh
npm run smoke
npm run seed -- --local
```

The client checks unauthorized requests, lists the seven tools, reads the dashboard, logs the same role twice and verifies its status history. The second command resets demo after the test. **Seeding erases all demo applications and events** and rebuilds them relative to today in Los Angeles. Never point the demo binding at production.

## Connect a client

Choose a remote MCP server with **Streamable HTTP**. Use `http://127.0.0.1:8787/mcp` locally or the deployed HTTPS URL with `/mcp` appended. Set the `Authorization` header to `Bearer <TRACKER_TOKEN>`. If your client has a dedicated bearer token field, enter just the value. Keep it in the client's secret storage. Anyone with the token can read and change the whole tracker.

For a local session, run `npx @modelcontextprotocol/inspector`, open the local URL it prints, select Streamable HTTP and use the Inspector proxy. Enter the endpoint and bearer credential from `.dev.vars.demo`, connect, then choose **Tools → List Tools**. Try `get_pipeline_summary` with `{}`. Direct cross-origin browser access is disabled. A hosted assistant needs a reachable HTTPS endpoint and support for bearer credentials.

Try asking your assistant these questions.

- “Which applications haven't heard back in two weeks? Show the oldest first.”
- “What's due this week? Separate interviews from follow-ups and flag anything overdue.”
- “Log that I applied to Quiet Comet for the Technical Writer role today.” The demo already has this pair, so you should get the existing record.
- “Northwind Labs replied. Move the Developer Advocate role to in conversation and clear the follow-up.”

## Deploy to Cloudflare

Use a Cloudflare account with Workers and D1 access. Sign in, confirm the account, then create two databases once. Skip creation for databases you already own.

```sh
npx wrangler login
npx wrangler whoami
cp -n wrangler.jsonc wrangler.remote.jsonc
npx wrangler d1 create job-tracker-demo --env demo --no-update-config
npx wrangler d1 create job-tracker-production --env production --no-update-config
```

In the ignored copy `wrangler.remote.jsonc`, replace the two placeholder `database_id` values with the corresponding UUIDs printed above. Check the names and make sure the IDs differ. Keep this copy private. The local Worker uses [wrangler.jsonc](wrangler.jsonc). If you change Worker settings there, mirror them in the remote copy before deploying.

Generate two distinct random tokens in a password manager, each with at least 32 random bytes. Enter each at its matching secret prompt. Secret commands can publish a Worker version. The server denies access whenever the secret is missing.

### Demo

```sh
npx wrangler d1 migrations apply DB --config wrangler.remote.jsonc --env demo --remote
npm run seed -- --remote
npx wrangler secret put TRACKER_TOKEN --config wrangler.remote.jsonc --env demo
npx wrangler deploy --config wrangler.remote.jsonc --env demo
```

### Production

```sh
npx wrangler d1 migrations apply DB --config wrangler.remote.jsonc --env production --remote
npx wrangler secret put TRACKER_TOKEN --config wrangler.remote.jsonc --env production
npx wrangler deploy --config wrangler.remote.jsonc --env production
```

For each deployed URL, run `curl -i https://<worker-host>/mcp` without credentials. Expect HTTP 401. Connect with the matching secret and verify the summary total is 24 for demo and 0 for fresh production. Keep recordings on demo.

## Import your tracker

Keep the CSV outside the repository. Use UTF-8, ISO dates (`YYYY-MM-DD`) and these headers in any order.

```csv
date,company,role,type,location,comp_listed,status,status_date,featured_project,link,notes
2026-11-25,Quiet Comet,Technical Writer,application,Remote,,applied - no response,2026-11-25,,,Fictional example
```

```sh
# Optional local rehearsal with a fictional file
npx wrangler d1 migrations apply DB --config wrangler.remote.jsonc --env production --local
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

For OAuth-only clients, replace the [bearer check](src/auth.ts) with [workers-oauth-provider](https://github.com/cloudflare/workers-oauth-provider), route the protected MCP endpoint through its API handler and implement login, consent and authorization. Restrict authorization to the owner before granting access. The current server has one shared credential per environment and no OAuth flow.

## Development

`npm run check` generates Wrangler types and checks TypeScript. `npm test` runs Vitest against the calendar logic, CSV mapping, auth and migration. Use the local smoke test above for the real Worker, D1 and MCP transport.

See the Cloudflare references for [D1 commands](https://developers.cloudflare.com/d1/cli-commands/) and [Worker secrets](https://developers.cloudflare.com/workers/configuration/secrets/).

[MIT license](LICENSE)
