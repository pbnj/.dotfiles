// `factory wait`, and how the dashboard knows that a session is listening.

import { globSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Factory, FactoryError, type Job } from "./core";

const POLL_MS = 1000;

/** One file per waiter, named by its pid, in the job directory. */
export const PRESENCE = "waiting.*.pid";

export function pidAlive(pid: number) {
  try {
    return pid > 0 && process.kill(pid, 0);
  } catch {
    return false;
  }
}

/** A killed waiter leaves its file behind, so ask about the process. */
export function alive(presence: string) {
  try {
    return pidAlive(Number(readFileSync(presence, "utf8")));
  } catch {
    return false;
  }
}

export const listening = (jobDir: string) =>
  globSync(PRESENCE, { cwd: jobDir }).some((p) => alive(join(jobDir, p)));

/** Block until the job no longer needs the user. Never takes the lock. */
export async function waitForDecision(
  f: Factory,
  key: string,
  timeoutMs: number,
): Promise<{ job: Job; timedOut: boolean }> {
  let job = f.job(key);
  const { id } = job;
  const file = join(f.jobDir(job), `waiting.${process.pid}.pid`);
  const leave = () => rmSync(file, { force: true });
  const signals = { SIGINT: 130, SIGTERM: 143, SIGHUP: 129 } as const;
  for (const [signal, code] of Object.entries(signals)) {
    process.on(signal, () => {
      leave();
      process.exit(code);
    });
  }
  writeFileSync(file, `${process.pid}\n`);
  try {
    const deadline = Date.now() + timeoutMs;
    while (job.status === "awaiting_gate" || job.status === "blocked") {
      const left = deadline - Date.now();
      if (left <= 0) return { job, timedOut: true };
      await Bun.sleep(Math.min(POLL_MS, left));
      const found = f.allJobs().find((j) => j.id === id);
      if (!found) throw new FactoryError(`job '${id}' is gone`);
      job = found;
    }
    return { job, timedOut: false };
  } finally {
    leave();
  }
}
