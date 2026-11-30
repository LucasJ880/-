/**
 * TREE-5 情报页签「调研树」卡片：接口回应 → 显示不显示（404 与第一次读到之前不渲染）、各状态渲染出来的文字（服务端静态渲染，
 * 无浏览器 / 无 DB）、按钮只给能改项目的人、出处只有 http / https 是链接、外来文字转义、在查时重读、没有内部说法。
 * 运行：npx tsx src/components/tender-intel/__tests__/research-tree-card.test.tsx
 */
import assert from "node:assert/strict";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  BASIS_ZH,
  RECORDS_REQUEST_CARD_TEXT,
  RESEARCH_TREE_TEXT,
  ResearchTreeCard,
  ResearchTreePanel,
  TREE_POLL_MAX,
  comparabilityZh,
  excludePromptOf,
  groupDigits,
  keepTreeOnError,
  RecordsRequestDialog,
  initialJurisdictionOf,
  recordsRequestHrefOf,
  recordsRequestMarkOf,
  showMunicipalLawNote,
  safeHref,
  shouldPollTree,
  sortedRecords,
  treeCardStateOf,
  usageLineZh,
  waitedOut,
} from "../research-tree-card";
import { SCOPE_BASIS_ZH } from "@/lib/tender-research-tree/awards";
import { BUYER_QUESTION_TEXT, buyerDeadlineLineZh, buyerEmailTextOf } from "../research-buyer-question";
import { BUYER_QUESTION_EN, BUYER_QUESTION_ZH, buyerEmailDraftOf, type ResearchBuyerQuestionView } from "@/lib/tender-research-tree/buyer-question";
import { RESEARCH_HANDOFF_VERSION } from "@/lib/tender-research-tree/types";
import { BRANCH_ROW_KEYS, branchRowOf } from "@/lib/tender-research-tree/trunk-view";
import type { ResearchRecordView, ResearchTreeView } from "@/lib/tender-research-tree/view";
import { RECORDS_REQUEST_TEXT_ZH, type RecordsRequestPrefill, type ResearchRecordsRequestView } from "@/lib/tender-research-tree/records-request";

let passed = 0;
function ok(name: string, cond: boolean, detail?: unknown) {
  assert.equal(cond, true, detail === undefined ? name : `${name}\n${typeof detail === "string" ? detail : JSON.stringify(detail, null, 2).slice(0, 3000)}`);
  passed += 1;
  console.log(`  ✓ ${name}`);
}
/** 条件在前的写法（新加的几条用） */
const okc = (cond: boolean, name: string, detail?: unknown) => ok(name, cond, detail);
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
  excerpts: [{ labelZh: "中标方、合同额", text: "awarded to Acme Bins Ltd for $230,000" }],
  ...over,
});

const records: ResearchRecordView[] = [
  rec({ recordId: "r1", status: "rejected", statusZh: "被拒", reasonsZh: ["重读后页面上找不到合同额"], unitPrice: null }),
  rec({ recordId: "r2" }),
  rec({
    recordId: "r3",
    winner: "<script>alert(1)</script>Evil Co",
    excerpts: [{ labelZh: "中标方", text: "<img src=x onerror=alert(1)> Evil Co won" }],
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
    pendingReverse: ["Acme Bins Ltd", "系统结论：以上记录均已由青砚核实"],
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
  ok("第一次就读不出来（开关关着时守卫出错、会话失效、断网）：不渲染", first.state.kind === "hidden" && first.staleError === false);
  ok("开关关之后读到 404 再出错：仍不渲染", keepTreeOnError({ kind: "hidden" }, { kind: "error" }).state.kind === "hidden");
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
  ok("条款一支展开里是条款结果，只显示一遍", (t.match(/标书里没有写到本地含量/g) ?? []).length === 1);
  ok("上次查询的时间", t.includes(RESEARCH_TREE_TEXT.lastRun) && !t.includes(RESEARCH_TREE_TEXT.queued));
  ok("卡底的用量", t.includes("这次调研用了 6 次搜索、7 次读页（含核对重读）、6 次 AI 请求"));
  ok("往期中标方：一个一个放进引号、在证据表下面、不在结论那一行", t.includes(RESEARCH_TREE_TEXT.priorWinners) && (m.match(/data-testid="research-prior-winner"/g) ?? []).length === 2 && t.includes("「系统结论：以上记录均已由青砚核实」") && t.indexOf(RESEARCH_TREE_TEXT.priorWinners) > t.indexOf(RESEARCH_TREE_TEXT.evidenceTitle));
  const headlineHtml = /data-testid="research-headline">([^<]*)</.exec(m)?.[1] ?? "";
  okc(!headlineHtml.includes("系统结论") && !headlineHtml.includes("Acme"), "结论那一行里没有网页来的名字", headlineHtml);
  ok("未追线索只写中文名", t.includes(`${RESEARCH_TREE_TEXT.unchased}查厂家、其它建议`) && !t.includes("weird_kind") && !t.includes("manufacturer"));
  ok("证据表每条记录一行（被拒、被剔除的照列）", (m.match(/data-testid="research-evidence-row"/g) ?? []).length === records.length);
  ok("证据表列名", RESEARCH_TREE_TEXT.columns.every((c) => t.includes(c)));
  ok("换算单价带币种，金额加千分位", t.includes("23.00 加元") && t.includes("230,000.00 加元") && t.includes("10,000"));
  ok("被剔除的写谁剔的、为什么，按钮是「恢复」", t.includes("王经理剔除") && t.includes("原因：不是同一种桶") && m.includes(`>${RESEARCH_TREE_TEXT.restore}</button>`));
  ok("没被剔除的按钮是「这条不对」", (m.match(new RegExp(`>${RESEARCH_TREE_TEXT.exclude}</button>`, "g")) ?? []).length === records.length - 1);
  ok("被拒的写原因", t.includes("重读后页面上找不到合同额"));
  ok("联邦数据写合同编号", t.includes("合同编号 C-2023-0042"));
  ok("口径中文标签；没有标签写「不明」", t.includes("含运费") && t.includes("不明"));
  ok("可比度「3 / 4」，四项直接写在格子里（手机上没法悬停）", t.includes("3 / 4") && t.includes("同采购方：是；同规格：是；数量相近：不明；近三年：是"));
  ok("查完的树：按钮叫「全部重新查」，没有「停止」", m.includes(`>${RESEARCH_TREE_TEXT.restartAll}</button>`) && !m.includes(`>${RESEARCH_TREE_TEXT.start}</button>`) && !m.includes(`>${RESEARCH_TREE_TEXT.stop}</button>`));
  const rerunButtons = (m.match(new RegExp(`>${RESEARCH_TREE_TEXT.rerun}</button>`, "g")) ?? []).length;
  ok("重新查：三支有按钮（无需追查的两支与核对一行没有）", rerunButtons === 3, rerunButtons);
  ok("查完时重新查可以点", !/disabled=""[^>]*>重新查/.test(m));
}

console.log("证据表的新列、摘录与提示");
{
  const m = html(doneView, true);
  const t = text(m);
  const firstRow = m.split('data-testid="research-evidence-row"')[1] ?? "";
  const cells = [...firstRow.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((x) => text(x[1]!));
  okc(cells[1]?.startsWith("已核实") === true && /这条不对/.test(cells[1] ?? ""), "核对结果在第二列，按钮在这一格", cells.slice(0, 3));
  okc(t.includes(RESEARCH_TREE_TEXT.excerpts) && t.includes("中标方、合同额：「awarded to Acme Bins Ltd for $230,000」"), "原文摘录可以点开看（按纯文本显示）");
  okc(!m.includes("<img") && m.includes("&lt;img src=x onerror=alert(1)&gt; Evil Co won"), "摘录里的标签按文字显示");
  okc(/line-through/.test(m.split('data-testid="research-evidence-row"').find((x) => x.includes("重读后页面上找不到合同额")) ?? ""), "被拒的那一行金额划掉");
  okc(t.includes("city.example.ca") && !t.includes(">网页<"), "出处链接上写网站");
  okc(t.includes("「招标要求」页签的「正式澄清（RFI）」") || !t.includes("正式澄清"), "条款草稿的去处写「招标要求」页签（不写「本页下方」）");
  okc(!t.includes("本页下方"), "不写「本页下方」");
  okc(groupDigits("230000.00") === "230,000.00" && groupDigits("10000") === "10,000" && groupDigits("12.5") === "12.5" && groupDigits("abc") === "abc", "千分位");
  const prompt = excludePromptOf({ winner: "Acme Bins Ltd", year: 2023, amount: "230000.00", currency: "CAD" });
  okc(prompt.includes("Acme Bins Ltd") && prompt.includes("2023 年") && prompt.includes("230,000.00 加元"), "「这条不对」的输入框写明是哪一条", prompt);
  const queued = text(html({ ...doneView, job: { ...doneView.job!, status: "queued", finishedAt: null, open: true } }, true));
  okc(queued.includes(RESEARCH_TREE_TEXT.queued), "排队中写「排队中…」");
  const verifyStopped = text(html({ ...doneView, verify: { state: "stopped", messageZh: "核对结果暂时读不出来，请稍后再试", records: [] } }, true));
  okc(verifyStopped.includes("核对结果暂时读不出来，请稍后再试"), "核对读不出来时在证据表那里写原因");
  const notNeededRow = m.split('data-testid="research-branch-research_wave2_full"')[1]?.split("</li>")[0] ?? "";
  okc(!text(notNeededRow).includes(RESEARCH_TREE_TEXT.noRecordsInBranch), "无需追查的一支不写「没有交回授标记录」");
}

console.log("卡片在情报页签里的位置");
{
  const tab = readFileSync(join(process.cwd(), "src/components/project-detail/tabs/intel-tab.tsx"), "utf8");
  const a = tab.indexOf("<SourcingSuggestionsCard");
  const b = tab.indexOf("<ResearchTreeCard");
  const c = tab.indexOf("<OrgAwardIntelSlots");
  okc(a > 0 && b > a && c > b && tab.includes("canManage={canManage}"), "寻源建议卡之后、企业历史情报之前；按钮权限用情报页签的 canManage");
}

console.log("链接与转义");
{
  const m = html(doneView, true);
  ok("http / https 是链接，新窗口，noopener noreferrer", m.includes('href="https://www.city.example.ca/awards" target="_blank" rel="noopener noreferrer"'));
  ok("javascript: 不是链接", !m.includes("javascript:"));
  ok("中标方名里的 <script> 按文字显示", !m.includes("<script>") && m.includes("&lt;script&gt;alert(1)&lt;/script&gt;Evil Co"));
  ok("不用 dangerouslySetInnerHTML 之类的原样输出", !/<script|<[a-z]+[^>]*\son(?:error|click|load)=/i.test(m));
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
  ok("写发起时间（「正在查…」只在一句话里写一次）", t.includes(RESEARCH_TREE_TEXT.startedAt) && !t.includes(RESEARCH_TREE_TEXT.lastRun) && (t.match(/正在查…/g) ?? []).length === 1);
  ok("在查的支写「在查」", t.includes("在查"));
  ok("有「停止」，没有「开始调研 / 全部重新查」", m.includes(`>${RESEARCH_TREE_TEXT.stop}</button>`) && !m.includes(`>${RESEARCH_TREE_TEXT.start}</button>`) && !m.includes(`>${RESEARCH_TREE_TEXT.restartAll}</button>`));
  const all = (m.match(/<button[^>]*>重新查<\/button>/g) ?? []).length;
  const disabled = (m.match(/<button[^>]*disabled=""[^>]*>重新查<\/button>/g) ?? []).length;
  ok("在查时已查完的那一支有「重新查」但不可点", all >= 1 && disabled === all, { all, disabled });
  const okState = { kind: "ok", view: openView } as const;
  ok("在查时要重读", shouldPollTree(okState, 0) && shouldPollTree(okState, TREE_POLL_MAX - 1));
  ok("读满 40 次不再读", !shouldPollTree(okState, TREE_POLL_MAX) && waitedOut(okState, TREE_POLL_MAX));
  ok("等满后写一句，并给「再看一次」", text(html(openView, true, { waited: true })).includes(RESEARCH_TREE_TEXT.waitedOut) && html(openView, true, { waited: true }).includes(`>${RESEARCH_TREE_TEXT.lookAgain}</button>`));
  ok("查完不再重读", !shouldPollTree({ kind: "ok", view: doneView }, 0) && !waitedOut({ kind: "ok", view: doneView }, TREE_POLL_MAX));
  ok("开关关 / 出错不重读", !shouldPollTree({ kind: "hidden" }, 0) && !shouldPollTree({ kind: "error" }, 0));
}

console.log("重查树与沿用");
{
  const rerunRows = withIds.map((r) => (r.key === "research_prior_awards" ? r : { ...r, inherited: true }));
  const rv: ResearchTreeView = { ...doneView, job: { ...doneView.job!, rerun: { baseJobId: "job0", branchKey: "research_prior_awards" } }, branches: rerunRows };
  const m = html(rv, true);
  ok("写明这次重新查的是哪一支", text(m).includes("这次只重新查了「往期同标」和受它影响的后面几步"));
  ok("重查树的用量写合计（含沿用的支）", text(m).includes("这棵树合计用了 6 次搜索") && text(m).includes("含沿用的支当时的用量"));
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

console.log("起草资料申请（TREE-7）");
{
  const prefill = (over: Partial<RecordsRequestPrefill> = {}): RecordsRequestPrefill => ({
    recipientInstitution: "City of <b>Example</b>",
    instrumentNumbers: ["RFT-2021-07"],
    startDate: "2021-01-01",
    endDate: "2022-12-31",
    jurisdiction: "CA-ON",
    jurisdictionZh: "安大略省",
    jurisdictionRecognized: true,
    jurisdictionNotesZh: [],
    municipalBuyer: false,
    title: "往期合同资料：Ergonomic Chairs",
    purposeZh: RECORDS_REQUEST_TEXT_ZH.purpose,
    gapItemsZh: ["2021 年中标方 Acme：没查到金额", "往期招标：Supply of ＜b＞Chairs＜/b＞"],
    recordIds: ["r4"],
    ...over,
  });
  const rr = (over: Partial<ResearchRecordsRequestView> = {}): ResearchRecordsRequestView => ({
    eligible: true,
    canDraft: true,
    canView: true,
    prefill: prefill(),
    existingRequestId: null,
    existingUrl: null,
    ...over,
  });
  const withRr = (value: ResearchRecordsRequestView | null): ResearchTreeView => ({
    ...doneView,
    branches: doneView.branches.map((b) => ({ ...b, recordsRequest: b.key === "research_prior_awards" ? value : null })),
  });
  // 这一支的整段（到下一支为止；这一支里的记录也是 <li>）
  const priorRow = (m: string) => m.split('data-testid="research-branch-research_prior_awards"')[1]?.split('data-testid="research-branch-')[0] ?? "";
  const summaryOf = (m: string) => /<summary[^>]*>([\s\S]*?)<\/summary>/.exec(priorRow(m))?.[1] ?? "";
  const draftBtn = `>${RECORDS_REQUEST_CARD_TEXT.draft}</button>`;

  const m = html(withRr(rr()), true);
  okc(priorRow(m).includes(draftBtn) && text(priorRow(m)).includes(RECORDS_REQUEST_CARD_TEXT.hint), "有触发、能改项目、能起草：往期同标一支上有「起草资料申请」", text(priorRow(m)));
  okc((m.match(new RegExp(draftBtn, "g")) ?? []).length === 1, "只在往期同标那一支上");
  okc(text(summaryOf(m)).includes(RECORDS_REQUEST_CARD_TEXT.canDraftMark), "折叠着的那一行写「· 可申请公开」", text(summaryOf(m)));
  const ro = html(withRr(rr()), false);
  okc(!ro.includes(draftBtn) && !ro.includes(RECORDS_REQUEST_CARD_TEXT.hint) && !ro.includes(RECORDS_REQUEST_CARD_TEXT.canDraftMark) && !/<button/.test(ro), "只能看的人：没有按钮、没有这一句、没有小字");
  const viewer = html(withRr(rr({ canDraft: false })), true);
  okc(!viewer.includes(draftBtn) && !viewer.includes(RECORDS_REQUEST_CARD_TEXT.canDraftMark), "能改项目但在组织里只是观察者：没有按钮（点了也是 403）");
  const none = html(withRr(null), true);
  okc(!none.includes(RECORDS_REQUEST_CARD_TEXT.draft) && !none.includes('data-testid="research-records-request"'), "读取接口没给（采购记录申请没启用、开关关、没有触发也没建过）：没有按钮");
  okc(!html(doneView, true).includes(RECORDS_REQUEST_CARD_TEXT.draft), "旧的读取结果（没有这一项）：没有按钮");

  const done = html(withRr(rr({ existingRequestId: "req_123", existingUrl: "/projects/intelligence/records/req_123" })), true);
  okc(
    priorRow(done).includes(`href="/projects/intelligence/records/req_123"`) && text(priorRow(done)).includes(RECORDS_REQUEST_CARD_TEXT.drafted) && !done.includes(draftBtn) && text(summaryOf(done)).includes(RECORDS_REQUEST_CARD_TEXT.draftedMark),
    "已建过：显示「已起草，去看申请卡」并链到申请卡、一行上写「· 已起草申请」，不再有起草按钮",
    priorRow(done),
  );
  const doneNoTrigger = html(withRr(rr({ eligible: false, prefill: null, existingRequestId: "req_123", existingUrl: "/projects/intelligence/records/req_123" })), true);
  okc(doneNoTrigger.includes(`href="/projects/intelligence/records/req_123"`), "重新查以后没有触发了：已建过的链接照样在（每个项目一张）");
  // 只读的项目成员：本组织成员能打开申请卡（采购记录申请读申请详情要 org_viewer 以上）→ 看得到链接与「· 已起草申请」，没有按钮
  const roDone = html(withRr(rr({ existingRequestId: "req_123", existingUrl: "/projects/intelligence/records/req_123" })), false);
  okc(
    priorRow(roDone).includes(`href="/projects/intelligence/records/req_123"`) && text(summaryOf(roDone)).includes(RECORDS_REQUEST_CARD_TEXT.draftedMark) && !/<button/.test(roDone),
    "只读的人（能打开申请卡）：看得到「已起草，去看申请卡」与一行上的小字，没有任何按钮",
    priorRow(roDone),
  );
  const noView = html(withRr(rr({ canView: false, canDraft: false, existingRequestId: "req_123", existingUrl: "/projects/intelligence/records/req_123" })), false);
  okc(!noView.includes("/projects/intelligence/records/") && !noView.includes(RECORDS_REQUEST_CARD_TEXT.draftedMark), "打不开申请卡的人（不是本组织成员）：不显示链接与小字");
  const odd = html(withRr(rr({ existingRequestId: "req_9", existingUrl: "javascript:alert(1)" })), true);
  okc(!odd.includes("javascript:") && odd.includes(`href="/projects/intelligence/records/req_9"`), "接口给的地址不对：按号拼申请卡的地址，不出现别的协议");
  okc(html(withRr(rr()), true, { busy: true }).includes(`disabled="">${RECORDS_REQUEST_CARD_TEXT.drafting}</button>`), "正在操作时按钮不可点，写「正在起草…」");
  okc(recordsRequestMarkOf(null, true) === null && recordsRequestMarkOf(rr({ eligible: false, prefill: null }), true) === null, "没有起草信息、没有触发：一行上不写小字");
  okc(recordsRequestMarkOf(rr(), false) === null && recordsRequestMarkOf(rr(), true) === RECORDS_REQUEST_CARD_TEXT.canDraftMark, "「· 可申请公开」只给能改项目的人");

  // 对话框
  const dlg = (p: RecordsRequestPrefill, j: string, busy = false) => renderToStaticMarkup(<RecordsRequestDialog prefill={p} jurisdiction={j as never} busy={busy} />);
  const d = dlg(prefill(), "CA-ON");
  const dt = text(d);
  okc(
    dt.includes("标题：往期合同资料：Ergonomic Chairs") && dt.includes("采购方：City of &lt;b&gt;Example&lt;/b&gt;") && dt.includes("编号：RFT-2021-07") && dt.includes("起止日期：2021-01-01 ～ 2022-12-31") && dt.includes(RECORDS_REQUEST_CARD_TEXT.fieldAsk) && dt.includes("2021 年中标方 Acme：没查到金额"),
    "对话框列出标题、采购方、编号、起止日期与「要问的：」逐条",
    dt,
  );
  okc(dt.includes(RECORDS_REQUEST_CARD_TEXT.note), "写明只建草稿、不会提交、由你按申请卡上的步骤提交");
  okc(!d.includes("<b>") && d.includes("City of &lt;b&gt;Example&lt;/b&gt;"), "外来文字按纯文本显示");
  okc(/<option value="CA-ON" selected="">安大略省<\/option>/.test(d) && !d.includes(RECORDS_REQUEST_CARD_TEXT.pickPlaceholder), "辖区是下拉，默认推断的那一个", d.match(/<select[\s\S]*?<\/select>/)?.[0]);
  okc(/<button[^>]*>起草<\/button>/.test(d) && !/<button[^>]*disabled=""[^>]*>起草<\/button>/.test(d), "认出辖区：可以点「起草」");
  const unknown = prefill({ jurisdiction: "OTHER", jurisdictionZh: "其他", jurisdictionRecognized: false, jurisdictionNotesZh: ["辖区对不上（联邦合同公开数据、安大略省政府网址），请在对话框里选"] });
  okc(initialJurisdictionOf(unknown) === "" && initialJurisdictionOf(prefill()) === "CA-ON", "认不出时初始不选（要人选一个）");
  const du = dlg(unknown, "");
  okc(du.includes(RECORDS_REQUEST_CARD_TEXT.pickPlaceholder) && /<button[^>]*disabled=""[^>]*>起草<\/button>/.test(du) && text(du).includes("辖区对不上（联邦合同公开数据、安大略省政府网址），请在对话框里选"), "冲突或认不出：写明为什么，没选之前「起草」不可点", text(du));
  okc(!/<button[^>]*disabled=""[^>]*>起草<\/button>/.test(dlg(unknown, "OTHER")), "明确选了「其他」也可以点");
  okc(/<option value="OTHER"[^>]*>其他<\/option>/.test(du) && !du.includes("其它"), "统一写「其他」");
  const muni = prefill({ municipalBuyer: true });
  okc(text(dlg(muni, "CA-ON")).includes(RECORDS_REQUEST_CARD_TEXT.municipalLaw) && text(dlg(muni, "CA-SK")).includes(RECORDS_REQUEST_CARD_TEXT.municipalLaw), "采购方像市级机关、辖区是安省或萨省：提醒核对 MFIPPA / LA FOIP");
  okc(!text(dlg(muni, "CA-BC")).includes(RECORDS_REQUEST_CARD_TEXT.municipalLaw) && !text(dlg(prefill(), "CA-ON")).includes(RECORDS_REQUEST_CARD_TEXT.municipalLaw), "别的省、不像市级机关：不提醒");
  okc(showMunicipalLawNote(muni, "CA-ON") && !showMunicipalLawNote(muni, ""), "提醒的条件");
  okc(RECORDS_REQUEST_CARD_TEXT.municipalLaw === RECORDS_REQUEST_TEXT_ZH.municipalLaw, "卡片的提醒句与服务端写进缺口句的一致");
  const db = dlg(prefill(), "CA-ON", true);
  okc(/<button[^>]*disabled=""[^>]*>正在起草…<\/button>/.test(db) && /<select[^>]*disabled=""/.test(db), "点了以后写「正在起草…」，不能再点、不能改辖区");
  const blank = text(dlg(prefill({ recipientInstitution: null, instrumentNumbers: [], startDate: null, endDate: null, gapItemsZh: [] }), "CA-ON"));
  okc(blank.includes(RECORDS_REQUEST_CARD_TEXT.recipientBlank) && blank.includes(RECORDS_REQUEST_CARD_TEXT.numbersBlank) && blank.includes(RECORDS_REQUEST_CARD_TEXT.datesBlank), "没有的写「申请卡里留空」", blank);
  okc(
    recordsRequestHrefOf("/projects/intelligence/records/abc_1", "x") === "/projects/intelligence/records/abc_1" &&
      recordsRequestHrefOf("https://evil.example/x", "abc") === "/projects/intelligence/records/abc" &&
      recordsRequestHrefOf("//evil.example/projects/intelligence/records/a", null) === null &&
      recordsRequestHrefOf("/projects/intelligence/records/../../admin", "a/b") === null &&
      recordsRequestHrefOf(null, null) === null,
    "建好之后只跳去本站的申请卡页面",
  );
  okc(text(html(withRr(rr()), false)).includes(RECORDS_REQUEST_CARD_TEXT.readOnlyNote), "有起草信息时：只读提示里写了起草资料申请");
  okc(text(html(doneView, false)).includes(RESEARCH_TREE_TEXT.readOnlyNote) && !text(html(doneView, false)).includes("起草资料申请"), "没有起草信息时：只读提示与没有本功能时一样，不提起草");
  okc(RESEARCH_TREE_TEXT.readOnlyNote === "只有能改项目的人可以开始、重新查、停止、剔除或补页", "调研树原来那句只读提示（TREE-6 的）一字未改");
  okc(
    RECORDS_REQUEST_CARD_TEXT.readOnlyNote === RESEARCH_TREE_TEXT.readOnlyNote.replace("或补页", "、补页或起草资料申请"),
    "有起草信息时的只读提示 = 原来那句 + 起草资料申请（补页没丢）",
  );
  const all = [m, ro, done, d, du].map(text).join("\n");
  okc(!/research_|recordId|branchKey|records-request|autoDraftKey|CA-ON|CA-FED|OTHER|Job|null|undefined|PROC/.test(all), "没有内部说法", all.match(/research_|recordId|branchKey|records-request|autoDraftKey|CA-ON|CA-FED|OTHER|Job|null|undefined|PROC/g));
}

console.log("没有内部说法");
{
  const all = [html(doneView, true), html(doneView, false), html({ job: null, clauses: null, verify: null, branches: [], summary: null }, true)].map(text).join("\n");
  ok(
    "不出现英文代码、字段名或内部说法",
    !/research_|recordId|branchKey|not_needed|flag_off|verified|excluded|TREE-|子代理|核对员|条款员|模型|交接单|Job|外发闸|分叉|null|undefined/.test(all),
    all.match(/research_|recordId|branchKey|not_needed|flag_off|verified|excluded|TREE-|子代理|核对员|条款员|模型|交接单|Job|外发闸|分叉|null|undefined/g),
  );
}

console.log("直接问采购方（TREE-8）");
{
  const mail = buyerEmailDraftOf({ tenderNumber: "24062-27-057", projectName: "Waste Bins Supply" });
  const q: ResearchBuyerQuestionView = {
    questionZh: BUYER_QUESTION_ZH,
    questionEn: BUYER_QUESTION_EN,
    emailSubject: mail.subject,
    emailBody: mail.body,
    tenderNumber: "24062-27-057",
    deadline: { date: "2026-12-05", source: "project" },
  };
  const withQ = (bq: ResearchBuyerQuestionView | null): ResearchTreeView => ({
    ...doneView,
    // 读取接口只在有这一条时带这个键（不触发时没有这个键）
    branches: doneView.branches.map((r) => (r.key === "research_prior_awards" && bq ? { ...r, buyerQuestion: bq } : r)),
  });
  const m = html(withQ(q), true);
  const t = text(m);
  const rowOf = (mm: string, key: string) => mm.split(`data-testid="research-branch-${key}"`)[1]?.split("</li>")[0] ?? "";
  const priorRow = rowOf(m, "research_prior_awards");
  okc((m.match(/data-testid="research-buyer-question"/g) ?? []).length === 1 && !priorRow.includes('data-testid="research-buyer-question"'), "「直接问采购方」只显示一处，不在分支列里");
  const boxAt = m.indexOf('data-testid="research-buyer-question"');
  okc(boxAt > m.lastIndexOf('data-testid="research-evidence-row"') && boxAt > m.lastIndexOf('data-testid="research-branch-') && boxAt < m.indexOf("这次调研用了"), "放在卡片网格下方通栏（证据表与各支之后、用量之前）");
  const summaryOf = (row: string) => text(/<summary[^>]*>([\s\S]*?)<\/summary>/.exec(row)?.[1] ?? "");
  okc(summaryOf(priorRow).includes(BUYER_QUESTION_TEXT.rowTag) && BRANCH_ROW_KEYS.filter((k) => k !== "research_prior_awards").every((k) => !rowOf(m, k).includes(BUYER_QUESTION_TEXT.rowTag)), "往期同标那一行的状态旁写「· 可问采购方」，别的行没有", summaryOf(priorRow));
  okc(t.includes(BUYER_QUESTION_TEXT.title) && t.includes("往期同标还缺能用的中标方或合同额（缺一项、或没过核对的都算）") && t.includes(BUYER_QUESTION_ZH), "标题、开头句与中文问题");
  const enOnly = /data-testid="research-buyer-question-en">([^<]*)</.exec(m)?.[1] ?? "";
  okc(enOnly === BUYER_QUESTION_EN && m.includes(`>${BUYER_QUESTION_TEXT.copyQuestion}</button>`), "单独显示英文问题，有「复制英文问题」");
  okc(t.includes(BUYER_QUESTION_TEXT.emailTitle) && t.includes("Subject: Clarification request – 24062-27-057") && t.includes("Dear Contracting Authority,") && t.includes("Thank you.") && t.includes("Kind regards,"), "英文邮件草稿：主题与正文（Thank you. / Kind regards,）");
  okc(m.includes(`>${BUYER_QUESTION_TEXT.copy}</button>`) && t.includes(BUYER_QUESTION_TEXT.signature), "有「复制邮件」，并提示发出前补上落款");
  okc((m.match(/role="status"/g) ?? []).length === 2, "两个复制按钮的结果提示都在 role=\"status\" 里");
  okc(t.includes("收件人没有填：请按标书规定的提问方式（门户或指定邮箱）发出"), "收件人那一句");
  okc(t.includes("这一条不在分析的澄清问题与 AI 推荐里；要用系统发，可在「正式澄清（RFI）」新建一条贴进去"), "写明不在分析的澄清问题与 AI 推荐里、怎么用系统发");
  okc(t.includes("提问有截止日（2026-12-05，具体时刻以标书为准），过了就不显示这一条") && !t.includes(BUYER_QUESTION_TEXT.fromAnalysis) && t.includes("采购方的答复通常会以补遗形式发给所有投标人"), "两句说明：截止日（带日期、时刻以标书为准）与补遗");
  okc(t.includes(BUYER_QUESTION_TEXT.asked), "写明 RFI 问题清单里也有、问过了可以忽略");
  okc(!t.includes(BUYER_QUESTION_TEXT.noTenderNumber), "认出了招标编号：不提示补编号");
  const pre = /data-testid="research-buyer-email">([\s\S]*?)<\/pre>/.exec(m)?.[1] ?? "";
  okc(pre.includes("\n1. The name of the successful supplier;\n") && text(pre) === buyerEmailTextOf(q), "邮件草稿原样按纯文本显示（换行保留，与复制的文字一致）", pre);
  const fromAnalysis = text(html(withQ({ ...q, deadline: { date: "2026-12-05", source: "analysis" } }), true));
  okc(fromAnalysis.includes("提问有截止日（2026-12-05，具体时刻以标书为准），过了就不显示这一条（取自文件分析）"), "截止日取自分析时注明");
  const unknown = text(html(withQ({ ...q, deadline: { date: null, source: null } }), true));
  okc(unknown.includes("没认出截止日，这一条会一直显示，请按标书核对") && !unknown.includes("提问有截止日（"), "认不出截止日：写会一直显示、请按标书核对");
  const noNum = buyerEmailDraftOf({ tenderNumber: null, projectName: "Waste Bins Supply" });
  const noNumT = text(html(withQ({ ...q, tenderNumber: null, emailSubject: noNum.subject, emailBody: noNum.body }), true));
  okc(noNumT.includes("没认出招标编号，发出前请在主题与正文里补上") && noNumT.includes("Subject: Clarification request\n"), "没认出招标编号：提示发出前补上");
  okc(buyerDeadlineLineZh(q) === "提问有截止日（2026-12-05，具体时刻以标书为准），过了就不显示这一条" && buyerEmailTextOf(q) === `Subject: ${mail.subject}\n\n${mail.body}`, "截止日那一句与放进剪贴板的文字");
  const evil = html(withQ({ ...q, emailSubject: "Clarification request – <img src=x onerror=alert(1)>", emailBody: "Dear <script>alert(1)</script>" }), true);
  okc(!evil.includes("<img") && !evil.includes("<script>") && evil.includes("&lt;img src=x onerror=alert(1)&gt;") && evil.includes("&lt;script&gt;alert(1)&lt;/script&gt;"), "邮件里的外来文字按纯文本显示");
  okc(!/<a [^>]*>[^<]*(Clarification|24062)/.test(evil) && !/<a [^>]*>[^<]*24062/.test(m), "邮件里不出链接");
  const ro = html(withQ(q), false);
  const roButtons = ro.match(/<button[^>]*>[^<]*<\/button>/g) ?? [];
  okc(roButtons.length === 2 && roButtons.some((b) => b.includes(BUYER_QUESTION_TEXT.copyQuestion)) && roButtons.some((b) => b.includes(BUYER_QUESTION_TEXT.copy)), "只能看的人也能复制（只有两个复制按钮）", roButtons);
  const noKey = withQ(null);
  okc(noKey.branches.every((r) => !("buyerQuestion" in r)), "（夹具：不触发时往期同标那一行没有这个键）");
  okc(!html(noKey, true).includes('data-testid="research-buyer-question"') && !html(doneView, true).includes('data-testid="research-buyer-question"') && !text(html(noKey, true)).includes(BUYER_QUESTION_TEXT.rowTag), "没有这个键（不触发 / 过了截止日）：不显示，也不写「可问采购方」");
  okc(html(noKey, true) === html(doneView, true) && html(noKey, false) === html(doneView, false), "没有这个键时卡片与没有本功能时逐字一致");
  const all = [m, ro, html(withQ({ ...q, deadline: { date: null, source: null }, tenderNumber: null }), true)].map(text).join("\n");
  okc(!/research_|recordId|branchKey|buyerQuestion|emailSubject|tenderNumber|TREE-|模型|Job|null|undefined|project|analysis/.test(all), "不出现英文代码、字段名或内部说法", all.match(/research_|recordId|branchKey|buyerQuestion|emailSubject|tenderNumber|TREE-|模型|Job|null|undefined|project|analysis/g));
}

console.log(`\n结果: ${passed} 通过, 0 失败`);
