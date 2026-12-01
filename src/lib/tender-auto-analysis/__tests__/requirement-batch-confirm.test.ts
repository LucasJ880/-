/**
 * RFQ-AUTO-4 招标要求审核的批量确认 — 纯逻辑测试 + 面板源码断言
 * 运行：npx tsx src/lib/tender-auto-analysis/__tests__/requirement-batch-confirm.test.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  BATCH_CONFIRM_LIMIT, approveHintZh, batchConfirmResultZh, canBatchConfirm, chunkRequirementIds, countRequirementReview,
  pendingRequirementIds, pruneSelection, reviewCountsLineZh, submitBatchConfirm, toggleSelection, type BatchPostResult,
} from "../requirement-batch-confirm";

let passed = 0;
function ok(name: string, cond: boolean) { assert.equal(cond, true, name); passed += 1; console.log(`  ✓ ${name}`); }

const reqs = [
  { id: "r1", reviewStatus: "AI_EXTRACTED" },
  { id: "r2", reviewStatus: "CONFIRMED" },
  { id: "r3", reviewStatus: "AI_EXTRACTED" },
  { id: "r4", reviewStatus: "REJECTED" },
  { id: "r5", reviewStatus: "AI_EXTRACTED" },
];

console.log("什么时候出现");
ok("只在分析等待审核时出现；已批准、失败、被取代、没有状态都不出现", canBatchConfirm("REVIEW_REQUIRED") && ["APPROVED", "FAILED", "SUPERSEDED", "PENDING", "ANALYZING", "", null, undefined].every((s) => !canBatchConfirm(s)));

console.log("计数");
{
  const c = countRequirementReview(reqs);
  ok("已确认 1、待确认 3、已驳回 1、共 5", c.confirmed === 1 && c.pending === 3 && c.rejected === 1 && c.total === 5);
  ok("计数行的文字", reviewCountsLineZh(c) === "已确认 1 条 · 待确认 3 条 · 已驳回 1 条");
  ok("没有要求时全是 0；不认识的状态只计入总数", countRequirementReview([]).total === 0 && JSON.stringify(countRequirementReview([{ reviewStatus: "SOMETHING_NEW" }])) === JSON.stringify({ confirmed: 0, pending: 0, rejected: 0, total: 1 }));
}

console.log("选择");
ok("全选待确认的：只有那 3 条待确认的，已确认与已驳回的不在其中", pendingRequirementIds(reqs).join() === "r1,r3,r5");
ok("勾选一条待确认的：加入；再点一次：去掉", toggleSelection([], "r3", reqs).join() === "r3" && toggleSelection(["r1", "r3"], "r3", reqs).join() === "r1");
ok("已确认、已驳回、不存在的要求选不上", toggleSelection([], "r2", reqs).length === 0 && toggleSelection([], "r4", reqs).length === 0 && toggleSelection(["r1"], "ghost", reqs).join() === "r1");
ok("不改传入的数组", (() => { const s = ["r1"]; toggleSelection(s, "r3", reqs); toggleSelection(s, "r1", reqs); return s.join() === "r1"; })());
ok("列表刷新后：选中的里面只留仍然待确认的（别人刚处理掉的自动去掉），并去重", pruneSelection(["r1", "r2", "r4", "r5", "r5", "ghost"], reqs).join() === "r1,r5");
ok("这个模块里没有「默认选中」之类的函数：初始选中由调用方给空数组", !/default.*select|preselect|selectAllByDefault/i.test(readFileSync(resolve(__dirname, "../requirement-batch-confirm.ts"), "utf8")));

console.log("分批");
const ids = (n: number) => Array.from({ length: n }, (_, i) => `id${i}`);
ok("接口上限是 200 条", BATCH_CONFIRM_LIMIT === 200);
ok("0 条 → 不提交", chunkRequirementIds([]).length === 0);
ok("1 条、200 条 → 一批", chunkRequirementIds(ids(1)).length === 1 && chunkRequirementIds(ids(200)).length === 1 && chunkRequirementIds(ids(200))[0].length === 200);
ok("201 条 → 200 + 1", chunkRequirementIds(ids(201)).map((c) => c.length).join() === "200,1");
ok("450 条 → 200 + 200 + 50，顺序不变、一条不丢", (() => { const c = chunkRequirementIds(ids(450)); return c.map((x) => x.length).join() === "200,200,50" && c.flat().join() === ids(450).join(); })());
ok("重复的与空的要求号先去掉再分批", chunkRequirementIds(["a", "a", "", "b"]).flat().join() === "a,b");
ok("批大小不合规时用接口上限", chunkRequirementIds(ids(450), 0).map((c) => c.length).join() === "200,200,50" && chunkRequirementIds(ids(450), 2.5).length === 3);
ok("批大小不允许超过接口上限（超出的部分接口会静默丢弃）", chunkRequirementIds(ids(450), 500).map((c) => c.length).join() === "200,200,50" && chunkRequirementIds(ids(450), 100).map((c) => c.length).join() === "100,100,100,100,50");

console.log("结果与提示");
ok("全部确认：只说确认了几条", batchConfirmResultZh({ selected: 3, confirmed: 3 }) === "已确认 3 条。");
ok("实际确认数少于选中数：如实说；不把原因断定为「别人处理了」，让人以刷新后的列表为准", (() => { const m = batchConfirmResultZh({ selected: 3, confirmed: 2 }); return m.startsWith("已确认 2 条") && m.includes("选了 3 条") && m.includes("其中 1 条") && m.includes("以刷新后的列表为准") && !m.includes("别人") && !m.startsWith("已确认 3 条"); })());
ok("中途失败：说明出错，并说清此前已确认了几条", (() => { const m = batchConfirmResultZh({ selected: 450, confirmed: 200, error: "网络出错" }); return m.includes("网络出错") && m.includes("此前已确认 200 条") && m.includes("其余没有确认"); })());
ok("第一批就失败：没有「此前已确认」", batchConfirmResultZh({ selected: 5, confirmed: 0, error: "没有权限" }) === "没有确认成功：没有权限。");
ok("批准前的提示：还有待确认的才有，写明条数、批准后不能再确认、不会进询价单", approveHintZh(4) === "还有 4 条要求没有确认：批准后不能再确认，没确认的不会进询价单。");
ok("待确认为 0（或坏数据）时没有这句提示", approveHintZh(0) === null && approveHintZh(-1) === null && approveHintZh(Number.NaN) === null);

async function submitTests() {
  console.log("提交（用假的接口走一遍真实的提交逻辑）");
  type Auto = { quiet: boolean; tag?: string };
  const okRes = (confirmedCount: number, extra: Record<string, unknown> = {}): BatchPostResult => ({ ok: true, json: { ok: true, confirmedCount, ...extra } });
  const recorder = (answers: Array<BatchPostResult | Error>) => {
    const calls: string[][] = [];
    const post = async (chunk: string[]) => { calls.push(chunk); const a = answers[calls.length - 1]; if (a instanceof Error) throw a; return a; };
    return { calls, post };
  };

  { const r = recorder([okRes(200), okRes(200), okRes(50)]);
    const o = await submitBatchConfirm<Auto>(ids(450), r.post);
    ok("450 条：分三批依次提交，每批不超过 200 条，实际确认数是三批之和", r.calls.map((c) => c.length).join() === "200,200,50" && r.calls.flat().join() === ids(450).join() && o.selected === 450 && o.confirmed === 450 && o.error === null); }
  { const r = recorder([okRes(2)]);
    const o = await submitBatchConfirm<Auto>(["a", "b", "c"], r.post);
    ok("接口说只确认了 2 条：结果就是 2 条，不按选中数算", o.selected === 3 && o.confirmed === 2 && o.error === null && batchConfirmResultZh(o).startsWith("已确认 2 条")); }
  { const r = recorder([okRes(200), { ok: false, json: { error: "这份分析已经不是等待审核" } }, okRes(50)]);
    const o = await submitBatchConfirm<Auto>(ids(450), r.post);
    ok("第二批被拒：停在第二批，第三批不再提交；说明出错并如实报告此前已确认 200 条", r.calls.length === 2 && o.confirmed === 200 && o.error === "这份分析已经不是等待审核" && batchConfirmResultZh(o).includes("此前已确认 200 条")); }
  { const r = recorder([new Error("网络断了"), okRes(1)]);
    const o = await submitBatchConfirm<Auto>(["a"], r.post);
    ok("提交时抛错：不向上抛，记为失败，确认数为 0", r.calls.length === 1 && o.confirmed === 0 && o.error === "网络断了"); }
  { const r = recorder([{ ok: true, json: null }]);
    const o = await submitBatchConfirm<Auto>(["a", "b"], r.post);
    ok("成功的状态码但响应看不懂：按失败处理，不当作「确认了 0 条」", o.confirmed === 0 && !!o.error && o.error.includes("以刷新后的列表为准")); }
  { const r = recorder([{ ok: true, json: { ok: true, confirmedCount: "3" } }]);
    const o = await submitBatchConfirm<Auto>(["a"], r.post);
    ok("确认数不是数字：同样按失败处理", o.confirmed === 0 && !!o.error); }
  { const r = recorder([{ ok: false, json: null }]);
    const o = await submitBatchConfirm<Auto>(["a"], r.post);
    ok("失败且没有错误说明：给一句通用的", o.error === "操作失败"); }
  { const r = recorder([]);
    const o = await submitBatchConfirm<Auto>([], r.post);
    ok("没有选中：不调用接口", r.calls.length === 0 && o.selected === 0 && o.confirmed === 0 && o.error === null); }
  { const r = recorder([okRes(200, { rfqAutoDraft: { quiet: false, tag: "drafted" } }), okRes(200, { rfqAutoDraft: { quiet: true, tag: "round-exists" } }), okRes(50, { rfqAutoDraft: { quiet: true } })]);
    const o = await submitBatchConfirm<Auto>(ids(450), r.post);
    ok("某一批带回需要提示的「自动起草」结果，后面的批次带回不必提示的：保留需要提示的那个，不被冲掉", o.sawAutoDraft && o.autoDraft?.tag === "drafted"); }
  { const r = recorder([okRes(1, { rfqAutoDraft: { quiet: true } })]);
    const o = await submitBatchConfirm<Auto>(["a"], r.post);
    ok("只带回不必提示的结果：没有要显示的，但知道带回过（面板据此清掉旧提示）", o.sawAutoDraft && o.autoDraft === null); }
  { const r = recorder([okRes(1)]);
    const o = await submitBatchConfirm<Auto>(["a"], r.post);
    ok("响应里没有「自动起草」结果（开关没开）：不动面板上已有的提示", !o.sawAutoDraft && o.autoDraft === null); }
}

console.log("面板源码");
{
  const root = resolve(__dirname, "../../../..");
  const panel = readFileSync(resolve(root, "src/components/tender-analysis/analysis-panel.tsx"), "utf8");
  const code = panel.replace(/\{\/\*[\s\S]*?\*\/\}/g, "").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  const route = readFileSync(resolve(root, "src/app/api/projects/[id]/tender-analysis/runs/[runId]/requirements/batch-confirm/route.ts"), "utf8");
  // FIX-22：分析面板上的要求列表去掉了（要求只在投标合规矩阵一处列出，主规格「勾选后批量确认」「提交与结果」随之移除），
  // 下面 15 条从「面板里的批量确认怎么做」改为「面板里已没有这些控件」；计数与批准前的提示改在矩阵上（主规格「计数与批准前的提示」改写）。
  const card = readFileSync(resolve(root, "src/components/tender-analysis/bid-fit-matrix-card.tsx"), "utf8").replace(/\{\/\*[\s\S]*?\*\/\}/g, "").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  ok("面板里没有勾选状态（默认选中之类的无从谈起）", !/selectedReqIds|setSelectedReqIds/.test(code));
  ok("面板里没有批量确认接口的调用", !/requirements\/batch-confirm/.test(code) && !/onlyWhileInReview/.test(code));
  ok("面板里没有提交函数与结果消息", !/submitBatchConfirm|batchConfirmResultZh/.test(code));
  ok("面板里没有提交完成后的清空选中", !/setBatchMessage|batchMessage/.test(code));
  ok("面板里没有按当前列表再筛一遍的选择逻辑", !/pruneSelection|canBatchConfirm/.test(code));
  ok("面板里没有只属于某一份分析的批量结果消息", !/batchNotice/.test(code));
  ok("面板里没有批量确认带回的「自动起草」提示（批准后的结果改在矩阵上显示）", !/outcome\.sawAutoDraft|rfqAutoDraft/.test(code));
  ok("面板里没有全选、取消全选、确认选中三个按钮", !/requirement-select-all|requirement-select-none|requirement-confirm-selected/.test(code));
  ok("面板里没有勾选框", !/type="checkbox"/.test(code) && !/requirement-checkbox/.test(code));
  ok("面板里没有「确认选中」「取消全选」的可用条件", !/selectedCount/.test(code));
  ok("面板里没有「全选待确认的」", !/pendingRequirementIds\(/.test(code));
  ok("没有「一键全部确认」：面板里没有批准请求；矩阵上的「批准分析」仍不顺手确认剩下的", !/confirmAllRequirements/.test(code) && /\{ confirmAllRequirements: false \}/.test(card) && !/confirmAllRequirements: true/.test(card));
  ok("没有批量驳回（面板与矩阵都没有）", !/batch-reject|批量驳回|rejectSelected/.test(code) && !/batch-reject|rejectSelected/.test(card));
  ok("批准前的提示改在矩阵的「批准分析」旁：只在能批准（等待审核、最新一条、有写权限）且还有待确认的要求时显示，面板里不再有", !/approveHintZh/.test(code) && /\{canApprove && approveHintZh\(counts\.review\.pending\) \? \(/.test(card) && /const canApprove = canManage && writable && run\.status === "REVIEW_REQUIRED";/.test(card));
  ok("计数行改在矩阵顶部（按这次分析的全部要求算，开头写分析状态），面板里不再有", !/reviewCountsLineZh/.test(code) && /data-testid="bid-fit-review-counts">\{matrixReviewLineZh\(\{ runStatus: run\.status, counts: counts\.review \}\)\}/.test(card));
  ok("批准前的提示末尾补「（选一项就算确认）」", /\{approveHintZh\(counts\.review\.pending\)\}\{MATRIX_TEXT\.approveHintTail\}/.test(card));
  const review = readFileSync(resolve(root, "src/lib/tender-auto-analysis/review.ts"), "utf8");
  ok("「只在等待审核时确认」写在同一条更新语句的条件里（不是先查再改）；不带这个选项时条件不变", /reviewStatus: "AI_EXTRACTED",\s*\.\.\.\(input\.onlyWhileInReview \? \{ analysisRun: \{ status: "REVIEW_REQUIRED" \} \} : \{\}\),/.test(review));
  ok("接口：只有请求里明确为 true 才启用这道保护；被拒时返回 409", /onlyWhileInReview = body\?\.onlyWhileInReview === true;/.test(route) && /result\.code === "run_not_in_review" \? 409/.test(route));
  ok("审计里的要求号有长度上限", /requirementIds\.filter\(\(id\) => id\.length > 0 && id\.length <= 64\)\.slice\(0, BATCH_CONFIRM_LIMIT\)/.test(route));
  ok("接口：先鉴权、确认成功之后才写审计；审计用吞错的写法；响应结构没有多出字段", route.indexOf("requireTenderAnalysisWrite(") < route.indexOf("batchConfirmRequirements({") && route.indexOf("if (!result.ok)") < route.indexOf("await logAudit({") && !/writeAuditLog\(/.test(route) && /ok: true,\s*confirmedCount: result\.confirmedCount,\s*\.\.\.\(rfqAutoDraft \? \{ rfqAutoDraft \} : \{\}\),/.test(route));
}

submitTests()
  .then(() => console.log(`\n✓ requirement-batch-confirm: ${passed} 项断言全部通过`))
  .catch((e) => { console.error(e); process.exit(1); });
