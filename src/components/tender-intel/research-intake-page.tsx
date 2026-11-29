"use client";

/**
 * TREE-6 补页页面（`/research-intake`，书签小工具打开的那一页）的客户端部分（design D8）：
 * 加载后向打开它的窗口发一条不带数据的「准备好了」；只收那个窗口发来的消息，并把它当不可信资料校验（类型、长度、网址只收
 * http / https），显示网址、标题与正文预览；人自己选项目（本组织自己能改的招投标项目，最近 50 个，可按名字筛）与支，点「提交」
 * 才调用补页接口。10 秒没收到内容 → 提示复制正文粘贴（下面的框照样能手填）。页面网址不带任何参数；正文只在请求体里。
 * 外来文字一律按纯文本显示。
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { apiFetch } from "@/lib/api-fetch";
import {
  INTAKE_BRANCH_KEYS,
  INTAKE_BRANCH_LABEL_ZH,
  INTAKE_LIMITS,
  INTAKE_READY_TYPE,
  INTAKE_TEXT_ZH,
  cleanIntakeText,
  cleanIntakeUrl,
  intakePagePhaseOf,
  isIntakeBranchKey,
  parseIntakeMessage,
  type IntakeBranchKey,
  type IntakePagePhase,
} from "@/lib/tender-research-tree/intake-pure";

export const INTAKE_PAGE_TEXT = {
  title: "补一页到调研树",
  waiting: "正在等书签小工具把这一页带过来…",
  received: "书签小工具带过来了这一页，看过内容再提交：",
  noOpener: "这个页面要从书签小工具打开（在调研树卡片的「我来补一页」里把它拖到书签栏）；也可以在下面直接粘贴网址与正文。",
  project: "项目",
  projectFilter: "按名字筛",
  noProjects: "没有能补页的项目（本组织里你能改的招投标项目）",
  branch: "补给哪一支",
  url: "网址",
  pageTitle: "标题（可以不填）",
  text: "页面文字",
  submit: "提交",
  submitting: "正在提交…",
  failed: "没有提交成功，请稍后重试",
  openProject: "去项目页看调研树",
  chars: (n: number) => `${n} 字`,
} as const;

export type IntakePageForm = { projectId: string; branchKey: IntakeBranchKey; url: string; title: string; text: string; urlCleaned: boolean };

/** 补页页面能不能提交：能 → null；不能 → 写明缺什么 */
export function intakePageProblem(f: IntakePageForm, projects: ReadonlyArray<{ id: string }>): string | null {
  if (!projects.some((p) => p.id === f.projectId)) return "请选一个项目";
  if (!isIntakeBranchKey(f.branchKey)) return INTAKE_TEXT_ZH.branchNotAccepted;
  const u = cleanIntakeUrl(f.url);
  if (!u.ok) return u.reasonZh;
  const t = cleanIntakeText(f.text);
  if (t.length < INTAKE_LIMITS.TEXT_MIN) return INTAKE_TEXT_ZH.textTooShort;
  if (t.length > INTAKE_LIMITS.TEXT_MAX) return INTAKE_TEXT_ZH.textTooLong;
  return null;
}

const INPUT = "w-full rounded-md border border-border/80 bg-background px-2 py-1 text-xs text-foreground";
const BTN =
  "rounded-md border border-border/80 bg-background px-2 py-0.5 text-[11px] text-foreground hover:bg-muted/40 disabled:cursor-not-allowed disabled:opacity-50";

/** 展示部分（不发请求、不收消息；测试直接渲染） */
export function ResearchIntakePagePanel({
  projects,
  phase,
  form,
  filter = "",
  busy = false,
  message = null,
  doneProjectId = null,
  onChange = () => undefined,
  onFilter = () => undefined,
  onSubmit = () => undefined,
}: {
  projects: ReadonlyArray<{ id: string; name: string }>;
  phase: IntakePagePhase;
  form: IntakePageForm;
  filter?: string;
  busy?: boolean;
  message?: string | null;
  /** 收下了：给去项目页的链接 */
  doneProjectId?: string | null;
  onChange?: (patch: Partial<IntakePageForm>) => void;
  onFilter?: (v: string) => void;
  onSubmit?: () => void;
}) {
  const T = INTAKE_PAGE_TEXT;
  const q = filter.trim().toLowerCase();
  const shown = q ? projects.filter((p) => p.name.toLowerCase().includes(q) || p.id === form.projectId) : projects;
  const problem = intakePageProblem(form, projects);
  return (
    <div className="mx-auto max-w-3xl space-y-3 p-4" data-testid="research-intake-page">
      <h1 className="text-base font-medium text-foreground">{T.title}</h1>
      <p className="text-[11px] text-muted">{INTAKE_TEXT_ZH.manualNote}</p>
      {phase === "waiting" ? <p className="text-xs text-muted">{T.waiting}</p> : null}
      {phase === "received" ? <p className="text-xs text-foreground">{T.received}</p> : null}
      {phase === "timeout" ? (
        <p className="text-xs text-amber-700" data-testid="research-intake-timeout">
          {INTAKE_TEXT_ZH.bookmarkletBlocked}
        </p>
      ) : null}
      {phase === "no_opener" ? <p className="text-xs text-muted">{T.noOpener}</p> : null}

      {projects.length === 0 ? (
        <p className="text-xs text-muted">{T.noProjects}</p>
      ) : (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <label className="block text-[11px] text-muted">
            {T.project}
            <input className={INPUT} type="search" placeholder={T.projectFilter} value={filter} disabled={busy} onChange={(e) => onFilter(e.target.value)} />
            <select className={`${INPUT} mt-1`} value={form.projectId} disabled={busy} onChange={(e) => onChange({ projectId: e.target.value })}>
              <option value="">—</option>
              {shown.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-[11px] text-muted">
            {T.branch}
            <select className={INPUT} value={form.branchKey} disabled={busy} onChange={(e) => isIntakeBranchKey(e.target.value) && onChange({ branchKey: e.target.value })}>
              {INTAKE_BRANCH_KEYS.map((k) => (
                <option key={k} value={k}>
                  {INTAKE_BRANCH_LABEL_ZH[k]}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}

      <label className="block text-[11px] text-muted">
        {T.url}
        <input className={INPUT} type="url" inputMode="url" value={form.url} disabled={busy} onChange={(e) => onChange({ url: e.target.value, urlCleaned: false })} />
      </label>
      {form.urlCleaned ? <p className="text-[11px] text-muted">{INTAKE_TEXT_ZH.urlCleaned}</p> : null}
      <label className="block text-[11px] text-muted">
        {T.pageTitle}
        <input className={INPUT} type="text" value={form.title} disabled={busy} onChange={(e) => onChange({ title: e.target.value })} />
      </label>
      <label className="block text-[11px] text-muted">
        {T.text}
        <textarea className={`${INPUT} min-h-[12rem]`} value={form.text} disabled={busy} onChange={(e) => onChange({ text: e.target.value })} data-testid="research-intake-page-text" />
      </label>
      <p className="text-[10px] text-muted">{T.chars(cleanIntakeText(form.text).length)}</p>

      {message ? <p className="text-xs text-amber-700">{message}</p> : null}
      {problem && !message ? <p className="text-[11px] text-muted">{problem}</p> : null}
      <div className="flex items-center gap-2">
        <button type="button" className={BTN} disabled={busy || problem !== null || projects.length === 0} onClick={() => onSubmit()} data-testid="research-intake-page-submit">
          {busy ? T.submitting : T.submit}
        </button>
        {doneProjectId ? (
          <a className="text-xs text-accent underline" href={`/projects/${encodeURIComponent(doneProjectId)}`}>
            {T.openProject}
          </a>
        ) : null}
      </div>
    </div>
  );
}

/** 补页页面（收消息、发请求） */
export function ResearchIntakePageClient({ projects }: { projects: ReadonlyArray<{ id: string; name: string }> }) {
  const [form, setForm] = useState<IntakePageForm>({ projectId: "", branchKey: "research_prior_awards", url: "", title: "", text: "", urlCleaned: false });
  const [filter, setFilter] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [doneProjectId, setDoneProjectId] = useState<string | null>(null);
  const [received, setReceived] = useState(false);
  const [hasOpener, setHasOpener] = useState(true);
  const [elapsed, setElapsed] = useState(0);
  const receivedRef = useRef(false);

  useEffect(() => {
    const opener = window.opener as Window | null;
    if (!opener) {
      setHasOpener(false);
      return;
    }
    const onMessage = (e: MessageEvent) => {
      // 只收打开这个页面的那个窗口发来的、形状对的一条（收下一条之后不再换内容）
      if (e.source !== opener || receivedRef.current) return;
      const m = parseIntakeMessage(e.data);
      if (!m) return;
      receivedRef.current = true;
      setReceived(true);
      setForm((f) => ({ ...f, url: m.url, urlCleaned: m.urlCleaned, title: m.title ?? "", text: m.text }));
    };
    window.addEventListener("message", onMessage);
    try {
      // 「准备好了」不带任何数据
      opener.postMessage({ type: INTAKE_READY_TYPE }, "*");
    } catch {
      setHasOpener(false);
    }
    const t = setTimeout(() => setElapsed(INTAKE_LIMITS.WAIT_MESSAGE_MS), INTAKE_LIMITS.WAIT_MESSAGE_MS);
    return () => {
      window.removeEventListener("message", onMessage);
      clearTimeout(t);
    };
  }, []);

  const phase = useMemo(() => intakePagePhaseOf({ hasOpener, received, elapsedMs: elapsed }), [hasOpener, received, elapsed]);

  const submit = async () => {
    if (intakePageProblem(form, projects)) return;
    setBusy(true);
    setMessage(null);
    setDoneProjectId(null);
    try {
      const res = await apiFetch(`/api/projects/${encodeURIComponent(form.projectId)}/research-tree/intake`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ branchKey: form.branchKey, url: form.url.trim(), title: form.title, text: form.text, ...(received ? { via: "bookmarklet" } : {}) }),
      });
      const j = (await res.json().catch(() => null)) as { saved?: unknown; messageZh?: unknown; error?: unknown } | null;
      if (res.ok && j?.saved === true) {
        setMessage(typeof j.messageZh === "string" && j.messageZh ? j.messageZh : INTAKE_TEXT_ZH.saved);
        setDoneProjectId(form.projectId);
      } else {
        setMessage(typeof j?.error === "string" && j.error ? j.error : INTAKE_PAGE_TEXT.failed);
      }
    } catch {
      setMessage(INTAKE_PAGE_TEXT.failed);
    } finally {
      setBusy(false);
    }
  };

  return (
    <ResearchIntakePagePanel
      projects={projects}
      phase={phase}
      form={form}
      filter={filter}
      busy={busy}
      message={message}
      doneProjectId={doneProjectId}
      onChange={(patch) => {
        setMessage(null);
        setForm((f) => ({ ...f, ...patch }));
      }}
      onFilter={setFilter}
      onSubmit={() => void submit()}
    />
  );
}
