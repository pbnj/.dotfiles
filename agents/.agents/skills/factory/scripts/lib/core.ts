// Shared types, file access and the factory definition.

import { Database } from "bun:sqlite";
import { createHash } from "node:crypto";
import {
  existsSync,
  globSync,
  mkdirSync,
  readFileSync,
  renameSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { parse } from "yaml";
import type { Usage } from "./usage";

export const SKILL = resolve(import.meta.dir, "../..");
export const ASSETS = join(SKILL, "assets");

/** An expected problem: shown as a message, without a stack trace. */
export class FactoryError extends Error {}

export type Status =
  | "running"
  | "waiting"
  | "awaiting_gate"
  | "blocked"
  | "done"
  | "cancelled";
export const OPEN: Status[] = [
  "running",
  "waiting",
  "awaiting_gate",
  "blocked",
];
/** How far a job ships, each level including the ones before it. */
export const SHIP_LEVELS = ["pr", "green", "merge", "deploy"] as const;
export type ShipLevel = (typeof SHIP_LEVELS)[number];

// ------------------------------------------------------------ definition types

export interface Edge {
  stage: string;
  when?: string;
  events: string[];
  rework?: boolean;
  freshBranch?: boolean;
}
type To =
  | string
  | {
      stage: string;
      when: string;
      "x-factory"?: Omit<Edge, "stage" | "when">;
    }[];

export interface Gate {
  prompt: string;
  outputs: string;
  "x-factory"?: { opensOn?: string[]; choices?: string[] };
}
export interface StageRules {
  commits?: boolean;
  readOnly?: boolean;
  requires?: string[];
  action?: "ship";
  checks?: Record<string, CheckDef>;
}
export interface CheckDef {
  prompt: { file: string };
  /** Whose persona and harness it uses; by default the stage's worker. */
  worker?: string;
  /** One run per entry, each on its own. */
  by?: NonNullable<ModelConfig["harness"]>[];
}
export interface Stage {
  worker: string;
  prompt: string | { file: string };
  outputs?: string;
  gates?: Record<string, Gate>;
  to: To;
  "x-factory"?: StageRules;
}
export interface Blueprint {
  worker: string;
  start: { to: To };
  stages: Record<string, Stage>;
}
export interface Policy {
  baseBranch?: string;
  branchPrefix?: string;
  maxRework?: number;
  commands?: Record<string, string>;
  ship?: { until?: ShipLevel };
  merge?: {
    method?: string;
    approval?: string;
    ignoreChecks?: string[];
    allowNoChecks?: boolean;
  };
  /** Commands for coding agents other than the built-in ones. */
  harnesses?: Record<string, { command?: string[] }>;
}
export interface ModelConfig {
  model?: string | null;
  harness?: {
    type?: string | null;
    model?: string | null;
    reasoningLevel?: string | null;
  };
}
export interface Config {
  name: string;
  description?: string;
  workerDefaults?: ModelConfig;
  blueprint: Blueprint;
  "x-factory"?: Policy;
}
export interface WorkerMeta extends ModelConfig {
  description?: string;
  workerRole?: string;
}
export interface AutomationMeta {
  displayName?: string;
  stage?: string;
  worker?: string;
  triggers?: { provider: string; event: string; schedule?: { cron: string } }[];
}

// ------------------------------------------------------------------- job types

export interface PullRequest {
  number: number;
  url: string;
  seen: string;
  pending: string;
  mergeSha?: string;
}
export interface Feedback {
  from: string;
  event: string;
  artifact: string | null;
}
export interface Result {
  stage: string;
  step: string;
  verdict: string;
  head: string;
  passed: boolean;
  artifact: string;
  sha256: string;
}
export interface HistoryEntry {
  at: string;
  event: string;
  step?: string;
  gate?: string;
  choice?: string;
  message?: string | null;
  [key: string]: unknown;
}
/** One check of one visit to a stage, fixed when the visit starts. */
export interface CheckRun {
  id: string;
  check: string;
  worker: string;
  type: string;
  model: string | null;
  reasoning: string | null;
  agent: string | null;
  verdict: string | null;
  /** What a blocked run needs. */
  note: string | null;
  artifact: string;
  sha256: string | null;
  usage: Usage | null;
}
export interface Job {
  id: string;
  title: string;
  source: string;
  created: string;
  updated?: string;
  status: Status;
  /** Where the job is. Both are null once it is done. */
  stage: string | null;
  step: string | null;
  startHead?: string;
  worktree: string;
  branch: string;
  rootBranch: string;
  branchCount: number;
  base: string;
  baseSha: string;
  /** Fixed when the job starts, so a later config edit doesn't move it. */
  ship: ShipLevel;
  pr: PullRequest | null;
  pastPrs: PullRequest[];
  gate: {
    name: string;
    choices: string[];
    artifact: string;
    sha256: string;
    head: string;
  } | null;
  blocked: {
    reason: string;
    resumeAt: string;
    feedback: Feedback | null;
  } | null;
  note: string | null;
  /** A decision made on the dashboard that no session has picked up yet. */
  handoff: { at: string; listening: boolean } | null;
  feedback: Feedback | null;
  visits: Record<string, number>;
  rework: Record<string, number>;
  maxRework: number;
  messages: { step: string | null; text: string }[];
  approvals: {
    at: string;
    gate: string;
    choice: string;
    sha256: string;
    head: string;
    message: string | null;
  }[];
  results: Result[];
  history: HistoryEntry[];
  usage: Record<string, Usage>;
  /** Ids of the subagents working on each step, for the dashboard. */
  agents: Record<string, string[]>;
  checks: Record<string, CheckRun[]>;
  /** The workflow as it was when the job started. */
  blueprint: Blueprint;
}

// ------------------------------------------------------------------- utilities

export const now = () => new Date().toISOString().replace(/\.\d+Z$/, "Z");
export const emit = (data: unknown) =>
  console.log(JSON.stringify(data, null, 2));
export const warn = (text: string) => console.error(`warning: ${text}`);
export const isFile = (path: string) =>
  existsSync(path) && statSync(path).isFile();
export const digest = (path: string) =>
  createHash("sha256").update(readFileSync(path)).digest("hex");

/** Run a command and report how it went. */
export function attempt(cmd: string[], cwd?: string) {
  try {
    const p = Bun.spawnSync(cmd, { cwd, stdin: "ignore" });
    return {
      ok: p.exitCode === 0,
      out: p.stdout.toString().trim(),
      err: p.stderr.toString().trim(),
    };
  } catch (e) {
    return { ok: false, out: "", err: (e as Error).message }; // not installed, or no such cwd
  }
}

/** Run a command that has to succeed and return its output. */
export function run(cmd: string[], cwd?: string) {
  const p = attempt(cmd, cwd);
  if (!p.ok)
    throw new FactoryError(`\`${cmd.join(" ")}\` failed: ${p.err || p.out}`);
  return p.out;
}

export function writeAtomic(path: string, text: string) {
  writeFileSync(`${path}.tmp`, text);
  renameSync(`${path}.tmp`, path);
}

/** Main checkout root, so linked worktrees all share one .factory/. */
export function gitRoot() {
  const p = attempt([
    "git",
    "rev-parse",
    "--path-format=absolute",
    "--git-common-dir",
  ]);
  if (!p.ok) throw new FactoryError("not inside a git repository");
  return basename(p.out) === ".git"
    ? dirname(p.out)
    : run(["git", "rev-parse", "--show-toplevel"]);
}

/** The `yaml` package rejects duplicate keys, as OFS requires. Bun.YAML doesn't. */
function loadYaml<T>(text: string, where: string): T {
  let data: unknown;
  try {
    data = parse(text, { merge: true }) ?? {};
  } catch (e) {
    const [summary] = (e as Error).message.split("\n"); // the rest quotes the file
    throw new FactoryError(`${where}: ${summary!.replace(/:$/, "")}`);
  }
  if (typeof data !== "object" || Array.isArray(data)) {
    throw new FactoryError(`${where}: expected a mapping`);
  }
  return data as T;
}

function loadMarkdown<T>(path: string): { meta: T; body: string } {
  const text = readFileSync(path, "utf8").replaceAll("\r\n", "\n");
  const m = /^---\n([\s\S]*?)^---[ \t]*$\n?/m.exec(text);
  if (!m || m.index !== 0) {
    throw new FactoryError(`${path}: needs YAML frontmatter between --- lines`);
  }
  return {
    meta: loadYaml<T>(m[1]!, path),
    body: text.slice(m[0].length).trim(),
  };
}

/** Our additions to an Open Factory Spec object. */
export const ext = <T>(obj: { "x-factory"?: T }): T =>
  obj["x-factory"] ?? ({} as T);

export const edges = (node: { to: To }): Edge[] =>
  typeof node.to === "string"
    ? [{ stage: node.to, events: ["done"] }]
    : node.to.map(({ stage, when, "x-factory": x }) => ({
        stage,
        when,
        ...x,
        events: x?.events ?? [],
      }));

export const gates = (stage: Stage) => Object.entries(stage.gates ?? {});
export const gateChoices = (gate: Gate) =>
  ext(gate).choices ?? ["approve", "reject"];
/** An empty model means "same as the session", so it falls through. */
export const pickModel = (cfg?: ModelConfig | null) =>
  cfg?.model || cfg?.harness?.model || null;

// --------------------------------------------------------------------- factory

export class Factory {
  readonly dir: string;
  readonly jobs: string;
  constructor(readonly root: string) {
    this.dir = join(root, ".factory");
    this.jobs = join(this.dir, "jobs");
  }

  config() {
    const path = join(this.dir, "factory.yaml");
    if (!isFile(path))
      throw new FactoryError(
        `no factory in ${this.root}; run /factory init first`,
      );
    return loadYaml<Config>(readFileSync(path, "utf8"), path);
  }

  names(kind: "workers" | "automations") {
    const file = kind === "workers" ? "worker.md" : "automation.md";
    return globSync(`*/${file}`, { cwd: join(this.dir, kind) })
      .map((p) => dirname(p))
      .sort();
  }

  worker(name: string) {
    return loadMarkdown<WorkerMeta>(
      join(this.dir, "workers", name, "worker.md"),
    );
  }

  automation(name: string) {
    const path = join(this.dir, "automations", name, "automation.md");
    if (!isFile(path)) throw new FactoryError(`no automation named '${name}'`);
    return loadMarkdown<AutomationMeta>(path);
  }

  prompt(stage: { prompt: Stage["prompt"] }) {
    return typeof stage.prompt === "string"
      ? stage.prompt
      : readFileSync(join(this.dir, stage.prompt.file), "utf8").trim();
  }

  /** One writer at a time. SQLite drops the lock if this process dies. */
  locked<T>(fn: () => T): T {
    mkdirSync(this.jobs, { recursive: true });
    const db = new Database(join(this.dir, ".lock"));
    try {
      db.exec("PRAGMA busy_timeout = 60000");
      try {
        db.exec("BEGIN IMMEDIATE");
      } catch (e) {
        throw new FactoryError(
          `another factory command is still running (${(e as Error).message})`,
        );
      }
      return fn();
    } finally {
      db.close();
    }
  }

  jobDir(job: Job) {
    return join(this.jobs, job.id);
  }

  allJobs() {
    return globSync("*/job.json", { cwd: this.jobs })
      .map((p) => {
        const job = JSON.parse(readFileSync(join(this.jobs, p), "utf8")) as Job;
        job.usage ??= {}; // jobs made by the Python version may not have it
        job.agents ??= {};
        job.handoff ??= null;
        return job;
      })
      .sort(
        (a, b) =>
          a.created.localeCompare(b.created) || a.id.localeCompare(b.id),
      );
  }

  /** Find a job by id or by an unambiguous start of one. */
  job(key: string) {
    const jobs = this.allJobs();
    const id = key.toLowerCase();
    const exact = jobs.filter((j) => j.id === id);
    const hits = exact.length ? exact : jobs.filter((j) => j.id.startsWith(id));
    if (hits.length !== 1) {
      const names =
        (hits.length ? hits : jobs).map((j) => j.id).join(", ") || "none";
      throw new FactoryError(
        `job '${key}' ${hits.length ? "is ambiguous" : "not found"}; candidates: ${names}`,
      );
    }
    return hits[0]!;
  }

  save(job: Job) {
    job.updated = now();
    writeAtomic(
      join(this.jobDir(job), "job.json"),
      `${JSON.stringify(job, null, 2)}\n`,
    );
  }
}
