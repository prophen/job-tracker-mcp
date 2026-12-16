import { createMcpHandler } from "agents/mcp/server";
import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { authorized } from "./auth.ts";
import {
  type Application,
  channel,
  date,
  insertSql,
  logSchema,
  lookup,
  record,
  schedule,
  stage,
  today,
} from "./model.ts";
import { type Card, due, summary, waiting } from "./report.ts";

const columns =
  "id,company,role,stage,channel,applied_on,last_activity_on,last_response_on,next_action,next_action_due,deadline";
const result = (
  text: string,
  structuredContent: Record<string, unknown>,
  isError = false,
) => ({
  content: [{ type: "text" as const, text }],
  structuredContent,
  isError,
});
const fail = (message: string) => result(message, { error: message }, true);
const read = { readOnlyHint: true };
const selector = z.object(lookup);

export function tracker(db: D1Database, day = today()) {
  const server = new McpServer({ name: "job-tracker-mcp", version: "1.0.0" });
  const cards = async () =>
    (
      await db
        .prepare(
          "SELECT " + columns + " FROM applications ORDER BY company,role",
        )
        .all<Card>()
    ).results;
  async function resolve({ id, company, role }: z.output<typeof selector>) {
    if (Boolean(id) === Boolean(company) || (id && role))
      return fail("Supply an id or a company with optional role.");
    const query = id ? "id=?" : role ? "company=? AND role=?" : "company=?";
    const matches = (
      await db
        .prepare("SELECT * FROM applications WHERE " + query)
        .bind(...(id ? [id] : role ? [company, role] : [company]))
        .all<Application>()
    ).results;
    if (!matches.length) return fail("No matching application.");
    if (matches.length > 1)
      return result("Choose a role and retry with its id.", {
        candidates: matches.map(({ id, company, role }) => ({
          id,
          company,
          role,
        })),
      });
    return matches[0];
  }

  server.registerTool(
    "list_applications",
    {
      description:
        "Browse applications. Filter by stage(s), channel, inclusive application date or literal company/role text. Use ids for updates.",
      annotations: read,
      inputSchema: z.object({
        stage: z.union([stage, z.array(stage).min(1)]).optional(),
        channel: channel.optional(),
        since: date.optional(),
        search: z.string().trim().max(300).optional(),
        limit: z.int().min(1).max(100).default(25),
        sort: z
          .enum(["recent_activity", "applied_on", "due"])
          .default("recent_activity"),
      }),
    },
    async (input) => {
      const clauses: string[] = [],
        params: string[] = [];
      if (input.stage) {
        const values = [input.stage].flat();
        clauses.push("stage IN (" + values.map(() => "?").join(",") + ")");
        params.push(...values);
      }
      if (input.channel) {
        clauses.push("channel=?");
        params.push(input.channel);
      }
      if (input.since) {
        clauses.push("applied_on>=?");
        params.push(input.since);
      }
      if (input.search) {
        clauses.push(
          "(instr(lower(company),lower(?)) OR instr(lower(role),lower(?)))",
        );
        params.push(input.search, input.search);
      }
      const order = {
        recent_activity: "last_activity_on DESC",
        applied_on: "applied_on DESC",
        due: "min(coalesce(next_action_due,'9999'),coalesce(deadline,'9999'))",
      }[input.sort];
      const where = clauses.length ? " WHERE " + clauses.join(" AND ") : "";
      const applications = (
        await db
          .prepare(
            `SELECT ${columns} FROM applications${where} ORDER BY ${order},company,role LIMIT ?`,
          )
          .bind(...params, input.limit)
          .all()
      ).results;
      return result(`Showing ${applications.length} applications.`, {
        count: applications.length,
        applications,
      });
    },
  );

  server.registerTool(
    "get_application",
    {
      description:
        "Get the full record and event history by id or exact company and optional role. Multiple matches return choices.",
      annotations: read,
      inputSchema: selector,
    },
    async (input) => {
      const application = await resolve(input);
      if ("content" in application) return application;
      const events = (
        await db
          .prepare("SELECT * FROM events WHERE application_id=? ORDER BY id")
          .bind(application.id)
          .all()
      ).results;
      return result(
        `${application.company} · ${application.role} · ${application.stage}`,
        { application, events },
      );
    },
  );

  server.registerTool(
    "find_waiting_on_reply",
    {
      description:
        "Applied with no recorded reply for at least N Pacific calendar days, oldest first. Optional drafts use days since activity and have not been sent.",
      annotations: read,
      inputSchema: z.object({
        days: z.int().min(0).default(14),
        include_drafts: z.boolean().default(false),
      }),
    },
    async ({ days, include_drafts }) => {
      const applications = waiting(await cards(), day, days, include_drafts);
      return result(`${applications.length} waiting at least ${days} days.`, {
        days,
        count: applications.length,
        applications,
      });
    },
  );

  server.registerTool(
    "list_due",
    {
      description:
        "Active follow-ups, interviews and deadlines. This week and next_7_days both mean today through six days ahead Pacific. Overdue items are separate.",
      annotations: read,
      inputSchema: z.object({
        window: z
          .enum(["today", "this_week", "next_7_days"])
          .default("this_week"),
      }),
    },
    async (input) => {
      const data = due(await cards(), day, input.window);
      return result(
        `${data.count} due between ${day} and ${data.to}, ${data.overdue.length} overdue.`,
        data,
      );
    },
  );

  server.registerTool(
    "get_pipeline_summary",
    {
      description:
        "Dashboard snapshot in Pacific time. Includes every stage, active and total counts, unanswered for 14+ days, due and overdue items, Monday weekly applications and lifetime response fraction.",
      annotations: read,
      inputSchema: z.object({ weeks: z.int().min(1).max(52).default(8) }),
    },
    async ({ weeks }) => {
      const data = summary(await cards(), day, weeks);
      return result(
        `${data.active} active, ${data.waiting_over_14_days} waiting 14+ days, ${data.due_this_week.count} due this week.`,
        data,
      );
    },
  );

  server.registerTool(
    "log_application",
    {
      description:
        "Create a tracker entry, applied today Pacific by default. Same company and role returns the original unchanged. Use update_application_status for changes.",
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
      },
      inputSchema: logSchema,
    },
    async (input) => {
      if (input.applied_on && input.applied_on > day)
        return fail("Application dates cannot be in the future.");
      const row = record(input, input.applied_on ?? day);
      const [write, found] = await db.batch<Application>([
        db.prepare(insertSql(row)).bind(...Object.values(row)),
        db
          .prepare("SELECT * FROM applications WHERE company=? AND role=?")
          .bind(row.company, row.role),
      ]);
      const application = found.results[0];
      return write.meta.changes
        ? result("Logged " + row.company, { created: true, application })
        : result("Already tracked " + row.company, {
            created: false,
            existing: application,
          });
    },
  );

  server.registerTool(
    "update_application_status",
    {
      description:
        "Append an event by id or exact company and optional role. Mark response_received for a reply. Omit scheduling fields to keep them or pass null to clear. Use current stage for a note.",
      annotations: { readOnlyHint: false, idempotentHint: false },
      inputSchema: z.object({
        ...lookup,
        ...schedule,
        stage,
        happened_on: date.optional(),
        response_received: z.boolean().optional(),
        note: z.string().max(5000).optional(),
      }),
    },
    async (input) => {
      const app = await resolve(input);
      if ("content" in app) return app;
      const when = input.happened_on ?? day;
      if (when > day || when < app.last_activity_on)
        return fail("Use a date from the last activity through today Pacific.");
      const sets = ["stage=?", "last_activity_on=?", "latest_note=?"];
      const args: (string | null)[] = [input.stage, when, input.note ?? null];
      if (input.stage === "applied") {
        sets.push("applied_on=coalesce(applied_on,?)");
        args.push(when);
      }
      if (
        input.response_received ??
        (["in_conversation", "offer"].includes(input.stage) &&
          input.stage !== app.stage)
      ) {
        sets.push("last_response_on=?");
        args.push(when);
      }
      for (const key of [
        "next_action",
        "next_action_due",
        "deadline",
      ] as const) {
        if (input[key] !== undefined) {
          sets.push(key + "=?");
          args.push(input[key]);
        }
      }
      const [updated, history] = await db.batch([
        db
          .prepare(
            `UPDATE applications SET ${sets.join(",")} WHERE id=? AND last_activity_on<=? RETURNING *`,
          )
          .bind(...args, app.id, when),
        db
          .prepare(
            "SELECT * FROM events WHERE application_id=? ORDER BY id DESC LIMIT 1",
          )
          .bind(app.id),
      ]);
      if (!updated.results.length)
        return fail("Record changed. Refresh and retry.");
      return result("Recorded " + input.stage + " for " + app.company, {
        application: updated.results[0],
        event: history.results[0],
      });
    },
  );
  return server;
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname !== "/mcp")
      return new Response("Not found", { status: 404 });
    if (!authorized(request, env.TRACKER_TOKEN))
      return new Response("Unauthorized", {
        status: 401,
        headers: { "WWW-Authenticate": "Bearer", "Cache-Control": "no-store" },
      });
    return createMcpHandler(() => tracker(env.DB), {
      corsOptions: false,
      allowedOriginHostnames: [url.hostname],
    })(request, env, ctx);
  },
} satisfies ExportedHandler<Cloudflare.DemoEnv & { TRACKER_TOKEN?: string }>;
