export type Point = { x: number; y: number };
export type Pose = { yaw: number; pitch: number; roll: number };
export function headDirection(yaw: number, pitch: number) {
  const horizontal = Math.abs(yaw) / 18;
  const vertical = Math.abs(pitch) / 16;
  if (Math.max(horizontal, vertical) <= 1) return "Forward";
  if (horizontal >= vertical) return yaw > 0 ? "Right" : "Left";
  return pitch > 0 ? "Down" : "Up";
}

export type Observation = Pose & { gazeX: number; gazeY: number; ear: number };
export type CameraSummary = {
  method: "calibrated-landmarks-v1";
  sampled_ms: number;
  face_ms: number;
  gaze_ms: number;
  target_ms: number;
  fixation_ms: number;
  fixation_count: number;
  mean_yaw: number;
  mean_pitch: number;
  mean_roll: number;
  mean_ear: number;
  blink_count: number;
  mean_blink_ms: number | null;
};
const leftEye = [33, 160, 158, 133, 153, 144, 468];
const rightEye = [362, 385, 387, 263, 373, 380, 473];

export function readObservation(points: Point[], matrix: ArrayLike<number>, width: number, height: number): Observation | null {
  if (points.length < 478 || matrix.length < 16 || !width || !height) return null;
  const toPixel = ({x, y}: Point) => ({x: x * width, y: y * height});
  const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
  const eye = (indices: number[]) => {
    const [outer, top1, top2, inner, bottom1, bottom2, iris] = indices.map((index) => toPixel(points[index]));
    const span = distance(outer, inner);
    if (span < 9) return null;
    const dx = (inner.x - outer.x) / span;
    const dy = (inner.y - outer.y) / span;
    const irisX = iris.x - (outer.x + inner.x) / 2;
    const irisY = iris.y - (outer.y + inner.y) / 2;
    return {
      ear: (distance(top1, bottom2) + distance(top2, bottom1)) / (2 * span),
      gazeX: (irisX * dx + irisY * dy) / span,
      gazeY: (irisY * dx - irisX * dy) / span,
    };
  };
  const left = eye(leftEye);
  const right = eye(rightEye);
  if (!left || !right) return null;
  const degrees = 180 / Math.PI;
  const pose = {
    yaw: Math.asin(Math.max(-1, Math.min(1, -matrix[2]))) * degrees,
    pitch: Math.atan2(matrix[6], matrix[10]) * degrees,
    roll: Math.atan2(matrix[1], matrix[0]) * degrees,
  };
  const observation = {
    ...pose,
    gazeX: (left.gazeX + right.gazeX) / 2,
    gazeY: (left.gazeY + right.gazeY) / 2,
    ear: (left.ear + right.ear) / 2,
  };
  return Object.values(observation).every(Number.isFinite) && observation.ear <= 1 ? observation : null;
}

const median = (values: number[]) => [...values].sort((a,b) => a-b)[Math.floor(values.length / 2)];
const round = (value: number, places = 0) => Number(value.toFixed(places));

export class CameraMeasurements {
  private calibrationSamples: Observation[] = [];
  private calibration?: Observation;
  private previousTime?: number;
  private previous?: Observation;
  private sampled = 0;
  private face = 0;
  private forward = 0;
  private gaze = 0;
  private target = 0;
  private fixation = 0;
  private fixations = 0;
  private run = 0;
  private closed = 0;
  private blinks = 0;
  private blinkDuration = 0;
  private totals = { yaw: 0, pitch: 0, roll: 0, ear: 0 };

  get blinkCount() { return this.blinks; }
  get forwardSeconds() { return Math.floor(this.forward / 1000); }

  direction(observation: Pose) {
    if (!this.calibration) return undefined;
    return headDirection(observation.yaw - this.calibration.yaw, observation.pitch - this.calibration.pitch);
  }

  get ready() { return this.calibration !== undefined; }
  get calibrationProgress() { return this.ready ? 100 : Math.round(this.calibrationSamples.length / 20 * 100); }

  resetContinuity() {
    this.previousTime = undefined;
    this.previous = undefined;
    this.run = 0;
    this.closed = 0;
    if (!this.ready) this.calibrationSamples = [];
  }

  record(time: number, observation: Observation | null) {
    if (!this.calibration) {
      if (!observation || observation.ear < .14 || Math.abs(observation.yaw) > 25 || Math.abs(observation.pitch) > 25) {
        this.calibrationSamples = [];
        return;
      }
      this.calibrationSamples.push(observation);
      if (this.calibrationSamples.length < 20) return;
      const samples = this.calibrationSamples;
      this.calibration = {
        yaw: median(samples.map((sample) => sample.yaw)),
        pitch: median(samples.map((sample) => sample.pitch)),
        roll: median(samples.map((sample) => sample.roll)),
        ear: median(samples.map((sample) => sample.ear)),
        gazeX: median(samples.map((sample) => sample.gazeX)),
        gazeY: median(samples.map((sample) => sample.gazeY)),
      };
      this.calibrationSamples = [];
      return;
    }

    const previousTime = this.previousTime;
    this.previousTime = time;
    const delta = previousTime === undefined ? 0 : time - previousTime;
    if (delta <= 0 || delta > 300) {
      this.resetContinuity();
      this.previousTime = time;
      return;
    }
    if (this.sampled + delta > 7_200_000) return;
    this.sampled += delta;
    if (!observation) {
      this.previous = undefined;
      this.closed = 0;
      this.run = 0;
      return;
    }
    this.face += delta;
    if (this.direction(observation) === "Forward") this.forward += delta;
    this.totals.yaw += observation.yaw * delta;
    this.totals.pitch += observation.pitch * delta;
    this.totals.roll += observation.roll * delta;
    this.totals.ear += observation.ear * delta;
    if (observation.ear < this.calibration.ear * .67) {
      if (this.previous || this.closed) this.closed += delta;
      this.previous = undefined;
      this.run = 0;
      return;
    }
    if (this.closed >= 65 && this.closed <= 450) {
      this.blinks++;
      this.blinkDuration += this.closed;
    }
    this.closed = 0;
    if (Math.abs(observation.yaw - this.calibration.yaw) > 32 || Math.abs(observation.pitch - this.calibration.pitch) > 25) {
      this.run = 0;
      this.previous = undefined;
      return;
    }
    this.gaze += delta;
    const toward = Math.abs(observation.gazeX - this.calibration.gazeX) <= .10 &&
      Math.abs(observation.gazeY - this.calibration.gazeY) <= .07 &&
      Math.abs(observation.yaw - this.calibration.yaw) <= 18 &&
      Math.abs(observation.pitch - this.calibration.pitch) <= 16;
    if (toward) this.target += delta;
    const steady = this.previous && Math.hypot(observation.gazeX - this.previous.gazeX, observation.gazeY - this.previous.gazeY) < .045;
    this.previous = observation;
    if (!toward) { this.run = 0; return; }
    const former = steady ? this.run : 0;
    this.run = former + delta;
    if (this.run >= 250) {
      this.fixation += former < 250 ? this.run : delta;
      if (former < 250) this.fixations++;
    }
  }

  summary(): CameraSummary | undefined {
    if (this.face < 2500 || this.gaze < 1200) return;
    return {
      method: "calibrated-landmarks-v1",
      sampled_ms: round(this.sampled), face_ms: round(this.face), gaze_ms: round(this.gaze),
      target_ms: round(this.target), fixation_ms: round(this.fixation), fixation_count: this.fixations,
      mean_yaw: round(this.totals.yaw / this.face, 1), mean_pitch: round(this.totals.pitch / this.face, 1),
      mean_roll: round(this.totals.roll / this.face, 1), mean_ear: round(this.totals.ear / this.face, 3),
      blink_count: this.blinks, mean_blink_ms: this.blinks ? round(this.blinkDuration / this.blinks) : null,
    };
  }
}
