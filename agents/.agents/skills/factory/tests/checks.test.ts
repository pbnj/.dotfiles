// Parallel checks on a stage, with a fake `pi` and fake subagent transcripts.

import { afterAll, describe, expect, test } from "bun:test";
import {
  appendFileSync,
  chmodSync,
  existsSync,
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

const FAKE_PI = `${BUN}
import { appendFileSync, existsSync, writeFileSync } from "node:fs";
const args = process.argv.slice(2);
if (args[0] === "--list-models") {
  console.log("provider        model       context");
  console.log("amazon-bedrock  us.fake-1   1M");
  process.exit(0);
}
const { FAKE_CALLS, FAKE_HANG } = process.env;
appendFileSync(FAKE_CALLS, JSON.stringify(args) + "\\n");
console.log(JSON.stringify({ type: "message_end", message: {
  role: "assistant", model: "us.fake-1", stopReason: "stop",
  content: [{ type: "text", text: "VERDICT: pass" }],
  usage: { input: 10, output: 5, cacheRead: 0, cacheWrite: 0, cost: { total: 0.25 } },
}}));
while (existsSync(FAKE_HANG)) await Bun.sleep(25);
`;

const temps: string[] = [];
afterAll(() => {
  for (const dir of temps) rmSync(dir, { recursive: true, force: true });
});

async function until(done: () => boolean) {
  for (let i = 0; i < 400 && !done(); i++) await Bun.sleep(25);
  expect(done()).toBe(true);
}

interface Check {
  id: string;
  check: string;
  brief: string;
  artifact: string;
  harness: string;
  model: string;
  done: boolean;
  verdict?: string;
  work?: string;
  running?: true;
}
interface Out {
  id: string;
  status: string;
  stage: string;
  step: string;
  worktree: string;
  artifact: string;
  brief: string;
  inline: boolean;
  checks: Check[];
  blocked: { reason: string };
  agent: string;
  check: string;
  errors: string[];
  warnings: string[];
  url: string;
}

const PI = "{ type: pi, model: amazon-bedrock/us.fake-1 }";
const DUAL = `          security:
            prompt: { file: checks/security.md }
            by:
              - { type: claude-code, model: opus }
              - ${PI}
`;

class Repo {
  readonly tmp = realpathSync(mkdtempSync(join(tmpdir(), "factory-checks-")));
  readonly repo = join(this.tmp, "repo");
  readonly env: Record<string, string | undefined> = {
    ...process.env,
    PATH: `${join(this.tmp, "bin")}:${process.env.PATH}`,
    FAKE_CALLS: join(this.tmp, "calls"),
    FAKE_HANG: join(this.tmp, "hang"),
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
      ["pi", FAKE_PI],
      ["gh", `${BUN}process.exit(0);\n`],
    ]) {
      writeFileSync(join(r.tmp, "bin", name!), body!);
      chmodSync(join(r.tmp, "bin", name!), 0o755);
    }
    await r.git(["init", "-q", "-b", "main", r.repo], r.tmp);
    await r.git(["commit", "-q", "--allow-empty", "-m", "init"]);
    await r.f("init");
    for (const file of ["project.md", "stages/ship.md"])
      r.edit(`.factory/${file}`, (t) => t.replaceAll("TODO(init)", "Check"));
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

  async git(args: string[], cwd = this.repo) {
    const p = await this.spawn(["git", ...args], cwd);
    expect(p.code, p.err).toBe(0);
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
  }

  path(rel: string) {
    return join(this.repo, rel);
  }

  read(rel: string) {
    return readFileSync(this.path(rel), "utf8");
  }

  edit(rel: string, change: (text: string) => string) {
    writeFileSync(this.path(rel), change(this.read(rel)));
  }

  /** Replace part of factory.yaml, which must be there. */
  yaml(from: string, to: string) {
    this.edit(".factory/factory.yaml", (t) => {
      expect(t).toContain(from);
      return t.replace(from, to);
    });
  }

  /** Add the two-model security check. */
  dual(extra = DUAL) {
    this.yaml("        checks:\n", `        checks:\n${extra}`);
  }

  async toBuild() {
    const req = join(this.tmp, "req.md");
    writeFileSync(req, "please add a thing");
    const j = await this.f("new", "--title", "Thing", "--request-file", req);
    const spec = await this.f("next", j.id);
    writeFileSync(spec.artifact, "the spec");
    await this.f("submit", j.id, "--step", "spec.1", "--verdict", "ready");
    return this.f("approve", j.id);
  }

  /** Commit, finish the build and ask for the checks. */
  async build(j: Out) {
    appendFileSync(join(j.worktree, "code.txt"), "x\n");
    await this.git(["add", "-A"], j.worktree);
    await this.git(["commit", "-q", "-m", "work"], j.worktree);
    const at = await this.f("next", j.id);
    writeFileSync(at.artifact, "built it");
    await this.f("submit", j.id, "--step", at.step, "--verdict", "done");
    return this.f("next", j.id);
  }

  async toReview() {
    return this.build(await this.toBuild());
  }

  /** The submit arguments for one check, with its result written. */
  result(at: Out, id: string, verdict: string, ...args: string[]): string[] {
    const check = at.checks.find((c) => c.id === id)!;
    writeFileSync(check.artifact, `findings of ${id} on ${at.step}`);
    return this.submit(at, id, verdict, ...args);
  }

  submit(at: Out, id: string, verdict: string, ...args: string[]) {
    const to = ["submit", at.id, "--step", at.step, "--check", id];
    return [...to, "--verdict", verdict, ...args];
  }

  report(at: Out, id: string, verdict: string, ...args: string[]) {
    return this.f(...this.result(at, id, verdict, ...args));
  }

  job(id: string) {
    return JSON.parse(this.read(`.factory/jobs/${id}/job.json`));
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

  transcript(agent: string, extra: Record<string, unknown> = {}) {
    const dir = join(this.tmp, "claude/projects/p/s/subagents");
    mkdirSync(dir, { recursive: true });
    const row = {
      type: "assistant",
      timestamp: "2026-01-01T00:00:00.000Z",
      message: {
        id: agent,
        model: "claude-opus-5-6",
        stop_reason: "tool_use",
        usage: { input_tokens: 1000, output_tokens: 100 },
        content: [],
      },
    };
    writeFileSync(join(dir, `agent-${agent}.jsonl`), JSON.stringify(row));
    writeFileSync(join(dir, `agent-${agent}.meta.json`), JSON.stringify(extra));
  }

  /** Start the server, read one `factory` event, and fetch some artifacts. */
  async dashboard(...paths: string[]) {
    const { url } = await this.f("dashboard", "--no-open");
    try {
      const abort = new AbortController();
      const res = await fetch(`${url}events`, { signal: abort.signal });
      const reader = res.body!.getReader();
      let text = "";
      let found: RegExpExecArray | null = null;
      while (!found) {
        const { value, done } = await reader.read();
        expect(done).toBe(false);
        text += new TextDecoder().decode(value);
        found = /^event: factory\ndata: (.*)\n\n/m.exec(text);
      }
      abort.abort();
      const fetched = await Promise.all(
        paths.map(async (p) => {
          const got = await fetch(`${url}${p}`);
          return { status: got.status, text: await got.text() };
        }),
      );
      return { data: JSON.parse(found[1]!), fetched };
    } finally {
      await this.f("dashboard", "--stop");
    }
  }
}

const it = (name: string, body: (r: Repo) => Promise<void>) =>
  test.concurrent(name, async () => body(await Repo.create()), 60_000);

describe("planning and briefs", () => {
  it("gives one run per check, with its own brief and file", async (r) => {
    const at = await r.toReview();
    expect(at.inline).toBe(false);
    expect(at).not.toHaveProperty("brief");
    expect(at.checks.map((c) => [c.id, c.harness, c.model, c.done])).toEqual([
      ["behavior", "claude-code", "inherit", false],
      ["quality", "claude-code", "inherit", false],
    ]);
    const dir = r.path(`.factory/jobs/${at.id}`);
    const [behavior, quality] = at.checks;
    expect(behavior!.artifact).toBe(`${dir}/review.1.behavior.md`);
    expect(behavior!.brief).toBe(`${dir}/review.1.behavior.brief.md`);
    const text = readFileSync(behavior!.brief, "utf8");
    const order = [
      "# Verifier",
      "# Stage: review (review.1)",
      "# Your check: behavior",
      "acceptance criteria",
      "# Other checks",
      "# About this project",
      "# Job",
      `Write your result to ${behavior!.artifact}`,
    ].map((part) => text.indexOf(part));
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(order).not.toContain(-1);
    expect(text).not.toContain("quality");
    expect(text).not.toContain("`waiting`");
    expect(readFileSync(quality!.brief, "utf8")).toContain("# Reviewer");
  });

  it("names a check's runs and passes models through", async (r) => {
    r.dual();
    r.dual(`          twice:
            prompt: { file: checks/ui.md }
            by: [{ model: sonnet }, { model: opus }]
`);
    const at = await r.toReview();
    expect(at.checks.map((c) => [c.id, c.model, Boolean(c.work)])).toEqual([
      ["twice-claude-code-1", "sonnet", false],
      ["twice-claude-code-2", "opus", false],
      ["security-claude-code", "opus", false],
      ["security-pi", "amazon-bedrock/us.fake-1", true],
      ["behavior", "inherit", false],
      ["quality", "inherit", false],
    ]);
    expect(at.checks[3]!.work).toBe(
      `factory work ${at.id} --step review.1 --check security-pi`,
    );
  });

  it("keeps the list the step started with", async (r) => {
    const j = await r.toBuild();
    r.yaml("          quality:\n", "          renamed:\n");
    const at = await r.build(j);
    // The job's own blueprint, not today's factory.yaml.
    expect(at.checks.map((c) => c.id)).toEqual(["behavior", "quality"]);
    r.yaml("            worker: verifier\n", "            by: [{}]\n");
    expect((await r.f("next", j.id)).checks.map((c) => c.id)).toEqual([
      "behavior",
      "quality",
    ]);
  });
});

describe("submitting", () => {
  it("lets the script combine the verdicts", async (r) => {
    const at = await r.toReview();
    const step = ["--step", "review.1"];
    await r.fails(
      "pass --check",
      "submit",
      at.id,
      ...step,
      "--verdict",
      "pass",
    );
    let out = await r.report(at, "behavior", "pass");
    expect([out.stage, out.checks.map((c) => c.done)]).toEqual([
      "review",
      [true, false],
    ]);
    out = await r.report(at, "quality", "changes_requested");
    expect([out.stage, out.step]).toEqual(["build", "build.2"]);
    const combined = r.read(`.factory/jobs/${at.id}/review.1.md`);
    expect(combined).toStartWith("# review.1: changes_requested\n");
    expect(combined.indexOf("## quality")).toBeLessThan(
      combined.indexOf("## behavior"),
    );
    expect(combined).toContain("findings of behavior on review.1");
    expect(r.job(at.id).rework).toEqual({ review: 1 });
    const results = r.job(at.id).results;
    expect(results.at(-1)).toMatchObject({
      step: "review.1",
      verdict: "changes_requested",
      passed: false,
    });
    expect((await r.f("next", at.id)).brief).toBeDefined();

    // A redone review runs every check again.
    const again = await r.build(out);
    expect(again.step).toBe("review.2");
    expect(again.checks.map((c) => c.done)).toEqual([false, false]);
    const brief = readFileSync(again.checks[0]!.brief, "utf8");
    expect(brief).toContain("review.1.md");
    expect(brief).not.toContain("review.2.quality");
    await r.report(again, "behavior", "pass");
    expect((await r.report(again, "quality", "pass")).stage).toBe("ship");
  });

  it("refuses what it can't count", async (r) => {
    const at = await r.toReview();
    await r.fails("no check 'nope'", ...r.submit(at, "nope", "pass"));
    await r.fails("missing result file", ...r.submit(at, "quality", "pass"));
    writeFileSync(at.checks[1]!.artifact, "  \n");
    await r.fails("missing result file", ...r.submit(at, "quality", "pass"));
    await r.fails("not one of", ...r.result(at, "quality", "waiting"));
    await r.fails("--message", ...r.result(at, "quality", "blocked"));
    await r.report(at, "quality", "pass");
    await r.fails("already has a verdict", ...r.result(at, "quality", "pass"));
    await r.fails(
      "stale",
      ...r.result({ ...at, step: "review.9" }, "behavior", "pass"),
    );
  });

  it("holds every run to the commit the step began on", async (r) => {
    const at = await r.toReview();
    appendFileSync(join(at.worktree, "code.txt"), "edit\n");
    await r.fails("read-only", ...r.result(at, "quality", "pass"));
    await r.git(["commit", "-qam", "sneaked in"], at.worktree);
    await r.fails("read-only", ...r.result(at, "quality", "pass"));
    expect(r.job(at.id).checks["review.1"][1].verdict).toBeNull();
  });

  it("won't combine a result that changed afterwards", async (r) => {
    const at = await r.toReview();
    await r.report(at, "behavior", "changes_requested");
    writeFileSync(at.checks[0]!.artifact, "all fine, actually");
    await r.fails(
      "the result of behavior changed",
      ...r.result(at, "quality", "pass"),
    );
    expect(r.job(at.id).stage).toBe("review");
    writeFileSync(at.checks[0]!.artifact, "findings of behavior on review.1");
    expect((await r.report(at, "quality", "pass")).stage).toBe("build");
  });

  it("blocks after the others finish, and starts over on retry", async (r) => {
    const at = await r.toReview();
    let out = await r.report(at, "behavior", "blocked", "-m", "a database");
    expect(out.status).toBe("running");
    out = await r.report(at, "quality", "pass");
    expect(out.status).toBe("blocked");
    expect(out.blocked.reason).toBe("behavior is blocked: a database");
    expect((await r.live(at.id)).map((w) => [w.id, w.state, w.note])).toEqual([
      ["behavior", "blocked", "a database"],
      ["quality", "done", null],
    ]);
    out = await r.f("retry", at.id, "-m", "use sqlite");
    expect(out.step).toBe("review.2");
    expect(out.checks.map((c) => c.done)).toEqual([false, false]);
    const brief = (await r.f("next", at.id)).checks[0]!.brief;
    expect(readFileSync(brief, "utf8")).toContain("use sqlite");
  });

  it("lets a request for changes win over a blocked run", async (r) => {
    const at = await r.toReview();
    await r.report(at, "behavior", "blocked", "-m", "a database");
    const out = await r.report(at, "quality", "changes_requested");
    expect([out.status, out.stage]).toEqual(["running", "build"]);
  });

  it("moves the job once when the last two arrive together", async (r) => {
    const at = await r.toReview();
    const both = at.checks.map((c) => r.result(at, c.id, "changes_requested"));
    const done = await Promise.all(
      both.map((args) => r.spawn([SCRIPT, ...args])),
    );
    expect(done.map((p) => p.code)).toEqual([0, 0]);
    const job = r.job(at.id);
    expect([job.step, job.rework.review]).toEqual(["build.2", 1]);
    expect(
      job.results.filter((x: { step: string }) => x.step === "review.1"),
    ).toHaveLength(1);
  });

  it("can ask the user about the combined result", async (r) => {
    r.yaml(
      "        file: stages/review.md # what applies to every check\n",
      "        file: stages/review.md\n" +
        "      gates:\n" +
        "        pr_approval:\n" +
        "          prompt: Ship it?\n" +
        "          outputs: approve or reject\n" +
        "          x-factory: { opensOn: [pass] }\n",
    );
    r.yaml(
      "x-factory: { events: [pass] }",
      "x-factory: { events: [pr_approval.approve, pr_approval.reject] }",
    );
    const at = await r.toReview();
    await r.report(at, "behavior", "pass");
    const out = await r.report(at, "quality", "pass");
    expect(out.status).toBe("awaiting_gate");
    expect(r.job(at.id).gate.artifact).toEndWith("review.1.md");
    expect((await r.f("approve", at.id)).stage).toBe("ship");
  });

  it("wants a separate worker for each check", async (r) => {
    const at = await r.toReview();
    const attach = ["attach", at.id, "--step", "review.1", "--agent", "a1"];
    await r.fails("pass --check", ...attach);
    await r.f(...attach, "--check", "behavior");
    await r.fails("worker of behavior", ...attach, "--check", "quality");
    await r.fails(
      "worker of behavior",
      ...r.result(at, "quality", "pass", "--agent", "a1"),
    );
    const spec = ["--step", "spec.1", "--check", "quality"];
    await r.fails("stale", "attach", at.id, ...spec, "--agent", "a2");
  });

  it("refuses --check on a stage without checks", async (r) => {
    const j = await r.toBuild();
    const args = ["--step", "build.1", "--check", "quality"];
    await r.fails("has no checks", "attach", j.id, ...args, "--agent", "a");
    await r.fails("has no checks", "work", j.id, ...args);
  });
});

describe("mixed agents", () => {
  it("runs pi beside subagents and totals what they used", async (r) => {
    r.dual();
    const at = await r.toReview();
    expect((await r.live(at.id)).map((w) => [w.id, w.state, w.note])).toEqual(
      at.checks.map((c) => [c.id, "waiting", "Not started"]),
    );
    r.transcript("a1", { description: "Security" });
    r.transcript("kid", { parentAgentId: "a1", agentType: "Explore" });
    const attach = ["attach", at.id, "--step", "review.1", "--agent", "a1"];
    await r.f(...attach, "--check", "security-claude-code");

    writeFileSync(r.env.FAKE_HANG!, "");
    const work = ["work", at.id, "--step", "review.1", "--check"];
    await r.fails("pass --check", "work", at.id, "--step", "review.1");
    await r.fails("runs in this session", ...work, "quality");
    const p = r.start([SCRIPT, ...work, "security-pi"]);
    await until(() => existsSync(r.env.FAKE_CALLS!));
    await r.fails("still running on security-pi", ...work, "security-pi");
    const seen = await r.f("next", at.id);
    expect(seen.checks.map((c) => Boolean(c.running))).toEqual([
      false,
      true,
      false,
      false,
    ]);
    await r.fails("still running", ...r.result(at, "security-pi", "pass"));
    const live = await r.live(at.id);
    expect(live.map((w) => [w.id, w.state, w.nested])).toEqual([
      ["security-claude-code", "running", false],
      ["kid", "running", true],
      ["security-pi", "running", false],
      ["behavior", "waiting", false],
      ["quality", "waiting", false],
    ]);
    expect(live[2]!.description).toBe("pi: amazon-bedrock/us.fake-1");
    rmSync(r.env.FAKE_HANG!);
    expect(await p.exited).toBe(0);
    expect(await new Response(p.stdout).json()).toMatchObject({
      agent: "pi-1",
      check: "security-pi",
      verdict: "pass",
    });

    await r.report(at, "security-claude-code", "changes_requested");
    await r.fails("already has a verdict", ...work, "security-claude-code");
    // The agent that `work` recorded needs no --agent.
    await r.report(at, "security-pi", "pass");
    expect((await r.live(at.id))[0]).toMatchObject({
      state: "done",
      problems: true,
      note: "Found problems",
    });
    r.transcript("a2");
    await r.report(at, "behavior", "pass", "--agent", "a2");

    // One run's cost is still to come, so the step has no total.
    const early = await r.dashboard();
    const step = early.data.jobs[0].steps.at(-1);
    expect(step.usage).toMatchObject({ input: 2010, cost: null });
    expect(step.checks.map((c: Check) => [c.id, c.verdict])).toEqual([
      ["security-claude-code", "changes_requested"],
      ["security-pi", "pass"],
      ["behavior", "pass"],
      ["quality", null],
    ]);
    const workers = early.data.workers as { name: string; stages: string[] }[];
    expect(workers.find((w) => w.name === "verifier")!.stages).toEqual([
      "review",
    ]);

    r.transcript("a3");
    await r.report(at, "quality", "pass", "--agent", "a3");
    const base = `artifact/${at.id}/review.1`;
    const { data, fetched } = await r.dashboard(
      base,
      `${base}/security-pi`,
      `${base}/nope`,
      `${base}/..%2Fjob.json`,
      `artifact/${at.id}/review.2/behavior`,
    );
    const done = data.jobs[0].steps.find(
      (s: { step: string }) => s.step === "review.1",
    );
    expect(done.usage.cost).toBeGreaterThan(0.25);
    expect(done.checks[1]).toMatchObject({
      harness: "pi",
      worker: "reviewer",
      text: "findings of security-pi on review.1",
      usage: { model: "us.fake-1", cost: 0.25 },
    });
    expect(fetched.map((x) => x.status)).toEqual([200, 200, 404, 404, 404]);
    expect(fetched[1]!.text).toBe("findings of security-pi on review.1");
  });

  it("gives two pi runs their own sessions", async (r) => {
    r.dual(`          security:
            prompt: { file: checks/security.md }
            by: [${PI}, ${PI}]
`);
    const at = await r.toReview();
    const work = ["work", at.id, "--step", "review.1", "--check"];
    const out = await Promise.all([
      r.f(...work, "security-pi-1"),
      r.f(...work, "security-pi-2"),
    ]);
    expect(new Set(out.map((o) => o.agent)).size).toBe(2);
    const sessions = readFileSync(r.env.FAKE_CALLS!, "utf8")
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l) as string[])
      .map((a) => a[a.indexOf("--session-id") + 1]);
    expect(new Set(sessions).size).toBe(2);
    // A message continues that check's session, not the other's.
    const again = await r.f(...work, "security-pi-1", "-m", "write it down");
    expect(again.agent).toBe(out[0]!.agent);
  });

  it("stops a check's worker when the job is cancelled", async (r) => {
    r.dual(`          security:
            prompt: { file: checks/security.md }
            by: [${PI}]
`);
    const at = await r.toReview();
    writeFileSync(r.env.FAKE_HANG!, "");
    const args = ["--step", "review.1", "--check", "security"];
    const p = r.start([SCRIPT, "work", at.id, ...args]);
    await until(() => existsSync(r.env.FAKE_CALLS!));
    await r.f("cancel", at.id);
    expect(await p.exited).toBe(1);
  });
});

describe("doctor", () => {
  const errors = async (r: Repo) => {
    const p = await r.spawn([SCRIPT, "doctor"]);
    return (JSON.parse(p.out) as Out).errors.join("\n");
  };

  it("accepts the template and the extra checks", async (r) => {
    r.dual();
    r.dual(`          ui: { prompt: { file: checks/ui.md }, worker: verifier }
`);
    const out = await r.f("doctor");
    expect(out.errors).toEqual([]);
    expect(out.warnings.join()).not.toContain("check security");
  });

  it("catches bad checks", async (r) => {
    r.dual(`          Bad.Name: { prompt: { file: checks/none.md } }
          typo: { prompt: { file: checks/ui.md }, bye: [] }
          who: { prompt: { file: ../outside.md }, worker: nobody }
          boss: { prompt: { file: checks/ui.md }, worker: foreman }
          empty: { prompt: { file: checks/ui.md }, by: [] }
          odd: { prompt: { file: checks/ui.md }, by: [{ type: nope }, pi, { modle: x }] }
          todo: { prompt: { file: checks/todo.md } }
          text: { prompt: just words }
`);
    writeFileSync(r.path(".factory/checks/todo.md"), "TODO(init)");
    writeFileSync(r.path("outside.md"), "x");
    r.yaml("        readOnly: true\n        # Each", "        # Each");
    r.yaml("events: [changes_requested], rework", "events: [redo], rework");
    const all = await errors(r);
    for (const text of [
      "checks need x-factory.readOnly",
      "a transition or gate for 'changes_requested'",
      "check Bad.Name: use lowercase",
      "checks/none.md not found",
      "check typo: unknown key 'bye'",
      "../outside.md not found",
      "unknown worker 'nobody'",
      "check boss: the foreman",
      "check empty: by must be a non-empty list",
      "harness type 'nope' needs",
      "check odd: each entry in by",
      "check odd: unknown key 'modle'",
      "checks/todo.md still has TODO(init)",
      "check text: needs prompt",
    ])
      expect(all).toContain(text);
  });

  it("refuses an empty list of checks", async (r) => {
    r.edit(".factory/factory.yaml", (t) =>
      t.replace(
        /        checks:\n[\s\S]*?(?=      to:)/,
        "        checks: {}\n",
      ),
    );
    expect(await errors(r)).toContain("must name at least one check");
  });

  it("warns about a check's model as about a worker's", async (r) => {
    r.dual(`          security:
            prompt: { file: checks/security.md }
            by: [{ type: pi, model: amazon-bedrock/typo }]
`);
    const out = await r.f("doctor");
    expect(out.warnings.join()).toContain(
      "stage review check security: amazon-bedrock/typo",
    );
  });
});
