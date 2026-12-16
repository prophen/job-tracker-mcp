import { parse } from "jsonc-parser";
import { readFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { type Application } from "../src/model.ts";

// Encode text as SQLite hex literals to preserve quotes, newlines and semicolons.
function statement(row: Application) {
  const values = Object.values(row).map((v) =>
    v === null
      ? "NULL"
      : "CAST(X'" + Buffer.from(v).toString("hex") + "' AS TEXT)",
  );
  return `INSERT INTO applications (${Object.keys(row).join(",")}) VALUES (${values.join(",")}) ON CONFLICT(company,role) DO NOTHING;`;
}
export function load(
  env: "demo" | "production",
  rows: Application[],
  target: string,
) {
  if (!["--remote", "--local"].includes(target))
    throw Error("Choose --local or --remote explicitly.");
  const path =
    target === "--remote" ? "wrangler.remote.jsonc" : "wrangler.jsonc";
  const config = parse(readFileSync(path, "utf8"));
  const binding = (name: string) =>
    config.env[name].d1_databases.find(
      (db: { binding: string }) => db.binding === "DB",
    );
  const demo = binding("demo");
  const production = binding("production");
  if (
    !demo?.database_id ||
    !production?.database_id ||
    demo.database_id === production.database_id ||
    demo.database_name !== "job-tracker-demo" ||
    production.database_name !== "job-tracker-production"
  )
    throw Error(
      "Check the demo and production D1 bindings. Each needs a distinct database.",
    );
  if (target === "--remote" && binding(env).database_id.startsWith("00000000-"))
    throw Error("Replace the placeholder database ID before using remote D1.");
  const dir = mkdtempSync(join(tmpdir(), "tracker-"));
  try {
    const file = join(dir, "data.sql");
    const reset =
      env === "demo" ? "DELETE FROM events;\nDELETE FROM applications;\n" : "";
    writeFileSync(file, reset + rows.map(statement).join("\n"), {
      mode: 0o600,
    });
    execFileSync(
      "wrangler",
      [
        "d1",
        "execute",
        "DB",
        "--config",
        path,
        "--env",
        env,
        target,
        "--file",
        file,
        "--yes",
      ],
      { stdio: "inherit" },
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
