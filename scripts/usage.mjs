// Pipe the Convex CLI's JSON report here. Log only aggregate deployment usage.
import { readFileSync } from "node:fs";

const { metrics } = JSON.parse(readFileSync(0, "utf8"));
for (const [metric, label, day, month] of [
  ["databaseIoGb", "Database I/O (GB)", 0.05, 0.6],
  ["dataEgressGb", "Data egress (GB)", 0.05, 0.6],
  ["functionCalls", "Function calls", 50_000, 600_000],
]) {
  const { current_day: today, current_month: monthly } = metrics[metric].usage;
  if (![today, monthly].every(Number.isFinite)) throw new Error("Missing usage totals");
  const message = `${label} today ${+today.toFixed(4)}, this month ${+monthly.toFixed(4)}`;
  if (today >= day || monthly >= month)
    console.warn(`Usage warning: ${message}. Review the Convex dashboard before the next release.`);
  else console.log(message);
}
