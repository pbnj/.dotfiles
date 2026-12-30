#!/usr/bin/env -S bun --no-env-file --config=/dev/null --install=force --prefer-offline
// State engine for the /factory skill.
//
// Agents do the work and report verdicts. This script owns everything that must
// not depend on an agent's judgment: which stage comes next, whether a gate is
// open, how many rework rounds are left, and whether a PR may be merged.
//
// It runs inside repositories that workers can write to, so the flags above stop
// Bun from reading a bunfig.toml or .env there (bunfig.toml can run code).
// --install=force makes Bun fetch the versions pinned in package.json into its
// global cache, even though a parent directory has a node_modules.

import {
  existsSync,
  globSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join, relative } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import {
  ASSETS,
  Factory,
  FactoryError,
  type Job,
  OPEN,
  attempt,
  edges,
  emit,
  ext,
  gitRoot,
  now,
  pickModel,
  run,
  warn,
} from "./lib/core";
import { dashboardDir, writeDashboard } from "./lib/dashboard";
import { diagnose } from "./lib/doctor";
import {
  acknowledge,
  addResult,
  artifactPath,
  block,
  current,
  decide,
  enter,
  fire,
  head,
  log,
  submitResult,
  verdicts,
  view,
  writeBrief,
} from "./lib/engine";
import { inspectPr } from "./lib/github";
import { agentUsage } from "./lib/usage";

const USAGE = `Usage: factory <command>

  init [--name N]                         create .factory/ from the template
  doctor                                  check the definition
  new --title T --request-file F [--id KEY] [--source URL]
  new --automation NAME                   start a job
  status [job] [--all]                    open jobs, or one job in detail
  next <job>                              write the brief for the current step
  submit <job> --step S --verdict V [-m TEXT] [--pr N] [--agent ID]
  approve <job> [choice] [-m TEXT]        decide the open gate
  reject <job> -m TEXT
  retry <job> [-m TEXT]                   restart a blocked job
  cancel <job> [-m TEXT]
  clean                                   remove worktrees of finished jobs
  pr-wait <job> [--timeout S] [--interval S] [--ack]
  merge <job>                             merge the PR if it is approved and green
  visualize [--no-open]                   open the dashboard`;

type Flags = Record<string, string | boolean | undefined>;
interface Args {
  pos: string[];
  text: (name: string) => string | undefined;
  on: (name: string) => boolean;
  need: (name: string) => string;
  /** The job named by the first argument. */
  job: () => string;
}
const origin = (f: Factory) =>
  attempt(["git", "remote", "get-url", "origin"], f.root);

/** Load a job under the lock, change it, save it and print where it stands. */
function change(f: Factory, key: string, fn: (job: Job) => void) {
  const out = f.locked(() => {
    const job = f.job(key);
    fn(job);
    f.save(job);
    return view(f, job);
  });
  emit(out);
}

function init(f: Factory, a: Args) {
  if (existsSync(join(f.dir, "factory.yaml"))) {
    throw new FactoryError(
      `${f.dir}/factory.yaml already exists; edit it instead`,
    );
  }
  const path = origin(f)
    .out.replace(/^\w+:\/\/[^/]+\/|^[^/:]+:/, "")
    .replace(/(\.git)?\/?$/, "")
    .split("/");
  const name = path.length > 1 ? path.pop() : undefined;
  const repo = name || basename(f.root);
  const owner = (name && path.filter(Boolean).join("/")) || "local";
  const remoteHead = attempt(
    ["git", "symbolic-ref", "--short", "refs/remotes/origin/HEAD"],
    f.root,
  );
  const branch =
    remoteHead.out.replace(/^origin\//, "") ||
    run(["git", "branch", "--show-current"], f.root);
  const detected: Record<string, string> = {
    __NAME__: a.text("name") ?? repo,
    __OWNER__: owner,
    __REPO__: repo,
    __BASE__: branch || "main",
  };
  const template = join(ASSETS, "template");
  const created: string[] = [];
  for (const file of globSync("**/*.*", { cwd: template })
    .concat("gitignore")
    .sort()) {
    const target = join(f.dir, file === "gitignore" ? ".gitignore" : file);
    if (existsSync(target)) continue;
    const text = readFileSync(join(template, file), "utf8");
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(
      target,
      text.replace(/__[A-Z]+__/g, (key) => detected[key] ?? key),
    );
    created.push(relative(f.root, target));
  }
  emit({ root: f.root, created, detected });
}

function doctor(f: Factory) {
  const errors = diagnose(f);
  const warnings: string[] = [];
  if (
    Object.values(f.config().blueprint?.stages ?? {}).some((s) => ext(s).action)
  ) {
    if (!attempt(["gh", "auth", "status"]).ok) {
      warnings.push("gh is not logged in; the PR and merge stages will fail");
    }
    if (!origin(f).ok)
      warnings.push("no origin remote; the PR stage will fail");
  }
  if (!attempt(["git", "check-ignore", "-q", join(f.jobs, "x")], f.root).ok) {
    warnings.push(
      ".factory/jobs is not gitignored; job state may contain ticket text",
    );
  }
  emit({ ok: !errors.length, errors, warnings });
  if (errors.length) process.exitCode = 1;
}

function newJob(f: Factory, a: Args) {
  const cfg = f.config();
  const problems = diagnose(f);
  if (problems.length) {
    throw new FactoryError(
      `factory definition is invalid:\n- ${problems.join("\n- ")}`,
    );
  }
  const policy = ext(cfg);
  let start = edges(cfg.blueprint.start)[0]!.stage;
  let title = a.text("title");
  let source = a.text("source") ?? "adhoc";
  let request: string;
  const automation = a.text("automation");
  const requestFile = a.text("request-file");
  if (automation) {
    const { meta, body } = f.automation(automation);
    start = meta.stage ?? start;
    source = `automation:${automation}`;
    title ??= meta.displayName ?? automation;
    request = body;
  } else if (requestFile) {
    request = readFileSync(requestFile, "utf8");
  } else {
    throw new FactoryError("pass --request-file or --automation");
  }
  if (!title) throw new FactoryError("pass --title");
  const ticket = a.text("id");
  const words = (ticket ?? title).toLowerCase().match(/[a-z0-9]+/g) ?? ["job"];
  const slug = (ticket ? words : words.slice(0, 5)).join("-");

  const out = f.locked(() => {
    const jobs = f.allJobs();
    // The ticket's own id, or a rerun of it such as abc-1-r2.
    const same = (id: string) =>
      id === slug ||
      (id.startsWith(`${slug}-r`) && /^\d+$/.test(id.slice(slug.length + 2)));
    const open = ticket
      ? jobs.find((j) => same(j.id) && OPEN.includes(j.status))
      : undefined;
    if (open) {
      throw new FactoryError(
        `${open.id} is already open (${open.status}); use /factory resume ${open.id}`,
      );
    }
    let id = slug;
    for (let n = 2; jobs.some((j) => j.id === id); n++) id = `${slug}-r${n}`;
    const branch = `${policy.branchPrefix ?? "factory/"}${id}`;
    let base = policy.baseBranch ?? "main";
    if (origin(f).ok) {
      run(["git", "fetch", "--quiet", "origin", base], f.root);
      base = `origin/${base}`;
    }
    const worktree = join(f.dir, "worktrees", id);
    run(
      [
        "git",
        "worktree",
        "add",
        "--quiet",
        "--no-track",
        "-b",
        branch,
        worktree,
        base,
      ],
      f.root,
    );
    const job: Job = {
      id,
      title,
      source,
      created: now(),
      status: "running",
      stage: null,
      step: null,
      worktree,
      branch,
      rootBranch: branch,
      branchCount: 1,
      base,
      baseSha: "",
      pr: null,
      pastPrs: [],
      gate: null,
      blocked: null,
      note: null,
      feedback: null,
      visits: {},
      rework: {},
      maxRework: policy.maxRework ?? 3,
      messages: [],
      approvals: [],
      results: [],
      history: [],
      usage: {},
      blueprint: cfg.blueprint,
    };
    job.baseSha = head(job);
    mkdirSync(f.jobDir(job), { recursive: true });
    writeFileSync(join(f.jobDir(job), "request.md"), request);
    log(job, "created", { source });
    enter(job, start);
    f.save(job);
    return view(f, job);
  });
  emit(out);
}

function status(f: Factory, a: Args) {
  f.config();
  if (a.pos[0]) {
    const job = f.job(a.pos[0]);
    emit({ ...view(f, job), rework: job.rework, history: job.history });
    return;
  }
  const jobs = f
    .allJobs()
    .filter((j) => a.on("all") || OPEN.includes(j.status));
  emit(
    jobs.map(({ id, status, stage, title, updated, pr }) => ({
      id,
      status,
      stage,
      title,
      updated,
      pr: pr?.url ?? null,
    })),
  );
}

function next(f: Factory, a: Args) {
  const out = f.locked(() => {
    const job = f.job(a.job());
    if (job.status === "waiting") {
      job.status = "running";
      log(job, "resumed", { step: job.step });
      f.save(job);
    }
    if (job.status !== "running") return view(f, job);
    const brief = writeBrief(f, job);
    const { meta } = f.worker(current(job).stage.worker);
    const model =
      pickModel(meta) ?? pickModel(f.config().workerDefaults) ?? "inherit";
    return { ...view(f, job), brief, model };
  });
  emit(out);
}

function submit(f: Factory, a: Args) {
  const step = a.need("step");
  const verdict = a.need("verdict");
  const message = a.text("message");
  change(f, a.job(), (job) => {
    if (job.status !== "running" && job.status !== "waiting") {
      throw new FactoryError(`${job.id} is ${job.status}, not running`);
    }
    if (step !== job.step) {
      throw new FactoryError(
        `stale result for ${step}; ${job.id} is at ${job.step}`,
      );
    }
    const at = current(job);
    const allowed = verdicts(at.stage);
    if (!allowed.includes(verdict)) {
      throw new FactoryError(
        `'${verdict}' is not one of ${allowed.join(", ")}`,
      );
    }
    const agent = a.text("agent");
    if (agent) {
      const usage = agentUsage(agent);
      if (usage) job.usage[step] = usage;
      else warn(`no transcript found for agent ${agent}; cost not recorded`);
    }
    if (verdict === "waiting") {
      job.status = "waiting";
      job.note = message ?? null;
      log(job, "waiting", { step, note: job.note });
    } else if (verdict === "blocked") {
      if (!message)
        throw new FactoryError("blocked needs --message saying what is needed");
      block(job, message, at.name, job.feedback);
    } else {
      submitResult(f, job, verdict, a.text("pr"));
    }
  });
}

function retry(f: Factory, a: Args) {
  change(f, a.job(), (job) => {
    if (!["blocked", "running", "waiting"].includes(job.status)) {
      throw new FactoryError(`${job.id} is ${job.status}; nothing to retry`);
    }
    const message = a.text("message");
    const { resumeAt, feedback } = job.blocked ?? {
      resumeAt: current(job).name,
      feedback: job.feedback,
    };
    if (message) job.messages.push({ step: job.step, text: message });
    job.rework = {};
    log(job, "retry", { message: message ?? null });
    enter(job, resumeAt, feedback);
  });
}

function cancel(f: Factory, a: Args) {
  change(f, a.job(), (job) => {
    if (!OPEN.includes(job.status))
      throw new FactoryError(`${job.id} is already ${job.status}`);
    job.status = "cancelled";
    log(job, "cancelled", { message: a.text("message") ?? null });
  });
}

/** Remove worktrees of finished jobs. Keeps branches and job records. */
function clean(f: Factory) {
  const removed: string[] = [];
  const kept: { id: string; why: string }[] = [];
  f.locked(() => {
    for (const job of f.allJobs()) {
      if (OPEN.includes(job.status) || !existsSync(job.worktree)) continue;
      // Without --force, git refuses if there is uncommitted work.
      const p = attempt(["git", "worktree", "remove", job.worktree], f.root);
      if (p.ok) removed.push(job.id);
      else kept.push({ id: job.id, why: p.err });
    }
  });
  emit({ removed, kept });
}

/** Block until the PR needs something, is ready, or the timeout passes. */
async function prWait(f: Factory, a: Args) {
  const key = a.job();
  const seconds = (name: string, fallback: number) => {
    const n = Number(a.text(name) ?? fallback);
    if (!Number.isFinite(n) || n < 0)
      throw new FactoryError(`--${name} must be a number of seconds`);
    return n * 1000;
  };
  const deadline = Date.now() + seconds("timeout", 0);
  const interval = Math.max(1000, seconds("interval", 60));
  if (a.on("ack")) {
    f.locked(() => {
      const job = f.job(key);
      if (acknowledge(job)) f.save(job);
    });
  }
  let pr = inspectPr(f, f.job(key));
  while (pr.state === "waiting" && Date.now() < deadline) {
    await Bun.sleep(Math.min(interval, Math.max(1000, deadline - Date.now())));
    pr = inspectPr(f, f.job(key));
  }
  const last = pr.feedback?.at(-1);
  if (last) {
    f.locked(() => {
      const job = f.job(key);
      if (job.pr) job.pr.pending = last.at;
      f.save(job);
    });
  }
  emit(pr);
}

function merge(f: Factory, a: Args) {
  const out = f.locked(() => {
    const job = f.job(a.job());
    const open = job.status === "running" || job.status === "waiting";
    if (!open || ext(current(job).stage).action !== "merge" || !job.pr) {
      throw new FactoryError(`${job.id} is not at a merge stage`);
    }
    let pr = inspectPr(f, job);
    if (pr.state === "ready") {
      if (!pr.approved) {
        throw new FactoryError(
          `merge_approval was not given for commit ${pr.head.slice(0, 10)}`,
        );
      }
      const method = ext(f.config()).merge?.method ?? "squash";
      const number = String(job.pr.number);
      // GitHub refuses if anyone pushed after the check above.
      run(
        [
          "gh",
          "pr",
          "merge",
          number,
          `--${method}`,
          "--match-head-commit",
          pr.head,
        ],
        job.worktree,
      );
      pr = inspectPr(f, job);
    }
    if (pr.state !== "merged") return { merged: false, ...pr };
    job.pr.mergeSha = pr.mergeSha;
    const path = artifactPath(f, job);
    writeFileSync(path, `Merged ${pr.url} as ${pr.mergeSha}.\n`);
    addResult(job, "merged", pr.head, path);
    log(job, "merged", { mergeSha: pr.mergeSha, head: pr.head });
    fire(job, "merged", null);
    f.save(job);
    return { merged: true, ...view(f, job) };
  });
  emit(out);
}

function visualize(f: Factory, a: Args) {
  const path = f.locked(() => writeDashboard(f));
  const opener = process.platform === "darwin" ? "open" : "xdg-open";
  const opened =
    !a.on("no-open") && attempt([opener, pathToFileURL(path).href]).ok;
  emit({ dashboard: path, opened });
}

const gateDecision = (
  f: Factory,
  a: Args,
  choice: string | undefined,
  message?: string,
) => change(f, a.job(), (job) => decide(f, job, choice, message ?? null));

const text = { type: "string" } as const;
const flag = { type: "boolean" } as const;
const message = { type: "string", short: "m" } as const;

interface Command {
  run: (f: Factory, a: Args) => void | Promise<void>;
  options?: Record<string, { type: "string" | "boolean"; short?: string }>;
  /** Most positional arguments it takes. */
  max?: number;
}
const COMMANDS: Record<string, Command> = {
  init: { run: init, options: { name: text } },
  doctor: { run: doctor },
  new: {
    run: newJob,
    options: {
      title: text,
      id: text,
      source: text,
      "request-file": text,
      automation: text,
    },
  },
  status: { run: status, options: { all: flag }, max: 1 },
  next: { run: next, max: 1 },
  submit: {
    run: submit,
    options: { step: text, verdict: text, message, pr: text, agent: text },
    max: 1,
  },
  approve: {
    run: (f, a) => gateDecision(f, a, a.pos[1], a.text("message")),
    options: { message },
    max: 2,
  },
  reject: {
    run: (f, a) => gateDecision(f, a, "reject", a.need("message")),
    options: { message },
    max: 1,
  },
  retry: { run: retry, options: { message }, max: 1 },
  cancel: { run: cancel, options: { message }, max: 1 },
  clean: { run: clean },
  "pr-wait": {
    run: prWait,
    options: { timeout: text, interval: text, ack: flag },
    max: 1,
  },
  merge: { run: merge, max: 1 },
  visualize: { run: visualize, options: { "no-open": flag } },
};

/** Join `-m "- a list"` into one argument; parseArgs calls a leading dash ambiguous. */
function joinValues(options: NonNullable<Command["options"]>, argv: string[]) {
  const flags = new Map<string, string>();
  for (const [name, { type, short }] of Object.entries(options)) {
    if (type !== "string") continue;
    flags.set(`--${name}`, name);
    if (short) flags.set(`-${short}`, name);
  }
  const out: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const name = flags.get(argv[i]!);
    const value = argv[i + 1];
    if (name && value !== undefined && !flags.has(value)) {
      out.push(`--${name}=${value}`);
      i++;
    } else out.push(argv[i]!);
  }
  return out;
}

function readArgs(command: Command, argv: string[]): Args {
  const options = command.options ?? {};
  let parsed;
  try {
    parsed = parseArgs({
      args: joinValues(options, argv),
      options,
      allowPositionals: true,
    });
  } catch (e) {
    throw new FactoryError((e as Error).message);
  }
  const values = parsed.values as Flags;
  const pos = parsed.positionals;
  const extra = pos.slice(command.max ?? 0);
  if (extra.length)
    throw new FactoryError(`unexpected argument: ${extra.join(" ")}`);
  const get = (name: string) => {
    const v = values[name];
    return typeof v === "string" && v ? v : undefined;
  };
  return {
    pos,
    text: get,
    on: (name) => values[name] === true,
    need: (name) => {
      const v = get(name);
      if (!v) throw new FactoryError(`--${name} is required`);
      return v;
    },
    job: () => {
      if (!pos[0]) throw new FactoryError("name a job");
      return pos[0];
    },
  };
}

async function main() {
  const [name, ...argv] = process.argv.slice(2);
  if (
    !name ||
    ["help", "--help", "-h"].includes(name) ||
    argv.includes("--help")
  ) {
    console.log(USAGE);
    return;
  }
  const command = Object.hasOwn(COMMANDS, name) ? COMMANDS[name] : undefined;
  if (!command) throw new FactoryError(`unknown command '${name}'\n\n${USAGE}`);
  const args = readArgs(command, argv);
  const f = new Factory(gitRoot());
  f.onSave = () => {
    if (!existsSync(dashboardDir(f))) return;
    try {
      writeDashboard(f);
    } catch (e) {
      warn(`dashboard not updated: ${(e as Error).message}`); // never worth losing job state
    }
  };
  await command.run(f, args);
}

try {
  await main();
} catch (e) {
  // File errors such as a missing --request-file have a code. Anything else is a bug.
  if (!(e instanceof FactoryError || (e instanceof Error && "code" in e)))
    throw e;
  console.error(`error: ${e.message}`);
  process.exitCode = 1;
}
