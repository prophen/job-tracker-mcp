import { logSchema, record, shift, today } from "../src/model.ts";
import { load } from "./load.ts";

const names = [
  "Northwind Labs",
  "Quiet Comet",
  "Paper Kite Studio",
  "Lemon Circuit",
  "Fernway Tools",
  "Mooncup Systems",
  "Velvet Tern",
  "Aster Orchard",
  "Tin Roof Cloud",
  "Bluebird Byte",
  "Copper Finch Games",
  "Juniper Ferry",
  "Lantern Pixel",
  "Cactus & Key",
  "Plum Semaphore",
  "Brass Narwhal",
  "Nightjar Queue",
  "Soft Meteor",
  "Hollowbell Data",
  "Kestrel Picnic",
  "Pepper Orbit",
  "Cedar Button",
  "Mossy Modem",
  "Orchid Relay",
];
const roles = [
  "Developer Advocate",
  "Technical Writer",
  "Community Engineer",
  "Developer Experience Lead",
];
const day = today();
const rows = names.map((company, i) => {
  const stage =
    i < 10
      ? "applied"
      : i < 14
        ? "in_conversation"
        : i < 18
          ? "rejected"
          : i < 20
            ? "closed"
            : i < 22
              ? "saved"
              : "drafting";
  const sent = shift(
    day,
    -[
      28, 21, 14, 12, 10, 8, 6, 4, 3, 1, 16, 23, 30, 33, 39, 42, 45, 49, 25, 37,
      1, 3, 2, 5,
    ][i],
  );
  const action =
    i === 10 ? "Prepare for interview" : i < 4 ? "Send follow-up" : undefined;
  const input = logSchema.parse({
    company,
    role: roles[i % 4],
    stage,
    channel: i === 1 ? "x_dm" : "application",
    applied_on: i < 20 ? sent : undefined,
    next_action: action,
    next_action_due:
      i === 10
        ? shift(day, 2)
        : i < 4
          ? shift(day, i === 3 ? -1 : i)
          : undefined,
    deadline: i === 20 ? shift(day, 5) : undefined,
    notes: "Fictional demo entry.",
  });
  return record(input, sent, i >= 10 && i < 20 ? shift(sent, 7) : sent);
});
load("demo", rows, process.argv[2]);
