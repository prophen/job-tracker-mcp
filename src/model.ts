import { z } from "zod";

export const stages = [
  "saved",
  "drafting",
  "applied",
  "in_conversation",
  "offer",
  "rejected",
  "closed",
  "archived",
] as const;
export const stage = z.enum(stages);
export const channel = z.enum([
  "application",
  "x_dm",
  "email_outreach",
  "recruiter",
  "referral",
]);
export const date = z.iso.date();
const name = z.string().trim().min(1).max(300);
export const identity = { company: name, role: name };
export const lookup = {
  id: name.optional(),
  company: name.optional(),
  role: name.optional(),
};
export const schedule = {
  next_action: z.string().trim().min(1).max(500).nullish(),
  next_action_due: date.nullish(),
  deadline: date.nullish(),
};
export const logSchema = z.object({
  ...identity,
  ...schedule,
  stage: stage.default("applied"),
  channel: channel.default("application"),
  applied_on: date.optional(),
  location: name.optional(),
  comp_listed: name.optional(),
  featured_project: name.optional(),
  link: z.httpUrl().optional(),
  notes: z.string().max(20000).optional(),
});
export function today(now = new Date()) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Los_Angeles",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}
export function shift(day: string, n: number) {
  return new Date(Date.parse(day) + 86400000 * n).toISOString().slice(0, 10);
}
export function record(
  input: z.output<typeof logSchema>,
  day: string,
  activity = day,
  response: string | null = null,
) {
  const applied =
    input.applied_on ??
    (["applied", "in_conversation", "offer", "rejected"].includes(input.stage)
      ? day
      : null);
  return {
    id: crypto.randomUUID(),
    company: input.company,
    role: input.role,
    channel: input.channel,
    stage: input.stage,
    date: day,
    applied_on: applied,
    last_activity_on: activity,
    last_response_on:
      response ??
      (["in_conversation", "offer"].includes(input.stage) ? activity : null),
    location: input.location ?? null,
    comp_listed: input.comp_listed ?? null,
    featured_project: input.featured_project ?? null,
    link: input.link ?? null,
    notes: input.notes ?? null,
    next_action: input.next_action ?? null,
    next_action_due: input.next_action_due ?? null,
    deadline: input.deadline ?? null,
  };
}
export type Application = ReturnType<typeof record>;
export const insertSql = (row: Application) =>
  `INSERT INTO applications (${Object.keys(row).join(",")}) VALUES (${Object.keys(
    row,
  )
    .map(() => "?")
    .join(",")}) ON CONFLICT(company,role) DO NOTHING`;
