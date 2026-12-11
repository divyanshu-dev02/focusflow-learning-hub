import type { SessionRow } from "./data";
import { headDirection } from "./measurement";
import type { CameraSummary } from "./measurement";

export function cameraExport(row: CameraSummary | undefined) {
  if (!row) return Array<string>(14).fill("");
  return [row.method, row.sampled_ms, row.face_ms, row.gaze_ms, row.target_ms, row.fixation_ms, row.fixation_count,
    row.mean_yaw, row.mean_pitch, row.mean_roll, row.mean_ear, row.blink_count, row.mean_blink_ms ?? "", headDirection(row.mean_yaw, row.mean_pitch)];
}

export function CameraReport({ rows }: { rows: SessionRow[] }) {
  const sessions = rows.flatMap((row) => row.camera ? [{ id: row.id, date: row.created_at, ...row.camera }] : []);
  if (!sessions.length) return <section className="card camera-report"><h3>Camera observations</h3><p>No camera summaries for this selection.</p></section>;
  const coverage = (row: CameraSummary) => row.gaze_ms / row.sampled_ms;
  const reliable = sessions.filter((row) => coverage(row) >= .60);
  const quality = (row: CameraSummary) => coverage(row) >= .60 ? "Usable" : "Limited tracking";
  const totals = sessions.reduce((sum, row) => ({
    face: sum.face + row.face_ms,
    gaze: sum.gaze + (coverage(row) >= .60 ? row.gaze_ms : 0),
    target: sum.target + (coverage(row) >= .60 ? row.target_ms : 0),
    fixation: sum.fixation + (coverage(row) >= .60 ? row.fixation_ms : 0),
    sampled: sum.sampled + row.sampled_ms,
    blinks: sum.blinks + row.blink_count,
    blinkDuration: sum.blinkDuration + (row.mean_blink_ms ?? 0) * row.blink_count,
  }), { face: 0, gaze: 0, target: 0, fixation: 0, sampled: 0, blinks: 0, blinkDuration: 0 });
  const ratio = (n: number, d: number) => Math.round(n / d * 100);
  const seconds = (ms: number) => (ms / 1000).toFixed(1);
  const date = (value: string) => new Date(value).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  return <section className="card camera-report">
    <h3>Camera observations</h3>
    <p>Calibrated webcam estimates across {sessions.length} {sessions.length === 1 ? "session" : "sessions"}. These measurements describe visible movements and do not determine engagement.</p>
    <p>Tracking below 60% is flagged and excluded from the gaze chart. Missing readings are not counted as looking away. The 60% threshold is a prototype setting.</p>
    {!reliable.length && <p>Not enough reliable data for gaze totals.</p>}
    <dl className="camera-metrics">
      <div><dt>Gaze toward screen</dt><dd>{totals.gaze ? `${ratio(totals.target, totals.gaze)}%` : "—"}</dd><small>{seconds(totals.target)}s of {seconds(totals.gaze)}s of usable gaze</small></div>
      <div><dt>Estimated fixation</dt><dd>{totals.gaze ? `${ratio(totals.fixation, totals.gaze)}%` : "—"}</dd><small>{seconds(totals.fixation)}s of usable gaze</small></div>
      <div><dt>Face tracking coverage</dt><dd>{ratio(totals.face, totals.sampled)}%</dd><small>{seconds(totals.face)}s of {seconds(totals.sampled)}s sampled</small></div>
      <div><dt>Blinks detected</dt><dd>{totals.blinks}</dd><small>Across the selected sessions</small></div>
      <div><dt>Estimated blink rate</dt><dd>{(totals.blinks * 60000 / totals.face).toFixed(1)} / min</dd><small>{totals.blinks ? `Average blink: ${Math.round(totals.blinkDuration / totals.blinks)} ms` : "No blinks detected"}</small></div>
    </dl>
    <h4>Gaze and fixation by session</h4>
    <div className="camera-chart">
      {reliable.slice(0, 12).map((row) => <div key={row.id} className="camera-chart-row">
        <span>{date(row.date)}</span>
        <div><meter value={row.target_ms} max={row.gaze_ms} aria-label="Gaze toward screen"/><meter value={row.fixation_ms} max={row.gaze_ms} aria-label="Estimated fixation"/></div>
        <span>{ratio(row.target_ms,row.gaze_ms)}% gaze · {ratio(row.fixation_ms,row.gaze_ms)}% fixation</span>
      </div>)}
    </div>
    <p>Head direction in the table uses the session’s mean pose in camera coordinates.</p>
    <div className="table-wrap"><table>
      <thead><tr><th>Session</th><th>Direction from mean pose</th><th>Gaze coverage</th><th>Yaw</th><th>Pitch</th><th>Roll</th><th>Eye aspect ratio</th><th>Blinks</th><th>Mean blink</th></tr></thead>
      <tbody>{sessions.map((row) => <tr key={row.id}><td>{date(row.date)}</td><td>{headDirection(row.mean_yaw, row.mean_pitch)}</td><td>{ratio(row.gaze_ms, row.sampled_ms)}% · {quality(row)}</td><td>{row.mean_yaw}°</td><td>{row.mean_pitch}°</td><td>{row.mean_roll}°</td><td>{row.mean_ear}</td><td>{row.blink_count}</td><td>{row.mean_blink_ms === null ? "—" : `${row.mean_blink_ms} ms`}</td></tr>)}</tbody>
    </table></div>
  </section>;
}
