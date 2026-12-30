// The data behind `factory visualize`. The page itself is assets/dashboard/index.html.

import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  ASSETS,
  type Factory,
  type Job,
  OPEN,
  edges,
  ext,
  gates,
  now,
  pickModel,
  writeAtomic,
} from "./core";
import { type Usage, loadPrices } from "./usage";

const TEXT_LIMIT = 20_000;

interface Segment {
  state: "working" | "you" | "external";
  start: string;
  end: string | null;
}
interface Step {
  step: string;
  stage: string;
  worker: string;
  redo: boolean;
  verdict: string | null;
  passed: boolean | null;
  artifact: string | null;
  text: string | null;
  usage: Usage | null;
  segments: Segment[];
}

function readText(path: string) {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    return null;
  }
  return text.length <= TEXT_LIMIT
    ? text
    : `${text.slice(0, TEXT_LIMIT)}\n\n[cut here; open the file for the rest]`;
}

/** Turn the event log into one record per stage visit, with timed segments. */
function jobSteps(job: Job): Step[] {
  const steps: Step[] = [];
  const results = new Map(job.results.map((r) => [r.step, r]));
  let segment: Segment | null = null;
  let redo = false;
  const change = (state: Segment["state"] | null, at: string) => {
    if (segment) segment.end = at;
    segment = state && { state, start: at, end: null };
    if (segment) steps.at(-1)?.segments.push(segment);
  };
  for (const { event, at, step } of job.history) {
    if (event === "enter" && step) {
      const stage = step.slice(0, step.lastIndexOf("."));
      const result = results.get(step);
      steps.push({
        step,
        stage,
        worker: job.blueprint.stages[stage]?.worker ?? "unknown",
        redo,
        verdict: result?.verdict ?? null,
        passed: result?.passed ?? null,
        artifact: result?.artifact ?? null,
        text:
          result && OPEN.includes(job.status)
            ? readText(result.artifact)
            : null,
        usage: job.usage[step] ?? null,
        segments: [],
      });
      change("working", at);
      redo = false;
    } else if (event === "result" && step)
      redo = results.get(step)?.passed === false;
    else if (event === "waiting") change("external", at);
    else if (event === "resumed") change("working", at);
    else if (event === "gate_opened" || event === "blocked") change("you", at);
    else if (event === "done" || event === "cancelled") change(null, at);
  }
  return steps;
}

function approvals(job: Job) {
  let opened: string | null = null;
  return job.history.flatMap((h) => {
    if (h.event === "gate_opened") opened = h.at;
    if (h.event !== "decision") return [];
    return [
      {
        at: h.at,
        opened,
        gate: h.gate,
        choice: h.choice,
        message: h.message ?? null,
      },
    ];
  });
}

function jobData(f: Factory, job: Job) {
  const {
    id,
    title,
    source,
    status,
    stage,
    step,
    created,
    updated,
    branch,
    note,
    messages,
  } = job;
  const g = job.gate;
  return {
    ...{
      id,
      title,
      source,
      status,
      stage,
      step,
      created,
      updated,
      branch,
      note,
      messages,
    },
    ended: OPEN.includes(status) ? null : (job.history.at(-1)?.at ?? null),
    prs: [...job.pastPrs, ...(job.pr ? [job.pr] : [])].map((p) => p.url),
    gate:
      status === "awaiting_gate" && g && stage
        ? {
            name: g.name,
            choices: g.choices,
            artifact: g.artifact,
            prompt: job.blueprint.stages[stage]?.gates?.[g.name]?.prompt,
          }
        : null,
    blocked: status === "blocked" ? (job.blocked?.reason ?? null) : null,
    steps: jobSteps(job),
    approvals: approvals(job),
    request: readText(join(f.jobDir(job), "request.md")),
  };
}

function build(f: Factory) {
  const cfg = f.config();
  const bp = cfg.blueprint;
  const stages = Object.entries(bp.stages).map(([name, s]) => ({
    name,
    worker: s.worker,
    gates: gates(s).map(([gate, g]) => ({
      name: gate,
      opensOn: ext(g).opensOn ?? [],
    })),
    to: edges(s).map((e) => ({
      stage: e.stage,
      events: e.events,
      rework: Boolean(e.rework),
    })),
  }));
  const { asOf, source } = loadPrices();
  return {
    name: cfg.name,
    root: f.root,
    generated: now(),
    start: edges(bp.start)[0]?.stage,
    foreman: bp.worker,
    stages,
    workers: f.names("workers").map((name) => {
      const { meta } = f.worker(name);
      return {
        name,
        description: meta.description,
        model: pickModel(meta) ?? pickModel(cfg.workerDefaults),
        stages: stages.filter((s) => s.worker === name).map((s) => s.name),
      };
    }),
    automations: f.names("automations").map((name) => {
      const { meta } = f.automation(name);
      const triggers = (meta.triggers ?? []).map(
        (t) => t.schedule?.cron ?? `${t.provider}: ${t.event}`,
      );
      return { name, title: meta.displayName, triggers };
    }),
    jobs: f.allJobs().map((j) => jobData(f, j)),
    prices: { asOf, source },
  };
}

export const dashboardDir = (f: Factory) => join(f.dir, "dashboard");

export function writeDashboard(f: Factory) {
  const data = JSON.stringify(build(f));
  const dir = dashboardDir(f);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, ".gitignore"), "*\n");
  copyFileSync(
    join(ASSETS, "dashboard", "index.html"),
    join(dir, "index.html"),
  );
  writeAtomic(join(dir, "data.js"), `window.receiveFactory(${data});\n`);
  return join(dir, "index.html");
}
