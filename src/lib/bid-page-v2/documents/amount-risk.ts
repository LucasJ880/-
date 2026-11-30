/**
 * BIDPAGE-7 — 以前的做法生成、可能带我方报价或成本的文件（纯函数；openspec change bid-page-documents-step，design D10）
 *
 * 现在的生成器只有内部项目分析（旧文字版写价差）与给客户的报价单（售价）会写出金额，这两类整类按金额门处理（design D4）。
 * 但列表里还留着以前的做法生成的文件（审查 ③ 逐条读了当时的代码）：
 * - 分析师备忘录 v1（`conclusionVersion` = `tender-analyst-memo/v1`）：有「我方报价引擎快照：售价、全成本、利润」一节；
 * - CHAIN-4b（#522，2026-11-19 18:26 UTC 合并）之前的供应商询价单（不是分析综合那一版的）与供应商技术确认表：拼了项目
 *   AI 上下文的摘录，开头就是预估金额 / 我方报价 / 中标价；
 * - CHAIN-2d（#538，2026-11-23 10:48 UTC 合并）之前的澄清问题清单与投标文件起草：用过带我方成本、目标毛利的旧版策略备忘。
 * 后两类没有版本标记，只能按生成时间分：截止时间取合并时间再加 6 小时（合并到生产部署之间还是旧代码在跑；宁可多挡）。
 * 看不到金额的人只看到这类文件的类型、第几版、生成时间，打不开、下不了；重新生成会按现在的做法出一版。
 */

export const CHAIN_4B_CUTOFF = new Date("2026-11-20T00:26:27Z");
export const CHAIN_2D_CUTOFF = new Date("2026-11-23T16:48:31Z");

function conclusionVersionOf(metaJson: string | null): string | null {
  try {
    const m = JSON.parse(metaJson ?? "{}") as { conclusionVersion?: unknown };
    return typeof m.conclusionVersion === "string" ? m.conclusionVersion : null;
  } catch {
    return null;
  }
}

/** 这份记录是不是以前的做法生成、可能带我方报价或成本 */
export function legacyDocMayCarryAmounts(d: { docType: string; createdAt: Date; metaJson: string | null }): boolean {
  const cv = conclusionVersionOf(d.metaJson);
  if (d.docType === "analyst_memo") return cv === "tender-analyst-memo/v1";
  if (d.docType === "supplier_rfq" || d.docType === "tech_confirm") return d.createdAt < CHAIN_4B_CUTOFF && cv !== "analyst_synthesis_v1";
  if (d.docType === "owner_clarification" || d.docType === "bid_draft") return d.createdAt < CHAIN_2D_CUTOFF;
  return false;
}
