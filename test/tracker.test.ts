import { expect, it } from "vitest";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { readCsv } from "../scripts/csv.ts";
import { logSchema, record, today, insertSql } from "../src/model.ts";
import { due, waiting, summary } from "../src/report.ts";
import { authorized } from "../src/auth.ts";

const day = "2026-12-16";
const app = record(
  logSchema.parse({ company: "Quiet Comet", role: "Writer" }),
  "2026-12-02",
);

it("uses the Pacific calendar across UTC midnight and daylight saving", () => {
  expect(today(new Date("2026-12-16T07:30Z"))).toBe("2026-12-15");
  expect(today(new Date("2026-07-16T07:30Z"))).toBe("2026-07-16");
});
it("includes day 14, excludes replies and keeps drafts opt-in", () => {
  const draft = { ...app, stage: "drafting" as const, applied_on: null };
  const rows = [
    draft,
    app,
    { ...app, last_response_on: day },
    { ...app, applied_on: "2026-12-03" },
  ];
  expect(waiting(rows, day).map((a) => a.days_waiting)).toEqual([14]);
  expect(waiting(rows, day, 14, true)).toHaveLength(2);
});
it("includes both ends of the window, separates overdue and excludes closed records", () => {
  const item = {
    ...app,
    next_action_due: day,
    deadline: "2026-12-22",
    next_action: "Interview",
  };
  const report = due(
    [
      item,
      { ...item, stage: "closed" },
      { ...app, next_action_due: "2026-12-15", deadline: "2026-12-23" },
    ],
    day,
  );
  expect(report.count).toBe(2);
  expect(report.interviews).toHaveLength(1);
  expect(report.overdue).toHaveLength(1);
  expect(due([item], day, "today").count).toBe(1);
});
it("zero fills weeks and stages, including an empty tracker", () => {
  expect(summary([], day, 8)).toMatchObject({
    response_rate: null,
    total: 0,
    active: 0,
  });
  const report = summary(
    [app, { ...app, last_response_on: day, stage: "closed" }],
    day,
    3,
  );
  expect(report.response_rate).toBe(0.5);
  expect(report.by_stage).toHaveLength(8);
  expect(report.per_week).toEqual([
    { week_start: "2026-11-30", applied: 2 },
    { week_start: "2026-12-07", applied: 0 },
    { week_start: "2026-12-14", applied: 0 },
  ]);
});
it("only accepts the static token on loopback with explicit opt-in", () => {
  const req = (host: string) =>
    new Request("https://" + host + "/mcp", {
      headers: { Authorization: "Bearer test" },
    });
  const local = req("127.0.0.1");
  const enabled = { ALLOW_STATIC_TOKEN: "true", TRACKER_TOKEN: "test" };
  expect(authorized(local, { TRACKER_TOKEN: "test" })).toBe(false);
  expect(authorized(local, { ALLOW_STATIC_TOKEN: "true" })).toBe(false);
  expect(authorized(local, { ...enabled, TRACKER_TOKEN: "best" })).toBe(false);
  expect(authorized(req("tracker.example"), enabled)).toBe(false);
  expect(authorized(local, enabled)).toBe(true);
});
const csv =
  'date,company,role,type,location,comp_listed,status,status_date,featured_project,link,notes\n2026-12-01,"Quiet, Comet",Writer,X DM to hiring contact,,,DM sent - no reply,2026-12-02,,,"line one\nline two"';
it("maps tracker vocabulary without losing multiline notes", () => {
  expect(readCsv(csv, day)[0]).toMatchObject({
    company: "Quiet, Comet",
    channel: "x_dm",
    stage: "applied",
    last_activity_on: "2026-12-02",
    notes: "line one\nline two",
  });
});
it("rejects unrecognized statuses and impossible dates before import", () => {
  expect(() =>
    readCsv(csv.replace("DM sent - no reply", "unsure"), day),
  ).toThrow(/stage/);
  expect(() => readCsv(csv.replace("12-01", "02-30"), day)).toThrow(/dates/);
});
it("enforces uniqueness and history in the migration itself", () => {
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync("migrations/0001_tracker.sql", "utf8"));
  const insert = db.prepare(insertSql(app));
  insert.run(...Object.values(app));
  insert.run(
    ...Object.values({ ...app, id: "another", company: "quiet comet" }),
  );
  db.exec("UPDATE applications SET stage='offer',latest_note='Call'");
  expect(
    db.prepare("SELECT from_stage,to_stage,note FROM events ORDER BY id").all(),
  ).toEqual([
    { from_stage: null, to_stage: "applied", note: null },
    { from_stage: "applied", to_stage: "offer", note: "Call" },
  ]);
  db.close();
});
