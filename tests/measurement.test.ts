import assert from "node:assert/strict";
import test from "node:test";
import { CameraMeasurements, readObservation } from "../src/measurement.ts";
import type { Observation, Point } from "../src/measurement.ts";

const neutral: Observation = { yaw: 0, pitch: 0, roll: 0, ear: .25, gazeX: 0, gazeY: 0 };

function calibrated() {
  const tracker = new CameraMeasurements();
  for (let i = 0; i < 20; i++) tracker.record(i * 100, neutral);
  assert.equal(tracker.ready, true);
  return tracker;
}

test("records stable gaze, offsets and blink durations after calibration", () => {
  const tracker = calibrated();
  for (let i = 20; i < 55; i++) {
    const observation = i >= 25 && i <= 26 ? { ...neutral, ear: .07 } :
      i >= 45 ? { ...neutral, gazeX: .2, yaw: 10 } : neutral;
    tracker.record(i * 100, observation);
  }
  const result = tracker.summary();
  assert(result);
  assert.equal(result.sampled_ms, 3400);
  assert.equal(result.gaze_ms, 3200);
  assert.equal(result.target_ms, 2200);
  assert.equal(result.fixation_ms, 2200);
  assert.equal(result.fixation_count, 2);
  assert.equal(result.blink_count, 1);
  assert.equal(result.mean_blink_ms, 200);
  assert(result.mean_yaw > 0);
});

test("excludes tracking gaps and does not produce a summary without enough usable data", () => {
  const tracker = calibrated();
  tracker.record(2000, neutral);
  tracker.record(2100, null);
  tracker.record(6000, neutral);
  tracker.record(6100, neutral);
  tracker.resetContinuity();
  tracker.record(7000, neutral);
  assert.equal(tracker.summary(), undefined);
});

test("landmarks yield EAR and matrix decomposes a simple head pose", () => {
  const points: Point[] = Array.from({ length: 478 }, () => ({ x: 0, y: 0 }));
  for (const [indices, start] of [[[33,160,158,133,153,144,468], .25], [[362,385,387,263,373,380,473], .6]] as const) {
    const templates = [[0,0],[.03,-.02],[.07,-.02],[.1,0],[.07,.02],[.03,.02],[.05,0]];
    indices.forEach((index, i) => { points[index] = { x: start + templates[i][0], y: .5 + templates[i][1] }; });
  }
  const radians = Math.PI / 6;
  const matrix = [Math.cos(radians),0,-Math.sin(radians),0,0,1,0,0,Math.sin(radians),0,Math.cos(radians),0,0,0,0,1];
  const actual = readObservation(points, matrix, 640, 480);
  assert(actual);
  assert(Math.abs(actual.ear - .3) < .0001);
  assert(Math.abs(actual.yaw - 30) < .0001);
  assert(Math.abs(actual.gazeX) < .0001);
  assert.equal(readObservation(points, matrix, 0, 480), null);
});

test("classifies directions using calibrated yaw and pitch", async () => {
  const { headDirection } = await import("../src/measurement.ts");
  assert.equal(headDirection(10, 12), "Forward");
  assert.equal(headDirection(25, 0), "Right");
  assert.equal(headDirection(-25, 0), "Left");
  assert.equal(headDirection(0, -22), "Up");
  assert.equal(headDirection(0, 22), "Down");
});
