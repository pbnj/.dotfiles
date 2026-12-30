// What each worker on an open job is doing right now, read from its transcript.

import {
  closeSync,
  existsSync,
  globSync,
  openSync,
  readFileSync,
  readSync,
  type Stats,
  statSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { type CheckRun, type Factory, type Job, OPEN } from "./core";
import { type Run, readRun, runAlive } from "./harness";
import { findTranscript, parseJson } from "./usage";

export interface LiveWorker {
  id: string;
  name: string;
  description: string | null;
  state: "running" | "waiting" | "needs_you" | "blocked" | "stopped" | "done";
  note: string | null;
  nested: boolean;
  /** A finished check that asked for changes. */
  problems?: true;
}
type State = Pick<LiveWorker, "state" | "note">;

interface Meta {
  agentType?: string;
  description?: string;
  parentAgentId?: string;
  finished?: boolean;
}
interface Row {
  type?: string;
  message?: {
    stop_reason?: string | null;
    content?: string | { type: string; text?: string }[];
  };
}

const IDLE_MS = 15 * 60_000;
const TAIL = 64 * 1024;
const MAX_TAIL = 4 * 1024 * 1024;

/** Re-read a file only when it changes; this runs twice a second. */
function cached<T>(read: (path: string, stat: Stats) => T) {
  const seen = new Map<string, { key: string; value: T }>();
  return (path: string) => {
    const stat = statSync(path, { throwIfNoEntry: false });
    if (!stat) return null;
    const key = `${stat.mtimeMs}:${stat.size}`;
    let hit = seen.get(path);
    if (hit?.key !== key) {
      hit = { key, value: read(path, stat) };
      seen.set(path, hit);
    }
    return { value: hit.value, mtimeMs: stat.mtimeMs };
  };
}

const readMeta = cached((path) => parseJson<Meta>(readFileSync(path, "utf8")));

/** The last thing said, without reading megabytes of transcript. */
const lastMessage = cached((path, { size }) => {
  const fd = openSync(path, "r");
  try {
    // Grow the tail while one huge row fills it.
    for (let want = TAIL; ; want *= 4) {
      const buffer = Buffer.alloc(Math.min(want, size));
      const read = readSync(fd, buffer, 0, buffer.length, size - buffer.length);
      const lines = buffer.toString("utf8", 0, read).split("\n");
      for (let i = lines.length - 1; i >= 0; i--) {
        const row = parseJson<Row>(lines[i]!);
        if (row?.type === "user" || row?.type === "assistant") return row;
      }
      if (want >= size || want >= MAX_TAIL) return null;
    }
  } finally {
    closeSync(fd);
  }
});

/** Finding a transcript means a search of every project, so remember where. */
const paths = new Map<string, { path: string | null; at: number }>();
function locate(id: string) {
  const hit = paths.get(id);
  if (hit?.path && existsSync(hit.path)) return hit.path;
  // A missing one usually appears soon, but don't search on every tick.
  if (hit && !hit.path && Date.now() - hit.at < 2000) return null;
  const path = findTranscript(id);
  paths.set(id, { path, at: Date.now() });
  return path;
}

/** Only tool results can quote the marker without meaning it, so skip those. */
const interrupted = (row: Row) => {
  const content = row.message?.content;
  const text = Array.isArray(content)
    ? content.map((b) => (b.type === "text" ? b.text : "")).join("\n")
    : (content ?? "");
  return text.includes("[Request interrupted by user");
};

function fileState(path: string, meta: Meta | null): State {
  if (meta?.finished) return { state: "done", note: null };
  const last = lastMessage(path);
  if (!last) return { state: "running", note: null };
  const row = last.value;
  if (row?.type === "user" && interrupted(row))
    return { state: "stopped", note: "Interrupted" };
  if (row?.type === "assistant" && row.message?.stop_reason === "end_turn")
    return { state: "done", note: null };
  const idle = Date.now() - last.mtimeMs;
  if (idle > IDLE_MS) {
    const minutes = Math.floor(idle / 60_000);
    return { state: "stopped", note: `No activity for ${minutes}m` };
  }
  return { state: "running", note: null };
}

/** The ids and metadata of the agents beside this one, by who started them. */
function childrenIn(dir: string) {
  const children = new Map<string, { id: string; meta: Meta }[]>();
  for (const file of globSync("agent-*.meta.json", { cwd: dir }).sort()) {
    const meta = readMeta(join(dir, file))?.value;
    if (!meta?.parentAgentId) continue;
    const id = file.slice("agent-".length, -".meta.json".length);
    const list = children.get(meta.parentAgentId) ?? [];
    children.set(meta.parentAgentId, [...list, { id, meta }]);
  }
  return children;
}

/** What the job's status says about its workers, whatever their files say. */
function overlay(job: Job): State | null {
  if (job.status === "blocked")
    return { state: "blocked", note: job.blocked?.reason ?? null };
  if (job.status === "waiting") return { state: "waiting", note: job.note };
  if (job.status === "awaiting_gate") return { state: "done", note: null };
  return null;
}

/** A worker in another coding agent: its process says all there is to say. */
function runState(run: Run): State {
  if (!run.ended) {
    return runAlive(run)
      ? { state: "running", note: null }
      : { state: "stopped", note: "Its process died" };
  }
  return run.error
    ? { state: "stopped", note: run.error.split("\n")[0]! }
    : { state: "done", note: null };
}

function jobWorkers(job: Job, jobDir: string): LiveWorker[] {
  const worker =
    (job.stage && job.blueprint.stages[job.stage]?.worker) || "unknown";
  const registered = job.agents[job.step ?? ""] ?? [];
  const forced = overlay(job);
  const runs = job.checks[job.step ?? ""];
  if (runs) return checkWorkers(job, jobDir, runs);
  if (!registered.length) {
    // Nobody to watch, so the one entry just mirrors the job.
    const idle: State =
      job.handoff && job.status === "running"
        ? { state: "waiting", note: "Waiting for a session to pick this up" }
        : { state: "running", note: null };
    const state: State =
      job.status === "awaiting_gate"
        ? { state: "needs_you", note: null }
        : (forced ?? idle);
    return [
      {
        id: `${job.step}:${worker}`,
        name: worker,
        description: null,
        ...state,
        nested: false,
      },
    ];
  }

  const seen = new Set(registered);
  return registered.flatMap((id) => {
    const run = readRun(jobDir, job.step ?? "", id);
    if (!run) return subagent(id, worker, forced, seen);
    return [
      {
        id,
        name: worker,
        description: `${run.type}: ${run.model ?? "default model"}`,
        ...(forced ?? runState(run)),
        nested: false,
      },
    ];
  });
}

/** A subagent's entry, followed by those of the subagents it started. */
function subagent(
  id: string,
  name: string,
  forced: State | null,
  seen: Set<string>,
): LiveWorker[] {
  const path = locate(id);
  const dir = path && dirname(path);
  const meta = dir
    ? (readMeta(join(dir, `agent-${id}.meta.json`))?.value ?? null)
    : null;
  const out: LiveWorker[] = [
    {
      id,
      name,
      description: meta?.description ?? null,
      ...(forced ??
        (path ? fileState(path, meta) : { state: "running", note: null })),
      nested: false,
    },
  ];
  if (!dir) return out;
  const children = childrenIn(dir);
  const visit = (parent: string) => {
    for (const child of children.get(parent) ?? []) {
      if (seen.has(child.id)) continue;
      seen.add(child.id);
      out.push({
        id: child.id,
        name: child.meta.agentType ?? "agent",
        description: child.meta.description ?? null,
        ...fileState(join(dir, `agent-${child.id}.jsonl`), child.meta),
        nested: true,
      });
      visit(child.id);
    }
  };
  visit(id);
  return out;
}

/** One entry per check from the start, then whatever its worker started. */
function checkWorkers(job: Job, jobDir: string, runs: CheckRun[]) {
  const seen = new Set(runs.flatMap((r) => (r.agent ? [r.agent] : [])));
  return runs.flatMap((r): LiveWorker[] => {
    const about = {
      id: r.id,
      name: r.id,
      description: `${r.type}: ${r.model ?? "default model"}`,
      nested: false,
    };
    const record = r.agent ? readRun(jobDir, job.step!, r.agent) : null;
    const [own, ...children] =
      r.agent && !record ? subagent(r.agent, r.id, null, seen) : [];
    let state: State;
    if (r.verdict === "blocked") state = { state: "blocked", note: r.note };
    else if (r.verdict === "changes_requested")
      state = { state: "done", note: "Found problems" };
    else if (r.verdict) state = { state: "done", note: null };
    else {
      state =
        overlay(job) ??
        (record
          ? runState(record)
          : own
            ? { state: own.state, note: own.note }
            : { state: "waiting", note: "Not started" });
    }
    const found = r.verdict === "changes_requested";
    return [
      { ...about, ...state, ...(found && { problems: true }) },
      ...children,
    ];
  });
}

export const liveWorkers = (f: Factory, jobs: Job[]) =>
  Object.fromEntries(
    jobs
      .filter((j) => OPEN.includes(j.status))
      .map((j) => [j.id, jobWorkers(j, f.jobDir(j))]),
  );
