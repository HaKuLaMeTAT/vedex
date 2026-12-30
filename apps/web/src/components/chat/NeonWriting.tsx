import { PenLineIcon } from "lucide-react";
import { getDesktopChrome } from "~/lib/desktopChrome";
import { usePrefs } from "~/state/prefs";
import { Tip } from "../ui/overlay";
import { useEffect, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { useT } from "~/i18n";
import { useStore } from "~/state/store";
import { Dialog, DialogPopup, DialogTitle } from "../ui/overlay";
import { changes, matches, prompt, sessions, source, startWriting, styles, useWriting, type Snapshot, type Task, type WritingJob } from "./neon";

const field = "tool-field";
const button = "rounded-lg border bg-card px-3 py-1.5 text-sm font-medium text-card-foreground hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50";
const primary = "rounded-lg bg-primary px-4 py-1.5 text-sm font-medium text-primary-foreground hover:opacity-90 focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50";
const paper = "mt-2 whitespace-pre-wrap wrap-anywhere rounded-xl border bg-background p-4 text-foreground font-normal leading-7 select-text";

export function NeonButton() {
  const t = useT();
  const enabled = usePrefs(s => s.neonWriting);
  const { jobs, active, editor } = useWriting();
  const desktop = getDesktopChrome();
  if (!enabled || !desktop.embeddedCore || desktop.platform !== "windows") return null;
  const capture = () => editor?.capture() ?? { key: "", text: "", start: 0, end: 0, version: Symbol() };
  const open = () => {
    const old = useWriting.getState().minimized ?? jobs.at(-1);
    if (old) useWriting.setState({ active: old });
    else startWriting();
  };
  return <>
    <Tip label={t("neon.title")}>
      <button type="button" aria-label={t("neon.title")}
        onClick={open} className="relative inline-flex size-8 shrink-0 items-center justify-center rounded-(--control-radius) text-sidebar-muted-foreground hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-ring">
        <PenLineIcon className="size-4" />
        {!!jobs.length && <span className="absolute end-0 top-0 text-2xs">{jobs.length}</span>}
      </button>
    </Tip>
    {active && <NeonWriting key={jobs.indexOf(active)} job={active} capture={capture} area={() => editor?.area ?? null} disabled={!editor || editor.blocked()} />}
  </>;
}

function InputLength({ job }: { job: WritingJob }) {
  const [length, setLength] = useState(() => job.store.getState().input.length);
  useEffect(() => {
    // Keep typing and IME composition independent of header layout.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const unsubscribe = job.store.subscribe((next, before) => {
      if (timer || next.input.length === before.input.length) return;
      timer = setTimeout(() => {
        timer = undefined;
        setLength(job.store.getState().input.length);
      }, 120);
    });
    return () => { clearTimeout(timer); unsubscribe(); };
  }, [job]);
  return <span className="inline-block w-[7ch] tabular-nums">{length}</span>;
}

function TaskOption({ job, index }: { job: WritingJob; index: number }) {
  const title = job.store(s => s.input.slice(0, 16));
  return <option value={index}>{index + 1} · {title}</option>;
}

function Preview({ job }: { job: WritingJob }) {
  const t = useT();
  const task = job.store();
  return <div className={paper}>{prompt(t, task.input, task, task.previous)}</div>;
}

function NeonWriting({ job, capture, area, disabled }: {
  job: WritingJob;
  capture: () => Snapshot;
  area: () => HTMLTextAreaElement | null;
  disabled: boolean;
}) {
  const t = useT();
  // Textareas own the live edit. Subscribe the dialog only to changes that affect controls.
  const task = job.store(useShallow(({ input, notes, ...state }) => ({
    ...state,
    empty: !input,
    blank: !input.trim(),
    missingNotes: !!state.previous && !notes.trim(),
    // Count the source separately so validation never copies it into a hidden preview.
    tooLong: state.phase === "edit" && input.length + prompt(t, "", { ...state, notes }, state.previous).length > 100000,
  })));
  const { phase, snapshot, result, previous, error, body } = task;
  const [preview, setPreview] = useState(false);
  const jobs = useWriting(s => s.jobs);
  const [copied, setCopied] = useState(false);
  const update = job.store.setState;
  const { input: original, notes } = job.store.getState();
  const current = capture();

  function submit() {
    const latest = job.store.getState();
    const text = prompt(t, latest.input, latest, latest.previous);
    if (!latest.input.trim() || text.length > 100000 || (latest.previous && !latest.notes.trim())) return;
    void job.run(latest.previous ? "continue" : "submit", text);
  }

  const selected = snapshot && snapshot.start !== snapshot.end;
  const hide = () => useWriting.setState({ active: undefined, minimized: job });
  const available = () => snapshot && !disabled && matches(snapshot, capture());
  const stale = !!snapshot && !available();
  const diff = result ? changes(original, result) : [];
  const polling = phase === "queued" || phase === "pending" || phase === "reviewing";
  const canRecover = phase === "stopped" && task.id && task.template !== "polish" && (error === "failed" || error === "missing");

  function replace() {
    if (!snapshot || !result || !available()) return;
    const input = area();
    hide();
    // Wait for the modal to release focus. Native insertion preserves WebView undo.
    requestAnimationFrame(() => {
      if (!input?.isConnected || input.disabled || !available() || input.dataset.composer !== snapshot.key ||
          useStore.getState().drafts[snapshot.key]?.text !== snapshot.text || input.value !== snapshot.text ||
          input.selectionStart !== snapshot.start || input.selectionEnd !== snapshot.end) {
        update({ error: "applyError" });
        return;
      }
      input.focus();
      if (!selected) input.select();
      if (document.activeElement === input && document.execCommand("insertText", false, result)) job.close();
      else {
        update({ error: "applyError" });
        useWriting.setState({ active: job });
      }
    });
  }

  return (
    <Dialog open onOpenChange={open => { if (!open) hide(); }}>
      <DialogPopup animate={false} className="max-h-[min(90dvh,calc(100dvh-2rem))] max-w-3xl overflow-hidden [contain:layout] text-sm">
        <div className="tool-heading flex-wrap">
          <PenLineIcon aria-hidden />
          <DialogTitle>{t("neon.title")}</DialogTitle>
          <span className="text-xs text-muted-foreground">{t(!snapshot ? "neon.manual" : selected ? "neon.selection" : "neon.draft")} · <InputLength job={job} /></span>
          {jobs.length > 1 && <select aria-label={t("neon.tasks")} className="max-w-48 rounded-md border bg-background p-1"
            value={jobs.indexOf(job)} onChange={e => useWriting.setState({ active: jobs[Number(e.target.value)] })}>
            {jobs.map((j, i) => <TaskOption key={i} job={j} index={i} />)}
          </select>}
          <button type="button" className={button + " ms-auto"} disabled={jobs.length >= 16}
            onClick={() => startWriting()}>{t("neon.new")}</button>
        </div>
        <div className="min-h-0 space-y-4 overflow-y-auto p-4 sm:p-5 [&_label]:text-xs [&_label]:font-medium [&_label]:text-muted-foreground">
          {phase === "edit" && <>
            <div className="space-y-1">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label htmlFor="neon-original">{t("neon.source")}</label>
                {!previous && task.empty && !disabled && source(current).trim() &&
                  <button type="button" className={button} onClick={() => {
                    const imported = capture();
                    update({ snapshot: imported, input: source(imported) });
                  }}>{t(current.start === current.end ? "neon.importDraft" : "neon.importSelection")}</button>}
                {!previous && snapshot && <button type="button" className={button}
                  onClick={() => update({ snapshot: undefined, input: "" })}>{t("neon.manual")}</button>}
              </div>
              <textarea key={snapshot ? "import" : "manual"} id="neon-original" className={field + " min-h-28 px-4 py-3 leading-relaxed [contain:layout_paint]"} rows={6}
                placeholder={t("neon.placeholder")} readOnly={!!snapshot || !!previous} defaultValue={original}
                onChange={e => update({ input: e.target.value })} />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <label>{t("neon.template")}
                <select className={field} disabled={!!previous} value={task.template} onChange={e => update({ template: e.target.value as Task["template"] })}>
                  {(Object.keys(sessions) as Task["template"][]).map(k => <option key={k} value={k}>{t(`neon.${k}`)}</option>)}
                </select>
              </label>
              <label>{t("neon.style")}
                <select className={field} value={task.style} onChange={e => update({ style: e.target.value as Task["style"] })}>
                  {styles.map(k => <option key={k} value={k}>{t(`neon.${k}`)}</option>)}
                </select>
              </label>
            </div>
            <label className="block">{t("neon.notes")}
              <textarea className={field + " [contain:layout_paint]"} rows={2} defaultValue={notes} onChange={e => update({ notes: e.target.value })} />
            </label>
          </>}
          {phase === "result" ? <>
            <div className="grid min-w-0 gap-3 sm:grid-cols-2">
              <div className="min-w-0">{t("neon.source")}<div className={paper}>{original}</div></div>
              <div className="min-w-0 font-medium">{t("neon.candidate")}<div className={paper}>{result}</div></div>
            </div>
            {!!diff.length && <div className="rounded-xl bg-warning-surface p-3 wrap-anywhere text-warning-foreground">{t("neon.changes")} · {diff.join("  ")}</div>}
            {task.recovered && <p>{t("neon.unconfirmed")}</p>}
          </> : !task.blank && <details open={phase !== "edit" || preview}
            onToggle={e => { if (phase === "edit") setPreview(e.currentTarget.open); }}>
            <summary className="cursor-pointer text-xs font-medium text-muted-foreground hover:text-foreground">{t("neon.preview")}</summary>
            {phase === "edit" ? preview && <Preview job={job} /> : <div className={paper}>{body}</div>}
          </details>}
        </div>
        <div role="status" className="max-h-[20dvh] overflow-auto border-t bg-muted px-4 pt-3 text-xs leading-relaxed text-muted-foreground sm:px-5">
          {phase === "edit" && t("neon.warning")}
          {phase === "result" && t("neon.check")}
          {(phase === "checking" || phase === "submitting" || polling) && t(`neon.${phase}`)}
          {phase === "queued" && " · " + task.position}
          {error && <p className="text-destructive-foreground">{t(`neon.${error}`)}</p>}
          {task.tooLong && <p>{t("neon.length")}</p>}
          {stale && <p>{t("neon.stale")}</p>}
        </div>
        <div className="flex max-h-[25dvh] shrink-0 flex-wrap justify-end gap-2 overflow-auto bg-muted px-4 py-3 sm:px-5">
          <button className={button} onClick={hide}>{t("neon.hide")}</button>
          {!polling && phase !== "submitting" && <button className={button} onClick={() => job.close()}>{t("neon.discard")}</button>}
          {phase === "edit" && <>
            {previous && <button className={button} onClick={() => update({ phase: "result", result: previous })}>{t("neon.back")}</button>}
            <button className={primary} disabled={task.blank || task.tooLong || task.missingNotes}
              onClick={submit}>{t("neon.send")}</button>
          </>}
          {(phase === "queued" || phase === "pending" || (error === "paused" && task.id)) &&
            <button className={button} onClick={() => void job.run("cancel")}>{t("neon.cancel")}</button>}
          {phase === "stopped" && error !== "unknown" && <>
            {canRecover && <button className={button} onClick={() => void job.run("recover", body)}>{t("neon.recover")}</button>}
            <button className={button} onClick={() => void job.run(task.id ? "status" : "probe")}>{t("neon.retry")}</button>
          </>}
          {phase === "result" && result && <>
            {task.template !== "polish" && <button className={button} onClick={() => {
              setCopied(false);
              update({ phase: "edit", previous: result, notes: "", error: undefined });
            }}>{t("neon.revise")}</button>}
            <button className={button} onClick={() => void navigator.clipboard.writeText(result).then(() => setCopied(true),
              () => update({ error: "copyError" }))}>{t(copied ? "neon.copied" : "neon.copy")}</button>
            {snapshot && <button disabled={stale} className={primary} onClick={replace}>{t(selected ? "neon.apply" : "neon.replace")}</button>}
          </>}
        </div>
      </DialogPopup>
    </Dialog>
  );
}
