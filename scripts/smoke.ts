import assert from "node:assert/strict";
import {
  Client,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
const url = new URL("http://127.0.0.1:8787/mcp");
for (const value of ["", "Bearer invalid"]) {
  assert.equal(
    (await fetch(url, { headers: { Authorization: value } })).status,
    401,
  );
}
const client = new Client({ name: "local-smoke", version: "1.0.0" });
const headers = { Authorization: "Bearer " + process.env.TRACKER_TOKEN };
await client.connect(
  new StreamableHTTPClientTransport(url, { requestInit: { headers } }),
);
async function call(name: string, args: Record<string, unknown> = {}) {
  const res = await client.callTool({ name, arguments: args });
  assert(!res.isError, JSON.stringify(res.content));
  assert(res.structuredContent);
  return res.structuredContent as Record<string, unknown>;
}
try {
  const { tools } = await client.listTools();
  assert.equal(tools.length, 7);
  console.log(tools.map((t) => t.name));
  const report = await call("get_pipeline_summary");
  console.log(JSON.stringify(report, null, 2));
  assert.equal(report.total, 24);
  assert.equal((await call("find_waiting_on_reply")).count, 3);
  assert.equal((await call("list_due")).count, 5);
  const entry = { company: "Fictional Cypress", role: "Design Engineer" };
  const first = await call("log_application", entry);
  assert.equal(first.created, true);
  assert.equal((await call("log_application", entry)).created, false);
  assert.equal(
    (await call("list_applications", { search: "Cypress", stage: ["applied"] }))
      .count,
    1,
  );
  await call("update_application_status", {
    ...entry,
    stage: "in_conversation",
    note: "Phone screen",
  });
  const detail = await call("get_application", entry);
  assert.equal((await call("find_waiting_on_reply", { days: 0 })).count, 10);
  await call("log_application", { ...entry, role: "Writer" });
  const ambiguous = await call("update_application_status", {
    company: entry.company,
    stage: "closed",
  });
  assert(
    Array.isArray(ambiguous.candidates) && ambiguous.candidates.length === 2,
  );
  assert.deepEqual(
    (await call("get_application", entry)).events,
    detail.events,
  );
  console.log(detail);
  assert(Array.isArray(detail.events) && detail.events.length === 2);
} finally {
  await client.close();
}
