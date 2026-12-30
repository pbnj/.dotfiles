// A stage's checks: separate workers that judge the same commit side by side.

import { join } from "node:path";
import {
  type CheckDef,
  type CheckRun,
  type Config,
  type Factory,
  type Job,
  type Stage,
  ext,
} from "./core";
import { type Harness, resolveHarness } from "./harness";
import type { Usage } from "./usage";

export const CHECK_VERDICTS = ["pass", "changes_requested", "blocked"];

export const hasChecks = (stage: Stage) => ext(stage).checks !== undefined;

export const checkWorker = (stage: Stage, def: CheckDef) =>
  def.worker ?? stage.worker;

/** One harness per run: each `by` entry over the worker's own, or just that. */
export function checkHarnesses(
  f: Factory,
  cfg: Config,
  stage: Stage,
  def: CheckDef,
): Harness[] {
  const own = resolveHarness(cfg, f.worker(checkWorker(stage, def)).meta);
  return (
    def.by?.map((entry) =>
      (entry.type || own.type) === own.type
        ? {
            type: own.type,
            model: entry.model || own.model,
            reasoning: entry.reasoningLevel ?? own.reasoning,
          }
        : resolveHarness(cfg, { harness: entry }),
    ) ?? [own]
  );
}

/** The runs of one visit to a stage, each with its own id and result file. */
export function planRuns(
  f: Factory,
  job: Job,
  stage: Stage,
  step: string,
): CheckRun[] {
  const cfg = f.config();
  const planned = Object.entries(ext(stage).checks ?? {}).flatMap(
    ([check, def]) => {
      const all = checkHarnesses(f, cfg, stage, def);
      return all.map((harness) => ({
        check,
        worker: checkWorker(stage, def),
        harness,
        base: all.length > 1 ? `${check}-${harness.type}` : check,
      }));
    },
  );
  const taken = new Set<string>();
  return planned.map(({ check, worker, harness, base }) => {
    let n = 1;
    let id =
      planned.filter((p) => p.base === base).length > 1 ? `${base}-1` : base;
    while (taken.has(id)) id = `${base}-${++n}`;
    taken.add(id);
    return {
      id,
      check,
      worker,
      type: harness.type,
      model: harness.model,
      reasoning: harness.reasoning,
      agent: null,
      verdict: null,
      note: null,
      artifact: join(f.jobDir(job), `${step}.${id}.md`),
      sha256: null,
      usage: null,
    };
  });
}

/** What the step used in all. One unknown cost makes the total unknown. */
export function totalUsage(runs: CheckRun[]): Usage | null {
  const used = runs.flatMap((r) => (r.usage ? [r.usage] : []));
  if (!used.length) return null;
  const sum = (pick: (u: Usage) => number) =>
    used.reduce((total, u) => total + pick(u), 0);
  const models = [...new Set(used.map((u) => u.model))];
  const known =
    used.length === runs.length && used.every((u) => u.cost !== null);
  return {
    agent: used.map((u) => u.agent).join(", "),
    model: models.length === 1 ? models[0]! : null,
    input: sum((u) => u.input),
    cacheWrite: sum((u) => u.cacheWrite),
    cacheRead: sum((u) => u.cacheRead),
    output: sum((u) => u.output),
    toolCalls: sum((u) => u.toolCalls),
    seconds: sum((u) => u.seconds),
    cost: known ? sum((u) => u.cost!) : null,
    unpriced: [...new Set(used.flatMap((u) => u.unpriced))].sort(),
  };
}
