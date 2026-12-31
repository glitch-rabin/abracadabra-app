// A seat in a chat's Swarm is one model of one app (server/seats.mjs). These are its rules, with no server running.
import test from "node:test";
import assert from "node:assert/strict";
import { cleanExtraSeats, seatsOf, pickSeat, seatId, MAX_EXTRA_SEATS } from "../seats.mjs";

const APPS = ["codex", "claude", "grok", "antigravity"];
const short = (seats) => seats.map((seat) => `${seatId(seat)} ×${seat.count}${seat.model ? ` ${seat.model}` : ""}${seat.role ? ` (${seat.role})` : ""}`);

test("a chat saved before seats: every app but the lead has a seat of its own, as the chat's old fields say", () => {
  assert.deepEqual(short(seatsOf({ lead: "claude" }, APPS)), ["codex ×1", "grok ×1", "antigravity ×1"], "no old field: every other app works ×1");
  const set = { lead: "claude", workerConfig: { codex: { count: 2, model: "big", effort: "high" }, grok: { count: 0 } } };
  assert.deepEqual(short(seatsOf(set, APPS)), ["codex ×2 big", "antigravity ×1"], "×0 is no seat; an app the fields do not name works ×1");
  assert.deepEqual(seatsOf(set, APPS)[0], { agent: "codex", model: "big", effort: "high", role: "", count: 2, extra: false });
  assert.deepEqual(short(seatsOf({ lead: "claude", workers: ["grok"] }, APPS)), ["grok ×1"], "the oldest field, a list of workers");
  assert.deepEqual(short(seatsOf({ lead: "claude", workerConfig: { claude: { count: 3 }, codex: { count: 9, role: "Builder" } } }, APPS)), ["codex ×4 (Builder)", "grok ×1", "antigravity ×1"], "the lead has no seat of its own; four at a time at most");
});

test("extra seats: more models of one app, and the lead's own app; each follows its app's own seat", () => {
  const room = {
    lead: "claude",
    workerConfig: { codex: { count: 1 }, grok: { count: 0 }, antigravity: { count: 0 } },
    extraSeats: [
      { agent: "claude", model: "opus", effort: "high", role: "Builder", count: 2 },
      { agent: "codex", model: "sol", effort: "", role: "Reviewer", count: 1 },
      { agent: "claude", model: "sonnet", effort: "", role: "", count: 1 },
    ],
  };
  assert.deepEqual(short(seatsOf(room, APPS)), ["codex ×1", "codex+sol ×1 sol (Reviewer)", "claude+opus ×2 opus (Builder)", "claude+sonnet ×1 sonnet"]);
  assert.equal(seatsOf(room, APPS)[2].extra, true);
  assert.deepEqual(short(seatsOf({ ...room, extraSeats: [{ agent: "ghost", model: "x", count: 1 }, { agent: "codex", model: "", count: 2 }] }, APPS)), ["codex ×1"], "an app that is gone has no seat, and an extra seat that says what the app's own seat says is not a second one");
  assert.deepEqual(short(seatsOf({ lead: "claude", workerConfig: { codex: { count: 0 } }, extraSeats: [{ agent: "codex", model: "", count: 2 }] }, ["claude", "codex"])), ["codex+auto ×2"], "with the app's own seat off, an extra one on the app's own model stands");
});

test("the extra seats a chat keeps: known apps, one per app and model, one to four at a time, twelve at most, short plain words", () => {
  const known = new Set(APPS);
  assert.deepEqual(cleanExtraSeats(null, known), []);
  assert.deepEqual(cleanExtraSeats({ claude: { count: 1 } }, known), [], "a list, nothing else");
  const kept = cleanExtraSeats(
    [
      { agent: "claude", model: " opus ", effort: "HIGH", role: "  Builder\n", count: 2 },
      { agent: "claude", model: "opus", count: 4 },
      { agent: "ghost", model: "x", count: 1 },
      { agent: "codex", model: "", count: 0 },
      { agent: "codex", count: 9 },
      "claude",
      { agent: "grok", model: "m".repeat(200), role: "r".repeat(60), count: 1.4 },
    ],
    known,
  );
  assert.deepEqual(kept.slice(0, 2), [
    { agent: "claude", model: "opus", effort: "high", role: "Builder", count: 2 },
    { agent: "codex", model: "", effort: "", role: "", count: 4 },
  ]);
  assert.deepEqual([kept.length, kept[2].model.length, kept[2].role.length, kept[2].count], [3, 120, 24, 1]);
  const many = Array.from({ length: 30 }, (_, n) => ({ agent: "claude", model: `m${n}`, count: 1 }));
  assert.equal(cleanExtraSeats(many, known).length, MAX_EXTRA_SEATS);
});

test("a hand-off lands in the seat of the model the lead names; with no name, in the first seat with a free place", () => {
  const seats = seatsOf(
    { lead: "codex", extraSeats: [{ agent: "claude", model: "opus", count: 2 }, { agent: "claude", model: "sonnet", count: 1 }] },
    ["codex", "claude"],
  ).filter((seat) => seat.agent === "claude"); // claude ×1 on its own model, then opus ×2, then sonnet ×1
  const names = (text) => ({ "opus 5.5": "opus", "sonnet 5.5": "sonnet" })[text.toLowerCase()] || "";
  const all = () => true;
  assert.equal(seatId(pickSeat(seats, "opus", { names, free: all })), "claude+opus");
  assert.equal(seatId(pickSeat(seats, "Opus 5.5", { names, free: all })), "claude+opus", "by the model's name too");
  assert.equal(seatId(pickSeat(seats, "", { names, free: all })), "claude", "no model named: the app's own seat");
  assert.equal(seatId(pickSeat(seats, "haiku", { names, free: all })), "claude", "a model no seat has goes to the seat that takes any model");
  assert.equal(seatId(pickSeat(seats, "", { names, free: (seat) => seatId(seat) !== "claude" })), "claude+opus", "the app's own seat is taken: the next seat with a free place");
  assert.equal(seatId(pickSeat(seats, "opus", { names, free: (seat) => seatId(seat) === "claude" })), "claude", "the places for that model are taken: the seat that takes any model takes it");
  assert.equal(seatId(pickSeat(seats, "opus", { names, free: (seat) => seatId(seat) === "claude+sonnet" })), "claude+opus", "the work never moves to another model's seat: the seat that was meant, so the answer can say it is full");
  assert.equal(seatId(pickSeat(seats, "opus", { names, free: () => false })), "claude+opus");
  const pinned = seats.filter((seat) => seat.extra);
  assert.equal(seatId(pickSeat(pinned, "haiku", { names, free: all })), "claude+opus", "no seat takes any model: your pin wins over the lead's wish");
  assert.equal(pickSeat([], "opus", { names, free: all }), null);
});
