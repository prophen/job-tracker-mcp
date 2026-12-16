import { type Application, shift, stages } from "./model.ts";
export type Card = Omit<
  Application,
  "notes" | "link" | "location" | "comp_listed" | "featured_project" | "date"
>;
export const active = (a: Card) =>
  !["closed", "archived", "rejected"].includes(a.stage);
export const age = (day: string, start: string) =>
  (Date.parse(day) - Date.parse(start)) / 86400000;
export function waiting(rows: Card[], day: string, days = 14, drafts = false) {
  return rows
    .filter(
      (a) =>
        !a.last_response_on &&
        ((a.stage === "applied" &&
          a.applied_on &&
          age(day, a.applied_on) >= days) ||
          (drafts &&
            a.stage === "drafting" &&
            age(day, a.last_activity_on) >= days)),
    )
    .map((a) => ({
      ...a,
      days_waiting: age(
        day,
        a.stage === "drafting" ? a.last_activity_on : a.applied_on!,
      ),
    }))
    .sort((a, b) => b.days_waiting - a.days_waiting);
}
export function due(rows: Card[], day: string, window = "this_week") {
  const to = shift(day, window === "today" ? 0 : 6);
  const items = rows
    .filter(active)
    .flatMap((a) => {
      const base = {
        id: a.id,
        company: a.company,
        role: a.role,
        next_action: a.next_action,
        days_waiting:
          a.applied_on && !a.last_response_on ? age(day, a.applied_on) : null,
      };
      return [
        ...(a.next_action_due
          ? [
              {
                ...base,
                due: a.next_action_due,
                kind: /interview/i.test(a.next_action ?? "")
                  ? "interview"
                  : "follow_up",
              },
            ]
          : []),
        ...(a.deadline ? [{ ...base, due: a.deadline, kind: "deadline" }] : []),
      ];
    })
    .sort((a, b) => a.due.localeCompare(b.due));
  const upcoming = items.filter((i) => i.due >= day && i.due <= to);
  return {
    from: day,
    to,
    count: upcoming.length,
    follow_ups: upcoming.filter((i) => i.kind === "follow_up"),
    interviews: upcoming.filter((i) => i.kind === "interview"),
    deadlines: upcoming.filter((i) => i.kind === "deadline"),
    overdue: items.filter((i) => i.due < day),
  };
}
export function summary(rows: Card[], day: string, weeks: number) {
  const monday = shift(day, -((new Date(day).getUTCDay() + 6) % 7));
  const sent = rows.filter((a) => a.applied_on);
  const replies = sent.filter((a) => a.last_response_on).length;
  return {
    as_of: day,
    total: rows.length,
    active: rows.filter(active).length,
    by_stage: stages.map((stage) => ({
      stage,
      count: rows.filter((a) => a.stage === stage).length,
    })),
    waiting_over_14_days: waiting(rows, day).length,
    due_this_week: due(rows, day),
    per_week: Array.from({ length: weeks }, (_, i) => {
      const week_start = shift(monday, 7 * (i - weeks + 1)),
        end = shift(week_start, 7);
      return {
        week_start,
        applied: sent.filter(
          (a) => a.applied_on! >= week_start && a.applied_on! < end,
        ).length,
      };
    }),
    response_rate: sent.length ? replies / sent.length : null,
  };
}
