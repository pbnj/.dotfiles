// Finds mistakes in .factory/ before a job trips over them.

import { readFileSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import Ajv from "ajv/dist/2020";
import {
  ASSETS,
  type CheckDef,
  type Config,
  type Factory,
  FactoryError,
  SHIP_LEVELS,
  type ShipLevel,
  type Stage,
  attempt,
  edges,
  ext,
  gateChoices,
  gates,
  isFile,
} from "./core";
import { checkHarnesses, checkWorker, hasChecks } from "./checks";
import { BUILTIN_VERDICTS } from "./engine";
import { BUILTIN_HARNESSES, SUBAGENT, resolveHarness } from "./harness";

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

/** Mistakes in the commands for other coding agents. */
function harnessErrors(harnesses: unknown) {
  if (harnesses == null) return [];
  const at = "x-factory.harnesses";
  if (typeof harnesses !== "object" || Array.isArray(harnesses))
    return [`${at} must be a mapping`];
  return Object.entries(harnesses).flatMap(([type, h]) => {
    if (BUILTIN_HARNESSES.includes(type))
      return [`${at}.${type}: ${type} is built in and takes no command`];
    if (!/^[\w-]+$/.test(type))
      return [`${at}.${type}: use letters, digits, - and _ only`];
    const command: unknown = h?.command;
    if (
      !Array.isArray(command) ||
      !command.every((a) => typeof a === "string") ||
      !command.some((a) => a.includes("{prompt}"))
    ) {
      return [
        `${at}.${type}.command must be a list of strings containing {prompt}`,
      ];
    }
    return [];
  });
}

/** Things that will stop a worker starting on this machine. */
export function harnessWarnings(f: Factory): string[] {
  const cfg = f.config();
  let listed: Set<string> | null | undefined;
  /** What `pi --list-models` offers, as `model` and `provider/model`. */
  const piModels = () => {
    if (listed !== undefined) return listed;
    const p = attempt(["pi", "--list-models"]);
    if (!p.ok) return (listed = null);
    const rows = p.out.split("\n").slice(1);
    return (listed = new Set(
      rows.flatMap((row) => {
        const [provider, model] = row.trim().split(/\s+/);
        return model ? [model, `${provider}/${model}`] : [];
      }),
    ));
  };
  /** Everything that runs somewhere, and where the setting is. */
  const uses: { where: string; type: string; model: string | null }[] = [];
  for (const name of f.names("workers")) {
    try {
      const harness = resolveHarness(cfg, f.worker(name).meta);
      uses.push({ where: `workers/${name}`, ...harness });
    } catch {
      continue; // already an error
    }
  }
  for (const [name, stage] of Object.entries(cfg.blueprint?.stages ?? {})) {
    for (const [check, def] of Object.entries(ext(stage).checks ?? {})) {
      try {
        for (const harness of checkHarnesses(f, cfg, stage, def))
          uses.push({ where: `stage ${name} check ${check}`, ...harness });
      } catch {
        continue; // already an error
      }
    }
  }
  const found = new Set<string>();
  for (const { where, type, model } of uses) {
    if (type === SUBAGENT) continue;
    const command = cfg["x-factory"]?.harnesses?.[type]?.command;
    const bin = type === "pi" ? "pi" : command?.[0];
    if (!bin) continue;
    if (!Bun.which(bin, { PATH: process.env.PATH ?? "" })) {
      found.add(`${bin} is not on PATH; ${type} workers will fail`);
    } else if (type === "pi" && model) {
      const models = piModels();
      const bare = model.replace(
        /:(off|minimal|low|medium|high|xhigh|max)$/,
        "",
      );
      if (!models) found.add("`pi --list-models` failed; models not checked");
      else if (!models.has(model) && !models.has(bare))
        found.add(`${where}: ${model} is not in \`pi --list-models\``);
    }
  }
  return [...found];
}

const mapping = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** A misspelt key would silently drop part of a check. */
const unknownKeys = (value: object, known: string[], at: string) =>
  Object.keys(value)
    .filter((k) => !known.includes(k))
    .map((k) => `${at}: unknown key '${k}'`);

/** Mistakes in the checks of one stage. */
function checkErrors(
  f: Factory,
  cfg: Config,
  name: string,
  stage: Stage,
  roles: Map<string, string | undefined>,
) {
  const errs: string[] = [];
  const at = `stage ${name}`;
  const checks: unknown = ext(stage).checks;
  if (ext(stage).readOnly !== true)
    errs.push(`${at}: checks need x-factory.readOnly: true`);
  if (ext(stage).action) errs.push(`${at}: a ship stage can't have checks`);
  for (const verdict of ["pass", "changes_requested"]) {
    const handled =
      edges(stage).some((e) => e.events.includes(verdict)) ||
      gates(stage).some(([, g]) => ext(g).opensOn?.includes(verdict));
    if (!handled)
      errs.push(`${at}: checks need a transition or gate for '${verdict}'`);
  }
  if (!mapping(checks) || !Object.keys(checks).length)
    return [...errs, `${at}: x-factory.checks must name at least one check`];
  for (const [check, def] of Object.entries(checks)) {
    const here = `${at} check ${check}`;
    if (!/^[a-z0-9][a-z0-9_-]*$/.test(check))
      errs.push(`${here}: use lowercase letters, digits, - and _ only`);
    if (!mapping(def)) {
      errs.push(`${here}: needs a prompt`);
      continue;
    }
    errs.push(...unknownKeys(def, ["prompt", "worker", "by"], here));
    const { prompt, by } = def as unknown as CheckDef;
    const file: unknown = prompt?.file;
    if (typeof file !== "string") {
      errs.push(`${here}: needs prompt: { file: ... }`);
    } else {
      const path = resolve(f.dir, file);
      if (!path.startsWith(f.dir + sep) || !isFile(path))
        errs.push(`${here}: prompt file ${file} not found in .factory/`);
      else if (readFileSync(path, "utf8").includes("TODO(init)"))
        errs.push(`${here}: ${file} still has TODO(init) placeholders`);
    }
    const worker = checkWorker(stage, def as unknown as CheckDef);
    if (!roles.has(worker)) errs.push(`${here}: unknown worker '${worker}'`);
    else if (worker === cfg.blueprint.worker)
      errs.push(`${here}: the foreman can't run a check`);
    if (by === undefined) continue;
    if (!Array.isArray(by) || !by.length) {
      errs.push(`${here}: by must be a non-empty list`);
      continue;
    }
    for (const entry of by as unknown[]) {
      const keys = ["type", "model", "reasoningLevel"];
      if (
        !mapping(entry) ||
        !Object.values(entry).every((v) => typeof v === "string")
      ) {
        errs.push(`${here}: each entry in by is { ${keys.join(", ")} }`);
        continue;
      }
      errs.push(...unknownKeys(entry, keys, here));
      const type = entry.type as string | undefined;
      if (
        type &&
        !BUILTIN_HARNESSES.includes(type) &&
        !Object.hasOwn(ext(cfg).harnesses ?? {}, type)
      )
        errs.push(
          `${here}: harness type '${type}' needs x-factory.harnesses.${type}.command`,
        );
    }
  }
  return errs;
}

/** `ship` is the level of the job about to start; by default the configured one. */
export function diagnose(f: Factory, ship?: ShipLevel): string[] {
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
    const { type } = resolveHarness(cfg, worker.meta);
    if (
      !BUILTIN_HARNESSES.includes(type) &&
      !Object.hasOwn(ext(cfg).harnesses ?? {}, type)
    ) {
      errs.push(
        `${at}: harness type '${type}' needs x-factory.harnesses.${type}.command`,
      );
    }
    if (name === bp.worker && type !== SUBAGENT) {
      errs.push(
        `${at}: the foreman is this session; set harness: { type: claude-code }`,
      );
    }
  }
  errs.push(...harnessErrors(ext(cfg).harnesses));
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
  const until = policy.ship?.until ?? "deploy";
  if (!SHIP_LEVELS.includes(until)) {
    errs.push(`x-factory.ship.until must be one of ${SHIP_LEVELS.join(", ")}`);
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
      } else if (
        // The ship stage's placeholders are all about the deployment.
        (ext(s).action !== "ship" || (ship ?? until) === "deploy") &&
        readFileSync(path, "utf8").includes("TODO(init)")
      ) {
        errs.push(`${at}: ${s.prompt.file} still has TODO(init) placeholders`);
      }
    }
    if (hasChecks(s)) errs.push(...checkErrors(f, cfg, name, s, roles));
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
    const action: unknown = ext(s).action;
    if (action !== undefined && action !== "ship") {
      errs.push(`${at}: x-factory.action must be ship`);
    }
    if (action === "ship") {
      if (!events.includes("shipped"))
        errs.push(`${at}: a ship stage needs a \`shipped\` transition`);
      // Any other verdict ending the job would skip the check on how far it got.
      for (const e of edges(s)) {
        const skips = e.events.some((v) => v !== "shipped" && !v.includes("."));
        if (e.stage === "end" && skips)
          errs.push(
            `${at}: only \`shipped\` or a gate decision may end the job`,
          );
      }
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

  const notes = join(f.dir, "project.md");
  if (isFile(notes) && readFileSync(notes, "utf8").includes("TODO(init)")) {
    errs.push("project.md still has TODO(init) placeholders");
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
