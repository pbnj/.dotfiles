// Connects a pi session to slack-bridge: passes prompts from the bridge's inbox
// to pi, and reports turns through `slack-bridge hook`, as Claude Code's hooks
// do. The bridge loads it with `pi -e`, for its own sessions only.

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const state = process.env.SLACK_BRIDGE_STATE!;
const bridge = process.env.SLACK_BRIDGE_SCRIPT!;

export default function (pi: ExtensionAPI) {
  let timer: ReturnType<typeof setInterval> | undefined;

  const report = (session_id: string, hook_event_name: string, rest = {}) =>
    spawnSync(process.execPath, [bridge, "hook"], {
      input: JSON.stringify({ session_id, hook_event_name, ...rest }),
    });

  pi.on("session_start", (_event, ctx) => {
    const inbox = path.join(
      state,
      "inbox",
      `${ctx.sessionManager.getSessionId()}.md`,
    );
    clearInterval(timer);
    timer = setInterval(() => {
      if (!fs.existsSync(inbox) || !ctx.isIdle()) return;
      const prompt = fs.readFileSync(inbox, "utf8");
      fs.rmSync(inbox);
      pi.sendUserMessage(prompt);
    }, 300);
  });
  pi.on("session_shutdown", () => clearInterval(timer));

  pi.on("before_agent_start", (event, ctx) => {
    // Runs that extensions start continue the turn before them.
    if (event.messageType !== "user") return;
    report(ctx.sessionManager.getSessionId(), "UserPromptSubmit", {
      prompt: event.prompt,
    });
  });

  pi.on("agent_settled", (event, ctx) => {
    const last = ctx.sessionManager
      .getBranch()
      .filter((e) => e.type === "message" && e.message.role === "assistant")
      .at(-1)?.message;
    const id = ctx.sessionManager.getSessionId();
    if (event.aborted) report(id, "Interrupt");
    else if (last?.stopReason === "error")
      report(id, "StopFailure", { error: last.errorMessage });
    else
      report(id, "Stop", {
        last_assistant_message: (last?.content ?? [])
          .filter((c) => c.type === "text")
          .map((c) => c.text)
          .join("\n"),
      });
  });
}
