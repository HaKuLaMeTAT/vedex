import { create } from "zustand";
import type { Translate } from "~/i18n";

export const sessions = {
  polish: "polish", document: "document", report: "report", review: "report",
  weekly: "summary", summary: "summary", meeting: "document", presentation: "presentation",
  communication: "communication", email: "communication",
} as const;
export const styles = ["natural", "concise", "engineering", "executive", "formal"] as const;

export interface Snapshot {
  key: string;
  version: symbol;
  text: string;
  start: number;
  end: number;
}

export function source(s: Snapshot) {
  return s.start === s.end ? s.text : s.text.slice(s.start, s.end);
}

export function matches(s: Snapshot, now: Snapshot) {
  return s.key === now.key && s.version === now.version && s.text === now.text
    && s.start === now.start && s.end === now.end;
}

type Options = {
  template: keyof typeof sessions;
  style: typeof styles[number];
  notes: string;
};

export function prompt(t: Translate, original: string, options: Options, previous?: string) {
  const { template, style, notes } = options;
  return [
    t("neon.base"),
    t("neon.template") + " · " + t(`neon.${template}`),
    t("neon.style") + " · " + t(`neon.${style}`),
    notes.trim() && t("neon.notes") + "\n" + notes,
    t("neon.source") + "\n" + original,
    previous && t("neon.prior") + "\n" + previous,
  ].filter(Boolean).join("\n\n");
}

export function changes(before: string, after: string) {
  const tokens = (text: string) => text.match(/v?\d+(?:[.,:/-]\d+)*(?:\s?(?:[a-zA-Z%℃]+|毫秒|秒|分钟|小时|天|次|份|台|个))?|未验证|已验证|未通过|已通过|尚未|无法|没有|不|未|否|\b(?:not|never|failed|passed|unverified|verified)\b/gi) ?? [];
  const counts = new Map<string, number>();
  for (const [text, sign] of [[before, -1], [after, 1]] as const) {
    for (const word of tokens(text)) counts.set(word, (counts.get(word) ?? 0) + sign);
  }
  return [...counts].filter(([, n]) => n).map(([word, n]) => (n > 0 ? "+" : "−") + word);
}

const errors = ["setup", "offline", "protocol", "paused", "busy", "full", "claimed", "missing", "failed",
  "unknown", "timeout", "local", "length", "release", "applyError", "copyError"] as const;
type Failure = typeof errors[number];
type Phase = "checking" | "edit" | "submitting" | "pending" | "queued" | "reviewing" | "result" | "stopped";
export interface Task extends Options {
  snapshot?: Snapshot;
  input: string;
  phase: Phase;
  error?: Failure;
  id?: string;
  body?: string;
  result?: string;
  previous?: string;
  recovered?: boolean;
  position?: number;
}

type Reply = { id?: string; state: string; paused?: boolean; position?: number; text?: string };
type Operation = "probe" | "submit" | "continue" | "recover" | "status" | "result" | "cancel";

async function call(op: Operation, task: Task): Promise<Reply> {
  const invoke = window.__TAURI_INTERNALS__?.invoke;
  if (!invoke) throw "local";
  const send = op === "submit" || op === "continue" || op === "recover";
  return await invoke("neon_bridge", { op, id: task.id, ...(send && {
    body: task.body, session: sessions[task.template],
  }) }) as Reply;
}

export const useWriting = create<{
  jobs: WritingJob[];
  active?: WritingJob;
  minimized?: WritingJob;
  editor?: { area: HTMLTextAreaElement; capture: () => Snapshot; blocked: () => boolean };
}>(() => ({ jobs: [] }));

export class WritingJob {
  store;
  private timer?: ReturnType<typeof setTimeout>;
  private busy = false;

  constructor(snapshot?: Snapshot) {
    this.store = create<Task>(() => ({ snapshot, input: snapshot ? source(snapshot) : "", phase: "edit", template: "polish", style: "natural", notes: "" }));
  }

  close() {
    clearTimeout(this.timer);
    useWriting.setState(({ jobs, active, minimized }) => ({
      active: active === this ? undefined : active,
      minimized: minimized === this ? undefined : minimized,
      jobs: jobs.filter(j => j !== this),
    }));
  }

  async run(op: Exclude<Operation, "result">, body?: string) {
    if (this.busy) return;
    this.busy = true;
    clearTimeout(this.timer);
    const set = this.store.setState;
    const send = op === "submit" || op === "continue" || op === "recover";
    if (send) set({ phase: "submitting", body, error: undefined });
    if (op === "probe") set({ phase: "checking", error: undefined });
    try {
      const reply = await call(op, this.store.getState());
      if (op === "probe") return set({ phase: "edit" });
      if (op === "cancel") return this.close();
      if (send) set({ id: reply.id, recovered: op === "recover" });
      if (reply.state === "missing") throw "missing";
      if (reply.state === "completed" || reply.state === "failed") {
        const result = await call("result", this.store.getState());
        if (!result.text?.trim()) throw "failed";
        set({ phase: "reviewing", result: result.text.replace(/\r\n?/g, "\n"), error: undefined });
        try {
          await call("cancel", this.store.getState());
        } catch {
          set({ error: "release" });
        }
        set({ phase: "result" });
        return;
      }
      if (reply.paused) throw "paused";
      if (!["queued", "pending", "review"].includes(reply.state)) throw "protocol";
      set({ phase: reply.state === "review" ? "reviewing" : reply.state as Phase, position: reply.position, error: undefined });
      this.timer = setTimeout(() => void this.run("status"), useWriting.getState().active === this ? 2000 : 12000);
    } catch (e) {
      const error = errors.find(code => code === e) ?? (send ? "unknown" : "offline");
      set({ phase: "stopped", error });
    } finally {
      this.busy = false;
    }
  }
}

export function startWriting() {
  const job = new WritingJob();
  useWriting.setState(({ jobs }) => ({ jobs: [...jobs, job], active: job }));
}
