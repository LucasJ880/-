/**
 * TREE-5 情报页签「调研树」卡片：接口回应 → 显示不显示（404 与第一次读到之前不渲染）、各状态渲染出来的文字（服务端静态渲染，
 * 无浏览器 / 无 DB）、按钮只给能改项目的人、出处只有 http / https 是链接、外来文字转义、在查时重读、没有内部说法。
 * 运行：npx tsx src/components/tender-intel/__tests__/research-tree-card.test.tsx
 */
import assert from "node:assert/strict";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  BASIS_ZH,
  RESEARCH_TREE_TEXT,
  ResearchTreeCard,
  ResearchTreePanel,
  TREE_POLL_MAX,
  comparabilityZh,
  keepTreeOnError,
  safeHref,
  shouldPollTree,
  sortedRecords,
  treeCardStateOf,
  usageLineZh,
  waitedOut,
} from "../research-tree-card";
import { SCOPE_BASIS_ZH } from "@/lib/tender-research-tree/awards";
import { RESEARCH_HANDOFF_VERSION } from "@/lib/tender-research-tree/types";
import { BRANCH_ROW_KEYS, branchRowOf } from "@/lib/tender-research-tree/trunk-view";
import type { ResearchRecordView, ResearchTreeView } from "@/lib/tender-research-tree/view";

let passed = 0;
function ok(name: string, cond: boolean, detail?: unknown) {
  assert.equal(cond, true, detail === undefined ? name : `${name}\n${typeof detail === "string" ? detail : JSON.stringify(detail, null, 2).slice(0, 3000)}`);
  passed += 1;
  console.log(`  ✓ ${name}`);
}
const text = (m: string) => m.replace(/<!--.*?-->/g, "").replace(/<[^>]+>/g, "").replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&amp;/g, "&");
const html = (view: ResearchTreeView, canManage: boolean, extra: Partial<React.ComponentProps<typeof ResearchTreePanel>> = {}) =>
  renderToStaticMarkup(<ResearchTreePanel view={view} canManage={canManage} {...extra} />);

const handoff = (kind: string, status: string, statusZh: string, extra: Record<string, unknown> = {}) => ({
  researchHandoff: { version: RESEARCH_HANDOFF_VERSION, kind, status, statusZh, reasonZh: null, found: [], notFound: [], ...extra },
});

const rec = (over: Partial<ResearchRecordView>): ResearchRecordView => ({
  recordId: "r0",
  branchKey: "research_similar",
  branchLabelZh: "同类项目（初查）",
  source: "web",
  url: "https://www.city.example.ca/awards",
  referenceNumber: null,
  buyer: "City of Example",
  winner: "Acme Bins Ltd",
  year: 2023,
  quantity: "10000",
  amount: "230000.00",
  currency: "CAD",
  unitPrice: "23.00",
  basis: ["freight"],
  comparability: { sameBuyer: "yes", sameSpec: "yes", quantityInRange: "unknown", recent: "yes", score: 3 },
  status: "verified",
  statusZh: "已核实",
  reasonsZh: [],
  contradicts: [],
  excluded: false,
  exclusion: null,
  ...over,
});

const records: ResearchRecordView[] = [
  rec({ recordId: "r1", status: "rejected", statusZh: "被拒", reasonsZh: ["重读后页面上找不到合同额"], unitPrice: null }),
  rec({ recordId: "r2" }),
  rec({
    recordId: "r3",
    winner: "<script>alert(1)</script>Evil Co",
    url: null,
    excluded: true,
    status: "excluded",
    statusZh: "人工剔除",
    exclusion: { byZh: "王经理", at: "2026-11-20T10:00:00.000Z", reasonZh: "不是同一种桶" },
  }),
  rec({ recordId: "r4", source: "open_data", branchKey: "research_prior_awards", branchLabelZh: "往期同标", url: null, referenceNumber: "C-2023-0042", status: "single_source", statusZh: "单一来源" }),
  rec({ recordId: "r5", url: "javascript:alert(1)", status: "basis_unclear", statusZh: "口径不明", basis: [] }),
];

function rows(open: boolean, over: Record<string, { status: string; outputJson: unknown } | null> = {}) {
  return BRANCH_ROW_KEYS.map((key) => branchRowOf({ key, jobOpen: open, step: key in over ? over[key]! : null }));
}

const doneRows = rows(false, {
  research_clauses: { status: "completed", outputJson: handoff("clauses", "none", "都未写明", { clauses: null }) },
  research_prior_awards: {
    status: "completed",
    outputJson: handoff("prior_awards", "blocked", "被挡", {
      reasonZh: "两个来源都被挡",
      blockedSites: [{ site: "merx.com", messageZh: "要登录才能看" }],
      notFound: [{ kind: "blocked", messageZh: "MERX 要登录，没有读" }],
      records: [{ recordId: "r4" }],
    }),
  },
  research_similar: { status: "completed", outputJson: handoff("similar", "found", "查到 4 条", { usage: { searches: 6, reads: 4, modelCalls: 5 } }) },
  research_wave2_full: { status: "completed", outputJson: handoff("similar_full", "not_needed", "无需追查") },
  research_wave2_relaxed: { status: "completed", outputJson: handoff("similar_relaxed", "not_needed", "无需追查") },
  research_verify: { status: "completed", outputJson: handoff("verify", "found", "已核实 1 条", { verify: { verifiedCount: 1 }, usage: { searches: 0, reads: 3, modelCalls: 1 } }) },
});
// 第三支的记录号：交接单里没有 records 形状时 branchRowOf 给空；这里手工挂上，模拟读取接口的结果
const withIds = doneRows.map((r) => (r.key === "research_similar" ? { ...r, recordIds: ["r1", "r2", "r3", "r5"] } : r));

const doneView: ResearchTreeView = {
  job: { id: "job1", status: "completed", createdAt: "2026-11-20T09:00:00.000Z", finishedAt: "2026-11-20T09:20:00.000Z", open: false, rerun: null },
  clauses: { state: "done", status: "none", statusZh: "都未写明", reasonZh: null, messagesZh: ["标书里没有写到本地含量"], findings: null },
  verify: { state: "done", status: "found", statusZh: "已核实 1 条", reasonZh: null, legacy: false, verifier: null, verifiedCount: 1, total: 5, records, ranges: [] },
  branches: withIds,
  summary: {
    headlineZh: "5 条里 1 条已核实；已核实且口径一致的不足 3 笔，只列事实，不给区间",
    ranges: [],
    rangesZh: [],
    verifiedCount: 1,
    total: 5,
    pendingReverse: ["Acme Bins Ltd"],
    unchasedLeads: [
      { kind: "manufacturer", labelZh: "查厂家" },
      { kind: "weird_kind", labelZh: "其它建议" },
    ],
    usage: { searches: 6, reads: 7, modelCalls: 6 },
  },
};

console.log("接口回应 → 显示不显示");
{
  ok("404（开关关）→ 不渲染", treeCardStateOf(404, null).kind === "hidden");
  ok("500 / 读不出 → 出错", treeCardStateOf(500, null).kind === "error" && treeCardStateOf(200, null).kind === "error");
  ok("200 → 显示", treeCardStateOf(200, doneView).kind === "ok");
  ok("第一次读到之前：卡片什么都不渲染（开关关着时不闪一下）", renderToStaticMarkup(<ResearchTreeCard projectId="p1" canManage />) === "");
  const kept = keepTreeOnError({ kind: "ok", view: doneView }, { kind: "error" });
  ok("重读时出错：保留上一次的内容，另写一句读不出来", kept.state.kind === "ok" && kept.staleError === true);
  const first = keepTreeOnError({ kind: "loading" }, { kind: "error" });
  ok("第一次就读不出来：出错", first.state.kind === "error" && first.staleError === false);
  ok("重读拿到 404：不渲染（不保留旧的）", keepTreeOnError({ kind: "ok", view: doneView }, { kind: "hidden" }).state.kind === "hidden");
  const stale = text(html(doneView, true, { notice: RESEARCH_TREE_TEXT.readError }));
  ok("读不出来的那句与上一次的内容同时在", stale.includes(RESEARCH_TREE_TEXT.readError) && stale.includes("5 条里 1 条已核实"));
}

console.log("还没有调研");
{
  const none: ResearchTreeView = { job: null, clauses: null, verify: null, branches: [], summary: null };
  const m = html(none, true);
  ok("写「还没有调研」，能改项目的人有「开始调研」", text(m).includes(RESEARCH_TREE_TEXT.none) && m.includes(`>${RESEARCH_TREE_TEXT.start}</button>`));
  const ro = html(none, false);
  ok("只能看的人没有按钮", text(ro).includes(RESEARCH_TREE_TEXT.none) && !/<button/.test(ro));
}

console.log("查完的树");
{
  const m = html(doneView, true);
  const t = text(m);
  ok("顶上的一句话", t.includes("5 条里 1 条已核实；已核实且口径一致的不足 3 笔，只列事实，不给区间"));
  ok("每支一行（五支 + 核对）", BRANCH_ROW_KEYS.every((k) => m.includes(`data-testid="research-branch-${k}"`)));
  ok("被挡的一支：行上写「被挡」，展开里有「〈站〉被挡：〈原因〉」与未查到的原因", t.includes("被挡") && t.includes("merx.com被挡：要登录才能看") && t.includes("MERX 要登录，没有读"), t);
  ok("展开用原生 details（点一行展开）", (m.match(/<details>/g) ?? []).length === BRANCH_ROW_KEYS.length);
  ok("条款一支展开里是条款结果", t.includes("标书里没有写到本地含量"));
  ok("上次查询的时间", t.includes(RESEARCH_TREE_TEXT.lastRun) && !t.includes(RESEARCH_TREE_TEXT.running));
  ok("卡底的用量", t.includes("这次调研用了 6 次搜索、7 次读页（含核对重读）、6 次 AI 请求"));
  ok("待反查的名字与「第三批再反查」", t.includes(`${RESEARCH_TREE_TEXT.pendingReverse}Acme Bins Ltd`));
  ok("未追线索只写中文名", t.includes(`${RESEARCH_TREE_TEXT.unchased}查厂家、其它建议`) && !t.includes("weird_kind") && !t.includes("manufacturer"));
  ok("证据表每条记录一行（被拒、被剔除的照列）", (m.match(/data-testid="research-evidence-row"/g) ?? []).length === records.length);
  ok("证据表列名", RESEARCH_TREE_TEXT.columns.every((c) => t.includes(c)));
  ok("换算单价带币种", t.includes("23.00 加元") && t.includes("230000.00 加元"));
  ok("被剔除的写谁剔的、为什么，按钮是「恢复」", t.includes("王经理剔除") && t.includes("原因：不是同一种桶") && m.includes(`>${RESEARCH_TREE_TEXT.restore}</button>`));
  ok("没被剔除的按钮是「这条不对」", (m.match(new RegExp(`>${RESEARCH_TREE_TEXT.exclude}</button>`, "g")) ?? []).length === records.length - 1);
  ok("被拒的写原因", t.includes("重读后页面上找不到合同额"));
  ok("联邦数据写合同编号", t.includes("合同编号 C-2023-0042"));
  ok("口径中文标签；没有标签写「不明」", t.includes("含运费") && t.includes("不明"));
  ok("可比度「3 / 4」，悬停看四项", t.includes("3 / 4") && m.includes('title="同采购方：是；同规格：是；数量相近：不明；近三年：是"'));
  ok("查完的树有「开始调研」（再查一棵），没有「停止」", m.includes(`>${RESEARCH_TREE_TEXT.start}</button>`) && !m.includes(`>${RESEARCH_TREE_TEXT.stop}</button>`));
  const rerunButtons = (m.match(new RegExp(`>${RESEARCH_TREE_TEXT.rerun}</button>`, "g")) ?? []).length;
  ok("重新查：三支有按钮（无需追查的两支与核对一行没有）", rerunButtons === 3, rerunButtons);
  ok("查完时重新查可以点", !/disabled=""[^>]*>重新查/.test(m));
}

console.log("链接与转义");
{
  const m = html(doneView, true);
  ok("http / https 是链接，新窗口，noopener noreferrer", m.includes('href="https://www.city.example.ca/awards" target="_blank" rel="noopener noreferrer"'));
  ok("javascript: 不是链接", !m.includes("javascript:"));
  ok("中标方名里的 <script> 按文字显示", !m.includes("<script>") && m.includes("&lt;script&gt;alert(1)&lt;/script&gt;Evil Co"));
  ok("不用 dangerouslySetInnerHTML 之类的原样输出", !/<script|onerror=|onclick=/i.test(m));
  ok("safeHref：只认 http / https", safeHref("https://a.ca/x") === "https://a.ca/x" && safeHref("http://a.ca/") === "http://a.ca/" && safeHref("javascript:alert(1)") === null && safeHref("data:text/html,x") === null && safeHref("/relative") === null && safeHref(null) === null);
}

console.log("只能看的人");
{
  const m = html(doneView, false);
  ok("没有任何按钮", !/<button/.test(m), m.match(/<button[^>]*>[^<]*/g));
  ok("写明谁可以操作", text(m).includes(RESEARCH_TREE_TEXT.readOnlyNote));
  ok("证据表照常显示", (m.match(/data-testid="research-evidence-row"/g) ?? []).length === records.length);
}

console.log("在查");
{
  const openView: ResearchTreeView = {
    ...doneView,
    job: { ...doneView.job!, status: "running", finishedAt: null, open: true },
    branches: rows(true, { research_clauses: { status: "completed", outputJson: handoff("clauses", "none", "都未写明", { clauses: null }) } }),
    summary: { ...doneView.summary!, headlineZh: "正在查…（已查完 1 / 5 支）" },
  };
  const m = html(openView, true);
  const t = text(m);
  ok("写「正在查…」与发起时间", t.includes(RESEARCH_TREE_TEXT.running) && t.includes(RESEARCH_TREE_TEXT.startedAt) && !t.includes(RESEARCH_TREE_TEXT.lastRun));
  ok("在查的支写「在查」", t.includes("在查"));
  ok("有「停止」，没有「开始调研」", m.includes(`>${RESEARCH_TREE_TEXT.stop}</button>`) && !m.includes(`>${RESEARCH_TREE_TEXT.start}</button>`));
  const all = (m.match(/<button[^>]*>重新查<\/button>/g) ?? []).length;
  const disabled = (m.match(/<button[^>]*disabled=""[^>]*>重新查<\/button>/g) ?? []).length;
  ok("在查时已查完的那一支有「重新查」但不可点", all >= 1 && disabled === all, { all, disabled });
  const okState = { kind: "ok", view: openView } as const;
  ok("在查时要重读", shouldPollTree(okState, 0) && shouldPollTree(okState, TREE_POLL_MAX - 1));
  ok("读满 40 次不再读，写「还在查，稍后刷新看看」", !shouldPollTree(okState, TREE_POLL_MAX) && waitedOut(okState, TREE_POLL_MAX));
  ok("等满后的那句渲染出来", text(html(openView, true, { waited: true })).includes(RESEARCH_TREE_TEXT.waitedOut));
  ok("查完不再重读", !shouldPollTree({ kind: "ok", view: doneView }, 0) && !waitedOut({ kind: "ok", view: doneView }, TREE_POLL_MAX));
  ok("开关关 / 出错不重读", !shouldPollTree({ kind: "hidden" }, 0) && !shouldPollTree({ kind: "error" }, 0));
}

console.log("重查树与沿用");
{
  const rerunRows = withIds.map((r) => (r.key === "research_prior_awards" ? r : { ...r, inherited: true }));
  const rv: ResearchTreeView = { ...doneView, job: { ...doneView.job!, rerun: { baseJobId: "job0", branchKey: "research_prior_awards" } }, branches: rerunRows };
  const m = html(rv, true);
  ok("写明是重新查的一棵", text(m).includes(RESEARCH_TREE_TEXT.rerunTree));
  ok("沿用的支标「沿用上一次」", (m.match(new RegExp(`>${RESEARCH_TREE_TEXT.inherited}<`, "g")) ?? []).length === rerunRows.length - 1);
}

console.log("小函数");
{
  ok("口径中文名与服务端一致", JSON.stringify(BASIS_ZH) === JSON.stringify(SCOPE_BASIS_ZH));
  ok("可比度没有时写「—」", comparabilityZh(null).short === "—");
  const order = sortedRecords(records).map((r) => r.recordId);
  ok("证据表顺序：已核实在前，人工剔除在最后", order[0] === "r2" && order[order.length - 1] === "r3" && order.indexOf("r5") < order.indexOf("r1"), order);
  ok("用量句", usageLineZh({ searches: 1, reads: 2, modelCalls: 3 }) === "这次调研用了 1 次搜索、2 次读页（含核对重读）、3 次 AI 请求" && usageLineZh(null) === null);
}

console.log("没有内部说法");
{
  const all = [html(doneView, true), html(doneView, false), html({ job: null, clauses: null, verify: null, branches: [], summary: null }, true)].map(text).join("\n");
  ok(
    "不出现英文代码、字段名或内部说法",
    !/research_|recordId|branchKey|not_needed|flag_off|verified|excluded|TREE-|子代理|核对员|条款员|模型|交接单|Job|外发闸|null|undefined/.test(all),
    all.match(/research_|recordId|branchKey|not_needed|flag_off|verified|excluded|TREE-|子代理|核对员|条款员|模型|交接单|Job|外发闸|null|undefined/g),
  );
}

console.log(`\n结果: ${passed} 通过, 0 失败`);
