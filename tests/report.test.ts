import assert from "node:assert/strict";
import test from "node:test";
import { summarize } from "../src/report.ts";

const today = new Date(2026, 0, 14, 12);
const row = (offset: number, duration_seconds: number, completed: boolean) => ({
  created_at: new Date(2026, 0, 14 + offset, 10).toISOString(), duration_seconds, completed,
});

test("summarizes included plays and omits older and future activity", () => {
  const sessions = [row(0, 45, true), row(0, 20, false), row(-6, 30, true), row(-7, 100, true), row(1, 100, true)];
  const week = summarize(sessions, 7, today);
  assert.equal(week.selected.length, 3);
  assert.equal(week.completed, 2);
  assert.equal(week.seconds, 95);
  assert.deepEqual(week.days.map(([, count]) => count), [2, 1]);
  assert.equal(summarize(sessions, 0, today).selected.length, 4);
});
