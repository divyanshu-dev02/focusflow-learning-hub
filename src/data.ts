import { createClient } from "@supabase/supabase-js";
import type { CameraSummary } from "./measurement";

export type AdultRole = "parent" | "educator";
export type Role = AdultRole | "child";
export type Activity = keyof typeof activities;
export type Assignment = { id: string; activity: Activity; completed?: boolean; started?: boolean };
export type Learner = { id: string; alias: string; camera_allowed: boolean };
export type SessionRow = { id: string; activity: Activity; duration_seconds: number; completed: boolean; created_at: string; correct_answers?: number | null; answer_attempts?: number | null; camera?: CameraSummary };
export type Codes = { child_code: string; educator_code: string };
export type Dashboard = { learners: Learner[]; assignments: Assignment[]; sessions: SessionRow[]; codes?: Codes; shares: string[] };

export const activities = {
  shapes: { name: "Shape Match", description: "Find the matching shape at your own pace.", symbol: "✦", color: "peach" },
  patterns: { name: "Pattern Path", description: "Choose what comes next in a repeating pattern.", symbol: "●", color: "lilac" },
  signals: { name: "Signal Station", description: "Solve three picture clues to deliver a train to its station.", symbol: "🚆", color: "mint" },
} as const;
const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
export const db = url && key ? createClient(url, key, { auth: { storageKey: "focusflow-learning-hub-auth" } }) : undefined;
const cache = "focusflow-hub-fictional-v1";
export const demoLearner = { id: "demo", alias: "Sunny", camera_allowed: false };

function demoData(): { assignments: Assignment[]; sessions: SessionRow[] } {
  const stored = localStorage.getItem(cache);
  if (stored) {
    try {
      const existing = JSON.parse(stored) as ReturnType<typeof demoData>;
      if (!existing.assignments.some(({ id }) => id === "signals-demo")) {
        existing.assignments.push({ id: "signals-demo", activity: "signals" });
      }
      return existing;
    } catch { /* Restore fictional defaults. */ }
  }
  return {
    assignments: [{ id: "shapes-demo", activity: "shapes" }, { id: "patterns-demo", activity: "patterns" }, { id: "signals-demo", activity: "signals" }],
    sessions: Array.from({ length: 5 }, (_, index) => ({
      id: "seed-" + index, activity: index % 2 ? "patterns" : "shapes", completed: index !== 2,
      duration_seconds: 65 + index * 24, camera: index % 2 === 0 ? {
        method: "calibrated-landmarks-v1", sampled_ms: 40000, face_ms: 35500, gaze_ms: 32000,
        target_ms: 25000 - index * 2200, fixation_ms: 14700 - index * 1500, fixation_count: 6 - index,
        mean_yaw: 3 + index, mean_pitch: -2 - index, mean_roll: 1 + index * .5, mean_ear: .29 - index * .01,
        blink_count: 5 + index, mean_blink_ms: 143 - index * 4,
      } : undefined, created_at: new Date(Date.now() - index * 86_400_000).toISOString(),
    })),
  };
}

function unwrap<T>(response: { data: T; error: { message: string } | null }): T {
  if (response.error) throw new Error(response.error.message);
  return response.data;
}

export async function dashboard(learnerId: string, demo: boolean): Promise<Dashboard> {
  if (demo) return { ...demoData(), learners: [demoLearner], shares: [] };
  if (!db) throw new Error("The live account service has not been connected.");
  const learners = unwrap(await db.from("hub_learners").select("id, alias, camera_allowed").order("created_at")) as Learner[];
  const selected = learners.find((entry) => entry.id === learnerId) ?? learners[0];
  if (!selected) return { learners, assignments: [], sessions: [], shares: [] };
  const [assignmentsResult, sessionsResult, keysResult, sharesResult] = await Promise.all([
    db.from("hub_assignments").select("id, activity, started_at, completed_at").eq("learner_id", selected.id).is("superseded_at", null).order("created_at", { ascending: false }),
    db.from("hub_sessions").select("id, duration_seconds, completed, created_at, correct_answers, answer_attempts, hub_camera_summaries(*), hub_assignments!inner(activity, learner_id)")
      .eq("hub_assignments.learner_id", selected.id).order("created_at", { ascending: false }).limit(200),
    db.rpc("hub_get_keys", { learner: selected.id }),
    db.from("hub_shares").select("educator_id").eq("learner_id", selected.id),
  ]);
  const sessions = (unwrap(sessionsResult) ?? []).map((row) => ({
    id: row.id, duration_seconds: row.duration_seconds, completed: row.completed, created_at: row.created_at,
    correct_answers: row.correct_answers, answer_attempts: row.answer_attempts,
    activity: (row.hub_assignments as unknown as { activity: Activity }).activity,
    camera: (row.hub_camera_summaries as unknown as CameraSummary | null) ?? undefined,
  })) as SessionRow[];
  return {
    learners, sessions, assignments: (unwrap(assignmentsResult) ?? []).map((row) => ({
      id: row.id, activity: row.activity as Activity, started: Boolean(row.started_at), completed: Boolean(row.completed_at),
    })),
    codes: (unwrap(keysResult) as Codes[] | null)?.[0],
    shares: (unwrap(sharesResult) ?? []).map((entry) => entry.educator_id),
  };
}

export async function assign(user: string, learner: string, activity: Activity, demo: boolean) {
  if (demo) {
    const data = demoData();
    if (data.assignments.some((entry) => entry.activity === activity && !entry.completed)) {
      throw new Error("Finish the current assignment before adding it again.");
    }
    data.assignments.push({ id: crypto.randomUUID(), activity });
    localStorage.setItem(cache, JSON.stringify(data));
    return;
  }
  if (!db) throw new Error("Database unavailable.");
  const response = await db.from("hub_assignments").insert({ learner_id: learner, assigned_by: user, activity });
  if (response.error?.code === "23505") throw new Error("Finish the current assignment before adding it again.");
  unwrap(response);
}

export async function rpc(name: string, args: Record<string, unknown>) {
  if (!db) throw new Error("Database unavailable.");
  return unwrap(await db.rpc(name, args));
}

export async function childWorkspace(code: string, demo: boolean): Promise<{ alias: string; assignments: Assignment[] }> {
  if (demo) return { alias: demoLearner.alias, assignments: demoData().assignments };
  const result = await rpc("hub_child_workspace", { access_code: code });
  if (!result) throw new Error("That code is unavailable. Ask your parent for a current code.");
  return result;
}

export async function startAssignment(code: string, assignment: Assignment, demo: boolean) {
  if (!demo) return rpc("hub_start_assignment", { access_code: code, assignment: assignment.id });
  const data = demoData();
  const current = data.assignments.find((entry) => entry.id === assignment.id);
  if (!current || current.completed) throw new Error("This assignment is no longer open.");
  current.started = true;
  localStorage.setItem(cache, JSON.stringify(data));
}

export async function savePlay(code: string, assignment: Assignment, id: string, seconds: number, finished: boolean, demo: boolean, correct: number, attempts: number, camera?: CameraSummary) {
  if (demo) {
    const data = demoData();
    const saved = data.sessions.find((row) => row.id === id);
    if (saved) return Boolean(saved.camera);
    const current = data.assignments.find((entry) => entry.id === assignment.id);
    if (!current || current.completed) throw new Error("This assignment is no longer open.");
    current.started = true;
    current.completed = finished;
    data.sessions.unshift({ id, activity: assignment.activity, duration_seconds: seconds, completed: finished, created_at: new Date().toISOString(), correct_answers: correct, answer_attempts: attempts, camera });
    localStorage.setItem(cache, JSON.stringify(data));
    return Boolean(camera);
  }
  const play = { access_code: code, assignment: assignment.id, play_id: id, seconds, finished };
  return Boolean(await rpc("hub_save_activity", { ...play, correct, attempts, metrics: camera ?? null }));
}

export async function cameraConsent(code: string, demo: boolean): Promise<boolean> {
  return demo || Boolean(await rpc("hub_camera_consent", { access_code: code }));
}
