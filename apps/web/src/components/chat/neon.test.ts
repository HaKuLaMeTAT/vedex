import { afterEach, expect, it, vi } from "vitest";
import { changes, matches, prompt, sessions, source, WritingJob } from "./neon";

const snapshot = { key: "a", start: 2, end: 6, text: "xx🌙42yy", version: Symbol() };

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("submits only the selected UTF-16 range and explicit revision data", () => {
  expect(source(snapshot)).toBe("🌙42");
  expect(source({ ...snapshot, end: 2 })).toBe(snapshot.text);
  const preview = prompt(k => k, source(snapshot), { template: "meeting", style: "formal", notes: "bullet list" }, "first draft");
  expect(preview).toContain("🌙42");
  expect(preview).not.toContain("xx");
  expect(preview).toContain("first draft");
  expect(preview).toContain("bullet list");
  expect(sessions.meeting).toBe("document");
  expect(sessions.weekly).toBe("summary");
  expect(changes("v1.2 12ms unverified", "v1.3 15ms verified")).toEqual(["−v1.2", "−12ms", "−unverified", "+v1.3", "+15ms", "+verified"]);
});

it("invalidates even identical text after a draft switch, edit or selection change", () => {
  expect(matches(snapshot, { ...snapshot })).toBe(true);
  for (const patch of [{ key: "b" }, { start: 1 }, { end: 7 }, { version: Symbol() }, { text: "edited" }]) {
    expect(matches(snapshot, { ...snapshot, ...patch })).toBe(false);
  }
});

it.each(["paused", "full", "offline", "busy", "timeout", "unknown", "failed"])("stops on %s without repeating a submission", async error => {
  vi.useFakeTimers();
  const invoke = vi.fn().mockRejectedValue(error);
  vi.stubGlobal("window", { __TAURI_INTERNALS__: { invoke } });
  const job = new WritingJob(snapshot);
  await Promise.all([job.run("submit", "draft"), job.run("submit", "draft")]);
  await vi.advanceTimersByTimeAsync(60000);
  expect(invoke).toHaveBeenCalledOnce();
  expect(job.store.getState()).toMatchObject({ phase: "stopped", error });
});

it("keeps independent document results bound to their own task, then stops polling", async () => {
  vi.useFakeTimers();
  const invoke = vi.fn(async (_, { op, id, body }) => {
    if (op === "submit") return { id: body, state: "queued" };
    if (op === "status") return { state: "completed" };
    if (op === "result") return { text: id };
    return {};
  });
  vi.stubGlobal("window", { __TAURI_INTERNALS__: { invoke } });
  const jobs = [new WritingJob(snapshot), new WritingJob()] as const;
  expect(jobs[1].store.getState()).toMatchObject({ phase: "edit", input: "" });
  expect(jobs[1].store.getState().snapshot).toBeUndefined();
  jobs[1].store.setState({ input: "b" });
  await Promise.all(jobs.map(job => {
    job.store.setState({ template: "document" });
    const { snapshot, input } = job.store.getState();
    return job.run("submit", snapshot?.key ?? input);
  }));
  await vi.advanceTimersByTimeAsync(13000);
  expect(jobs.map(j => j.store.getState().result)).toEqual(["a", "b"]);
  expect(vi.getTimerCount()).toBe(0);
});

it("offers revision only after releasing the previous queue entry", async () => {
  let release!: () => void;
  const cleanup = new Promise<void>(resolve => { release = resolve; });
  const invoke = vi.fn(async (_, { op }) => {
    if (op === "status") return { state: "completed" };
    if (op === "result") return { text: "first draft" };
    if (op === "cancel") await cleanup;
    return {};
  });
  vi.stubGlobal("window", { __TAURI_INTERNALS__: { invoke } });
  const job = new WritingJob(snapshot);
  job.store.setState({ template: "document", id: "one", phase: "reviewing" });
  const pending = job.run("status");
  await vi.waitFor(() => expect(job.store.getState().result).toBe("first draft"));
  const duringCleanup = job.store.getState().phase;
  release();
  await pending;
  expect(duringCleanup).not.toBe("result");
  expect(job.store.getState().phase).toBe("result");
});
