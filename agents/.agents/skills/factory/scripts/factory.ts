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
import { parseArgs } from "node:util";
import {
  ASSETS,
  type CheckRun,
  Factory,
  FactoryError,
  type Job,
  OPEN,
  SHIP_LEVELS,
  type ShipLevel,
  attempt,
  edges,
  emit,
  ext,
  gitRoot,
  now,
  run,
  warn,
} from "./lib/core";
import { diagnose, harnessWarnings } from "./lib/doctor";
import {
  BUILTIN_VERDICTS,
  acknowledge,
  block,
  checkRun,
  current,
  decide,
  enter,
  head,
  log,
  reaches,
  recordPr,
  submitCheck,
  submitResult,
  verdicts,
  view,
  writeBrief,
} from "./lib/engine";
import { hasChecks } from "./lib/checks";
import { inspectPr } from "./lib/github";
import {
  SUBAGENT,
  command,
  execute,
  killGroup,
  newAgentId,
  newRun,
  readRun,
  resolveHarness,
  runAlive,
  saveRun,
  stepRuns,
} from "./lib/harness";
import { serve, startDashboard, stopDashboard } from "./lib/server";
import { agentUsage, isAgentId } from "./lib/usage";
import { listening, pidAlive, waitForDecision } from "./lib/wait";

const USAGE = `Usage: factory <command>

  init [--name N]                         create .factory/ from the template
  doctor                                  check the definition
  new --title T --request-file F [--id KEY] [--source URL]
  new --automation NAME                   start a job
      [--ship pr|green|merge|deploy]      how far this job ships
  status [job] [--all]                    open jobs, or one job in detail
  next <job>                              write the brief for the current step
  work <job> --step S [--check ID] [-m TEXT] [--timeout S]
                                          run a worker that uses another agent
  submit <job> --step S [--check ID] --verdict V [-m TEXT] [--agent ID]
  attach <job> --step S [--check ID] --agent ID
                                          note a subagent working on the step
  approve <job> [choice] [-m TEXT]        decide the open gate
  reject <job> -m TEXT
  retry <job> [-m TEXT]                   restart a blocked job
  wait <job> [--timeout S]                block until the job no longer needs you
  cancel <job> [-m TEXT]
  clean                                   remove worktrees of finished jobs
  pr <job> --pr <number or URL>           record the job's pull request
  pr-wait <job> [--timeout S] [--interval S] [--ack]
  merge <job>                             merge the PR if it is approved and green
  dashboard [--no-open] [--stop]          serve the live board and open it`;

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

/** A decision from the page needs a session to carry it on. */
function handOff(f: Factory, job: Job) {
  job.handoff = { at: now(), listening: listening(f.jobDir(job)) };
}

/** A decision from the page only counts for what was on screen. */
function checkShown(job: Job, step?: string, seen?: string) {
  if (step && step !== job.step) {
    throw new FactoryError(
      `${job.id} has moved on from ${step} to ${job.step ?? job.status}`,
    );
  }
  if (seen && job.gate && seen !== job.gate.sha256) {
    throw new FactoryError(
      "the result changed since it was shown; read it again",
    );
  }
}

const seconds = (a: Args, name: string, fallback: number) => {
  const n = Number(a.text(name) ?? fallback);
  if (!Number.isFinite(n) || n < 0)
    throw new FactoryError(`--${name} must be a number of seconds`);
  return n * 1000;
};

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
      warnings.push("gh is not logged in; the ship stage will fail");
    }
    if (!origin(f).ok)
      warnings.push("no origin remote; the ship stage will fail");
  }
  if (!errors.length) warnings.push(...harnessWarnings(f));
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
  const asked = a.text("ship") as ShipLevel | undefined;
  if (asked && !SHIP_LEVELS.includes(asked)) {
    throw new FactoryError(`--ship must be one of ${SHIP_LEVELS.join(", ")}`);
  }
  const ship = asked ?? ext(cfg).ship?.until ?? "deploy";
  const problems = diagnose(f, ship);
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
      ship,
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
      handoff: null,
      usage: {},
      agents: {},
      checks: {},
      blueprint: cfg.blueprint,
    };
    job.baseSha = head(job);
    mkdirSync(f.jobDir(job), { recursive: true });
    writeFileSync(join(f.jobDir(job), "request.md"), request);
    log(job, "created", { source });
    enter(f, job, start);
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
    const { status, handoff } = job;
    job.handoff = null; // this session has picked it up
    if (status === "waiting") {
      job.status = "running";
      log(job, "resumed", { step: job.step });
    }
    if (status === "waiting" || handoff) f.save(job);
    if (job.status !== "running") return view(f, job);
    if (hasChecks(current(job).stage)) return nextChecks(f, job);
    const brief = writeBrief(f, job);
    const { meta } = f.worker(current(job).stage.worker);
    const { type, model } = resolveHarness(f.config(), meta);
    return {
      ...view(f, job),
      brief,
      model: model ?? "inherit",
      harness: type,
      // Another coding agent can't be a subagent: `work` runs it.
      ...(type !== SUBAGENT && {
        inline: false,
        work: `factory work ${job.id} --step ${job.step}`,
      }),
    };
  });
  emit(out);
}

/** A brief per check; the foreman starts every unfinished one at once. */
function nextChecks(f: Factory, job: Job) {
  const step = job.step!;
  const alive = new Set(
    stepRuns(f.jobDir(job), step)
      .filter(runAlive)
      .map((r) => r.check),
  );
  const checks = job.checks[step]!.map((r) => {
    const open = !r.verdict;
    return {
      id: r.id,
      check: r.check,
      brief: writeBrief(f, job, r),
      artifact: r.artifact,
      harness: r.type,
      model: r.model ?? "inherit",
      done: !open,
      ...(r.verdict && { verdict: r.verdict }),
      ...(open &&
        r.type !== SUBAGENT && {
          work: `factory work ${job.id} --step ${step} --check ${r.id}`,
        }),
      ...(open && alive.has(r.id) && { running: true }),
    };
  });
  return { ...view(f, job), checks };
}

/** Run the current step's worker in its own coding agent, and wait for it. */
async function work(f: Factory, a: Args) {
  const step = a.need("step");
  const message = a.text("message");
  const check = a.text("check");
  const timeout = seconds(a, "timeout", 3600);
  const { job, argv, record } = f.locked(() => {
    const job = f.job(a.job());
    checkStep(job, step);
    const cfg = f.config();
    const run = checkRun(job, check);
    const worker = run?.worker ?? current(job).stage.worker;
    // A check's harness was fixed when the step began.
    const harness = run
      ? { type: run.type, model: run.model, reasoning: run.reasoning }
      : resolveHarness(cfg, f.worker(worker).meta);
    if (harness.type === SUBAGENT || worker === job.blueprint.worker) {
      throw new FactoryError(
        `${worker} runs in this session; \`work\` is for other coding agents`,
      );
    }
    const dir = f.jobDir(job);
    // One at a time for each check; different checks run side by side.
    const runs = stepRuns(dir, step).filter((r) => r.check === check);
    const busy = runs.find(runAlive);
    if (busy) {
      throw new FactoryError(
        `${busy.agent} is still running on ${check ?? step} (pid ${busy.pid})`,
      );
    }
    let brief = join(dir, `${step}.${check ? `${check}.` : ""}brief.md`);
    if (!existsSync(brief)) brief = writeBrief(f, job, run);
    // Only pi keeps a session that a message can continue.
    const last =
      message && harness.type === "pi"
        ? runs.findLast((r) => r.type === "pi")
        : undefined;
    const record =
      last ?? newRun(newAgentId(dir, harness.type), harness, check);
    if (run) run.agent = record.agent;
    // A call that never finished was not counted, so the total is unknown.
    if (last && !last.ended) {
      last.calls++;
      last.usage.cost = null;
    }
    Object.assign(record, {
      pid: process.pid,
      child: null,
      ended: null,
      verdict: null,
    });
    const ask = `Read ${brief} and carry it out.`;
    const prompt = !message
      ? ask
      : record.replied
        ? message
        : `${ask}\n\n${message}`;
    const argv = command(cfg, harness, prompt, job.worktree, {
      dir: join(dir, "sessions"),
      id: `${job.id}-${step}-${record.agent}`,
    });
    if (!argv) {
      throw new FactoryError(
        `no x-factory.harnesses.${harness.type}.command in factory.yaml`,
      );
    }
    if (job.status === "waiting") {
      job.status = "running";
      log(job, "resumed", { step });
    }
    job.handoff = null;
    addAgent(job, step, record.agent);
    saveRun(dir, step, record);
    f.save(job);
    return { job, argv, record };
  });

  const done = await execute(
    f.jobDir(job),
    step,
    record,
    argv,
    job.worktree,
    timeout,
    () => {
      const latest = f.job(job.id);
      if (latest.status === "cancelled") return "the job was cancelled";
      return latest.step === step ? null : `the job moved on from ${step}`;
    },
  );
  emit({
    agent: record.agent,
    check,
    verdict: record.verdict,
    message: done.message,
    log: done.log,
    error: done.error,
  });
  if (done.error) process.exitCode = 1;
}

/** Only the current step of a live job takes results and workers. */
function checkStep(job: Job, step: string) {
  if (job.status !== "running" && job.status !== "waiting") {
    throw new FactoryError(`${job.id} is ${job.status}, not running`);
  }
  if (step !== job.step) {
    throw new FactoryError(
      `stale result for ${step}; ${job.id} is at ${job.step}`,
    );
  }
}

function addAgent(job: Job, step: string, agent: string) {
  job.agents[step] = [...new Set([...(job.agents[step] ?? []), agent])];
}

function attach(f: Factory, a: Args) {
  const step = a.need("step");
  const agent = a.need("agent");
  if (!isAgentId(agent))
    throw new FactoryError(`'${agent}' is not an agent id`);
  change(f, a.job(), (job) => {
    checkStep(job, step);
    const run = checkRun(job, a.text("check"));
    if (run) {
      ownAgent(f, job, run, agent);
      run.agent = agent;
    }
    addAgent(job, step, agent);
  });
}

/** Each check needs a worker of its own, or they aren't independent. */
function ownAgent(f: Factory, job: Job, run: CheckRun, agent: string) {
  const step = job.step!;
  const other =
    job.checks[step]!.find((r) => r.id !== run.id && r.agent === agent)?.id ??
    readRun(f.jobDir(job), step, agent)?.check;
  if (other && other !== run.id) {
    throw new FactoryError(`${agent} is the worker of ${other}, not ${run.id}`);
  }
}

function submitOne(f: Factory, job: Job, run: CheckRun, a: Args) {
  const agent = a.text("agent") ?? run.agent;
  if (agent) {
    if (!isAgentId(agent))
      throw new FactoryError(`'${agent}' is not an agent id`);
    ownAgent(f, job, run, agent);
    const record = readRun(f.jobDir(job), job.step!, agent);
    if (record && runAlive(record)) {
      throw new FactoryError(`${agent} is still running; wait for it to end`);
    }
    run.agent = agent;
    run.usage = record?.usage ?? agentUsage(agent);
    if (!run.usage)
      warn(`no transcript found for agent ${agent}; cost not recorded`);
    addAgent(job, job.step!, agent);
  }
  submitCheck(f, job, run, a.need("verdict"), a.text("message") ?? null);
}

/** A stage or check given to another coding agent only passes if that ran. */
function checkRan(
  f: Factory,
  job: Job,
  verdict: string,
  type: string,
  check?: string,
) {
  if (type === SUBAGENT || BUILTIN_VERDICTS.includes(verdict)) return;
  const last = stepRuns(f.jobDir(job), job.step!).findLast(
    (r) => r.check === check,
  );
  if (last?.verdict === verdict) return;
  const what = check ?? job.step;
  if (last && runAlive(last))
    throw new FactoryError(`${last.agent} is still running on ${what}`);
  throw new FactoryError(
    last
      ? `${last.agent} (${type}) did not end ${what} with '${verdict}', but with ${last.verdict ?? "no verdict"}`
      : `${what} belongs to ${type}, which has not run it; use \`factory work\``,
  );
}

function submit(f: Factory, a: Args) {
  const step = a.need("step");
  const verdict = a.need("verdict");
  const message = a.text("message");
  change(f, a.job(), (job) => {
    checkStep(job, step);
    job.handoff = null;
    const run = checkRun(job, a.text("check"));
    if (run) {
      checkRan(f, job, verdict, run.type, run.id);
      return submitOne(f, job, run, a);
    }
    const at = current(job);
    const allowed = verdicts(at.stage);
    if (!allowed.includes(verdict)) {
      throw new FactoryError(
        `'${verdict}' is not one of ${allowed.join(", ")}`,
      );
    }
    if (at.stage.worker !== job.blueprint.worker) {
      const { meta } = f.worker(at.stage.worker);
      checkRan(f, job, verdict, resolveHarness(f.config(), meta).type);
    }
    const agent = a.text("agent");
    if (agent) {
      if (isAgentId(agent)) addAgent(job, step, agent);
      // A run of another coding agent keeps its own count.
      const usage = isAgentId(agent)
        ? (readRun(f.jobDir(job), step, agent)?.usage ?? agentUsage(agent))
        : null;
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
      submitResult(f, job, verdict);
    }
  });
}

function retry(f: Factory, a: Args) {
  change(f, a.job(), (job) => {
    const step = a.text("step");
    checkShown(job, step);
    if (step && job.status !== "blocked") {
      throw new FactoryError(`${job.id} is ${job.status}, not blocked`);
    }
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
    enter(f, job, resumeAt, feedback);
    if (a.on("from-dashboard")) handOff(f, job);
  });
}

function cancel(f: Factory, a: Args) {
  change(f, a.job(), (job) => {
    if (!OPEN.includes(job.status))
      throw new FactoryError(`${job.id} is already ${job.status}`);
    // A live `work` sees this and stops its worker. One that died can't.
    for (const run of job.step ? stepRuns(f.jobDir(job), job.step) : []) {
      const orphan = runAlive(run) && run.child !== null;
      if (orphan && !pidAlive(run.pid)) void killGroup(run.child!);
    }
    job.status = "cancelled";
    job.handoff = null;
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

/** The job, if it is being shipped right now. */
function shipping(f: Factory, key: string) {
  const job = f.job(key);
  const open = job.status === "running" || job.status === "waiting";
  if (!open || ext(current(job).stage).action !== "ship") {
    throw new FactoryError(`${job.id} is not at the ship stage`);
  }
  return job;
}

function pr(f: Factory, a: Args) {
  const ref = a.need("pr");
  const out = f.locked(() => {
    const job = shipping(f, a.job());
    recordPr(job, ref);
    f.save(job);
    return view(f, job);
  });
  emit(out);
}

/** Block until the PR needs something, is ready, or the timeout passes. */
async function prWait(f: Factory, a: Args) {
  const key = a.job();
  const deadline = Date.now() + seconds(a, "timeout", 0);
  const interval = Math.max(1000, seconds(a, "interval", 60));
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
    const job = shipping(f, a.job());
    if (!reaches(job, "merge")) {
      throw new FactoryError(
        `${job.id} ships until '${job.ship}', so a person merges it`,
      );
    }
    if (!job.pr) {
      throw new FactoryError("no PR recorded; run `factory pr` first");
    }
    if (job.pr.mergeSha) return { merged: true, ...view(f, job) };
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
    // Without the merge commit there is nothing to check or revert yet.
    if (pr.state !== "merged" || !pr.mergeSha) return { merged: false, ...pr };
    job.pr.mergeSha = pr.mergeSha;
    log(job, "merged", { mergeSha: pr.mergeSha, head: pr.head });
    f.save(job);
    return { merged: true, ...view(f, job) };
  });
  emit(out);
}

async function wait(f: Factory, a: Args) {
  const timeout = seconds(a, "timeout", 12 * 60 * 60);
  const { job, timedOut } = await waitForDecision(f, a.job(), timeout);
  // Several sessions may wait on one job. Only the first to get here is given
  // the handoff, so only one carries the job on.
  const out = f.locked(() => {
    const latest = f.job(job.id);
    const { handoff } = latest;
    if (handoff && !timedOut) {
      latest.handoff = null;
      f.save(latest);
    }
    return {
      ...view(f, latest),
      handoff: timedOut ? null : handoff,
      ...(timedOut && { timedOut }),
    };
  });
  emit(out);
}

async function dashboard(f: Factory, a: Args) {
  f.config(); // the usual error in a repository without a factory
  if (a.on("stop")) {
    emit({ stopped: await stopDashboard(f) });
    return;
  }
  const { url, reused } = await startDashboard(f);
  const opener = process.platform === "darwin" ? "open" : "xdg-open";
  const opened = !a.on("no-open") && attempt([opener, url]).ok;
  emit({ url, opened, reused });
}

const gateDecision = (
  f: Factory,
  a: Args,
  choice: string | undefined,
  message?: string,
) =>
  change(f, a.job(), (job) => {
    checkShown(job, a.text("step"), a.text("seen"));
    decide(f, job, choice, message ?? null);
    if (a.on("from-dashboard")) handOff(f, job);
  });

const text = { type: "string" } as const;
const flag = { type: "boolean" } as const;
const message = { type: "string", short: "m" } as const;
// What the dashboard passes along with a decision.
const shown = { step: text, "from-dashboard": flag } as const;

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
      ship: text,
    },
  },
  status: { run: status, options: { all: flag }, max: 1 },
  next: { run: next, max: 1 },
  work: {
    run: work,
    options: { step: text, check: text, message, timeout: text },
    max: 1,
  },
  submit: {
    run: submit,
    options: { step: text, check: text, verdict: text, message, agent: text },
    max: 1,
  },
  attach: {
    run: attach,
    options: { step: text, check: text, agent: text },
    max: 1,
  },
  approve: {
    run: (f, a) => gateDecision(f, a, a.pos[1], a.text("message")),
    options: { message, seen: text, ...shown },
    max: 2,
  },
  reject: {
    run: (f, a) => gateDecision(f, a, "reject", a.need("message")),
    options: { message, seen: text, ...shown },
    max: 1,
  },
  retry: { run: retry, options: { message, ...shown }, max: 1 },
  wait: { run: wait, options: { timeout: text }, max: 1 },
  cancel: { run: cancel, options: { message }, max: 1 },
  clean: { run: clean },
  pr: { run: pr, options: { pr: text }, max: 1 },
  "pr-wait": {
    run: prWait,
    options: { timeout: text, interval: text, ack: flag },
    max: 1,
  },
  merge: { run: merge, max: 1 },
  dashboard: { run: dashboard, options: { "no-open": flag, stop: flag } },
  // The server process itself, started by `dashboard`; not in USAGE.
  "serve-dashboard": { run: serve },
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
