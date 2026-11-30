import { NextRequest, NextResponse } from "next/server";
import { requireProjectWriteAccess } from "@/lib/projects/access";
import { isResearchTreeEnabledForOrg } from "@/lib/tender-research-tree/flags";
import { precheckResearchIntake, submitResearchIntake, withdrawResearchIntake, type IntakeSubmission } from "@/lib/tender-research-tree/intake";
import { extractIntakePdfPages } from "@/lib/tender-research-tree/intake-store";
import {
  INTAKE_LIMITS,
  INTAKE_TEXT_ZH,
  cleanIntakeFileName,
  cleanIntakeTitle,
  intakeBodyKind,
  intakeRequestCrossSite,
  isIntakeBranchKey,
  optionalIntakeUrl,
  pdfIntakeText,
  validateIntakeFile,
  validatePasteIntake,
  validateTranscription,
} from "@/lib/tender-research-tree/intake-pure";

/**
 * TREE-6 一键送页 — 人把看到的一页送进调研树的某一支（design D1–D11）
 *
 * POST /api/projects/[id]/research-tree/intake
 *   application/json（粘贴 / 书签小工具带来的）: { branchKey, url, title?, text, via?: "bookmarklet" }
 *   multipart/form-data（截图 / PDF）: branchKey, kind: "screenshot" | "pdf", file, url?, title?, transcription（截图必填）
 *   → { intakeId, saved: true, started, jobId, messageZh }
 *   application/json { action: "withdraw", intakeId } → { intakeId, withdrawn: true, changed, started, jobId, messageZh }
 *
 * 第一步、不带条件地校验项目写权限（失败原样返回）；项目没有组织或开关对该组织关着 → 404，不存任何东西；不是招投标项目 → 409；
 * 请求体不是这两种类型 → 415；请求体按上限一块一块读（不靠声明的长度），超了 413、不解析；浏览器说这个请求不是本站页面发来的（Sec-Fetch-Site / Origin）→ 403；条款一支与不认识的支 →
 * 400「这一支不收补页」；没配文件存储 → 503；有在查的树 → 409「调研树还在查，等这一棵查完再补」；超上限 → 400——这几项在读文件
 * 与解析 PDF 之前查，都不存任何东西。截图不识别、不交给任何模型（抄录就是正文）；PDF 用既有的 unpdf 一页一页取前 50 页的
 * 文字层，扫描件 400 不存。系统不因补页去请求这个网址。正文只在请求体里；出错只回固定的中文句（不带原始错误文本）；本文件
 * 不打印任何东西。
 */

export const maxDuration = 60;

const NOT_FOUND = { error: "未找到" } as const;

/**
 * 请求体的上限：JSON（正文最多 5 万字，UTF-8 下按 4 字节算再留余量）；表单（截图与 PDF 最多 4 MB，留 256 KB 给抄录与别的
 * 字段；合起来仍在 Vercel 函数请求体约 4.5 MB 的上限之内）
 */
const JSON_MAX_BYTES = INTAKE_LIMITS.TEXT_MAX * 4 + 64 * 1024;
const FORM_MAX_BYTES = Math.max(INTAKE_LIMITS.PDF_MAX_BYTES, INTAKE_LIMITS.IMAGE_MAX_BYTES) + 256 * 1024;

const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });

/**
 * 按上限读请求体：声明的长度超了不读；没声明（分块上传）或声明得不对的，一块一块读、边读边数，超过上限立刻停下、取消读取
 * （不把整个请求读进内存）。读出错 → "UNREADABLE"。
 */
async function readCappedBody(request: NextRequest, maxBytes: number): Promise<Buffer | "TOO_LARGE" | "UNREADABLE"> {
  const declared = Number(request.headers.get("content-length") ?? "");
  if (Number.isFinite(declared) && declared > maxBytes) return "TOO_LARGE";
  const reader = request.body?.getReader();
  if (!reader) return Buffer.alloc(0);
  const chunks: Buffer[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        return "TOO_LARGE";
      }
      chunks.push(Buffer.from(value));
    }
  } catch {
    return "UNREADABLE";
  }
  return Buffer.concat(chunks);
}

type Actor = { orgId: string; projectId: string; userId: string; role: string };

/** 表单上传：截图（文件头校验、≤4 MB、抄录 20 ～ 5 000 字）或 PDF（文件头校验、≤4 MB、取文字层） */
async function formSubmission(request: NextRequest, actor: Actor): Promise<{ ok: true; sub: IntakeSubmission } | { ok: false; res: NextResponse }> {
  const raw = await readCappedBody(request, FORM_MAX_BYTES);
  if (raw === "TOO_LARGE") return { ok: false, res: bad(INTAKE_TEXT_ZH.bodyTooBig, 413) };
  if (raw === "UNREADABLE") return { ok: false, res: bad(INTAKE_TEXT_ZH.badBody) };
  let form: FormData;
  try {
    // 读够了（没超上限）再按原来的请求体类型（带 boundary）解析
    form = await new Response(new Uint8Array(raw), { headers: { "content-type": request.headers.get("content-type") ?? "" } }).formData();
  } catch {
    return { ok: false, res: bad(INTAKE_TEXT_ZH.badBody) };
  }
  const branchKey = form.get("branchKey");
  if (!isIntakeBranchKey(branchKey)) return { ok: false, res: bad(INTAKE_TEXT_ZH.branchNotAccepted) };
  const kind = form.get("kind");
  if (kind !== "screenshot" && kind !== "pdf") return { ok: false, res: bad(INTAKE_TEXT_ZH.kindInvalid) };
  // 注定被拒的（没配文件存储、有在查的树、超上限）不读文件、不解析 PDF
  const pre = await precheckResearchIntake(actor, branchKey);
  if (pre) return { ok: false, res: NextResponse.json(pre.body, { status: pre.status }) };
  const file = form.get("file");
  if (!file || typeof file === "string") return { ok: false, res: bad(kind === "screenshot" ? INTAKE_TEXT_ZH.imageMissing : INTAKE_TEXT_ZH.pdfMissing) };
  const max = kind === "screenshot" ? INTAKE_LIMITS.IMAGE_MAX_BYTES : INTAKE_LIMITS.PDF_MAX_BYTES;
  if (file.size > max) return { ok: false, res: bad(kind === "screenshot" ? INTAKE_TEXT_ZH.imageTooBig : INTAKE_TEXT_ZH.pdfTooBig) };
  const bytes = Buffer.from(await file.arrayBuffer());
  const checked = validateIntakeFile(kind, bytes);
  if (!checked.ok) return { ok: false, res: bad(checked.reasonZh) };
  const url = optionalIntakeUrl(form.get("url"));
  if (!url.ok) return { ok: false, res: bad(url.reasonZh) };
  const title = cleanIntakeTitle(form.get("title"));
  const fileName = cleanIntakeFileName("name" in file && typeof file.name === "string" ? file.name : null);
  const base = { branchKey, url: url.url, urlCleaned: url.urlCleaned, title, file: { bytes, ext: checked.ext, name: fileName } };
  if (kind === "screenshot") {
    // 截图不识别、不交给任何模型：抄录就是这一页的正文
    const t = validateTranscription(form.get("transcription"));
    if (!t.ok) return { ok: false, res: bad(t.reasonZh) };
    return { ok: true, sub: { ...base, kind: "screenshot", text: t.text, pages: null } };
  }
  // PDF：既有的 unpdf，一页一页只取前 50 页
  let pages: Array<{ pageNumber: number; contentText: string }>;
  try {
    pages = (await extractIntakePdfPages(bytes)).pages;
  } catch {
    return { ok: false, res: bad(INTAKE_TEXT_ZH.pdfUnreadable) };
  }
  const t = pdfIntakeText(pages);
  if (!t) return { ok: false, res: bad(INTAKE_TEXT_ZH.pdfNoText) };
  if (t.text.length < INTAKE_LIMITS.TEXT_MIN) return { ok: false, res: bad(INTAKE_TEXT_ZH.pdfNoText) };
  return { ok: true, sub: { ...base, kind: "pdf", text: t.text, pages: t.pagesRead } };
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const access = await requireProjectWriteAccess(request, id);
  if (access instanceof NextResponse) return access;

  const orgId = access.project.orgId;
  if (!orgId || !isResearchTreeEnabledForOrg(orgId)) {
    return NextResponse.json(NOT_FOUND, { status: 404 });
  }
  if (access.project.workDomain !== "tender") {
    return bad("只有招投标项目能补页", 409);
  }
  const bodyKind = intakeBodyKind(request.headers.get("content-type"));
  if (!bodyKind) return bad(INTAKE_TEXT_ZH.badBody, 415);
  if (
    intakeRequestCrossSite({
      secFetchSite: request.headers.get("sec-fetch-site"),
      origin: request.headers.get("origin"),
      hosts: [request.headers.get("x-forwarded-host"), request.headers.get("host")],
    })
  ) {
    return bad(INTAKE_TEXT_ZH.crossSite, 403);
  }
  const actor: Actor = { orgId, projectId: access.project.id, userId: access.user.id, role: access.user.role };

  try {
    if (bodyKind === "form") {
      const f = await formSubmission(request, actor);
      if (!f.ok) return f.res;
      const r = await submitResearchIntake(actor, f.sub);
      return NextResponse.json(r.body, { status: r.status });
    }

    const bytes = await readCappedBody(request, JSON_MAX_BYTES);
    if (bytes === "TOO_LARGE") return bad(INTAKE_TEXT_ZH.textTooBig, 413);
    if (bytes === "UNREADABLE") return bad(INTAKE_TEXT_ZH.badBody);
    let body: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(bytes.toString("utf8"));
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return bad(INTAKE_TEXT_ZH.badBody);
      body = parsed as Record<string, unknown>;
    } catch {
      return bad(INTAKE_TEXT_ZH.badBody);
    }

    if (body.action === "withdraw") {
      const r = await withdrawResearchIntake(actor, body.intakeId);
      return NextResponse.json(r.body, { status: r.status });
    }
    if (body.action !== undefined) return bad("不支持的操作");

    const p = validatePasteIntake({ branchKey: body.branchKey, url: body.url, title: body.title, text: body.text, via: body.via });
    if (!p.ok) return bad(p.reasonZh);
    const r = await submitResearchIntake(actor, {
      branchKey: p.branchKey,
      kind: p.kind,
      url: p.url,
      urlCleaned: p.urlCleaned,
      title: p.title,
      text: p.text,
      file: null,
      pages: null,
    });
    return NextResponse.json(r.body, { status: r.status });
  } catch {
    return bad(INTAKE_TEXT_ZH.saveFailed, 500);
  }
}
