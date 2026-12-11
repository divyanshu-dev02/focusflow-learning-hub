export type ReportRow = { created_at: string; completed: boolean; duration_seconds: number };

export function summarize<T extends ReportRow>(rows: T[], days: number, now = new Date()) {
  const date = new Date(now);
  date.setHours(0, 0, 0, 0);
  date.setDate(date.getDate() - days + 1);
  const first = date.getTime();
  const selected = rows.filter((row) => {
    const timestamp = Date.parse(row.created_at);
    return timestamp <= now.getTime() && (!days || timestamp >= first);
  });
  const byDay = new Map<string, number>();
  for (const row of selected) {
    const day = new Date(row.created_at).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
    byDay.set(day, (byDay.get(day) ?? 0) + 1);
  }
  return {
    selected, days: [...byDay.entries()], completed: selected.filter((entry) => entry.completed).length,
    seconds: selected.reduce((total, entry) => total + entry.duration_seconds, 0),
  };
}
