// Workers that run in another coding agent: pi, or a command from factory.yaml.

import { spawn } from "node:child_process";
import {
  appendFileSync,
  closeSync,
  existsSync,
  globSync,
  mkdirSync,
  openSync,
  readFileSync,
  rmSync,
  statSync,
} from "node:fs";
import { join } from "node:path";
import {
  type Config,
  type ModelConfig,
  now,
  pickModel,
  writeAtomic,
} from "./core";
import { type Usage, loadPrices, parseJson, price } from "./usage";

export const SUBAGENT = "claude-code";
export const BUILTIN_HARNESSES = [SUBAGENT, "pi"];
const GRACE_MS = 5000;
const POLL_MS = 200;
const TEXT_LIMIT = 20_000;

/** Which coding agent a worker runs in, and with which model. */
export function resolveHarness(cfg: Config, meta: ModelConfig) {
  const defaults = cfg.workerDefaults;
  const usual = defaults?.harness?.type || SUBAGENT;
  const type = meta.harness?.type || usual;
  // Model names belong to a harness, so another one's defaults don't apply.
  const same = type === usual;
  return {
    type,
    model: pickModel(meta) ?? (same ? pickModel(defaults) : null),
    reasoning:
      meta.harness?.reasoningLevel ??
      (same ? defaults?.harness?.reasoningLevel : null) ??
      null,
  };
}
export type Harness = ReturnType<typeof resolveHarness>;

/** What is kept beside a run's log. */
export interface Run {
  agent: string;
  /** The check it ran, on a stage that has them. */
  check?: string;
  type: string;
  model: string | null;
  /** The `factory work` process, and the harness it started (a group leader). */
  pid: number;
  child: number | null;
  started: string;
  ended: string | null;
  error: string | null;
  /** The model has answered in this session, so it has read the brief. */
  replied: boolean;
  /** What its last reply concluded; null if it failed or didn't say. */
  verdict: string | null;
  /** Times the harness was started; `work -m` continues a pi run. */
  calls: number;
  usage: Usage;
}

const runPath = (jobDir: string, step: string, agent: string) =>
  join(jobDir, `${step}.${agent}.run.json`);

export const saveRun = (jobDir: string, step: string, run: Run) =>
  writeAtomic(
    runPath(jobDir, step, run.agent),
    `${JSON.stringify(run, null, 2)}\n`,
  );

export function readRun(jobDir: string, step: string, agent: string) {
  const path = runPath(jobDir, step, agent);
  return existsSync(path) ? parseJson<Run>(readFileSync(path, "utf8")) : null;
}

/** Negative pids name a process group. */
const signal = (pid: number, name: NodeJS.Signals | 0) => {
  try {
    process.kill(pid, name);
    return true;
  } catch {
    return false;
  }
};

/** True while the run, or anything the harness started, is still going. */
export const runAlive = (run: Run) =>
  !run.ended &&
  (signal(run.pid, 0) || (run.child !== null && signal(-run.child, 0)));

export async function killGroup(pid: number) {
  if (!signal(-pid, "SIGTERM")) return;
  const deadline = Date.now() + GRACE_MS;
  while (signal(-pid, 0) && Date.now() < deadline) await Bun.sleep(50);
  signal(-pid, "SIGKILL");
}

/** The runs on one step, oldest first. */
export function stepRuns(jobDir: string, step: string) {
  return globSync(`${step}.*.run.json`, { cwd: jobDir })
    .map((p) => parseJson<Run>(readFileSync(join(jobDir, p), "utf8")))
    .filter((r) => r !== null)
    .sort((a, b) => number(a.agent) - number(b.agent));
}

const number = (agent: string) =>
  Number(agent.slice(agent.lastIndexOf("-") + 1));

/** pi-1, pi-2 and so on: unique within the job. */
export function newAgentId(jobDir: string, type: string) {
  const used = globSync("*.run.json", { cwd: jobDir }).map((p) => {
    const agent = p.split(".").at(-3)!;
    return agent.startsWith(`${type}-`) ? number(agent) || 0 : 0;
  });
  return `${type}-${Math.max(0, ...used) + 1}`;
}

export const newRun = (
  agent: string,
  harness: Harness,
  check?: string,
): Run => ({
  agent,
  check,
  type: harness.type,
  model: harness.model,
  pid: process.pid,
  child: null,
  started: now(),
  ended: null,
  error: null,
  verdict: null,
  replied: false,
  calls: 0,
  usage: {
    agent,
    model: harness.model,
    input: 0,
    cacheWrite: 0,
    cacheRead: 0,
    output: 0,
    toolCalls: 0,
    seconds: 0,
    cost: null,
    unpriced: [],
  },
});

/** The program and arguments to start. Never goes through a shell. */
export function command(
  cfg: Config,
  harness: Harness,
  prompt: string,
  worktree: string,
  session: { dir: string; id: string },
): string[] | null {
  if (harness.type === "pi") {
    return [
      "pi",
      "-p",
      "--mode",
      "json",
      "--session-dir",
      session.dir,
      "--session-id",
      session.id,
      ...(harness.reasoning ? ["--thinking", harness.reasoning] : []),
      ...(harness.model ? ["--model", harness.model] : []),
      "--",
      prompt,
    ];
  }
  const argv = cfg["x-factory"]?.harnesses?.[harness.type]?.command;
  if (!argv?.length) return null;
  const values = { prompt, worktree, model: harness.model ?? "" };
  // One pass, so a prompt that mentions {model} is left alone.
  return argv.map((arg) =>
    arg.replace(
      /\{(prompt|model|worktree)\}/g,
      (_, key: keyof typeof values) => values[key],
    ),
  );
}

interface PiMessage {
  role?: string;
  model?: string;
  stopReason?: string;
  errorMessage?: string;
  content?: { type: string; text?: string }[];
  usage?: {
    input?: number;
    output?: number;
    cacheRead?: number;
    cacheWrite?: number;
    cost?: { total?: number };
  };
}

/** pi's own figure, else our list price; null when neither knows the model. */
function replyCost({ model, usage }: PiMessage, prices = loadPrices()) {
  if (!usage) return null;
  // pi reports 0 for a model it has no price for, which would look free.
  if (usage.cost?.total! > 0) return usage.cost!.total!;
  const tokens = {
    input_tokens: usage.input,
    cache_creation_input_tokens: usage.cacheWrite,
    cache_read_input_tokens: usage.cacheRead,
    output_tokens: usage.output,
  };
  if (!Object.values(tokens).some(Boolean)) return 0;
  return price(model ?? "", tokens, prices);
}

/** Read pi's JSON events: the final reply, its failure if any, and the usage. */
function readPi(output: string) {
  const replies = output.split("\n").flatMap((line) => {
    const event = parseJson<{ type?: string; message?: PiMessage }>(line);
    return event?.type === "message_end" && event.message?.role === "assistant"
      ? [event.message]
      : [];
  });
  const last = replies.at(-1);
  const total = (
    pick: (u: NonNullable<PiMessage["usage"]>) => number | undefined,
  ) => replies.reduce((sum, m) => sum + ((m.usage && pick(m.usage)) || 0), 0);
  const tokens = {
    input: total((u) => u.input),
    cacheWrite: total((u) => u.cacheWrite),
    cacheRead: total((u) => u.cacheRead),
    output: total((u) => u.output),
  };
  const costs = replies.map((m) => replyCost(m));
  const message = (last?.content ?? [])
    .flatMap((b) => (b.type === "text" && b.text ? [b.text] : []))
    .join("\n");
  let error: string | null = null;
  if (!last) error = "pi gave no reply";
  else if (["error", "aborted", "length"].includes(last.stopReason ?? "")) {
    error = `model ${last.stopReason}: ${last.errorMessage || "no details"}`;
  }
  return {
    message,
    error,
    replied: replies.some((m) => m.stopReason !== "error"),
    model: last?.model ?? null,
    tokens,
    toolCalls: replies
      .flatMap((m) => m.content ?? [])
      .filter((b) => b.type === "toolCall").length,
    // One reply of unknown cost makes the total unknown.
    cost:
      !costs.length || costs.includes(null)
        ? null
        : costs.reduce<number>((a, b) => a + b!, 0),
  };
}

/** The last `VERDICT: x` line, allowing for markdown around it. */
export const findVerdict = (text: string) =>
  [...text.matchAll(/^[\s>*_`]*VERDICT:[\s*_`]*([\w-]+)[\s*_`.]*$/gm)].at(
    -1,
  )?.[1] ?? null;

const tail = (text: string, limit = TEXT_LIMIT) =>
  text.length <= limit ? text : text.slice(-limit);

/** Fold one finished call into the run; a continued session adds up. */
function record(run: Run, output: string, seconds: number) {
  const usage = run.usage;
  const first = run.calls++ === 0;
  usage.seconds += seconds;
  if (run.type !== "pi") {
    return { message: output.trim(), error: null };
  }
  const reply = readPi(output);
  usage.input += reply.tokens.input;
  usage.cacheWrite += reply.tokens.cacheWrite;
  usage.cacheRead += reply.tokens.cacheRead;
  usage.output += reply.tokens.output;
  usage.toolCalls += reply.toolCalls;
  usage.model = reply.model ?? usage.model;
  // Unknown once, unknown for the total.
  usage.cost =
    reply.cost === null || (!first && usage.cost === null)
      ? null
      : (usage.cost ?? 0) + reply.cost;
  usage.unpriced =
    usage.cost === null && usage.model ? [usage.model] : usage.unpriced;
  run.replied ||= reply.replied;
  return { message: reply.message, error: reply.error };
}

/**
 * Start the harness and wait for it. `cancelled` is asked while it runs.
 * Updates and saves the run; returns its final message.
 */
export async function execute(
  jobDir: string,
  step: string,
  run: Run,
  argv: string[],
  cwd: string,
  timeoutMs: number,
  cancelled: () => string | null,
) {
  mkdirSync(jobDir, { recursive: true });
  const log = join(jobDir, `${step}.${run.agent}.log`);
  const errPath = `${log}.err`;
  const began = Date.now();
  // Straight to files: nothing is lost if this process dies, and a grandchild
  // holding a pipe open can't keep us waiting.
  const out = openSync(log, "a");
  const offset = statSync(log).size;
  const err = openSync(errPath, "w");

  let stopped: string | null = null;
  const stop = (name: string) => {
    stopped ??= `stopped by ${name}`;
  };
  const signals = ["SIGINT", "SIGTERM", "SIGHUP"] as const;
  for (const name of signals) process.on(name, stop);

  let exit: string | null | undefined; // undefined while it runs
  let child: ReturnType<typeof spawn> | undefined;
  try {
    child = spawn(argv[0]!, argv.slice(1), {
      cwd,
      env: process.env, // the harness needs the user's credentials
      stdio: ["ignore", out, err],
      detached: true, // its own process group, so all of it can be killed
    });
    child.on("error", (e) => {
      exit = `could not start ${argv[0]}: ${e.message}`;
    });
    child.on("exit", (code, name) => {
      exit = code === 0 ? null : `${argv[0]} exited with ${name ?? code}`;
    });
    run.child = child.pid ?? null;
    saveRun(jobDir, step, run);
    while (exit === undefined) {
      if (Date.now() - began >= timeoutMs)
        stopped ??= `timed out after ${Math.round(timeoutMs / 1000)}s`;
      stopped ??= cancelled();
      if (stopped) break;
      await Bun.sleep(POLL_MS);
    }
  } catch (e) {
    exit = `could not start ${argv[0]}: ${(e as Error).message}`;
  } finally {
    // Also sweeps up anything the harness left running.
    if (child?.pid) await killGroup(child.pid);
    closeSync(out);
    closeSync(err);
    for (const name of signals) process.off(name, stop);
  }

  const output = readFileSync(log).subarray(offset).toString("utf8");
  const stderr = readFileSync(errPath, "utf8");
  if (stderr) appendFileSync(log, `\n--- stderr ---\n${stderr}`);
  rmSync(errPath, { force: true });

  const result = record(run, output, Math.round((Date.now() - began) / 1000));
  let error = stopped ?? exit ?? result.error;
  // A model error explains more than the exit code that came with it.
  if (!stopped && exit && result.error && output.trim())
    error = `${exit}; ${result.error}`;
  if (error && !stopped && stderr.trim())
    error = `${error}\n${tail(stderr.trim(), 2000)}`;
  run.ended = now();
  run.error = error ?? null;
  run.verdict = run.error ? null : findVerdict(result.message);
  saveRun(jobDir, step, run);
  return { message: tail(result.message), error: run.error, log };
}
