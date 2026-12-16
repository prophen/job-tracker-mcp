import { readFileSync } from "node:fs";
import { readCsv } from "./csv.ts";
import { load } from "./load.ts";
const [, , target, path] = process.argv;
if (!path)
  throw Error("Usage: npm run import -- --local /path/to/applications.csv");
load("production", readCsv(readFileSync(path, "utf8")), target);
