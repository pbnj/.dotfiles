// Finds mistakes in .factory/ before a job trips over them.

import { readFileSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import Ajv from "ajv/dist/2020";
import {
  ASSETS,
  type Factory,
  FactoryError,
  edges,
  ext,
  gateChoices,
  gates,
  isFile,
} from "./core";
import { BUILTIN_VERDICTS } from "./engine";

function schemaChecker() {
  const ajv = new Ajv({ strict: false, allErrors: true });
  // common.schema.json points here for imports, which this runner rejects anyway.
  // Ajv resolves every reference up front, so it needs a stand-in.
  ajv.addSchema(
    { $defs: { source: {}, sourcePath: {} } },
    "import.schema.json",
  );
  for (const kind of ["common", "factory", "worker", "automation"]) {
    const file = `${kind}.schema.json`;
    ajv.addSchema(
      JSON.parse(readFileSync(join(ASSETS, "ofs-schemas", file), "utf8")),
      file,
    );
  }
  return (
    kind: "factory" | "worker" | "automation",
    data: unknown,
    where: string,
  ) => {
    const check = ajv.getSchema(`${kind}.schema.json`)!;
    if (check(data)) return [];
    return (check.errors ?? []).map((e) => {
      const extra = e.params.additionalProperty ?? e.params.unevaluatedProperty;
      const detail = extra ? ` ('${extra}')` : "";
      return `${where}: ${e.instancePath.slice(1) || "(top level)"}: ${e.message}${detail}`;
    });
  };
}

export function diagnose(f: Factory): string[] {
  const cfg = f.config();
  const schema = schemaChecker();
  const errs = schema("factory", cfg, "factory.yaml");
  if (errs.length) return errs; // the checks below rely on the right shape
  const bp = cfg.blueprint;
  if (!bp || "extends" in bp)
    return ["factory.yaml: this runner needs an inline blueprint"];
  const { stages } = bp;

  /** Load a markdown definition, turning a parse failure into a finding. */
  const load = <T>(read: () => T): T | null => {
    try {
      return read();
    } catch (e) {
      if (!(e instanceof FactoryError)) throw e;
      errs.push(e.message);
      return null;
    }
  };

  const roles = new Map<string, string | undefined>();
  for (const name of f.names("workers")) {
    const at = `workers/${name}`;
    const worker = load(() => f.worker(name));
    if (!worker) continue;
    errs.push(...schema("worker", worker.meta, at));
    if ("extends" in worker.meta || "spawnableBy" in worker.meta) {
      errs.push(`${at}: extends and spawnableBy are not supported here`);
    }
    if (!worker.body) errs.push(`${at}: empty prompt`);
    roles.set(name, worker.meta.workerRole);
  }
  const foremen = [...roles]
    .filter(([, role]) => role === "foreman")
    .map(([name]) => name);
  if (foremen.length !== 1 || foremen[0] !== bp.worker) {
    const found = foremen.join(", ") || "none";
    errs.push(
      `exactly one foreman is required and must be blueprint.worker; found ${found}`,
    );
  }

  const start = edges(bp.start);
  if (start.length !== 1 || !stages[start[0]!.stage]) {
    errs.push("blueprint.start.to must name one existing stage");
  }
  const { maxRework = 3, ...policy } = ext(cfg);
  const merge = policy.merge ?? {};
  // YAML 1.2 reads `yes` and `no` as strings, and both are truthy.
  const flag = (value: unknown, where: string) => {
    if (value !== undefined && typeof value !== "boolean") {
      errs.push(`${where} must be true or false`);
    }
  };
  flag(merge.allowNoChecks, "x-factory.merge.allowNoChecks");
  if (merge.ignoreChecks != null && !Array.isArray(merge.ignoreChecks)) {
    errs.push("x-factory.merge.ignoreChecks must be a list");
  }
  if (!["github_review", "gate"].includes(merge.approval ?? "github_review")) {
    errs.push("x-factory.merge.approval must be github_review or gate");
  }
  if (!["squash", "merge", "rebase"].includes(merge.method ?? "squash")) {
    errs.push("x-factory.merge.method must be squash, merge or rebase");
  }
  if (!Number.isInteger(maxRework) || maxRework < 0) {
    errs.push("x-factory.maxRework must be a whole number");
  }

  for (const [name, s] of Object.entries(stages)) {
    const at = `stage ${name}`;
    if (/[\s.]/.test(name) || ["start", "end", "foreman"].includes(name)) {
      errs.push(`${at}: name cannot be reserved or contain spaces or dots`);
    }
    if (!("prompt" in s)) {
      errs.push(
        `${at}: nested and imported scopes are not supported by this runner`,
      );
      continue;
    }
    if (!roles.has(s.worker)) errs.push(`${at}: unknown worker '${s.worker}'`);
    if (typeof s.prompt === "object") {
      const path = resolve(f.dir, s.prompt.file);
      if (!path.startsWith(f.dir + sep) || !isFile(path)) {
        errs.push(`${at}: prompt file ${s.prompt.file} not found in .factory/`);
      } else if (readFileSync(path, "utf8").includes("TODO(init)")) {
        errs.push(`${at}: ${s.prompt.file} still has TODO(init) placeholders`);
      }
    }
    flag(ext(s).commits, `${at}: x-factory.commits`);
    flag(ext(s).readOnly, `${at}: x-factory.readOnly`);
    for (const e of edges(s)) {
      flag(e.rework, `${at}: x-factory.rework`);
      flag(e.freshBranch, `${at}: x-factory.freshBranch`);
    }
    for (const r of ext(s).requires ?? []) {
      if (!stages[r]) errs.push(`${at}: requires unknown stage '${r}'`);
    }
    for (const e of edges(s)) {
      if (e.stage !== "end" && !stages[e.stage]) {
        errs.push(`${at}: transition to unknown stage '${e.stage}'`);
      }
      if (!e.events.length)
        errs.push(`${at}: transition to ${e.stage} needs x-factory.events`);
    }
    const events = edges(s).flatMap((e) => e.events);
    for (const v of new Set(events)) {
      if (events.indexOf(v) !== events.lastIndexOf(v))
        errs.push(`${at}: event '${v}' is used twice`);
      if (BUILTIN_VERDICTS.includes(v))
        errs.push(`${at}: '${v}' is a built-in verdict`);
    }
    const expected = new Set<string>();
    for (const [gate, g] of gates(s)) {
      const opens = ext(g).opensOn ?? [];
      if (!opens.length)
        errs.push(`${at}: gate ${gate} needs x-factory.opensOn`);
      for (const v of opens) {
        if (events.includes(v)) {
          errs.push(
            `${at}: '${v}' both opens gate ${gate} and has a direct transition`,
          );
        }
      }
      for (const c of gateChoices(g)) expected.add(`${gate}.${c}`);
    }
    const actual = new Set(events.filter((v) => v.includes(".")));
    for (const v of expected.difference(actual))
      errs.push(`${at}: no transition for ${v}`);
    for (const v of actual.difference(expected))
      errs.push(`${at}: ${v} is not a gate choice`);
    if (ext(s).action === "merge" && !events.includes("merged")) {
      errs.push(`${at}: a merge stage needs a \`merged\` transition`);
    }
  }
  if (
    merge.approval === "gate" &&
    !Object.values(stages).some((s) => s.gates?.merge_approval)
  ) {
    errs.push(
      "x-factory.merge.approval is gate, but no stage has a merge_approval gate",
    );
  }

  // Every stage a job can reach must also be able to finish.
  const reach = (from: string, seen = new Set<string>()): Set<string> => {
    if (seen.has(from)) return seen;
    seen.add(from);
    const s = stages[from];
    if (s) for (const e of edges(s)) reach(e.stage, seen);
    return seen;
  };
  for (const name of start.flatMap((e) => [...reach(e.stage)])) {
    if (stages[name] && !reach(name).has("end"))
      errs.push(`stage ${name}: cannot reach end`);
  }

  for (const name of f.names("automations")) {
    const at = `automations/${name}`;
    const automation = load(() => f.automation(name));
    if (!automation) continue;
    const { meta, body } = automation;
    errs.push(...schema("automation", meta, at));
    if (!body) errs.push(`${at}: empty prompt`);
    if (meta.stage && !stages[meta.stage])
      errs.push(`${at}: unknown stage '${meta.stage}'`);
    if (meta.worker && meta.worker !== bp.worker) {
      errs.push(`${at}: can only target the foreman or a stage`);
    }
  }
  return errs;
}
