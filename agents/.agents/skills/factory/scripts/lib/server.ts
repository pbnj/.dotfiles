// The local server behind `factory dashboard`, and how to start and stop it.
//
// It never takes the factory lock: job.json is written atomically, and a viewer
// must not slow down or block the jobs it watches. The user's decisions from the
// page go through the CLI in a separate process, which checks and locks as usual.

import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import {
  closeSync,
  existsSync,
  globSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { get } from "node:http";
import { join } from "node:path";
import {
  ASSETS,
  type Factory,
  FactoryError,
  type Job,
  SKILL,
  isFile,
} from "./core";
import { build } from "./dashboard";
import { liveWorkers } from "./live";
import { parseJson } from "./usage";
import { PRESENCE, alive } from "./wait";

const TICK_MS = 500;
const HEARTBEAT_MS = 15_000;
const IDLE_EXIT_MS = 10 * 60_000;
const START_MS = 10_000;
const BODY_LIMIT = 64 * 1024;
const SCRIPT = join(SKILL, "scripts", "factory.ts");
const PAGE = join(ASSETS, "dashboard", "index.html");
const CSP = [
  "default-src 'none'",
  "style-src 'unsafe-inline'",
  "script-src 'unsafe-inline'",
  "connect-src 'self'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
  "img-src data:",
].join("; ");

interface Health {
  root: string;
  pid: number;
  version: string;
}
interface Server extends Health {
  url: string;
}

const dashboardDir = (f: Factory) => join(f.dir, "dashboard");
const serverFile = (f: Factory) => join(dashboardDir(f), "server.json");

/** Changes with the code or page, so an outdated server gets replaced. */
function skillVersion() {
  const hash = createHash("sha256");
  const files = globSync("scripts/**/*.ts", { cwd: SKILL })
    .sort()
    .map((p) => join(SKILL, p));
  for (const file of [...files, PAGE, join(ASSETS, "prices.json")])
    hash.update(readFileSync(file));
  return hash.digest("hex").slice(0, 12);
}

/** The same port every time for a repository, so open tabs reconnect. */
const stablePort = (root: string) =>
  20_000 + (createHash("sha256").update(root).digest().readUInt32BE() % 20_000);
const address = (port: number) => `http://127.0.0.1:${port}/`;

const saved = (f: Factory) => {
  const path = serverFile(f);
  return isFile(path)
    ? parseJson<{ url: string; pid: number }>(readFileSync(path, "utf8"))
    : null;
};

/** Not fetch: it would send even 127.0.0.1 through HTTP_PROXY. */
const health = (url: string) =>
  new Promise<Health | null>((resolve) => {
    const options = { agent: false, signal: AbortSignal.timeout(1000) };
    get(`${url}health`, options, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (chunk) => (body += chunk));
      res.on("end", () => resolve(parseJson<Health>(body)));
      res.on("error", () => resolve(null));
    }).on("error", () => resolve(null)); // nothing there, or not HTTP
  });

/**
 * The running server for this repository. Its pid comes from /health, so a
 * stale server.json can never get an unrelated process killed.
 */
async function findServer(f: Factory): Promise<Server | null> {
  const file = saved(f);
  if (file && /^http:\/\/127\.0\.0\.1:\d+\/$/.test(file.url)) {
    const h = await health(file.url);
    if (h?.root === f.root && h.pid === file.pid)
      return { ...h, url: file.url };
  }
  // server.json may have been deleted while the server kept running.
  const url = address(stablePort(f.root));
  const h = await health(url);
  return h?.root === f.root ? { ...h, url } : null;
}

async function kill({ pid }: Server) {
  const alive = () => {
    try {
      return process.kill(pid, 0);
    } catch {
      return false;
    }
  };
  if (alive()) process.kill(pid, "SIGTERM");
  for (let i = 0; i < 100 && alive(); i++) await Bun.sleep(50);
  if (alive()) throw new FactoryError(`dashboard (pid ${pid}) did not stop`);
}

export async function stopDashboard(f: Factory) {
  const server = await findServer(f);
  if (server) await kill(server);
  return Boolean(server);
}

/** Reuse the running server, or start one that outlives this command. */
export async function startDashboard(f: Factory) {
  const version = skillVersion();
  let server = await findServer(f);
  if (server?.version === version) return { url: server.url, reused: true };
  if (server) await kill(server);

  const dir = dashboardDir(f);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, ".gitignore"), "*\n");
  const log = join(dir, "server.log");
  const out = openSync(log, "a");
  const from = statSync(log).size;
  // Run the script itself, so the flags in its first line apply.
  const child = spawn(SCRIPT, ["serve-dashboard"], {
    cwd: f.root,
    detached: true,
    stdio: ["ignore", out, out],
  });
  closeSync(out);
  child.unref();
  let failed = false;
  child.on("error", () => (failed = true));
  child.on("exit", (code) => (failed ||= code !== 0));

  const deadline = Date.now() + START_MS;
  while (!failed && Date.now() < deadline) {
    server = await findServer(f);
    // Another command may have won the race to start it; that one will do.
    // Ours counts even if the skill changed while it was starting.
    if (server && (server.pid === child.pid || server.version === version))
      return { url: server.url, reused: server.pid !== child.pid };
    await Bun.sleep(50);
  }
  child.kill();
  const tail = readFileSync(log).subarray(from).toString().slice(-2000).trim();
  throw new FactoryError(
    `the dashboard did not start; ${log} says:\n${tail || "(nothing)"}`,
  );
}

/** Cheap to compute, and different whenever `build` would say something new. */
function signature(f: Factory) {
  const patterns = [
    "factory.yaml",
    "jobs/*/job.json",
    "workers/*/worker.md",
    "automations/*/automation.md",
  ];
  const files = patterns
    .flatMap((p) => globSync(p, { cwd: f.dir }).sort())
    .map((path) => {
      const s = statSync(join(f.dir, path), { throwIfNoEntry: false });
      return `${path}:${s?.mtimeMs}:${s?.size}`;
    });
  // A killed waiter changes nothing on disk, so ask whether each still runs.
  const waiters = globSync(`jobs/*/${PRESENCE}`, { cwd: f.dir })
    .sort()
    .map((path) => `${path}:${alive(join(f.dir, path))}`);
  return [...files, ...waiters].join("\n");
}

type Client = (chunk: string) => void;
const event = (name: string, data: string) =>
  `event: ${name}\ndata: ${data}\n\n`;

/** The latest of everything, pushed to each client when it changes. */
function feed(f: Factory, version: string) {
  const clients = new Set<Client>();
  const send = (chunk: string) => {
    for (const client of clients) client(chunk);
  };
  let jobs: Job[] = [];
  let seen = "";
  let factory: { key: string; data: string } | null = null;
  let workers = "{}";
  let problem: string | null = null;

  function refresh() {
    let failed: string | null = null;
    const step = (fn: () => void) => {
      try {
        fn();
      } catch (e) {
        failed ??= (e as Error).message;
      }
    };
    step(() => {
      const found = signature(f);
      if (found === seen) return;
      const all = f.allJobs();
      const data = { ...build(f, all), version };
      [jobs, seen] = [all, found];
      const key = JSON.stringify({ ...data, generated: null });
      if (key === factory?.key) return;
      factory = { key, data: JSON.stringify(data) };
      send(event("factory", factory.data));
    });
    // Apart from the above: workers move on even while factory.yaml is broken.
    step(() => {
      const next = JSON.stringify(liveWorkers(f, jobs));
      if (next === workers) return;
      workers = next;
      send(event("workers", workers));
    });
    if (failed !== problem) {
      problem = failed;
      send(event("problem", JSON.stringify({ message: problem })));
    }
  }

  return {
    clients,
    refresh,
    heartbeat: () => send(": heartbeat\n\n"),
    add(client: Client) {
      refresh(); // nothing was watched while nobody was listening
      clients.add(client);
      if (factory) client(event("factory", factory.data));
      client(event("workers", workers));
      if (problem)
        client(event("problem", JSON.stringify({ message: problem })));
    },
  };
}

/** A step's or a check's result. The URL only picks an entry, never a path. */
function artifact(f: Factory, id: string, step: string, check?: string) {
  const job = f.allJobs().find((j) => j.id === id);
  const path = check
    ? job?.checks[step]?.find((r) => r.id === check && r.verdict)?.artifact
    : job?.results.findLast((r) => r.step === step)?.artifact;
  return path && isFile(path) ? path : null;
}

class Refused extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}

/** Turn the page's request into CLI arguments. */
function actionArgs(f: Factory, body: unknown) {
  const fields = (body ?? {}) as Record<string, unknown>;
  const text = (name: string) => {
    const value = fields[name];
    if (value === undefined || value === null) return undefined;
    if (typeof value !== "string" || value.includes("\0"))
      throw new Refused(`'${name}' must be text`);
    return value;
  };
  const need = (name: string) => {
    const value = text(name)?.trim();
    if (!value) throw new Refused(`'${name}' is required`);
    return value;
  };
  const action = need("action");
  if (!["approve", "reject", "retry"].includes(action))
    throw new Refused(`unknown action '${action}'`);
  const id = need("job");
  // The CLI also takes the start of an id; the page has to name the job.
  if (!f.allJobs().some((j) => j.id === id))
    throw new Refused(`no job '${id}'`, 404);
  const message = text("message");
  if (action === "reject") need("message");
  const choice = action === "approve" ? text("choice") : undefined;
  // It becomes an argument, so it must not look like an option.
  if (choice !== undefined && !/^\w[\w.-]*$/.test(choice))
    throw new Refused("that is not a choice");
  if (choice === "reject") throw new Refused("use the reject action");
  return [
    action,
    `--step=${need("step")}`,
    ...(action === "retry" ? [] : [`--seen=${need("seen")}`]),
    ...(message ? [`--message=${message}`] : []),
    "--from-dashboard",
    id,
    ...(choice ? [choice] : []),
  ];
}

/** Run the CLI without blocking: it may wait for the lock or fetch from git. */
async function runCli(f: Factory, args: string[]) {
  const p = Bun.spawn([SCRIPT, ...args], {
    cwd: f.root,
    stdin: "ignore",
    stderr: "pipe",
  });
  const [out, err, code] = await Promise.all([
    new Response(p.stdout).text(),
    new Response(p.stderr).text(),
    p.exited,
  ]);
  if (code === 0) return JSON.parse(out) as unknown;
  const at = err.indexOf("error: ");
  if (at < 0) throw new Refused(err.trim().slice(-2000) || "failed", 500);
  throw new Refused(err.slice(at + "error: ".length).trim(), 409);
}

/** `POST /action`: the user's decision, made on the page. */
async function act(f: Factory, req: Request) {
  try {
    // Browsers always send Origin on a POST, so another site cannot pass.
    if (req.headers.get("origin") !== `http://${req.headers.get("host")}`)
      throw new Refused("only the dashboard page can do that", 403);
    const type = req.headers.get("content-type")?.split(";")[0]?.trim();
    if (type?.toLowerCase() !== "application/json")
      throw new Refused("send application/json", 415);
    const bytes = await req.arrayBuffer();
    if (bytes.byteLength > BODY_LIMIT)
      throw new Refused("that message is too long", 413);
    const body = parseJson<unknown>(new TextDecoder().decode(bytes));
    const job = await runCli(f, actionArgs(f, body));
    return { status: 200, body: { ok: true, job } };
  } catch (e) {
    const status = e instanceof Refused ? e.status : 500;
    return { status, body: { ok: false, error: (e as Error).message } };
  }
}

/** The server process: `serve-dashboard`. */
export async function serve(f: Factory) {
  f.config();
  const version = skillVersion();
  const me: Health = { root: f.root, pid: process.pid, version };
  const ours = (h: Health | null) =>
    h?.root === me.root && h.version === me.version;
  const data = feed(f, version);

  const reply = (
    body: BodyInit,
    status = 200,
    type = "text/plain; charset=utf-8",
    headers: Record<string, string> = {},
  ) =>
    new Response(body, {
      status,
      headers: {
        "Content-Type": type,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "no-store",
        ...headers,
      },
    });

  function events(req: Request) {
    let client: Client;
    const drop = () => data.clients.delete(client);
    const stream = new ReadableStream({
      start(controller) {
        client = (chunk) => {
          try {
            controller.enqueue(chunk);
          } catch {
            drop(); // closed under us
          }
        };
        req.signal.addEventListener("abort", drop);
        data.add(client);
      },
      cancel: () => void drop(),
    });
    return reply(stream, 200, "text/event-stream");
  }

  function handle(req: Request, port: number) {
    // A web page can point its own domain at 127.0.0.1 (DNS rebinding) and
    // would then read ticket text, so only answer to our own names.
    const host = req.headers.get("host");
    if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`)
      return reply("forbidden", 403);
    const { pathname } = new URL(req.url);
    if (req.method === "POST" && pathname === "/action") {
      return act(f, req).then(({ status, body }) =>
        reply(JSON.stringify(body), status, "application/json"),
      );
    }
    if (req.method !== "GET") return reply("not allowed", 405);
    if (pathname === "/") {
      return reply(
        readFileSync(PAGE, "utf8"),
        200,
        "text/html; charset=utf-8",
        {
          "Content-Security-Policy": CSP,
        },
      );
    }
    if (pathname === "/health") return Response.json(me);
    if (pathname === "/events") return events(req);
    const [, route, id, step, check, ...rest] = pathname.split("/");
    if (route === "artifact" && id && step && !rest.length) {
      const path = artifact(f, id, step, check);
      if (path) return reply(Bun.file(path));
    }
    return reply("not found", 404);
  }

  const listen = (port: number) =>
    Bun.serve({
      hostname: "127.0.0.1",
      port,
      idleTimeout: 0, // event streams stay open
      development: false,
      maxRequestBodySize: 16 * BODY_LIMIT, // the most ever held in memory
      fetch: (req, server) => handle(req, server.port!),
    });
  const preferred = stablePort(f.root);
  let server: ReturnType<typeof listen>;
  try {
    server = listen(preferred);
  } catch {
    // Two starts at once: leave it to the one that got there first.
    if (ours(await health(address(preferred)))) return;
    server = listen(0);
  }

  const file = serverFile(f);
  mkdirSync(dashboardDir(f), { recursive: true });
  writeFileSync(join(dashboardDir(f), ".gitignore"), "*\n");
  writeFileSync(
    `${file}.${process.pid}`,
    `${JSON.stringify({ url: address(server.port!), pid: process.pid })}\n`,
  );
  renameSync(`${file}.${process.pid}`, file);

  const close = () => {
    if (saved(f)?.pid === process.pid) rmSync(file, { force: true });
    process.exit(0);
  };
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const)
    process.on(signal, close);

  let listened = Date.now();
  setInterval(() => {
    if (!existsSync(f.dir)) close();
    if (data.clients.size) {
      listened = Date.now();
      data.refresh();
    } else if (Date.now() - listened > IDLE_EXIT_MS) close();
  }, TICK_MS);
  setInterval(data.heartbeat, HEARTBEAT_MS);
  console.log(`${new Date().toISOString()} serving ${address(server.port!)}`);
}
