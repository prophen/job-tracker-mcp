import { parse } from "csv-parse/sync";
import { date, logSchema, record, today } from "../src/model.ts";
const headers =
  "date,company,role,type,location,comp_listed,status,status_date,featured_project,link,notes".split(
    ",",
  );
const statuses: Record<string, string> = {
  "applied - no response": "applied",
  "dm sent - no reply": "applied",
  "drafted - send not confirmed": "drafting",
  "materials drafted - not submitted": "drafting",
  "in conversation": "in_conversation",
  recommended: "saved",
};
const channels: Record<string, string> = {
  "application (in progress)": "application",
  "x dm to hiring contact": "x_dm",
  "email outreach (drafted)": "email_outreach",
  "recruiter conversation (x dm)": "recruiter",
};
export function readCsv(text: string, day = today()) {
  const [head, ...data] = parse(text, {
    bom: true,
    trim: true,
    skip_empty_lines: true,
  }) as string[][];
  if (
    !head ||
    head.length !== headers.length ||
    !headers.every((h) => head.includes(h)) ||
    !data.length
  )
    throw Error("Expected tracker headers and at least one record.");
  return data.map((values, index) => {
    const row = Object.fromEntries(head.map((h, i) => [h, values[i]]));
    const status = row.status.toLowerCase(),
      type = row.type.toLowerCase();
    const parsed = logSchema.safeParse({
      ...row,
      stage: statuses[status] ?? status,
      channel: channels[type] ?? type,
      link: row.link || undefined,
      location: row.location || undefined,
      comp_listed: row.comp_listed || undefined,
      featured_project: row.featured_project || undefined,
    });
    const activity = row.status_date || row.date;
    if (
      !parsed.success ||
      !date.safeParse(row.date).success ||
      !date.safeParse(activity).success ||
      activity < row.date ||
      activity > day
    )
      throw Error(
        `Check CSV record ${index + 1}: ${parsed.success ? "dates" : parsed.error.issues.map((i) => i.path.join(".")).join(", ")}`,
      );
    return record(parsed.data, row.date, activity);
  });
}
