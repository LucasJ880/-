/**
 * 一键送页（TREE-6）：收下一页 / 撤回一页，随即为那一支发起重算（design D4）。只被补页接口
 * （src/app/api/projects/[id]/research-tree/intake/route.ts）引用（守卫测试）。
 *
 * 收下：先查有没有在查的树（有 → 409，什么都不存）→ 把正文 JSON 与原文件写进私有文件存储 → 事务里拿与发起服务同一把
 * 项目级咨询锁，再查一次在查的树与上限，写审计行（不含正文）→ 以提交人的身份调发起服务：有树时在最新一棵上重新查这一支，
 * 没有树时建整棵树，发起方式都记 human_page_intake。锁拿不到、事务里查到在查的树或超上限 → 删掉刚写的文件、不写审计。
 * 存好之后才在锁外发起：这中间别人建出的树是在审计行写好之后建的，它的这一支开跑时会读到这一页（发起服务复用它）。
 * 存好了而发起失败（额度、运行时没开）→ 照实返回 saved: true、started: false 与原因句。
 *
 * 撤回同样：有在查的树 → 409、不撤；撤回记一行审计，之后的分支不再读这一页，并为这一支发起重算。文件留着（撤回的那一页
 * 在列表里划掉，原图照样能看）。
 *
 * 不打印、不把正文与原始错误文本放进返回的句子（只回固定的中文句）。
 */

import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { OPEN_RESEARCH_STATUSES, researchJobWhere, researchStartLockKey, startResearchTree, type StartResearchTreeResult } from "./start";
import {
  intakeCapReason,
  intakeFileStore,
  loadProjectIntakeIndex,
  newIntakeId,
  removeIntakeFiles,
  saveIntakeFiles,
  sha256Hex,
  writeIntakeAudit,
  writeIntakeWithdrawAudit,
  INTAKE_RECORD_VERSION,
  type IntakeFileInput,
} from "./intake-store";
import { INTAKE_TEXT_ZH, isIntakeId, notStartedZh, type IntakeBranchKey } from "./intake-pure";
import type { IntakeKind } from "./types";

export type IntakeActor = { orgId: string; projectId: string; userId: string; role?: string | null };

export type IntakeSubmission = {
  branchKey: IntakeBranchKey;
  kind: IntakeKind;
  url: string | null;
  urlCleaned: boolean;
  title: string | null;
  /** 正文（粘贴的文字 / PDF 取出的文字 / 截图的抄录），已清洗、已校验长度 */
  text: string;
  file: (IntakeFileInput & { name: string | null }) | null;
  pages: number | null;
};

/** 接口直接回的状态与 JSON（错误一律是固定的中文句） */
export type IntakeResponse = { status: number; body: Record<string, unknown> };

const fail = (status: number, error: string): IntakeResponse => ({ status, body: { error } });

/** 发起服务没成时给人看的原因 */
const START_FAIL_ZH: Readonly<Record<Extract<StartResearchTreeResult, { ok: false }>["code"], string>> = Object.freeze({
  FEATURE_DISABLED: "调研树没有对本组织开放",
  INVALID_TRIGGER: "发起方式不对",
  WORKFORCE_DISABLED: "后台任务服务未开启",
  BUSY: "正在开始调研",
  CREATE_FAILED: "开始重算没有成功",
  BASE_NOT_FOUND: "没有找到上一棵调研树",
  STALE_BASE: "调研树已经更新",
});
const QUOTA_ZH = "AI 任务额度不够（今日次数或同时运行数到上限）";
const START_ERROR_ZH = "开始重算时出错";

type LockedOutcome = "ok" | "busy" | "starting" | { cap: string } | "missing" | "already";

/** 事务里：拿与发起服务同一把项目级咨询锁（拿不到 = 别人正在发起），再查在查的树；然后做 body */
async function underProjectLock(actor: IntakeActor, body: (tx: Prisma.TransactionClient) => Promise<LockedOutcome>): Promise<LockedOutcome> {
  return db.$transaction(
    async (tx: Prisma.TransactionClient) => {
      const got = await tx.$queryRaw<Array<{ got: boolean }>>`SELECT pg_try_advisory_xact_lock(hashtext(${researchStartLockKey(actor.orgId, actor.projectId)})) AS got`;
      if (!got[0]?.got) return "starting";
      const open = await tx.agentRun.findFirst({
        where: { ...researchJobWhere(actor.orgId, actor.projectId), status: { in: [...OPEN_RESEARCH_STATUSES] } },
        select: { id: true },
      });
      if (open) return "busy";
      return body(tx);
    },
    { timeout: 20_000 },
  );
}

async function hasOpenTree(actor: IntakeActor): Promise<boolean> {
  const open = await db.agentRun.findFirst({
    where: { ...researchJobWhere(actor.orgId, actor.projectId), status: { in: [...OPEN_RESEARCH_STATUSES] } },
    select: { id: true },
  });
  return open !== null;
}

/**
 * 以提交人的身份为这一支发起重算（D4）：项目已有调研树 → 在最新一棵上重新查这一支；还没有 → 建整棵树。发起方式都记
 * human_page_intake。请求号由补页号定（同一页重试只建一棵）。
 */
async function restartBranch(actor: IntakeActor, branchKey: IntakeBranchKey, requestId: string): Promise<{ started: boolean; reused: boolean; jobId: string | null; reasonZh: string | null }> {
  try {
    const latest = await db.agentRun.findFirst({
      where: researchJobWhere(actor.orgId, actor.projectId),
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: { id: true },
    });
    const r = await startResearchTree({
      orgId: actor.orgId,
      projectId: actor.projectId,
      userId: actor.userId,
      role: actor.role ?? null,
      trigger: "human_page_intake",
      requestId,
      rerun: latest ? { baseJobId: latest.id, branchKey } : null,
    });
    if (r.ok) return { started: true, reused: r.reused, jobId: r.jobId, reasonZh: null };
    return { started: false, reused: false, jobId: null, reasonZh: START_FAIL_ZH[r.code] ?? START_ERROR_ZH };
  } catch (err) {
    // 只认额度不够这一种（照发起接口的口径），不把原始错误文本带出去
    const quota = err instanceof Error && err.message.includes("配额");
    return { started: false, reused: false, jobId: null, reasonZh: quota ? QUOTA_ZH : START_ERROR_ZH };
  }
}

/** 收下一页补页（接口已经校验过权限、开关、项目类型与三种方式的内容） */
export async function submitResearchIntake(actor: IntakeActor, sub: IntakeSubmission): Promise<IntakeResponse> {
  const store = intakeFileStore();
  if (!store.configured()) return fail(503, INTAKE_TEXT_ZH.storeMissing);
  try {
    // 先查再存：有在查的树时什么都不存，补页框里的内容留着
    if (await hasOpenTree(actor)) return fail(409, INTAKE_TEXT_ZH.treeBusy);
    const cap = intakeCapReason(await loadProjectIntakeIndex(actor.orgId, actor.projectId), sub.branchKey);
    if (cap) return fail(400, cap);
  } catch {
    return fail(500, INTAKE_TEXT_ZH.saveFailed);
  }

  const intakeId = newIntakeId();
  let saved: Awaited<ReturnType<typeof saveIntakeFiles>>;
  try {
    saved = await saveIntakeFiles(store, { projectId: actor.projectId, intakeId, text: sub.text, file: sub.file ? { bytes: sub.file.bytes, ext: sub.file.ext } : null });
  } catch {
    return fail(500, INTAKE_TEXT_ZH.saveFailed);
  }

  let outcome: LockedOutcome;
  try {
    outcome = await underProjectLock(actor, async (tx) => {
      const cap = intakeCapReason(await loadProjectIntakeIndex(actor.orgId, actor.projectId, tx), sub.branchKey);
      if (cap) return { cap };
      await writeIntakeAudit(tx, {
        orgId: actor.orgId,
        userId: actor.userId,
        projectId: actor.projectId,
        data: {
          v: INTAKE_RECORD_VERSION,
          intakeId,
          branchKey: sub.branchKey,
          kind: sub.kind,
          url: sub.url,
          urlCleaned: sub.urlCleaned,
          title: sub.title,
          chars: sub.text.length,
          sha256: sha256Hex(sub.text),
          contentPath: saved.contentPath,
          filePath: saved.filePath,
          fileName: sub.file?.name ?? null,
          pages: sub.pages,
        },
      });
      return "ok";
    });
  } catch {
    await removeIntakeFiles(store, saved.written);
    return fail(500, INTAKE_TEXT_ZH.saveFailed);
  }
  if (outcome !== "ok") {
    await removeIntakeFiles(store, saved.written);
    if (outcome === "busy") return fail(409, INTAKE_TEXT_ZH.treeBusy);
    if (outcome === "starting") return fail(409, INTAKE_TEXT_ZH.starting);
    if (typeof outcome === "object") return fail(400, outcome.cap);
    return fail(500, INTAKE_TEXT_ZH.saveFailed);
  }

  const r = await restartBranch(actor, sub.branchKey, `page_intake:${intakeId}`);
  const messageZh = r.started ? (r.reused ? INTAKE_TEXT_ZH.savedReused : INTAKE_TEXT_ZH.saved) : notStartedZh(INTAKE_TEXT_ZH.savedNotStarted, r.reasonZh ?? START_ERROR_ZH);
  return { status: 200, body: { intakeId, saved: true, started: r.started, jobId: r.jobId, messageZh } };
}

/** 撤回一页补页（D4）：补页不是本项目的或不存在 → 404；有在查的树 → 409、不撤；撤回后为这一支发起重算 */
export async function withdrawResearchIntake(actor: IntakeActor, rawIntakeId: unknown): Promise<IntakeResponse> {
  if (!isIntakeId(rawIntakeId)) return fail(404, INTAKE_TEXT_ZH.notFound);
  const intakeId = rawIntakeId;
  let branchKey: IntakeBranchKey;
  try {
    const entry = (await loadProjectIntakeIndex(actor.orgId, actor.projectId)).find((e) => e.intakeId === intakeId);
    if (!entry) return fail(404, INTAKE_TEXT_ZH.notFound);
    if (entry.withdrawn) return { status: 200, body: { intakeId, withdrawn: true, changed: false, started: false, jobId: null, messageZh: INTAKE_TEXT_ZH.alreadyWithdrawn } };
    if (await hasOpenTree(actor)) return fail(409, INTAKE_TEXT_ZH.treeBusy);
    branchKey = entry.branchKey;
  } catch {
    return fail(500, INTAKE_TEXT_ZH.withdrawFailed);
  }

  let outcome: LockedOutcome;
  try {
    outcome = await underProjectLock(actor, async (tx) => {
      const e = (await loadProjectIntakeIndex(actor.orgId, actor.projectId, tx)).find((x) => x.intakeId === intakeId);
      if (!e) return "missing";
      if (e.withdrawn) return "already";
      await writeIntakeWithdrawAudit(tx, { orgId: actor.orgId, userId: actor.userId, projectId: actor.projectId, intakeId, branchKey });
      return "ok";
    });
  } catch {
    return fail(500, INTAKE_TEXT_ZH.withdrawFailed);
  }
  if (outcome === "busy") return fail(409, INTAKE_TEXT_ZH.treeBusy);
  if (outcome === "starting") return fail(409, INTAKE_TEXT_ZH.starting);
  if (outcome === "missing") return fail(404, INTAKE_TEXT_ZH.notFound);
  if (outcome === "already") return { status: 200, body: { intakeId, withdrawn: true, changed: false, started: false, jobId: null, messageZh: INTAKE_TEXT_ZH.alreadyWithdrawn } };
  if (outcome !== "ok") return fail(500, INTAKE_TEXT_ZH.withdrawFailed);

  const r = await restartBranch(actor, branchKey, `page_intake_withdraw:${intakeId}`);
  const messageZh = r.started ? (r.reused ? INTAKE_TEXT_ZH.withdrawnReused : INTAKE_TEXT_ZH.withdrawn) : notStartedZh(INTAKE_TEXT_ZH.withdrawnNotStarted, r.reasonZh ?? START_ERROR_ZH);
  return { status: 200, body: { intakeId, withdrawn: true, changed: true, started: r.started, jobId: r.jobId, messageZh } };
}
