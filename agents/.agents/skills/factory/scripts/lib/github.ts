// Reading pull requests and deciding whether one may be merged.

import { type Factory, FactoryError, type Job, ext, run } from "./core";

const MARKER = "<!-- factory -->";
const TRUSTED = ["OWNER", "MEMBER", "COLLABORATOR"];

interface GhUser {
  login: string;
  type: string;
}
interface GhComment {
  user: GhUser | null;
  body: string | null;
  state?: string;
  path?: string;
  commit_id?: string;
  submitted_at?: string;
  created_at?: string;
  html_url?: string;
  author_association?: string;
}
interface GhCheck {
  name?: string;
  context?: string;
  status?: string;
  conclusion?: string | null;
  state?: string;
}
interface GhPr {
  url: string;
  state: "OPEN" | "CLOSED" | "MERGED";
  isDraft: boolean;
  headRefOid: string;
  mergeable: string;
  mergeStateStatus: string;
  reviewDecision: string;
  statusCheckRollup: GhCheck[] | null;
  mergeCommit: { oid: string } | null;
}
export interface PrState {
  state: "merged" | "closed" | "needs_fix" | "feedback" | "waiting" | "ready";
  url: string;
  head: string;
  reasons: string[];
  approved?: boolean;
  mergeSha?: string;
  feedback?: {
    at: string;
    by?: string;
    state?: string;
    path?: string;
    url?: string;
    body: string;
  }[];
}

const gh = <T>(job: Job, ...args: string[]) =>
  JSON.parse(run(["gh", ...args], job.worktree) || "null") as T;
const ghList = (job: Job, path: string) =>
  gh<GhComment[][]>(job, "api", "--paginate", "--slurp", path).flat();

/** Classify the PR. `ready` means nothing but a merge_approval gate can be missing. */
export function inspectPr(f: Factory, job: Job): PrState {
  if (!job.pr) throw new FactoryError(`${job.id} has no pull request yet`);
  const policy = ext(f.config()).merge ?? {};
  const { number, seen } = job.pr;
  const fields =
    "state,isDraft,headRefOid,mergeable,mergeStateStatus,reviewDecision,statusCheckRollup,mergeCommit,url";
  const pr = gh<GhPr>(job, "pr", "view", String(number), "--json", fields);
  const why: string[] = [];
  const out = { url: pr.url, head: pr.headRefOid, reasons: why };
  if (pr.state !== "OPEN") {
    const state = pr.state === "MERGED" ? "merged" : "closed";
    return { ...out, state, mergeSha: pr.mergeCommit?.oid };
  }

  const checks = (pr.statusCheckRollup ?? [])
    .map((c) => ({ ...c, label: c.name ?? c.context ?? "unnamed check" }))
    // YAML can give a string here, and `includes` would then match parts of names.
    .filter(
      (c) =>
        !(
          Array.isArray(policy.ignoreChecks) &&
          policy.ignoreChecks.includes(c.label)
        ),
    );
  const failed: string[] = [];
  const pending: string[] = [];
  for (const c of checks) {
    const result = (c.conclusion || c.state || "").toUpperCase();
    const done = c.status === undefined || c.status === "COMPLETED"; // none: a commit status
    if (!done || ["PENDING", "EXPECTED", ""].includes(result)) {
      pending.push(c.label);
    } else if (!["SUCCESS", "NEUTRAL", "SKIPPED"].includes(result)) {
      failed.push(c.label);
    }
  }

  const api = `repos/${pr.url.split("/").slice(3, 5).join("/")}`;
  const reviews = ghList(job, `${api}/pulls/${number}/reviews`);
  const comments = [
    `issues/${number}/comments`,
    `pulls/${number}/comments`,
  ].flatMap((p) => ghList(job, `${api}/${p}`));
  const feedback = [...reviews, ...comments]
    .map((x) => ({
      x,
      at: x.submitted_at ?? x.created_at ?? "",
      body: x.body ?? "",
    }))
    .filter(({ x, at, body }) => {
      const trusted =
        TRUSTED.includes(x.author_association ?? "") || x.user?.type === "Bot";
      const wanted = body.trim() !== "" || x.state === "CHANGES_REQUESTED";
      return at > seen && trusted && wanted && !body.includes(MARKER);
    })
    .map(({ x, at, body }) => ({
      at,
      by: x.user?.login,
      state: x.state,
      path: x.path,
      url: x.html_url,
      body: body.slice(0, 2000),
    }))
    .sort((a, b) => a.at.localeCompare(b.at));

  if (pr.mergeable === "CONFLICTING")
    why.push("merge conflict with the base branch");
  if (failed.length && !pending.length)
    why.push(`failing checks: ${failed.join(", ")}`);
  if (why.length) return { ...out, state: "needs_fix", feedback };
  if (feedback.length) return { ...out, state: "feedback", feedback };

  if (pending.length) why.push(`checks running: ${pending.join(", ")}`);
  // Only a real `true`: YAML 1.2 reads `no` as a string, which is truthy.
  if (!checks.length && policy.allowNoChecks !== true) {
    why.push(
      "no checks reported yet (set merge.allowNoChecks if this repo has none)",
    );
  }
  if (pr.isDraft) why.push("PR is a draft");
  if (pr.mergeable !== "MERGEABLE")
    why.push("GitHub is still computing mergeability");
  if (["REVIEW_REQUIRED", "CHANGES_REQUESTED"].includes(pr.reviewDecision)) {
    why.push(`GitHub review status: ${pr.reviewDecision.toLowerCase()}`);
  }
  let approved: boolean;
  if (policy.approval === "gate") {
    // The gate is what comes next, so only `merge` insists on it.
    approved = job.approvals.some(
      (a) =>
        a.gate === "merge_approval" &&
        a.choice === "approve" &&
        a.head === pr.headRefOid,
    );
  } else {
    const problem = missingHumanApproval(job, api, reviews, pr.headRefOid);
    approved = problem === null;
    if (problem) why.push(problem);
  }
  if (
    !why.length &&
    ["BLOCKED", "BEHIND", "DIRTY"].includes(pr.mergeStateStatus)
  ) {
    why.push(`branch protection: ${pr.mergeStateStatus.toLowerCase()}`);
  }
  return { ...out, approved, state: why.length ? "waiting" : "ready" };
}

/** Null if a person with write access approved this exact commit, else what's missing. */
function missingHumanApproval(
  job: Job,
  api: string,
  reviews: GhComment[],
  sha: string,
) {
  const latest = new Map<string, GhComment>();
  const inOrder = reviews.toSorted((a, b) =>
    (a.submitted_at ?? "").localeCompare(b.submitted_at ?? ""),
  );
  for (const r of inOrder) {
    const decisive = ["APPROVED", "CHANGES_REQUESTED", "DISMISSED"].includes(
      r.state ?? "",
    );
    if (r.user?.type === "User" && decisive) latest.set(r.user.login, r);
  }
  if ([...latest.values()].some((r) => r.state === "CHANGES_REQUESTED")) {
    return "a reviewer's change request is still open";
  }
  for (const [login, r] of latest) {
    if (r.state !== "APPROVED" || r.commit_id !== sha) continue;
    const path = `${api}/collaborators/${login}/permission`;
    const { permission } = gh<{ permission: string }>(job, "api", path);
    if (["admin", "write", "maintain"].includes(permission)) return null;
  }
  return `no human approval on the current commit ${sha.slice(0, 10)}`;
}
