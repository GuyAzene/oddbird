import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

const crons = cronJobs();
crons.interval(
  "clean up idle puzzles and migrate older rooms",
  { hours: 1 },
  internal.cleanup.sweep,
);
export default crons;
