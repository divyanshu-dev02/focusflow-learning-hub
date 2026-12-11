import { useCallback, useEffect, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { Activity as Pulse, ArrowDownToLine, BarChart3, BookOpen, Circle, Compass, Flag, Heart, House, KeyRound, LayoutGrid, LogOut, Plus, Shield, Sparkles, Star, Ticket, TrainFront, Triangle } from "lucide-react";
import { activities, assign, cameraConsent, childWorkspace, dashboard, db, rpc, savePlay, startAssignment } from "./data";
import type { Activity, AdultRole, Assignment, Dashboard, Role } from "./data";
import { summarize } from "./report";
import { CameraSession } from "./CameraSession";
import { CameraReport, cameraExport } from "./CameraReport";
import { CameraMeasurements } from "./measurement";
import "./style.css";

type View = "overview" | "activities" | "reports";
type Identity = { id: string; role: Role; name: string; demo: boolean; code?: string };
const portals = [
  { role: "child", title: "Child", subtitle: "Play and learn at your pace", icon: Star },
  { role: "parent", title: "Parent", subtitle: "Manage learning and sharing", icon: Heart },
  { role: "educator", title: "Educator", subtitle: "Assign activities and see progress", icon: BookOpen },
] as const;
const views = [{ key: "overview", title: "Overview", icon: House }, { key: "activities", title: "Activities", icon: LayoutGrid }, { key: "reports", title: "Reports", icon: BarChart3 }] as const;
const empty: Dashboard = { learners: [], assignments: [], sessions: [], shares: [] };
const errorMessage = (error: unknown) => error instanceof Error ? error.message : "Something went wrong. Try again.";

function Brand() { return <div className="brand"><span><Compass size={25}/></span><div>FocusFlow<small>LEARNING HUB</small></div></div>; }
function Notice({ children }: { children: ReactNode }) { return children ? <p className="notice" role="status">{children}</p> : null; }

function Landing({ open, demo, connected }: { open: (role: Role) => void; demo: () => void; connected: boolean }) {
  return <main className="landing">
    <header><Brand/><button className="quiet" onClick={demo}>Explore demo</button></header>
    <section className="welcome">
      <div><div className="pill"><Sparkles size={14}/> Learning at your pace</div><h1>Small steps.<br/><em>Big discoveries.</em></h1>
        <p>A shared space for children to play, families to see progress, and educators to guide what comes next.</p>
        <button className="primary" onClick={demo}>Explore demo</button>
      </div>
      <div className="art" aria-hidden="true"><div className="orbit"/><div className="shape one"><Star fill="currentColor"/></div><div className="shape two"><Circle fill="currentColor"/></div><div className="shape three"><Triangle fill="currentColor"/></div><div className="twinkle">✧</div></div>
    </section>
    <h2>Choose a workspace</h2>
    <div className="portals">{portals.map(({ role, title, subtitle, icon: Icon }) => <button className={'portal '+role} key={role} onClick={() => open(role)}><span><Icon/></span><div><strong>{title}</strong><small>{subtitle}</small></div></button>)}</div>
    <p className="landing-footer"><Shield size={15}/> Optional camera · {connected ? "Private learner workspaces" : "Fictional demo data only"}</p>
  </main>;
}

function SignIn({ role, cancel, ready, demo }: { role: Role; cancel: () => void; ready: (value: Identity) => void; demo: () => void }) {
  const [register, setRegister] = useState(false);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!db) return;
    const values = new FormData(event.currentTarget);
    setBusy(true); setNotice("");
    try {
      if (role === "child") {
        const code = String(values.get("code")).trim();
        const child = await childWorkspace(code, false);
        ready({ id: "child", role, name: child.alias, code, demo: false });
        return;
      }
      const email = String(values.get("email")).trim();
      const password = String(values.get("password"));
      const name = String(values.get("name") ?? "").trim();
      const result = register ? await db.auth.signUp({ email, password, options: {
        emailRedirectTo: window.location.origin, data: { hub_role: role, hub_name: name },
      } }) : await db.auth.signInWithPassword({ email, password });
      if (result.error) throw result.error;
      if (!result.data.session) { setNotice("Check your email to confirm your account, then return here to sign in."); return; }
      const user = result.data.session.user;
      try {
        ready(await resolveIdentity(user.id, role, name || String(user.user_metadata.hub_name ?? "")));
      } catch (error) {
        await db.auth.signOut({ scope: "local" });
        throw error;
      }
    } catch (error) { setNotice(errorMessage(error)); }
    finally { setBusy(false); }
  }
  return <main className="signin"><Brand/><section className="card"><button className="quiet" onClick={cancel}>Back to workspaces</button>
    <h1>{role === "child" ? "Let’s play!" : register ? "Create your account" : role === "parent" ? "Parent sign in" : "Educator sign in"}</h1>
    <p>{role === "child" ? "Ask your parent for your private play code." : "Use your email and password for this workspace."}</p>
    {!db ? <><Notice>Live sign-in is unavailable in this preview.</Notice><button className="primary" onClick={demo}>Explore fictional demo</button></> :
    <form onSubmit={submit}>
      {role === "child" ? <label>Play code<input name="code" required autoComplete="off" spellCheck={false}/></label> : <>
        {register && <label>Display name<input name="name" maxLength={60} required autoComplete="name"/></label>}
        <label>Email<input name="email" type="email" required autoComplete="email"/></label>
        <label>Password<input name="password" type="password" autoComplete={register ? "new-password" : "current-password"} minLength={register ? 8 : undefined} required/></label>
      </>}
      <button className="primary" disabled={busy}>{busy ? "Please wait…" : role === "child" ? "Open activities" : register ? "Create account" : "Sign in"}</button>
    </form>}
    {db && role !== "child" && <button className="quiet" onClick={() => {setRegister(!register);setNotice("");}}>{register ? "Back to sign in" : "Create an account"}</button>}
    <Notice>{notice}</Notice>
  </section></main>;
}

async function resolveIdentity(id: string, role?: AdultRole, name = ""): Promise<Identity> {
  if (!db) throw new Error("Database unavailable.");
  let result = await db.from("hub_profiles").select("role,display_name").eq("id", id).maybeSingle();
  if (result.error) throw result.error;
  if (!result.data && role) {
    await rpc("hub_enroll", { account_role: role, name });
    result = await db.from("hub_profiles").select("role,display_name").eq("id", id).single();
  }
  if (result.error) throw result.error;
  if (!result.data) throw new Error("Choose your account workspace and sign in.");
  if (role && result.data.role !== role) throw new Error("This account belongs to a different workspace.");
  return { id, role: result.data.role as AdultRole, name: result.data.display_name, demo: false };
}

const choiceIcons = { Star, Circle, Triangle, Ticket, Flag, Train: TrainFront };
type Choice = keyof typeof choiceIcons;
type Round = { label: string; answer: Choice };
const roundsFor: Record<Activity, Round[]> = {
  shapes: [{ label: "Find the star", answer: "Star" }, { label: "Find the circle", answer: "Circle" }, { label: "Find the triangle", answer: "Triangle" }],
  patterns: [{ label: "Circle, Star, Circle, …", answer: "Star" }, { label: "Triangle, Circle, Triangle, …", answer: "Circle" }, { label: "Star, Triangle, Star, …", answer: "Triangle" }],
  signals: [
    { label: "First stop. Find the ticket.", answer: "Ticket" },
    { label: "A flag marks the next stop. Find the flag.", answer: "Flag" },
    { label: "Time to ride. Find the train.", answer: "Train" },
  ],
};
function Game({ assignment, user, back }: { assignment: Assignment; user: Identity; back: (notice?: string) => void }) {
  const [round, setRound] = useState(0);
  const [attempts, setAttempts] = useState(0);
  const [feedback, setFeedback] = useState("");
  const [paused, setPaused] = useState(false);
  const [busy, setBusy] = useState(false);
  const [cameraAllowed, setCameraAllowed] = useState(user.demo);
  const [cameraEnabled, setCameraEnabled] = useState(false);
  const [cameraOpened, setCameraOpened] = useState(false);
  const [measurements] = useState(() => new CameraMeasurements());
  const checkConsent = useCallback(() => cameraConsent(user.code ?? "", user.demo), [user.code, user.demo]);
  const stopCamera = useCallback(() => setCameraEnabled(false), []);
  useEffect(() => {
    let live = true;
    void checkConsent().then((allowed) => { if (live) setCameraAllowed(allowed); }).catch(() => {});
    return () => { live = false; };
  }, [checkConsent]);
  const [play] = useState(() => ({ id: crypto.randomUUID(), start: Date.now(), elapsed: 0, end: 0 }));
  const rounds = roundsFor[assignment.activity];
  const complete = round === rounds.length;
  const rail = assignment.activity === "signals";
  const order: Choice[] = rail
    ? (round % 2 ? ["Flag", "Train", "Ticket"] : ["Train", "Ticket", "Flag"])
    : (round % 2 ? ["Triangle", "Star", "Circle"] : ["Circle", "Triangle", "Star"]);
  async function finish() {
    setBusy(true);
    stopCamera();
    const camera = measurements.summary();
    try {
      const seconds = Math.min(7200, Math.round((play.elapsed + (play.end ? 0 : Date.now() - play.start)) / 1000));
      const saved = await savePlay(user.code ?? "", assignment, play.id, seconds, complete, user.demo, round, attempts, camera);
      back(saved ? "Activity and camera summary saved." : cameraOpened ? "Activity saved. No camera summary was shared." : undefined);
    } catch (error) { setFeedback(errorMessage(error)); }
    finally { setBusy(false); }
  }
  return <section className="card game">
    <div className="game-head"><h2>{activities[assignment.activity].name}</h2><span>{Math.min(round, rounds.length)} / {rounds.length}</span></div>
    <progress max={rounds.length} value={round} aria-label="Activity progress"/>
    {rail && <div className="station-track" aria-label="Train journey">
      <div className="station-stops" aria-hidden="true">{Array.from({length: rounds.length + 1}, (_, index) =>
        <span key={index} className={index === round ? "train-stop current-stop" : "train-stop"}>{index === round && <TrainFront size={26}/>}</span>
      )}</div>
      <p>{complete ? "Your train has arrived!" : "Each picture clue moves your train one stop."}</p>
    </div>}
    <h3>{complete ? "You did it!" : paused ? "Take your time" : rounds[round].label}</h3>
    {!complete && !paused && <div className="choices">{order.map((name) => { const Icon = choiceIcons[name]; return <button key={name} onClick={() => {
      setAttempts((count) => Math.min(10000, count + 1));
      if (rounds[round].answer !== name) { setFeedback(rail ? "Try another picture." : "Try another shape."); return; }
      setFeedback(""); setRound(round + 1);
      if (round + 1 === rounds.length) { play.elapsed += Date.now() - play.start; play.end = Date.now(); stopCamera(); }
    }}><Icon size={54}/>{name}</button>; })}</div>}
    <Notice>{feedback}</Notice>
    {cameraAllowed && <section className="game-camera" aria-label="Optional camera">
      <h3>Camera check-in</h3>
      <p>Check the lighting and keep one face in view. Take a break or end the activity any time.</p>
      <p>{user.demo ? "The demo keeps summaries in this browser." : "The camera measures on this device. Saving the activity shares a summary with your parent and linked educators."}</p>
      {!complete && !paused && <button type="button" className="quiet" disabled={busy} onClick={() => {
        setCameraOpened(true); setCameraEnabled(!cameraEnabled);
      }}>{cameraEnabled ? "Turn camera off" : "Turn camera on"}</button>}
      {cameraOpened && <CameraSession enabled={cameraEnabled && !complete && !paused && !busy} allowed={cameraAllowed}
        measurements={measurements} onStop={stopCamera} checkConsent={checkConsent}/>}
    </section>}
    <div className="inline">
      {complete ? <button className="primary" disabled={busy} onClick={finish}>Save activity</button> : <button className="primary" onClick={() => {
        if (paused) { play.end = 0; play.start = Date.now(); } else { play.elapsed += Date.now() - play.start; play.end = Date.now(); stopCamera(); }
        setPaused(!paused);
      }}>{paused ? "Keep playing" : "Take a break"}</button>}
      <button className="quiet" disabled={busy} onClick={complete ? () => back() : finish}>{complete ? "Finish without saving" : "End and save attempt"}</button>
    </div>
  </section>;
}

function Report({ rows, alias }: { rows: Dashboard["sessions"]; alias: string }) {
  const [range, setRange] = useState(7);
  const [activeDay, setActiveDay] = useState("");
  const data = summarize(rows, range);
  const visit = (date: string) => new Date(date).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
  const selected = data.selected.filter((row) => !activeDay || visit(row.created_at) === activeDay);
  function download() {
    const csv = ["Date,Activity,Duration seconds,Outcome,Correct answers,Answer attempts,Camera method,Sampled ms,Face tracked ms,Usable gaze ms,Gaze toward screen ms,Fixation ms,Fixation count,Mean yaw degrees,Mean pitch degrees,Mean roll degrees,Mean eye aspect ratio,Blink count,Mean blink ms,Direction from mean pose",
      ...selected.map((row) => [row.created_at, activities[row.activity].name, row.duration_seconds, row.completed ? "Completed" : "Ended early", row.correct_answers ?? "", row.answer_attempts ?? "", ...cameraExport(row.camera)].join(","))].join("\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a"); link.href = url; link.download = "focusflow-session-report.csv"; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return <section className="report">
    <div className="section-head"><div><h2>Learning report</h2><p>{alias} · {range ? `Last ${range} days` : "All loaded sessions"}</p></div><div className="inline">
      <select aria-label="Date range" value={range} onChange={(e) => {setRange(Number(e.target.value));setActiveDay("");}}><option value={7}>Last 7 days</option><option value={30}>Last 30 days</option><option value={0}>All loaded</option></select>
      <button className="quiet" disabled={!selected.length} onClick={download}><ArrowDownToLine size={16}/> CSV</button><button className="quiet" disabled={!selected.length} onClick={() => window.print()}>Print / PDF</button>
    </div></div>
    <div className="stats"><div className="card"><Pulse/><small>Sessions</small><strong>{data.selected.length}</strong></div><div className="card"><Star/><small>Completed</small><strong>{data.completed}</strong></div><div className="card"><Compass/><small>Learning time</small><strong>{Math.floor(data.seconds / 60)}m {data.seconds % 60}s</strong></div></div>
    <div className="card chart"><h3>Sessions by day</h3>{data.days.length ? data.days.map(([date, count]) => <button key={date} type="button" aria-pressed={date === activeDay} onClick={() => setActiveDay(date === activeDay ? "" : date)}><span>{date}</span><meter min={0} max={Math.max(...data.days.map((entry) => entry[1]))} value={count}/><strong>{count}</strong></button>) : <p>No saved sessions in this period.</p>}</div>
    <div className="card records"><h3>{activeDay || "Session details"}</h3>{selected.length ? <div className="table-wrap"><table><thead><tr><th>Date</th><th>Activity</th><th>Duration</th><th>Outcome</th><th>Correct / attempts</th></tr></thead><tbody>{selected.map((row) => <tr key={row.id}><td>{visit(row.created_at)}</td><td>{activities[row.activity].name}</td><td>{row.duration_seconds}s</td><td>{row.completed ? "Completed" : "Ended early"}</td><td>{row.correct_answers == null ? "—" : `${row.correct_answers} / ${row.answer_attempts}`}</td></tr>)}</tbody></table></div> : <p>Saved plays will appear here.</p>}</div>
    <CameraReport rows={selected}/>
    <p className="muted">Descriptive activity data · Up to 200 recent sessions.</p>
  </section>;
}

function Workspace({ user, exit, switchDemo }: { user: Identity; exit: () => void; switchDemo: (role: Role) => void }) {
  const [view, setView] = useState<View>(user.role === "child" ? "activities" : "overview");
  const [data, setData] = useState<Dashboard>(empty);
  const [childAssignments, setChildAssignments] = useState<Assignment[]>([]);
  const [selected, setSelected] = useState("");
  const [playing, setPlaying] = useState<Assignment>();
  const [notice, setNotice] = useState("");
  const [revision, refresh] = useState(0);
  const [busy, setBusy] = useState(false);
  const learner = data.learners.find((entry) => entry.id === selected) ?? data.learners[0];
  useEffect(() => {
    let live = true;
    const load = user.role === "child" ? childWorkspace(user.code ?? "", user.demo).then((result) => {
      if (live) setChildAssignments(result.assignments);
    }) : dashboard(selected, user.demo).then((result) => { if (live) setData(result); });
    void load.catch((error) => { if (live) { setData(empty); setChildAssignments([]); setNotice(errorMessage(error)); } });
    return () => { live = false; };
  }, [user, selected, revision, view]);
  async function action(work: () => Promise<unknown>, label: string) {
    if (busy) return false;
    setBusy(true);
    try { await work(); setNotice(label); refresh((n) => n + 1); return true; }
    catch (error) { setNotice(errorMessage(error)); return false; }
    finally { setBusy(false); }
  }
  const assignmentList = user.role === "child" ? childAssignments : data.assignments;
  return <div className="layout">
    <aside className="sidebar"><Brand/><nav aria-label="Workspace">{views.filter((entry) => user.role !== "child" || entry.key === "activities").map(({ key, title, icon: Icon }) => <button key={key} aria-current={view === key ? "page" : undefined} onClick={() => {setView(key);setPlaying(undefined);setNotice("");}}><Icon size={19}/>{title}</button>)}</nav>
      <div className="side-bottom"><Shield size={17}/> {user.demo ? "Fictional preview" : "Private workspace"}</div>
    </aside>
    <main className="dashboard">
      <header className="dash-head"><div><span className="role-label">{user.role} workspace</span><strong>{user.name}</strong></div><div className="inline">
      {user.demo && <select aria-label="Demo role" value={user.role} onChange={(event) => switchDemo(event.target.value as Role)}>{portals.map((entry) => <option key={entry.role} value={entry.role}>{entry.title} demo</option>)}</select>}
      <button className="quiet" onClick={exit}><LogOut size={16}/> {user.demo ? "Exit demo" : "Sign out"}</button></div></header>
      {user.demo && <p className="demo-banner">Fictional demo · Activity changes stay in this browser.</p>}
      <Notice>{notice}</Notice>
      {user.role !== "child" && <div className="learner-row"><label>Learner<select value={learner?.id ?? ""} onChange={(event) => {setData({...empty, learners:data.learners});setSelected(event.target.value);}}><option value="" disabled>Select a learner</option>{data.learners.map((entry) => <option key={entry.id} value={entry.id}>{entry.alias}</option>)}</select></label></div>}
      {view === "overview" && <>
        <section className="overview"><div><h1>{user.role === "parent" ? "Your learning space" : "Your educator workspace"}</h1><p>{learner ? `Plan activities and review saved sessions for ${learner.alias}.` : user.role === "parent" ? "Create a learner profile to get started." : "Enter a parent’s sharing code to see a learner."}</p><button className="primary" onClick={() => setView("activities")}>Open activities</button></div><Sparkles aria-hidden="true"/></section>
        {db && !user.demo && <section className="card access"><h2>{user.role === "parent" ? "Learner access" : "Connect a learner"}</h2><form className="inline" onSubmit={async (event) => {
          event.preventDefault(); const form = event.currentTarget; const data = new FormData(form);
          if (await action(() => user.role === "parent" ? rpc("hub_create_learner",{learner_alias:String(data.get("value"))}) : rpc("hub_claim",{share_code:String(data.get("value")).trim()}), user.role === "parent" ? "Learner added." : "Learner linked.")) form.reset();
        }}><label>{user.role === "parent" ? "Learner nickname" : "Parent sharing code"}<input name="value" required maxLength={40} spellCheck={false}/></label><button className="primary" disabled={busy}><Plus size={17}/>{user.role === "parent" ? "Add learner" : "Link learner"}</button></form>
        {user.role === "parent" && learner && <section className="consent-box">
          <h3>Camera measurement</h3><p>Optional. It uses the camera during an activity after your child turns it on. FocusFlow stores measurements only. Previously saved summaries remain in reports when you turn it off.</p>
          <label className="camera-consent"><input type="checkbox" checked={learner.camera_allowed} disabled={busy} onChange={(event) => {
            const allowed = event.target.checked;
            void action(() => rpc("hub_set_camera_consent", { learner: learner.id, allowed }), allowed ? "Camera measurement allowed." : "Camera measurement turned off.");
          }}/> Allow camera measurement for {learner.alias}</label>
        </section>}
        {data.codes && learner && <div className="access-codes"><h3><KeyRound size={17}/> Private access codes</h3>
        <button className="quiet" onClick={async () => {
          try {
            await navigator.clipboard.writeText(`${window.location.origin}/#play=${data.codes?.child_code}`);
            setNotice("Private play link copied. Anyone with this link can open the learner’s activities.");
          } catch { setNotice("Clipboard unavailable. Use the private play code below."); }
        }}>Copy private play link</button>
        <label>Child play code<input readOnly value={data.codes.child_code}/></label><label>Educator sharing code<input readOnly value={data.codes.educator_code}/></label><button className="quiet" disabled={busy} onClick={() => void action(() => rpc("hub_rotate_child_code",{learner:learner.id}),"Child code replaced.")}>Replace child code</button>
        {data.shares.map((educator) => <button className="quiet" key={educator} disabled={busy} onClick={() => void action(() => rpc("hub_revoke",{learner:learner.id,educator}),"Access revoked and sharing code replaced.")}>Revoke educator {educator.slice(0,8)}</button>)}</div>}
        </section>}
      </>}
      {view === "activities" && (playing ? <Game key={playing.id} assignment={playing} user={user} back={(message) => {setPlaying(undefined);setNotice(message ?? "");refresh((n)=>n+1);}}/> : <>
        <div className="section-head"><div><h1>{user.role === "child" ? `Ready to play, ${user.name}?` : "Activities"}</h1><p>{user.role === "child" ? "Pick an activity. You can take a break anytime." : "Choose an activity to assign to your learner."}</p></div></div>
        {user.role !== "child" && <div className="activity-grid">{(Object.keys(activities) as Activity[]).map((key) => {
          const activity = activities[key];
          const open = assignmentList.find((entry) => entry.activity === key && !entry.completed);
          return <div className="card activity-card" key={key}><div className={activity.color}>{activity.symbol}</div>
            <h3>{activity.name}</h3><p>{activity.description}</p>
            <button className="primary" disabled={busy || !learner || Boolean(open)} onClick={() => learner && void action(() => assign(user.id, learner.id, key, user.demo), "Activity assigned.")}>
              {open ? "Already assigned" : "Assign activity"}
            </button>
            {open && <p className="assignment-note">Available to assign again after completion.</p>}
          </div>;
        })}</div>}
        <h2>{user.role === "child" ? "My activities" : "Assigned activities"}</h2>
        <div className="activity-grid">{assignmentList.map((entry) => {
          const activity = activities[entry.activity];
          return <div className="card activity-card" key={entry.id}><div className={activity.color}>{activity.symbol}</div><h3>{activity.name}</h3>
            {entry.completed ? <p>Completed</p> : user.role === "child" ?
              <button className="primary" disabled={busy} onClick={async () => {
                if (await action(() => startAssignment(user.code ?? "", entry, user.demo), "")) setPlaying(entry);
              }}>{entry.started ? "Open activity" : "Play"}</button> : <p>{entry.started ? "In progress" : "Assigned"}</p>}
          </div>;
        })}</div>
        {!assignmentList.length && <p className="muted">No activities assigned yet.</p>}
      </>)}
      {view === "reports" && <Report key={learner?.id ?? "empty"} alias={learner?.alias ?? "No learner selected"} rows={data.sessions}/>}
    </main>
  </div>;
}

function App() {
  const [portal, setPortal] = useState<Role>();
  const [user, setUser] = useState<Identity>();
  const [linkNotice, setLinkNotice] = useState("");
  useEffect(() => {
    if (!db) return;
    let live = true;
    const code = window.location.hash.match(/^#play=([a-f0-9-]{36})$/i)?.[1];
    if (code) {
      window.history.replaceState(null, "", window.location.pathname + window.location.search);
      setLinkNotice("Opening your activities…");
      void childWorkspace(code, false).then((child) => {
        if (live) { setUser({ id: "child", role: "child", name: child.alias, code, demo: false }); setLinkNotice(""); }
      }).catch(() => {
        if (live) { setPortal("child"); setLinkNotice("This private play link is unavailable. Ask the parent for a current link."); }
      });
      return () => { live = false; };
    }
    void db.auth.getSession().then(async ({ data }) => {
      if (!data.session) return;
      try { const identity = await resolveIdentity(data.session.user.id); if (live) setUser(identity); }
      catch { /* Unenrolled accounts choose a workspace to continue. */ }
    });
    const { data } = db.auth.onAuthStateChange((event) => { if (event === "SIGNED_OUT") setUser((active) => active?.demo ? active : undefined); });
    return () => { live = false; data.subscription.unsubscribe(); };
  }, []);
  function demo(role: Role = "parent") { setUser({ id: "demo", role, demo: true, name: role === "child" ? "Sunny" : role === "parent" ? "Morgan" : "Alex" }); }
  async function exit() {
    if (user && !user.demo && user.role !== "child") await db?.auth.signOut({ scope: "local" });
    setUser(undefined); setPortal(undefined);
  }
  if (user) return <Workspace key={user.role + user.demo} user={user} exit={() => void exit()} switchDemo={demo}/>;
  if (portal) return <>{linkNotice && <Notice>{linkNotice}</Notice>}<SignIn key={portal} role={portal} cancel={() => {setPortal(undefined); setLinkNotice("");}} ready={setUser} demo={() => demo(portal)}/></>;
  if (linkNotice) return <main className="signin"><Brand/><Notice>{linkNotice}</Notice></main>;
  return <Landing open={setPortal} demo={() => demo()} connected={Boolean(db)}/>;
}

createRoot(document.getElementById("root")!).render(<App/>);
