// Workers in other coding agents, with fake `pi` and custom programs on PATH.

import { afterAll, describe, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  globSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { LiveWorker } from "../scripts/lib/live";

const SCRIPT = join(import.meta.dir, "..", "scripts", "factory.ts");
const BUN = "#!/usr/bin/env -S bun --no-env-file --config=/dev/null\n";

/** Prints the live workers, with packages resolved as the CLI does. */
const LIVE = `
const lib = ${JSON.stringify(join(import.meta.dir, "..", "scripts", "lib"))};
const { Factory } = await import(lib + "/core");
const { liveWorkers } = await import(lib + "/live");
const f = new Factory(process.argv[1]);
console.log(JSON.stringify(liveWorkers(f, f.allJobs())));
`;

/** Does what FAKE_PLAN says, and keeps the arguments it was given. */
const FAKE_AGENT = `${BUN}
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
const name = basename(process.argv[1]);
const args = process.argv.slice(2);
if (args[0] === "--list-models") {
  console.log("provider        model       context");
  console.log("amazon-bedrock  us.fake-1   1M");
  process.exit(0);
}
const { FAKE_PLAN, FAKE_CALLS } = process.env;
appendFileSync(FAKE_CALLS, JSON.stringify({ name, args, cwd: process.cwd() }) + "\\n");
const plan = JSON.parse(readFileSync(FAKE_PLAN, "utf8"));
const text = plan.text ?? "All done.\\n\\nVERDICT: ready";
const say = (stopReason, extra = {}) => console.log(JSON.stringify({
  type: "message_end",
  message: {
    role: "assistant",
    model: plan.model ?? "us.fake-1",
    stopReason,
    content: [{ type: "toolCall", id: "t" }, { type: "text", text }],
    usage: { input: 10, output: 5, cacheRead: 3, cacheWrite: 2, cost: { total: plan.cost ?? 0.25 } },
    ...extra,
  },
}));
if (name !== "pi") console.log(text);
else if (plan.mode === "error") say("error", { content: [], errorMessage: "ExpiredToken: sign in again" });
else say("stop");
if (plan.mode === "exit") {
  console.error("boom on stderr");
  process.exit(3);
}
if (plan.mode === "hang") {
  const child = Bun.spawn(["sleep", "300"]);
  writeFileSync(plan.pids, JSON.stringify([process.pid, child.pid]));
  await child.exited;
}
`;

const temps: string[] = [];
const pids: number[] = [];
afterAll(() => {
  for (const pid of pids) if (alive(pid)) process.kill(pid, "SIGKILL");
  for (const dir of temps) rmSync(dir, { recursive: true, force: true });
});

const alive = (pid: number) => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};

async function until(done: () => boolean) {
  for (let i = 0; i < 400 && !done(); i++) await Bun.sleep(25);
  expect(done()).toBe(true);
}

interface Out {
  id: string;
  status: string;
  step: string;
  artifact: string;
  brief: string;
  inline: boolean;
  harness: string;
  model: string;
  work?: string;
  agent: string;
  verdict: string | null;
  message: string;
  log: string;
  error: string | null;
  ok: boolean;
  errors: string[];
  warnings: string[];
}

const PI = "{ type: pi, model: amazon-bedrock/us.fake-1, reasoningLevel: low }";
const CUSTOM = `x-factory:
  harnesses:
    other:
      command: [other-agent, --model, "{model}", "--dir={worktree}", "{prompt}"]
`;

class Repo {
  readonly tmp = realpathSync(mkdtempSync(join(tmpdir(), "factory-harness-")));
  readonly repo = join(this.tmp, "repo");
  readonly env: Record<string, string | undefined> = {
    ...process.env,
    PATH: `${join(this.tmp, "bin")}:${process.env.PATH}`,
    FAKE_PLAN: join(this.tmp, "plan.json"),
    FAKE_CALLS: join(this.tmp, "calls"),
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_AUTHOR_NAME: "t",
    GIT_AUTHOR_EMAIL: "t@example.com",
    GIT_COMMITTER_NAME: "t",
    GIT_COMMITTER_EMAIL: "t@example.com",
    CLAUDE_CONFIG_DIR: join(this.tmp, "claude"),
  };

  static async create() {
    const r = new Repo();
    temps.push(r.tmp);
    mkdirSync(join(r.tmp, "bin"));
    for (const [name, body] of [
      ["pi", FAKE_AGENT],
      ["other-agent", FAKE_AGENT],
      ["gh", `${BUN}process.exit(0);\n`],
    ]) {
      writeFileSync(join(r.tmp, "bin", name!), body!);
      chmodSync(join(r.tmp, "bin", name!), 0o755);
    }
    r.plan({});
    await r.spawn(["git", "init", "-q", "-b", "main", r.repo], r.tmp);
    await r.spawn(["git", "commit", "-q", "--allow-empty", "-m", "init"]);
    await r.f("init");
    for (const file of globSync("**/*.md", { cwd: r.path(".factory") })) {
      r.edit(`.factory/${file}`, (t) => t.replaceAll("TODO(init)", "Check"));
    }
    return r;
  }

  start(cmd: string[], cwd = this.repo) {
    return Bun.spawn(cmd, {
      cwd,
      env: this.env,
      stdin: "ignore",
      stderr: "pipe",
    });
  }

  async spawn(cmd: string[], cwd = this.repo) {
    const p = this.start(cmd, cwd);
    const [out, err, code] = await Promise.all([
      new Response(p.stdout).text(),
      new Response(p.stderr).text(),
      p.exited,
    ]);
    return { out, err, code };
  }

  async f(...args: string[]): Promise<Out> {
    const p = await this.spawn([SCRIPT, ...args]);
    expect(p.code, p.err + p.out).toBe(0);
    return JSON.parse(p.out);
  }

  async fails(text: string, ...args: string[]) {
    const p = await this.spawn([SCRIPT, ...args]);
    expect(p.code, p.out).not.toBe(0);
    expect(p.err + p.out).toContain(text);
    return p;
  }

  /** `work` that ends in an error still prints its report. */
  async failedWork(id: string, ...args: string[]): Promise<Out> {
    const p = await this.spawn([
      SCRIPT,
      "work",
      id,
      "--step",
      "spec.1",
      ...args,
    ]);
    expect(p.code, p.err + p.out).toBe(1);
    return JSON.parse(p.out);
  }

  path(rel: string) {
    return join(this.repo, rel);
  }

  edit(rel: string, change: (text: string) => string) {
    writeFileSync(this.path(rel), change(readFileSync(this.path(rel), "utf8")));
  }

  plan(plan: Record<string, unknown>) {
    writeFileSync(this.env.FAKE_PLAN!, JSON.stringify(plan));
  }

  calls(): { name: string; args: string[]; cwd: string }[] {
    return readFileSync(this.env.FAKE_CALLS!, "utf8")
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l));
  }

  /** Give a worker a harness. */
  use(worker: string, harness: string) {
    this.edit(`.factory/workers/${worker}/worker.md`, (t) =>
      t.replace("---\n", `---\nharness: ${harness}\n`),
    );
  }

  custom(yaml = CUSTOM) {
    this.edit(".factory/factory.yaml", (t) => t.replace("x-factory:\n", yaml));
  }

  async new() {
    const req = join(this.tmp, "req.md");
    writeFileSync(req, "please add a thing");
    return this.f("new", "--title", "Add a thing", "--request-file", req);
  }

  /** A job whose planner runs in pi. */
  async piJob() {
    this.use("planner", PI);
    return this.new();
  }

  work(id: string, ...args: string[]) {
    return this.f("work", id, "--step", "spec.1", ...args);
  }

  job(id: string) {
    return JSON.parse(
      readFileSync(this.path(`.factory/jobs/${id}/job.json`), "utf8"),
    );
  }

  async live(id: string): Promise<LiveWorker[]> {
    const flags = ["--no-env-file", "--install=force", "--prefer-offline"];
    const p = await this.spawn(
      ["bun", ...flags, "-e", LIVE, this.repo],
      join(SCRIPT, ".."),
    );
    expect(p.code, p.err).toBe(0);
    return JSON.parse(p.out)[id];
  }

  /** Start `work` on a harness that never finishes. */
  async hang(id: string) {
    const file = join(this.tmp, "pids.json");
    this.plan({ mode: "hang", pids: file });
    const p = this.start([SCRIPT, "work", id, "--step", "spec.1"]);
    await until(() => existsSync(file) && readFileSync(file).length > 0);
    const started: number[] = JSON.parse(readFileSync(file, "utf8"));
    pids.push(...started);
    return { p, started };
  }
}

const it = (name: string, body: (r: Repo) => Promise<void>) =>
  test.concurrent(name, async () => body(await Repo.create()), 60_000);

describe("work", () => {
  it("tells the foreman how to run each worker", async (r) => {
    const j = await r.new();
    const before = await r.f("next", j.id);
    expect([before.harness, before.inline, before.work]).toEqual([
      "claude-code",
      false,
      undefined,
    ]);
    r.use("planner", PI);
    const after = await r.f("next", j.id);
    expect([after.harness, after.inline, after.model, after.work]).toEqual([
      "pi",
      false,
      "amazon-bedrock/us.fake-1",
      `factory work ${j.id} --step spec.1`,
    ]);
  });

  it("runs pi in the worktree and records its use and cost", async (r) => {
    const j = await r.piJob();
    const out = await r.work(j.id);
    expect(out).toMatchObject({
      agent: "pi-1",
      verdict: "ready",
      error: null,
      log: r.path(`.factory/jobs/${j.id}/spec.1.pi-1.log`),
    });
    expect(out.message).toContain("All done.");
    expect(readFileSync(out.log, "utf8")).toContain("message_end");
    const [call] = r.calls();
    const dir = r.path(`.factory/jobs/${j.id}`);
    expect(call!.cwd).toBe(r.path(`.factory/worktrees/${j.id}`));
    expect(call!.args).toEqual([
      "-p",
      "--mode",
      "json",
      "--session-dir",
      `${dir}/sessions`,
      "--session-id",
      `${j.id}-spec.1-pi-1`,
      "--thinking",
      "low",
      "--model",
      "amazon-bedrock/us.fake-1",
      "--",
      `Read ${dir}/spec.1.brief.md and carry it out.`,
    ]);
    expect(existsSync(`${dir}/spec.1.brief.md`)).toBe(true);
    expect(r.job(j.id).agents).toEqual({ "spec.1": ["pi-1"] });
    expect(r.job(j.id).status).toBe("running"); // the foreman submits

    writeFileSync(`${dir}/spec.1.md`, "the spec");
    await r.f(
      "submit",
      j.id,
      "--step",
      "spec.1",
      "--verdict",
      "ready",
      "--agent",
      "pi-1",
    );
    expect(r.job(j.id).usage["spec.1"]).toMatchObject({
      agent: "pi-1",
      model: "us.fake-1",
      input: 10,
      output: 5,
      cacheRead: 3,
      cacheWrite: 2,
      toolCalls: 1,
      cost: 0.25,
    });
  });

  it("accepts only the verdict its assigned agent gave", async (r) => {
    const j = await r.piJob();
    await r.f("next", j.id);
    writeFileSync(r.path(`.factory/jobs/${j.id}/spec.1.md`), "the spec");
    const submit = ["submit", j.id, "--step", "spec.1", "--verdict"];
    const refused = (why: string) => r.fails(why, ...submit, "ready");
    await refused("pi, which has not run it");
    r.plan({ text: "VERDICT: blocked" });
    await r.work(j.id);
    await refused("but with blocked");
    r.plan({ mode: "error" });
    await r.failedWork(j.id, "-m", "again");
    await refused("no verdict");
    // Giving up needs no permission from the agent.
    await r.f(...submit, "blocked", "-m", "pi keeps failing");
    expect(r.job(j.id).status).toBe("blocked");
  });

  it("notices a model error although pi exits 0", async (r) => {
    const j = await r.piJob();
    r.plan({ mode: "error" });
    const out = await r.failedWork(j.id);
    expect(out.error).toContain("ExpiredToken: sign in again");
    expect(out.verdict).toBeNull();
    expect((await r.live(j.id))[0]).toMatchObject({
      state: "stopped",
      note: expect.stringContaining("ExpiredToken"),
    });
  });

  it("reports a failed process with its stderr", async (r) => {
    const j = await r.piJob();
    r.plan({ mode: "exit" });
    const out = await r.failedWork(j.id);
    expect(out.error).toContain("exited with 3");
    expect(out.error).toContain("boom on stderr");
    expect(readFileSync(out.log, "utf8")).toContain("boom on stderr");
    expect(out.verdict).toBeNull();
  });

  it("has no verdict or cost when the run gives neither", async (r) => {
    const j = await r.piJob();
    r.plan({ text: "I would end with VERDICT: <verdict> later.", cost: 0 });
    expect((await r.work(j.id)).verdict).toBeNull();
    const run = r.path(`.factory/jobs/${j.id}/spec.1.pi-1.run.json`);
    expect(JSON.parse(readFileSync(run, "utf8")).usage.cost).toBeNull();
    r.plan({ text: "VERDICT: blocked\n\nthen\n**VERDICT: `ready`**" });
    expect((await r.work(j.id)).verdict).toBe("ready");
  });

  it("prefers pi's cost and falls back to the price table", async (r) => {
    const j = await r.piJob();
    const cost = async (plan: Record<string, unknown>, ...args: string[]) => {
      r.plan(plan);
      const { agent } = await r.work(j.id, ...args);
      const run = `.factory/jobs/${j.id}/spec.1.${agent}.run.json`;
      return JSON.parse(readFileSync(r.path(run), "utf8")).usage.cost;
    };
    const ergo = "us.amazon.ergo-1.0";
    expect(await cost({ model: ergo, cost: 0.25 })).toBe(0.25);
    // 10 input, 2 cache write, 3 cache read and 5 output tokens.
    expect(await cost({ model: ergo, cost: 0 })).toBeCloseTo(
      (10 * 1.1 + 2 * 1.375 + 3 * 0.033 + 5 * 3.3) / 1e6,
      12,
    );
    expect(await cost({ cost: 0 })).toBeNull();
    // A later priced call can't turn that into a partial total.
    expect(await cost({ model: ergo }, "-m", "again")).toBeNull();
  });

  it("continues the same pi session with a message", async (r) => {
    const j = await r.piJob();
    await r.work(j.id);
    const out = await r.work(j.id, "-m", "write the result file");
    expect(out.agent).toBe("pi-1");
    const [first, second] = r.calls();
    const session = (args: string[]) => args[args.indexOf("--session-id") + 1];
    expect(session(second!.args)).toBe(session(first!.args)!);
    expect(second!.args.at(-1)).toBe("write the result file");
    expect(r.job(j.id).agents["spec.1"]).toEqual(["pi-1"]);
    const run = r.path(`.factory/jobs/${j.id}/spec.1.pi-1.run.json`);
    expect(JSON.parse(readFileSync(run, "utf8")).usage).toMatchObject({
      input: 20,
      cost: 0.5,
    });
    // Without a message it is a new run.
    expect((await r.work(j.id)).agent).toBe("pi-2");
  });

  it("repeats the brief to a session that never answered", async (r) => {
    const j = await r.piJob();
    r.plan({ mode: "error" });
    await r.failedWork(j.id);
    r.plan({});
    await r.work(j.id, "-m", "try again");
    expect(r.calls()[1]!.args.at(-1)).toMatch(
      /^Read .*spec\.1\.brief\.md and carry it out\.\n\ntry again$/,
    );
  });

  it("runs a custom command without a shell", async (r) => {
    r.custom();
    r.use("planner", '{ type: other, model: "m; touch pwned" }');
    const j = await r.new();
    expect((await r.f("next", j.id)).harness).toBe("other");
    const out = await r.work(j.id);
    expect(out).toMatchObject({ agent: "other-1", verdict: "ready" });
    const worktree = r.path(`.factory/worktrees/${j.id}`);
    const brief = r.path(`.factory/jobs/${j.id}/spec.1.brief.md`);
    expect(r.calls()[0]!.args).toEqual([
      "--model",
      "m; touch pwned",
      `--dir=${worktree}`,
      `Read ${brief} and carry it out.`,
    ]);
    expect(existsSync(join(worktree, "pwned"))).toBe(false);

    // No session to continue: a new run gets the brief and the message.
    expect((await r.work(j.id, "-m", "again {model}")).agent).toBe("other-2");
    expect(r.calls()[1]!.args.at(-1)).toBe(
      `Read ${brief} and carry it out.\n\nagain {model}`,
    );
    writeFileSync(r.path(`.factory/jobs/${j.id}/spec.1.md`), "spec");
    const args = ["--step", "spec.1", "--verdict", "ready"];
    await r.f("submit", j.id, ...args, "--agent", "other-2");
    expect(r.job(j.id).usage["spec.1"]).toMatchObject({
      agent: "other-2",
      cost: null,
    });
  });

  it("refuses a subagent's step and a stale one", async (r) => {
    const j = await r.new();
    await r.fails("runs in this session", "work", j.id, "--step", "spec.1");
    r.use("planner", PI);
    await r.fails("stale", "work", j.id, "--step", "spec.9");
  });

  it("says when the program is missing", async (r) => {
    r.custom(CUSTOM.replace("[other-agent,", "[no-such-agent,"));
    r.use("planner", "{ type: other, model: x }");
    const j = await r.new();
    const out = await r.failedWork(j.id);
    expect(out.error).toContain("could not start no-such-agent");
  });
});

describe("stopping a worker", () => {
  it("kills the whole process group on timeout", async (r) => {
    const j = await r.piJob();
    const file = join(r.tmp, "pids.json");
    r.plan({ mode: "hang", pids: file });
    const out = await r.failedWork(j.id, "--timeout", "2");
    expect(out.error).toContain("timed out after 2s");
    const started: number[] = JSON.parse(readFileSync(file, "utf8"));
    pids.push(...started);
    await until(() => !started.some(alive));
  });

  it("shows it running, refuses a second, and stops on cancel", async (r) => {
    const j = await r.piJob();
    const { p, started } = await r.hang(j.id);
    expect(await r.live(j.id)).toEqual([
      {
        id: "pi-1",
        name: "planner",
        description: "pi: amazon-bedrock/us.fake-1",
        state: "running",
        note: null,
        nested: false,
      },
    ]);
    await r.fails("still running", "work", j.id, "--step", "spec.1");
    await r.f("cancel", j.id);
    expect(await p.exited).toBe(1);
    expect(await new Response(p.stdout).text()).toContain("cancelled");
    await until(() => !started.some(alive));
  });

  it("takes the harness down when it is signalled", async (r) => {
    const j = await r.piJob();
    const { p, started } = await r.hang(j.id);
    p.kill("SIGTERM");
    expect(await p.exited).toBe(1);
    expect(await new Response(p.stdout).text()).toContain("stopped by SIGTERM");
    await until(() => !started.some(alive));
    expect((await r.live(j.id))[0]!.state).toBe("stopped");
  });

  it("copes with a `work` that was killed outright", async (r) => {
    const j = await r.piJob();
    const { p, started } = await r.hang(j.id);
    p.kill("SIGKILL");
    await p.exited;
    // The harness outlived it, so it is still running.
    expect((await r.live(j.id))[0]!.state).toBe("running");
    await r.fails("still running", "work", j.id, "--step", "spec.1");
    for (const pid of started) process.kill(pid, "SIGKILL");
    await until(() => !started.some(alive));
    expect((await r.live(j.id))[0]).toMatchObject({
      state: "stopped",
      note: "Its process died",
    });
    r.plan({});
    expect((await r.work(j.id)).agent).toBe("pi-2");
  });

  it("cancels a harness whose `work` is gone", async (r) => {
    const j = await r.piJob();
    const { p, started } = await r.hang(j.id);
    p.kill("SIGKILL");
    await p.exited;
    await r.f("cancel", j.id);
    await until(() => !started.some(alive));
  });
});

describe("doctor", () => {
  it("checks harness types, commands and the foreman", async (r) => {
    r.use("planner", "{ type: nope }");
    r.use("foreman", PI);
    r.custom(`x-factory:
  harnesses:
    pi: { command: ["{prompt}"] }
    other: { command: "other-agent {prompt}" }
    bare: { command: [other-agent] }
`);
    const p = await r.spawn([SCRIPT, "doctor"]);
    const errors = (JSON.parse(p.out) as Out).errors.join("\n");
    expect(p.code).toBe(1);
    expect(errors).toContain("'nope' needs x-factory.harnesses.nope.command");
    expect(errors).toContain("the foreman is this session");
    expect(errors).toContain("pi is built in");
    expect(errors).toContain("harnesses.other.command must be a list");
    expect(errors).toContain("harnesses.bare.command must be a list");
  });

  it("warns about a missing program or an unknown model", async (r) => {
    r.custom(CUSTOM.replace("[other-agent,", "[no-such-agent,"));
    r.use("planner", "{ type: other, model: x }");
    r.use("reviewer", "{ type: pi, model: amazon-bedrock/typo }");
    r.use("verifier", "{ type: pi, model: us.fake-1:high }");
    const out = await r.f("doctor");
    expect(out.errors).toEqual([]);
    const warnings = out.warnings.join("\n");
    expect(warnings).toContain("no-such-agent is not on PATH");
    expect(warnings).toContain("workers/reviewer: amazon-bedrock/typo");
    expect(warnings).not.toContain("workers/verifier");
  });
});
