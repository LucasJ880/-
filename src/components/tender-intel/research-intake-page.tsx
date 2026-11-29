"use client";

/**
 * TREE-6 补页页面（`/research-intake`，书签小工具打开的那一页）的客户端部分（design D8）：
 * 先显示「接收书签小工具带来的内容」按钮，人点了才向打开它的窗口发一条不带数据的「准备好了」（不经交互不预填，外站也探不出
 * 访客登录了青砚）；只收那个窗口发来的第一条消息，并把它当不可信资料校验（acceptIntakeMessage：类型、长度；网址只在与发消息
 * 那一页的来源一致时留下，否则丢掉网址、保留正文，提示自己填）；显示来源主机、网址、标题与正文（可改）。人自己选项目（本组织
 * 自己能改的招投标项目，最近 50 个，可按名字筛）与支，点「提交」才调用补页接口。opener 为空与点了 10 秒没收到给同一句提示，
 * 下面的框照样能手填。收下后按钮变「已提交」、给去情报页签的链接。页面网址不带任何参数；外来文字一律按纯文本显示。
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { apiFetch } from "@/lib/api-fetch";
import { tenderDetailTabHref } from "@/lib/tender/detail-tabs";
import {
  INTAKE_BRANCH_KEYS,
  INTAKE_BRANCH_LABEL_ZH,
  INTAKE_LIMITS,
  INTAKE_READY_TYPE,
  INTAKE_TEXT_ZH,
  acceptIntakeMessage,
  cleanIntakeText,
  cleanIntakeUrl,
  intakePagePhaseOf,
  isIntakeBranchKey,
  type IntakeBranchKey,
  type IntakePagePhase,
} from "@/lib/tender-research-tree/intake-pure";

export const INTAKE_PAGE_TEXT = {
  title: "补一页到调研树",
  ask: "接收书签小工具带来的内容",
  askHint: "点了才会接收那一页交过来的网址、标题与正文；也可以不点，直接在下面粘贴。",
  waiting: "正在等书签小工具把这一页带过来…",
  receivedFrom: (host: string | null) => (host ? `已收到 ${host} 带来的这一页，看过内容再提交：` : "已收到书签小工具带来的这一页，看过内容再提交："),
  project: "项目",
  projectFilter: "按名字筛",
  noProjects: "本组织里没有你能改的招投标项目",
  pickProject: "请选项目",
  branch: "补给哪一支",
  url: "网址",
  pageTitle: "标题（可以不填）",
  text: "页面文字",
  submit: "提交",
  submitting: "正在提交…",
  submitted: "已提交",
  closeHint: "可以关掉这个窗口了",
  failed: "没有提交成功，请稍后重试",
  openProject: "去项目的情报页签看调研树",
  chars: (n: number) => `${n} 字（${INTAKE_TEXT_ZH.modelSeesHead}）`,
} as const;

export type IntakePageForm = { projectId: string; branchKey: IntakeBranchKey; url: string; title: string; text: string; urlCleaned: boolean };

/** 补页页面能不能提交：能 → null；不能 → 写明缺什么 */
export function intakePageProblem(f: IntakePageForm, projects: ReadonlyArray<{ id: string }>): string | null {
  if (!projects.some((p) => p.id === f.projectId)) return INTAKE_PAGE_TEXT.pickProject;
  if (!isIntakeBranchKey(f.branchKey)) return INTAKE_TEXT_ZH.branchNotAccepted;
  const u = cleanIntakeUrl(f.url);
  if (!u.ok) return u.reasonZh;
  const t = cleanIntakeText(f.text);
  if (t.length < INTAKE_LIMITS.TEXT_MIN) return t ? INTAKE_TEXT_ZH.textTooShort : INTAKE_TEXT_ZH.textMissing;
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
  messageOk = false,
  doneProjectId = null,
  sourceHost = null,
  urlMismatch = false,
  onAsk = () => undefined,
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
  /** 那一句是收下了（绿色）还是没收下 */
  messageOk?: boolean;
  /** 收下了：按钮变「已提交」，给去情报页签的链接 */
  doneProjectId?: string | null;
  /** 发消息的那一页的主机（浏览器给的来源） */
  sourceHost?: string | null;
  /** 消息里的网址与来源对不上，丢掉了 */
  urlMismatch?: boolean;
  onAsk?: () => void;
  onChange?: (patch: Partial<IntakePageForm>) => void;
  onFilter?: (v: string) => void;
  onSubmit?: () => void;
}) {
  const T = INTAKE_PAGE_TEXT;
  const q = filter.trim().toLowerCase();
  const shown = q ? projects.filter((p) => p.name.toLowerCase().includes(q) || p.id === form.projectId) : projects;
  const problem = intakePageProblem(form, projects);
  const done = doneProjectId !== null;
  const locked = busy || done;
  return (
    <div className="mx-auto max-w-3xl space-y-3 p-4" data-testid="research-intake-page">
      <h1 className="text-base font-medium text-foreground">{T.title}</h1>
      <p className="text-[11px] text-muted">{INTAKE_TEXT_ZH.manualNote}</p>
      {phase === "ask" ? (
        <div className="space-y-1">
          <button type="button" className={BTN} onClick={() => onAsk()} data-testid="research-intake-ask">
            {T.ask}
          </button>
          <p className="text-[11px] text-muted">{T.askHint}</p>
        </div>
      ) : null}
      {phase === "waiting" ? <p className="text-xs text-muted">{T.waiting}</p> : null}
      {phase === "received" ? <p className="break-words text-xs text-foreground">{T.receivedFrom(sourceHost)}</p> : null}
      {phase === "timeout" || phase === "no_opener" ? (
        <p className="text-xs text-amber-700" data-testid="research-intake-timeout">
          {INTAKE_TEXT_ZH.bookmarkletBlocked}
        </p>
      ) : null}

      {projects.length === 0 ? (
        <p className="text-xs text-muted">{T.noProjects}</p>
      ) : (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <label className="block text-[11px] text-muted">
            {T.project}
            <input className={INPUT} type="search" placeholder={T.projectFilter} value={filter} disabled={locked} onChange={(e) => onFilter(e.target.value)} />
            <select className={`${INPUT} mt-1`} value={form.projectId} disabled={locked} onChange={(e) => onChange({ projectId: e.target.value })}>
              <option value="">{T.pickProject}</option>
              {shown.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-[11px] text-muted">
            {T.branch}
            <select className={INPUT} value={form.branchKey} disabled={locked} onChange={(e) => isIntakeBranchKey(e.target.value) && onChange({ branchKey: e.target.value })}>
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
        <input className={INPUT} type="url" inputMode="url" value={form.url} disabled={locked} onChange={(e) => onChange({ url: e.target.value, urlCleaned: false })} />
      </label>
      {urlMismatch ? (
        <p className="text-[11px] text-amber-700" data-testid="research-intake-url-mismatch">
          {INTAKE_TEXT_ZH.urlMismatch}
        </p>
      ) : null}
      {form.urlCleaned ? <p className="text-[11px] text-muted">{INTAKE_TEXT_ZH.urlCleaned}</p> : null}
      <label className="block text-[11px] text-muted">
        {T.pageTitle}
        <input className={INPUT} type="text" value={form.title} disabled={locked} onChange={(e) => onChange({ title: e.target.value })} />
      </label>
      <label className="block text-[11px] text-muted">
        {T.text}
        <textarea className={`${INPUT} min-h-[12rem] break-words`} value={form.text} disabled={locked} onChange={(e) => onChange({ text: e.target.value })} data-testid="research-intake-page-text" />
      </label>
      <p className="text-[10px] text-muted">{T.chars(cleanIntakeText(form.text).length)}</p>

      {message ? (
        <p className={messageOk ? "text-xs text-emerald-700" : "text-xs text-amber-700"} data-testid="research-intake-page-message">
          {message}
        </p>
      ) : null}
      {problem && !message ? <p className="text-[11px] text-muted">{problem}</p> : null}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          className={BTN}
          disabled={locked || problem !== null || projects.length === 0}
          onClick={() => onSubmit()}
          data-testid="research-intake-page-submit"
        >
          {done ? T.submitted : busy ? T.submitting : T.submit}
        </button>
        {done ? (
          <>
            <a className="text-xs text-accent underline" href={tenderDetailTabHref(encodeURIComponent(doneProjectId!), "intel")}>
              {T.openProject}
            </a>
            <span className="text-[11px] text-muted">{T.closeHint}</span>
          </>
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
  const [message, setMessage] = useState<{ text: string; ok: boolean } | null>(null);
  const [doneProjectId, setDoneProjectId] = useState<string | null>(null);
  const [received, setReceived] = useState(false);
  const [requested, setRequested] = useState(false);
  const [hasOpener, setHasOpener] = useState(true);
  const [elapsed, setElapsed] = useState(0);
  const [source, setSource] = useState<{ host: string | null; mismatch: boolean }>({ host: null, mismatch: false });
  const receivedRef = useRef(false);

  useEffect(() => {
    if (!window.opener) setHasOpener(false);
  }, []);

  // 人点了「接收」之后才听消息、才发「准备好了」
  useEffect(() => {
    if (!requested) return;
    const opener = window.opener as Window | null;
    if (!opener) {
      setHasOpener(false);
      return;
    }
    const onMessage = (e: MessageEvent) => {
      // 只收打开这个页面的那个窗口发来的、形状对的一条（收下一条之后不再换内容）
      if (e.source !== opener || receivedRef.current) return;
      const m = acceptIntakeMessage(e.origin, e.data);
      if (!m) return;
      receivedRef.current = true;
      setReceived(true);
      setSource({ host: m.sourceHost, mismatch: m.urlMismatch });
      setForm((f) => ({ ...f, url: m.url ?? "", urlCleaned: m.urlCleaned, title: m.title ?? "", text: m.text }));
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
  }, [requested]);

  const phase = useMemo(() => intakePagePhaseOf({ hasOpener, requested, received, elapsedMs: elapsed }), [hasOpener, requested, received, elapsed]);

  const submit = async () => {
    if (intakePageProblem(form, projects) || doneProjectId) return;
    setBusy(true);
    setMessage(null);
    try {
      const res = await apiFetch(`/api/projects/${encodeURIComponent(form.projectId)}/research-tree/intake`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ branchKey: form.branchKey, url: form.url.trim(), title: form.title, text: form.text, ...(received ? { via: "bookmarklet" } : {}) }),
      });
      const j = (await res.json().catch(() => null)) as { saved?: unknown; messageZh?: unknown; error?: unknown } | null;
      if (res.ok && j?.saved === true) {
        setMessage({ text: typeof j.messageZh === "string" && j.messageZh ? j.messageZh : INTAKE_TEXT_ZH.saved, ok: true });
        setDoneProjectId(form.projectId);
      } else {
        setMessage({ text: typeof j?.error === "string" && j.error ? j.error : INTAKE_PAGE_TEXT.failed, ok: false });
      }
    } catch {
      setMessage({ text: INTAKE_PAGE_TEXT.failed, ok: false });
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
      message={message?.text ?? null}
      messageOk={message?.ok === true}
      doneProjectId={doneProjectId}
      sourceHost={source.host}
      urlMismatch={source.mismatch}
      onAsk={() => setRequested(true)}
      onChange={(patch) => {
        setMessage(null);
        setForm((f) => ({ ...f, ...patch }));
      }}
      onFilter={setFilter}
      onSubmit={() => void submit()}
    />
  );
}
