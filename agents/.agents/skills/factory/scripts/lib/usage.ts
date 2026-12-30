// Token use and list-price cost of a worker, read from its transcript.

import { existsSync, globSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";

export interface Usage {
  agent: string;
  model: string | null;
  input: number;
  cacheWrite: number;
  cacheRead: number;
  output: number;
  toolCalls: number;
  seconds: number;
  /** Null if any model had no known price: a partial total would look real. */
  cost: number | null;
  unpriced: string[];
}
interface Prices {
  source: string;
  asOf: string;
  webSearch: number;
  usInference: number;
  fast: number;
  /** [input, 5m cache write, 1h cache write, cache read, output] per million tokens. */
  models: Record<string, [number, number, number, number, number]>;
  longPrompt: Record<string, { over: number; multiplier: number }>;
}
interface ApiUsage {
  input_tokens?: number;
  output_tokens?: number;
  cache_read_input_tokens?: number;
  cache_creation_input_tokens?: number;
  cache_creation?: { ephemeral_1h_input_tokens?: number };
  server_tool_use?: { web_search_requests?: number };
  speed?: string;
  inference_geo?: string;
}
interface Row {
  type?: string;
  timestamp?: string;
  message?: {
    id: string;
    model: string;
    usage?: ApiUsage;
    content?: string | { type: string; id?: string }[];
  };
}

export const loadPrices = (): Prices =>
  JSON.parse(
    readFileSync(resolve(import.meta.dir, "../../assets/prices.json"), "utf8"),
  );

export function parseJson<T>(text: string): T | null {
  try {
    return JSON.parse(text) as T;
  } catch {
    return null; // a partly written line or file
  }
}

const readRows = (path: string) =>
  readFileSync(path, "utf8")
    .split("\n")
    .map((line) => parseJson<Row>(line))
    .filter((row) => row !== null);

const toolUses = (row: Row) => {
  const content = row.message?.content;
  return Array.isArray(content)
    ? content.flatMap((b) => (b.type === "tool_use" && b.id ? [b.id] : []))
    : [];
};

/** Also keeps an id from becoming a path or a glob pattern. */
export const isAgentId = (id: string) => /^[\w-]+$/.test(id);

/** Where a subagent's transcript is; its .meta.json sits next to it. */
export function findTranscript(agent: string): string | null {
  if (!isAgentId(agent)) return null;
  const projects = join(
    process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude"),
    "projects",
  );
  const found = globSync(`*/*/subagents/agent-${agent}.jsonl`, {
    cwd: projects,
  })[0];
  return found ? join(projects, found) : null;
}

/** The agent's transcript plus those of any subagents it started. */
function transcripts(agent: string): Row[][] {
  const root = findTranscript(agent);
  if (!root) return [];
  const dir = dirname(root);
  const children = new Map<string, string>();
  for (const meta of globSync("agent-*.meta.json", { cwd: dir })) {
    const id = parseJson<{ toolUseId?: string }>(
      readFileSync(join(dir, meta), "utf8"),
    )?.toolUseId;
    if (id) children.set(id, join(dir, meta.replace(".meta.json", ".jsonl")));
  }
  const found = new Map<string, Row[]>();
  const todo = [root];
  for (let path = todo.pop(); path; path = todo.pop()) {
    if (found.has(path) || !existsSync(path)) continue;
    const rows = readRows(path);
    found.set(path, rows);
    for (const id of rows.flatMap(toolUses)) {
      const child = children.get(id);
      if (child) todo.push(child);
    }
  }
  return [...found.values()];
}

/** API list price of one response, or null for a model we have no price for. */
export function price(model: string, u: ApiUsage, prices: Prices) {
  const base = model.replace(/\[.*\]$/, "").replace(/-\d{8}$/, "");
  const rates = prices.models[base];
  if (!rates) return null;
  const hour = u.cache_creation?.ephemeral_1h_input_tokens ?? 0;
  const prompt = [
    u.input_tokens ?? 0,
    (u.cache_creation_input_tokens ?? 0) - hour,
    hour,
    u.cache_read_input_tokens ?? 0,
  ];
  let cost =
    [...prompt, u.output_tokens ?? 0].reduce(
      (sum, n, i) => sum + n * rates[i]!,
      0,
    ) / 1e6;
  const tier = prices.longPrompt[base];
  if (tier && prompt.reduce((a, b) => a + b, 0) > tier.over)
    cost *= tier.multiplier;
  if (u.speed === "fast") cost *= prices.fast;
  if (u.inference_geo === "us") cost *= prices.usInference;
  return (
    cost + (u.server_tool_use?.web_search_requests ?? 0) * prices.webSearch
  );
}

export function agentUsage(agent: string): Usage | null {
  const files = transcripts(agent);
  if (!files.length) return null;
  const rows = files.flat();
  const prices = loadPrices();
  // One response is logged once per content block, with the same id.
  const replies = new Map<string, { model: string; usage: ApiUsage }>();
  const tools = new Set<string>();
  for (const row of rows) {
    const m = row.message;
    if (row.type === "assistant" && m?.usage && m.model !== "<synthetic>") {
      replies.set(m.id, { model: m.model, usage: m.usage });
      for (const id of toolUses(row)) tools.add(id);
    }
  }
  const all = [...replies.values()];
  const total = (pick: (u: ApiUsage) => number | undefined) =>
    all.reduce((sum, r) => sum + (pick(r.usage) ?? 0), 0);
  const costs = all.map((r) => price(r.model, r.usage, prices));
  const outputBy = new Map<string, number>();
  for (const r of all) {
    outputBy.set(
      r.model,
      (outputBy.get(r.model) ?? 0) + (r.usage.output_tokens ?? 0),
    );
  }
  const times = rows.flatMap((r) =>
    r.timestamp ? [Date.parse(r.timestamp)] : [],
  );
  const span =
    times.reduce((m, t) => Math.max(m, t), 0) -
    times.reduce((m, t) => Math.min(m, t), Infinity);
  return {
    agent,
    model: [...outputBy].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null,
    input: total((u) => u.input_tokens),
    cacheWrite: total((u) => u.cache_creation_input_tokens),
    cacheRead: total((u) => u.cache_read_input_tokens),
    output: total((u) => u.output_tokens),
    toolCalls: tools.size,
    seconds: times.length ? Math.round(span / 1000) : 0,
    cost: costs.includes(null)
      ? null
      : costs.reduce<number>((a, b) => a + (b ?? 0), 0),
    unpriced: [
      ...new Set(all.filter((_, i) => costs[i] === null).map((r) => r.model)),
    ].sort(),
  };
}
