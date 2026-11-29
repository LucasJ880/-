"use client";

/**
 * TREE-6 调研树卡片的补页框（「我来补一页」）：三种方式各一页签——粘贴（网址、标题可空、正文）、截图（左边原图、右边
 * 「抄下图里的要点」，必填）、PDF（选文件、网址可空）；写明补进来的内容记为人工提供；给出书签小工具（拖到书签栏的链接与一句
 * 用法）。提交后写接口给的中文句：收下的关掉框并重读卡片；没收下时框里的内容留着。
 *
 * 截图只在浏览器里显示（本地预览地址），系统不识别图里的字、不交给任何模型。书签小工具的链接在挂载后才设上地址（React
 * 不渲染 javascript: 链接）；它只读当前页的网址、标题与正文。外来文字一律按纯文本显示。设计见
 * openspec/changes/research-page-intake/design.md D6、D8。
 */

import { useEffect, useRef, useState, type Ref } from "react";
import { apiFetch } from "@/lib/api-fetch";
import { INTAKE_LIMITS, INTAKE_TEXT_ZH, bookmarkletCode, cleanIntakeText, cleanIntakeUrl, optionalIntakeUrl } from "@/lib/tender-research-tree/intake-pure";

export const INTAKE_DIALOG_TEXT = {
  titleOf: (label: string) => `给「${label}」补一页`,
  tabs: { paste: "粘贴", screenshot: "截图", pdf: "PDF" },
  url: "网址",
  urlOptional: "网址（可以不填）",
  title: "标题（可以不填）",
  text: "页面文字",
  textHint: "把这一页里有用的文字粘贴进来（合同额、数量、中标方、年份等要在里面）",
  pickImage: "选一张截图（PNG、JPG 或 WebP，最多 6 MB）",
  pickPdf: "选一份 PDF（最多 10 MB，只取前 50 页的文字；扫描件请改用截图）",
  transcription: "抄下图里的要点",
  transcriptionHint: "照着图抄下合同额、数量、中标方、年份等（至少 20 字）；系统不识别图里的字",
  imageAlt: "截图原图（点开在新窗口看大图）",
  imageOpen: "点图在新窗口看大图",
  bookmarkletTitle: "书签小工具",
  bookmarkletLink: "送页到青砚",
  bookmarkletHow:
    "把「送页到青砚」按住拖到浏览器的书签栏（要在电脑浏览器上用；看不到书签栏：Ctrl+Shift+B，Mac 上 ⌘+Shift+B）。以后在要登录才能看的页面上点一下这个书签，会打开青砚的补页页面，带上这一页的网址、标题与正文；你选好项目与支、看过内容再提交。它只读这一页的文字，不读你在那个网站的登录信息。",
  bookmarkletDontClick: "不要点它，按住拖到书签栏",
  submit: "提交",
  submitting: "正在提交…",
  cancel: "取消",
  failed: "没有提交成功，请稍后重试",
  chars: (n: number) => `${n} 字（${INTAKE_TEXT_ZH.modelSeesHead}）`,
} as const;

export type IntakeTab = "paste" | "screenshot" | "pdf";

export type IntakeFormState = {
  tab: IntakeTab;
  url: string;
  title: string;
  text: string;
  transcription: string;
  /** 选了的文件（只放名字、大小与本地预览地址；文件本身由框的状态另存） */
  fileName: string | null;
  fileSize: number | null;
  fileType: string | null;
  previewUrl: string | null;
};

export const EMPTY_INTAKE_FORM: IntakeFormState = {
  tab: "paste",
  url: "",
  title: "",
  text: "",
  transcription: "",
  fileName: null,
  fileSize: null,
  fileType: null,
  previewUrl: null,
};

/** 现在能不能提交：能 → null；不能 → 写明缺什么（与接口同一套口径；文件是不是图片 / PDF 由接口按文件头判，这里不看类型） */
export function intakeFormProblem(s: IntakeFormState): string | null {
  if (s.tab === "paste") {
    const u = cleanIntakeUrl(s.url);
    if (!u.ok) return u.reasonZh;
    const t = cleanIntakeText(s.text);
    if (t.length < INTAKE_LIMITS.TEXT_MIN) return t ? INTAKE_TEXT_ZH.textTooShort : INTAKE_TEXT_ZH.textMissing;
    if (t.length > INTAKE_LIMITS.TEXT_MAX) return INTAKE_TEXT_ZH.textTooLong;
    return null;
  }
  const u = optionalIntakeUrl(s.url);
  if (!u.ok) return u.reasonZh;
  if (!s.fileName) return s.tab === "screenshot" ? INTAKE_TEXT_ZH.imageMissing : INTAKE_TEXT_ZH.pdfMissing;
  if (s.tab === "screenshot") {
    if ((s.fileSize ?? 0) > INTAKE_LIMITS.IMAGE_MAX_BYTES) return INTAKE_TEXT_ZH.imageTooBig;
    const t = cleanIntakeText(s.transcription);
    if (t.length < INTAKE_LIMITS.TRANSCRIPTION_MIN) return INTAKE_TEXT_ZH.transcriptionTooShort;
    if (t.length > INTAKE_LIMITS.TRANSCRIPTION_MAX) return INTAKE_TEXT_ZH.transcriptionTooLong;
    return null;
  }
  if ((s.fileSize ?? 0) > INTAKE_LIMITS.PDF_MAX_BYTES) return INTAKE_TEXT_ZH.pdfTooBig;
  return null;
}

const INPUT = "w-full rounded-md border border-border/80 bg-background px-2 py-1 text-xs text-foreground";
const BTN =
  "rounded-md border border-border/80 bg-background px-2 py-0.5 text-[11px] text-foreground hover:bg-muted/40 disabled:cursor-not-allowed disabled:opacity-50";
const TAB_ON = "border-accent text-accent";

/** 补页框的展示部分（不发请求；测试直接渲染） */
export function ResearchIntakeForm({
  branchLabelZh,
  state,
  busy = false,
  message = null,
  onChange = () => undefined,
  onPickFile = () => undefined,
  onSubmit = () => undefined,
  onCancel = () => undefined,
  bookmarkletRef,
  bookmarkletClicked = false,
  onBookmarkletClick = () => undefined,
}: {
  branchLabelZh: string;
  state: IntakeFormState;
  busy?: boolean;
  /** 接口给的中文句（没收下的原因等） */
  message?: string | null;
  onChange?: (patch: Partial<IntakeFormState>) => void;
  onPickFile?: (file: File | null) => void;
  onSubmit?: () => void;
  onCancel?: () => void;
  bookmarkletRef?: Ref<HTMLAnchorElement>;
  /** 点了书签小工具（在青砚里点没有用）：写一句怎么用 */
  bookmarkletClicked?: boolean;
  onBookmarkletClick?: () => void;
}) {
  const T = INTAKE_DIALOG_TEXT;
  const problem = intakeFormProblem(state);
  const tabs: IntakeTab[] = ["paste", "screenshot", "pdf"];
  return (
    <div className="space-y-3" data-testid="research-intake-form">
      <h3 className="text-sm font-medium text-foreground">{T.titleOf(branchLabelZh)}</h3>
      <p className="text-[11px] text-muted" data-testid="research-intake-note">
        {INTAKE_TEXT_ZH.manualNote}
      </p>
      <div className="flex flex-wrap gap-1" role="tablist">
        {tabs.map((t) => (
          <button
            key={t}
            type="button"
            role="tab"
            aria-selected={state.tab === t}
            className={state.tab === t ? `${BTN} ${TAB_ON}` : BTN}
            disabled={busy}
            onClick={() => onChange({ tab: t })}
          >
            {T.tabs[t]}
          </button>
        ))}
      </div>

      {state.tab === "paste" ? (
        <div className="space-y-2" data-testid="research-intake-paste">
          <label className="block text-[11px] text-muted">
            {T.url}
            <input className={INPUT} type="url" inputMode="url" value={state.url} disabled={busy} onChange={(e) => onChange({ url: e.target.value })} />
          </label>
          <label className="block text-[11px] text-muted">
            {T.title}
            <input className={INPUT} type="text" value={state.title} disabled={busy} onChange={(e) => onChange({ title: e.target.value })} />
          </label>
          <label className="block text-[11px] text-muted">
            {T.text}
            <textarea className={`${INPUT} min-h-[8rem]`} value={state.text} placeholder={T.textHint} disabled={busy} onChange={(e) => onChange({ text: e.target.value })} />
          </label>
          <p className="text-[10px] text-muted">{T.chars(cleanIntakeText(state.text).length)}</p>
        </div>
      ) : null}

      {state.tab === "screenshot" ? (
        <div className="space-y-2" data-testid="research-intake-screenshot">
          <label className="block text-[11px] text-muted">
            {T.pickImage}
            <input className="block text-[11px]" type="file" accept="image/png,image/jpeg,image/webp" disabled={busy} onChange={(e) => onPickFile(e.target.files?.[0] ?? null)} />
          </label>
          {state.fileName ? (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2" data-testid="research-intake-side-by-side">
              {/* 本地预览地址（blob:），只在这个浏览器里显示；点图在新窗口看大图 */}
              <div className="max-h-[28rem] overflow-auto rounded border border-border/60">
                {state.previewUrl ? (
                  <a href={state.previewUrl} target="_blank" rel="noopener noreferrer" title={T.imageOpen}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={state.previewUrl} alt={T.imageAlt} className="w-full object-contain" />
                  </a>
                ) : (
                  <p className="p-2 text-[11px] text-muted">{state.fileName}</p>
                )}
              </div>
              <label className="block text-[11px] text-muted">
                {T.transcription}
                <textarea
                  className={`${INPUT} min-h-[10rem]`}
                  value={state.transcription}
                  placeholder={T.transcriptionHint}
                  disabled={busy}
                  onChange={(e) => onChange({ transcription: e.target.value })}
                />
              </label>
            </div>
          ) : null}
          <label className="block text-[11px] text-muted">
            {T.urlOptional}
            <input className={INPUT} type="url" inputMode="url" value={state.url} disabled={busy} onChange={(e) => onChange({ url: e.target.value })} />
          </label>
        </div>
      ) : null}

      {state.tab === "pdf" ? (
        <div className="space-y-2" data-testid="research-intake-pdf">
          <label className="block text-[11px] text-muted">
            {T.pickPdf}
            <input className="block text-[11px]" type="file" accept="application/pdf" disabled={busy} onChange={(e) => onPickFile(e.target.files?.[0] ?? null)} />
          </label>
          {state.fileName ? <p className="text-[11px] text-muted">{state.fileName}</p> : null}
          <label className="block text-[11px] text-muted">
            {T.urlOptional}
            <input className={INPUT} type="url" inputMode="url" value={state.url} disabled={busy} onChange={(e) => onChange({ url: e.target.value })} />
          </label>
        </div>
      ) : null}

      <div className="rounded-md border border-border/60 p-2" data-testid="research-intake-bookmarklet-box">
        <p className="text-[11px] font-medium text-foreground">{T.bookmarkletTitle}</p>
        <p className="mt-0.5">
          {/* 地址在挂载后由框设上（React 不渲染 javascript: 链接）；点它在青砚里没有用，拖到书签栏用 */}
          <a
            ref={bookmarkletRef}
            className="text-xs text-accent underline"
            draggable
            data-testid="research-intake-bookmarklet"
            onClick={(e) => {
              e.preventDefault();
              onBookmarkletClick();
            }}
          >
            {T.bookmarkletLink}
          </a>
          {bookmarkletClicked ? <span className="ml-2 text-[11px] text-amber-700">{T.bookmarkletDontClick}</span> : null}
        </p>
        <p className="mt-0.5 text-[11px] text-muted">{T.bookmarkletHow}</p>
      </div>

      {message ? <p className="text-xs text-amber-700">{message}</p> : null}
      {problem && !message ? <p className="text-[11px] text-muted">{problem}</p> : null}
      <div className="flex gap-2">
        <button type="button" className={BTN} disabled={busy || problem !== null} onClick={() => onSubmit()} data-testid="research-intake-submit">
          {busy ? T.submitting : T.submit}
        </button>
        <button type="button" className={BTN} disabled={busy} onClick={() => onCancel()}>
          {T.cancel}
        </button>
      </div>
    </div>
  );
}

/** 补页框（发请求）：收下 → onDone(接口给的那一句)；没收下 → 框里写原因，内容留着 */
export function ResearchIntakeDialog({
  projectId,
  branchKey,
  branchLabelZh,
  onClose,
  onDone,
}: {
  projectId: string;
  branchKey: string;
  branchLabelZh: string;
  onClose: () => void;
  onDone: (messageZh: string) => void;
}) {
  const [state, setState] = useState<IntakeFormState>(EMPTY_INTAKE_FORM);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [linkClicked, setLinkClicked] = useState(false);
  const fileRef = useRef<File | null>(null);
  const linkRef = useRef<HTMLAnchorElement | null>(null);

  // 书签小工具的地址：挂载后按本站地址生成（不经 React 渲染 javascript: 链接）
  useEffect(() => {
    try {
      linkRef.current?.setAttribute("href", bookmarkletCode(window.location.origin));
    } catch {
      // 地址不是 http / https（不该发生）：不给链接
    }
  }, []);

  // Esc 关掉补页框（提交中不关）
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, onClose]);

  // 本地预览地址用完收回
  useEffect(() => {
    const url = state.previewUrl;
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [state.previewUrl]);

  const change = (patch: Partial<IntakeFormState>) => {
    setMessage(null);
    setState((s) => {
      // 换页签时文件不跨页签（截图与 PDF 各选各的）
      if (patch.tab && patch.tab !== s.tab) {
        fileRef.current = null;
        return { ...s, ...patch, fileName: null, fileSize: null, fileType: null, previewUrl: null };
      }
      return { ...s, ...patch };
    });
  };

  const pick = (file: File | null) => {
    setMessage(null);
    fileRef.current = file;
    setState((s) => ({
      ...s,
      fileName: file ? file.name.slice(0, 120) : null,
      fileSize: file ? file.size : null,
      fileType: file ? file.type || null : null,
      // 截图页签选了文件就显示抄录框与本地预览（是不是图片由接口按文件头判）
      previewUrl: file && s.tab === "screenshot" ? URL.createObjectURL(file) : null,
    }));
  };

  const submit = async () => {
    if (intakeFormProblem(state)) return;
    setBusy(true);
    setMessage(null);
    const url = `/api/projects/${encodeURIComponent(projectId)}/research-tree/intake`;
    try {
      let res: Response;
      if (state.tab === "paste") {
        res = await apiFetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ branchKey, url: state.url.trim(), title: state.title, text: state.text }),
        });
      } else {
        const form = new FormData();
        form.set("branchKey", branchKey);
        form.set("kind", state.tab);
        if (fileRef.current) form.set("file", fileRef.current);
        if (state.url.trim()) form.set("url", state.url.trim());
        if (state.tab === "screenshot") form.set("transcription", state.transcription);
        res = await apiFetch(url, { method: "POST", body: form });
      }
      const j = (await res.json().catch(() => null)) as { saved?: unknown; messageZh?: unknown; error?: unknown } | null;
      if (res.ok && j?.saved === true) {
        onDone(typeof j.messageZh === "string" && j.messageZh ? j.messageZh : INTAKE_TEXT_ZH.saved);
        return;
      }
      setMessage(typeof j?.error === "string" && j.error ? j.error : INTAKE_DIALOG_TEXT.failed);
    } catch {
      setMessage(INTAKE_DIALOG_TEXT.failed);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-label={INTAKE_DIALOG_TEXT.titleOf(branchLabelZh)}>
      <div className={`max-h-[90vh] w-full overflow-y-auto rounded-t-xl border border-border/70 bg-background p-4 sm:rounded-xl ${state.tab === "screenshot" ? "max-w-4xl" : "max-w-2xl"}`}>
        <ResearchIntakeForm
          branchLabelZh={branchLabelZh}
          state={state}
          busy={busy}
          message={message}
          onChange={change}
          onPickFile={pick}
          onSubmit={() => void submit()}
          onCancel={onClose}
          bookmarkletRef={linkRef}
          bookmarkletClicked={linkClicked}
          onBookmarkletClick={() => setLinkClicked(true)}
        />
      </div>
    </div>
  );
}
