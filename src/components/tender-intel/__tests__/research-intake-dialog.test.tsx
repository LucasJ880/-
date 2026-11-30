/**
 * TREE-6 调研树卡片的「我来补一页」、补页框与补页页面（服务端静态渲染，无浏览器 / 无 DB）：四支有入口、条款没有；三种方式；
 * 截图与抄录并排、抄录为空时不能提交；书签小工具的链接不在服务端渲染出 javascript:；补页列表（撤回划掉、网址清洗过、看原图）；
 * 证据表里补页记录的出处；只能看的人没有入口与撤回；外来文字转义；补页页面 10 秒没收到内容的提示；开关关没有入口。
 * 运行：npx tsx src/components/tender-intel/__tests__/research-intake-dialog.test.tsx
 */
import assert from "node:assert/strict";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MODEL_HEAD_CHARS, RESEARCH_TREE_TEXT, ResearchTreeCard, ResearchTreePanel, treeCardStateOf } from "../research-tree-card";
import { RESEARCH_TREE_LIMITS } from "@/lib/tender-research-tree/limits";
import { EMPTY_INTAKE_FORM, INTAKE_DIALOG_TEXT, ResearchIntakeForm, intakeFormProblem, type IntakeFormState } from "../research-intake-dialog";
import { INTAKE_PAGE_TEXT, ResearchIntakePagePanel, intakePageProblem, type IntakePageForm } from "../research-intake-page";
import { INTAKE_TEXT_ZH, intakePagePhaseOf } from "@/lib/tender-research-tree/intake-pure";
import { BRANCH_ROW_KEYS, branchRowOf, type ResearchIntakeView } from "@/lib/tender-research-tree/trunk-view";
import type { ResearchRecordView, ResearchTreeView } from "@/lib/tender-research-tree/view";

let passed = 0;
function ok(cond: boolean, name: string, detail?: unknown) {
  assert.equal(cond, true, detail === undefined ? name : `${name}\n${typeof detail === "string" ? detail : JSON.stringify(detail, null, 2).slice(0, 3000)}`);
  passed += 1;
  console.log(`  ✓ ${name}`);
}
const text = (m: string) => m.replace(/<!--.*?-->/g, "").replace(/<[^>]+>/g, "").replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&amp;/g, "&");
const AWARD_KEYS = ["research_prior_awards", "research_similar", "research_wave2_full", "research_wave2_relaxed"];

const intake = (over: Partial<ResearchIntakeView>): ResearchIntakeView => ({
  intakeId: "ri_aaaa1111bbbb2222",
  kind: "paste",
  kindZh: "粘贴",
  url: "https://portal.example-city.ca/award?id=77",
  title: "Award RFT-2023-044",
  byZh: "王经理",
  at: "2026-11-29T08:00:00.000Z",
  chars: 1234,
  pages: null,
  withdrawn: false,
  withdrawnAt: null,
  urlCleaned: false,
  fileUrl: null,
  ...over,
});

const INTAKES: ResearchIntakeView[] = [
  intake({ intakeId: "ri_shot0000000001", kind: "screenshot", kindZh: "截图", url: null, title: null, fileUrl: "/api/files/projects/p1/research-intake/ri_shot0000000001/original.png" }),
  intake({ urlCleaned: true }),
  intake({ intakeId: "ri_gone0000000001", withdrawn: true, withdrawnAt: "2026-11-29T09:00:00.000Z", title: "<img src=x onerror=alert(1)>", url: "javascript:alert(1)" }),
  intake({ intakeId: "ri_pdf00000000001", kind: "pdf", kindZh: "PDF", pages: 2, url: null, fileUrl: "/api/files/projects/p1/research-intake/ri_pdf00000000001/original.pdf" }),
];

const rec = (over: Partial<ResearchRecordView>): ResearchRecordView => ({
  recordId: "r0",
  branchKey: "research_prior_awards",
  branchLabelZh: "往期同标",
  source: "manual",
  url: null,
  referenceNumber: null,
  buyer: "City of Example",
  winner: "Delta Supply Inc",
  year: 2021,
  quantity: "4000",
  amount: "96000.00",
  currency: "CAD",
  unitPrice: "24.00",
  basis: ["freight"],
  comparability: null,
  status: "manual_unverified",
  statusZh: "人工提供，未复读",
  reasonsZh: ["人工提供（王经理，2026-11-29），没有网址，系统没法重读"],
  contradicts: [],
  excluded: false,
  exclusion: null,
  excerpts: [{ labelZh: "中标方、合同额", text: "中标方 Delta Supply Inc，合同额 $96,000" }],
  manual: { intakeId: "ri_shot0000000001", byZh: "王经理", at: "2026-11-29T08:00:00.000Z", kind: "screenshot", kindZh: "截图", screenshot: true, fileUrl: "/api/files/projects/p1/research-intake/ri_shot0000000001/original.png" },
  ...over,
});

function viewWith(opts: { open?: boolean; intakes?: ResearchIntakeView[]; records?: ResearchRecordView[] } = {}): ResearchTreeView {
  const rows = BRANCH_ROW_KEYS.map((key) => branchRowOf({ key, jobOpen: opts.open === true, step: null }));
  const branches = rows.map((r) => (r.key === "research_prior_awards" ? { ...r, intakes: opts.intakes ?? [], status: "found" as const, statusZh: "查到 1 条", recordIds: ["r0"] } : r));
  const records = opts.records ?? [rec({})];
  return {
    job: { id: "job1", status: opts.open ? "running" : "completed", createdAt: "2026-11-29T07:00:00.000Z", finishedAt: opts.open ? null : "2026-11-29T07:20:00.000Z", open: opts.open === true, rerun: null },
    clauses: { state: "done", status: "none", statusZh: "都未写明", reasonZh: null, messagesZh: [], findings: null },
    verify: { state: "done", status: "none", statusZh: "没有已核实的", reasonZh: null, legacy: false, verifier: null, verifiedCount: 0, total: records.length, records, ranges: [] },
    branches,
    summary: { headlineZh: "1 条里 0 条已核实", ranges: [], rangesZh: [], verifiedCount: 0, total: 1, pendingReverse: [], unchasedLeads: [], usage: { searches: 0, reads: 0, modelCalls: 2 } },
  };
}
const panel = (v: ResearchTreeView, canManage: boolean) => renderToStaticMarkup(<ResearchTreePanel view={v} canManage={canManage} />);
const rowHtml = (m: string, key: string) => m.split(`data-testid="research-branch-${key}"`)[1]?.split("</details>")[0] ?? "";

console.log("「我来补一页」的入口");
{
  const m = panel(viewWith(), true);
  ok(AWARD_KEYS.every((k) => rowHtml(m, k).includes(`>${RESEARCH_TREE_TEXT.intake}</button>`)), "四支（往期同标、同类项目、补查、放宽条件）各有「我来补一页」");
  const clauses = rowHtml(m, "research_clauses");
  ok(!clauses.includes(RESEARCH_TREE_TEXT.intake) && text(clauses).includes("条款这一支只读本项目的招标文件；补遗请上传到项目文件，上传后点「重新查」"), "条款一支没有按钮，写着去处（上传后点「重新查」）", text(clauses));
  ok(AWARD_KEYS.every((k) => text(rowHtml(m, k)).includes("已补 0 / 5 页")), "四支写已补几页（上限 5 页）");
  ok(!rowHtml(m, "research_verify").includes(RESEARCH_TREE_TEXT.intake), "核对一行没有");
  const open = panel(viewWith({ open: true }), true);
  const buttons = open.match(/<button[^>]*data-testid="research-intake-open"[^>]*>/g) ?? [];
  ok(buttons.length === 4 && buttons.every((b) => /disabled=""/.test(b)), "在查时按钮不可点", buttons);
  const ro = panel(viewWith({ intakes: INTAKES }), false);
  ok(!ro.includes(RESEARCH_TREE_TEXT.intake) && !ro.includes(`>${RESEARCH_TREE_TEXT.intakeWithdraw}</button>`) && !/<button/.test(ro), "只能看的人：没有「我来补一页」与「撤回」");
  ok(!text(ro).includes("条款这一支只读本项目"), "只能看的人不写补页的去处");
  ok(text(ro).includes(RESEARCH_TREE_TEXT.readOnlyNote) && RESEARCH_TREE_TEXT.readOnlyNote.includes("补页") && RESEARCH_TREE_TEXT.subtitle.includes("人工补的页"), "只读提示与卡片副标题写到补页");
  const blockedView = viewWith();
  blockedView.branches = blockedView.branches.map((b) => (b.key === "research_similar" ? { ...b, blockedZh: ["merx.com被挡：要登录才能看"] } : b));
  ok(text(rowHtml(panel(blockedView, true), "research_similar")).includes(RESEARCH_TREE_TEXT.intakeBlockedHint) && !text(rowHtml(panel(blockedView, false), "research_similar")).includes(RESEARCH_TREE_TEXT.intakeBlockedHint), "被挡那一句下面提示可以自己打开再补页（只给能改项目的人）");
  ok(treeCardStateOf(404, null).kind === "hidden" && renderToStaticMarkup(<ResearchTreeCard projectId="p1" canManage />) === "", "开关关（读取接口 404）：卡片不渲染，没有入口");
}

console.log("补页列表");
{
  const m = panel(viewWith({ intakes: INTAKES }), true);
  const row = rowHtml(m, "research_prior_awards");
  const items = row.split('data-testid="research-intake-item"').slice(1);
  ok(items.length === 4 && text(row).includes(RESEARCH_TREE_TEXT.intakeListTitle), "点开一支：列出它的四页补页");
  ok(text(items[0]!).includes("截图") && text(items[0]!).includes("王经理") && text(items[0]!).includes("1234 字") && items[0]!.includes('href="/api/files/projects/p1/research-intake/ri_shot0000000001/original.png"') && text(items[0]!).includes(RESEARCH_TREE_TEXT.viewImage) && text(items[0]!).includes(INTAKE_TEXT_ZH.noUrl), "截图：方式、提交人、字数、「人工上传的文件」与看原图", text(items[0]!));
  ok(text(items[1]!).includes(INTAKE_TEXT_ZH.urlCleaned) && items[1]!.includes('href="https://portal.example-city.ca/award?id=77"') && items[1]!.includes('rel="noopener noreferrer"'), "网址清洗过的写明；http / https 网址是链接（新窗口）");
  ok(/line-through/.test(items[2]!) && text(items[2]!).includes(RESEARCH_TREE_TEXT.intakeWithdrawn) && !items[2]!.includes(`>${RESEARCH_TREE_TEXT.intakeWithdraw}</button>`), "撤回的划掉、写「已撤回」、没有撤回按钮");
  ok(text(items[3]!).includes("PDF") && text(items[3]!).includes("2 页") && text(items[3]!).includes(RESEARCH_TREE_TEXT.viewFile), "PDF：页数与看原文件");
  ok((row.match(new RegExp(`>${RESEARCH_TREE_TEXT.intakeWithdraw}</button>`, "g")) ?? []).length === 3, "能改项目的人每页（没撤回的）有「撤回」");
  ok(text(row).includes("已补 3 / 5 页"), "已补几页只算没撤回的");
  const longOne = panel(viewWith({ intakes: [intake({ chars: 30_000 })] }), true);
  ok(text(rowHtml(longOne, "research_prior_awards")).includes("30000 字（只看前 12 000 字）") && !text(row).includes("1234 字（"), "超过 12 000 字的写明只看前 12 000 字");
  ok(MODEL_HEAD_CHARS === RESEARCH_TREE_LIMITS.PAGE_CHARS_FOR_MODEL, "卡片里的 12 000 与给模型的上限一致");
  const openRow = rowHtml(panel(viewWith({ open: true, intakes: INTAKES }), true), "research_prior_awards");
  ok((openRow.match(/<button[^>]*title="查完才能撤回"[^>]*disabled=""[^>]*>撤回<\/button>|<button[^>]*disabled=""[^>]*title="查完才能撤回"[^>]*>撤回<\/button>/g) ?? []).length === 3, "在查时撤回不可点，写明查完才能撤回", openRow.match(/<button[^>]*>撤回<\/button>/g));
  ok(/<li class="[^"]*break-words[^"]*" data-testid="research-intake-item"/.test(row), "补页一行长了能折行");
  const unused = rowHtml(panel(viewWith({ intakes: [intake({ unusedZh: INTAKE_TEXT_ZH.unusedStopped }), intake({ intakeId: "ri_used000000001", unusedZh: null }), intake({ intakeId: "ri_gone0000000002", withdrawn: true, unusedZh: INTAKE_TEXT_ZH.unusedStopped })] }), true), "research_prior_awards");
  const unusedItems = unused.split('data-testid="research-intake-item"').slice(1);
  ok(
    text(unusedItems[0]!).includes("还没用上（这一次没查完，点「重新查」）") && !text(unusedItems[1]!).includes("还没用上") && !text(unusedItems[2]!).includes("还没用上") && !text(row).includes("还没用上"),
    "比显示的结果新的补页标「还没用上（这一次没查完，点「重新查」）」；用上了的、撤回的不标",
    unusedItems.map(text),
  );
}

console.log("补页标题里的脚本");
{
  const m = panel(viewWith({ intakes: INTAKES }), true);
  ok(!m.includes("<img") && m.includes("&lt;img src=x onerror=alert(1)&gt;"), "标题按文字显示");
  ok(!m.includes("javascript:"), "javascript: 开头的网址不是链接");
  ok(!/<[a-z]+[^>]*\son(?:error|click|load)=/i.test(m), "没有原样输出的事件属性");
}

console.log("证据表里的补页记录");
{
  const m = panel(viewWith(), true);
  const row = m.split('data-testid="research-evidence-row"')[1] ?? "";
  const t = text(row);
  ok(t.includes("人工提供（王经理，2026-11-29）") && t.includes("截图，人工抄录"), "原文一格写「人工提供（提交人，日期）」与「截图，人工抄录」", t);
  ok(row.includes('href="/api/files/projects/p1/research-intake/ri_shot0000000001/original.png"') && t.includes(RESEARCH_TREE_TEXT.viewImage), "有看原图的链接");
  ok(t.includes("人工提供，未复读"), "核对结果是「人工提供，未复读」");
  const evil = panel(viewWith({ records: [rec({ manual: { ...rec({}).manual!, fileUrl: "javascript:alert(1)", byZh: null } })] }), true);
  ok(!evil.includes("javascript:") && text(evil).includes("人工提供（提交人不明，2026-11-29）"), "原文件地址不是经文件代理的不当链接；没填名字写明");
  const web = panel(viewWith({ records: [rec({ source: "web", manual: null, url: "https://www.city.example.ca/a", status: "single_source", statusZh: "单一来源", reasonsZh: ["合同额只在一个非官方网站上读到"] })] }), true);
  ok(!text(web).includes("人工提供"), "网页记录不写人工提供");
}

console.log("补页框：三种方式");
{
  const form = (s: Partial<IntakeFormState>, extra: Partial<React.ComponentProps<typeof ResearchIntakeForm>> = {}) =>
    renderToStaticMarkup(<ResearchIntakeForm branchLabelZh="往期同标" state={{ ...EMPTY_INTAKE_FORM, ...s }} {...extra} />);
  const p = form({});
  ok(text(p).includes("给「往期同标」补一页") && text(p).includes(INTAKE_TEXT_ZH.manualNote), "写明补进来的内容记为人工提供，系统不会去重读这个网址；不是官方网址的不进建议区间");
  ok(["粘贴", "截图", "PDF"].every((x) => p.includes(`>${x}</button>`)) && p.includes('data-testid="research-intake-paste"'), "三种方式各一页签，默认是粘贴");
  ok(p.includes('type="url"') && text(p).includes(INTAKE_DIALOG_TEXT.title) && /<textarea/.test(p), "粘贴：网址、标题（可空）、正文");
  const submitOf = (m: string) => /<button[^>]*data-testid="research-intake-submit"[^>]*>/.exec(m)?.[0] ?? "";
  ok(/disabled=""/.test(submitOf(p)) && text(p).includes(INTAKE_TEXT_ZH.urlRequired), "什么都没填：提交不可点，先写要填网址");
  const noText = form({ url: "https://a.ca/x" });
  ok(text(noText).includes("请粘贴页面文字（至少 20 字）") && !text(noText).includes("页面文字太短"), "正文还空着：写「请粘贴页面文字」（不说「太短」）");
  ok(text(form({ url: "https://a.ca/x", text: "太短" })).includes("页面文字太短（至少 20 字）"), "填了几个字：写「页面文字太短」");
  ok(text(form({ tab: "screenshot" })).includes("请选一张截图") && text(form({ tab: "pdf" })).includes("请选一份 PDF"), "没选文件：按页签写「请选一张截图」/「请选一份 PDF」");
  const good = form({ url: "https://portal.example-city.ca/award?id=77", text: "The City of Example awarded the contract to Acme Bins Ltd for $230,000." });
  ok(!/disabled=""/.test(submitOf(good)), "网址与正文都有：可以提交");
  const shot = form({ tab: "screenshot", fileName: "a.png", fileSize: 100, fileType: "image/png", previewUrl: "blob:http://localhost/123", transcription: "" });
  const side = shot.split('data-testid="research-intake-side-by-side"')[1] ?? "";
  ok(/<img[^>]*src="blob:http:\/\/localhost\/123"/.test(side) && /<textarea/.test(side) && text(side).includes(INTAKE_DIALOG_TEXT.transcription), "选了截图：原图与「抄下图里的要点」并排", side.slice(0, 400));
  ok(/disabled=""/.test(submitOf(shot)) && text(shot).includes(INTAKE_TEXT_ZH.transcriptionTooShort), "抄录为空时「提交」不可点，写明要抄下要点");
  const shotOk = form({ tab: "screenshot", fileName: "a.png", fileSize: 100, fileType: "image/png", previewUrl: "blob:x", transcription: "中标方 Delta Supply Inc，合同额 $96,000，数量 4,000 个" });
  ok(!/disabled=""/.test(submitOf(shotOk)), "抄够了：可以提交（网址可以不填）");
  ok(intakeFormProblem({ ...EMPTY_INTAKE_FORM, tab: "screenshot", fileName: "a", fileType: null, transcription: "x".repeat(30) }) === null, "浏览器没给文件类型：照样能提交（是不是图片由接口按文件头判）");
  const noType = form({ tab: "screenshot", fileName: "IMG_0001", fileSize: 100, fileType: null, previewUrl: null, transcription: "" });
  ok(/<textarea/.test(noType.split('data-testid="research-intake-side-by-side"')[1] ?? ""), "选了文件就显示抄录框（不等浏览器认出是图片）");
  ok(/<a href="blob:http:\/\/localhost\/123" target="_blank" rel="noopener noreferrer"[^>]*>\s*<img/.test(shot) && /overflow-auto/.test(side) && !text(shot).includes("左边"), "点图在新窗口看大图；图区能滚动；不说「左边」");
  const pdf = form({ tab: "pdf" });
  ok(pdf.includes('accept="application/pdf"') && text(pdf).includes(INTAKE_DIALOG_TEXT.urlOptional) && /disabled=""/.test(submitOf(pdf)), "PDF：选文件、网址可空；没选文件不能提交");
  ok(!/disabled=""/.test(submitOf(form({ tab: "pdf", fileName: "a.pdf", fileType: "application/pdf", fileSize: 1000 })) ), "选了 PDF：可以提交");
  const bigShot = form({ tab: "screenshot", fileName: "a.png", fileSize: 4 * 1024 * 1024 + 1, fileType: "image/png", previewUrl: "blob:x", transcription: "中标方 Delta Supply Inc，合同额 $96,000，数量 4,000 个" });
  const bigPdf = form({ tab: "pdf", fileName: "a.pdf", fileType: "application/pdf", fileSize: 4 * 1024 * 1024 + 1 });
  ok(
    text(form({ tab: "screenshot" })).includes("最多 4 MB") && text(pdf).includes("最多 4 MB") && /disabled=""/.test(submitOf(bigShot)) && /disabled=""/.test(submitOf(bigPdf)) && text(bigPdf).includes("请只留有用的几页，或者把文字粘贴进来"),
    "截图与 PDF 写明最多 4 MB；超了不能提交，写明怎么办",
  );
  const bm = p.split('data-testid="research-intake-bookmarklet-box"')[1] ?? "";
  ok(
    text(bm).includes(INTAKE_DIALOG_TEXT.bookmarkletLink) && text(bm).includes("按住拖到浏览器的书签栏") && text(bm).includes("Ctrl+Shift+B") && text(bm).includes("电脑浏览器") && text(bm).includes("不读你在那个网站的登录信息") && !text(bm).includes("cookie"),
    "给出书签小工具（拖到书签栏的链接与用法：快捷键、要在电脑浏览器上用、不读登录信息）",
  );
  ok(!text(bm).includes(INTAKE_DIALOG_TEXT.bookmarkletDontClick) && text(form({}, { bookmarkletClicked: true })).includes("不要点它，按住拖到书签栏"), "在青砚里点了书签小工具：提示不要点、按住拖");
  ok(text(p).includes("超过 12 000 字时只看前 12 000 字"), "粘贴框写明只看前 12 000 字");
  ok(!p.includes("javascript:") && !/data-testid="research-intake-bookmarklet"[^>]*href=/.test(p), "服务端渲染里没有 javascript: 链接（挂载后才设上地址）");
  const msg = form({ url: "https://a.ca/x", text: "x".repeat(30) }, { message: "调研树还在查，等这一棵查完再补" });
  ok(text(msg).includes("调研树还在查，等这一棵查完再补"), "没收下时写接口给的原因");
  ok(!/模型|子代理|核对员|分叉|null|undefined/.test(text(p) + text(shot) + text(pdf) + text(panel(viewWith({ intakes: INTAKES }), true))), "没有内部说法（含「分叉」）");
}

console.log("补页页面");
{
  const projects = [
    { id: "p1", name: "Waste Bins Supply" },
    { id: "p2", name: "<b>Chairs</b>" },
  ];
  const f: IntakePageForm = { projectId: "", branchKey: "research_prior_awards", url: "", title: "", text: "", urlCleaned: false };
  const timeout = renderToStaticMarkup(<ResearchIntakePagePanel projects={projects} phase="timeout" form={f} />);
  ok(text(timeout).includes(INTAKE_TEXT_ZH.bookmarkletBlocked) && text(timeout).includes("再点一次「送页到青砚」") && text(timeout).includes("复制正文粘贴") && timeout.includes('data-testid="research-intake-timeout"'), "10 秒没收到内容：提示再点一次或复制正文粘贴");
  ok(intakePagePhaseOf({ hasOpener: true, requested: true, received: false, elapsedMs: 10_000 }) === "timeout", "点了接收、等满 10 秒算没收到");
  const noOpener = text(renderToStaticMarkup(<ResearchIntakePagePanel projects={projects} phase="no_opener" form={f} />));
  ok(noOpener.includes(INTAKE_TEXT_ZH.bookmarkletBlocked), "opener 为空（对方网站不让带）：同一句提示");
  const ask = renderToStaticMarkup(<ResearchIntakePagePanel projects={projects} phase="ask" form={f} />);
  ok(ask.includes(`>${INTAKE_PAGE_TEXT.ask}</button>`) && !text(ask).includes(INTAKE_PAGE_TEXT.waiting) && !text(ask).includes(INTAKE_TEXT_ZH.bookmarkletBlocked), "先显示「接收书签小工具带来的内容」按钮，人点了才接收");
  const waiting = text(renderToStaticMarkup(<ResearchIntakePagePanel projects={projects} phase="waiting" form={f} />));
  ok(waiting.includes(INTAKE_PAGE_TEXT.waiting) && !waiting.includes(INTAKE_TEXT_ZH.bookmarkletBlocked), "还在等：写正在等");
  const got = renderToStaticMarkup(
    <ResearchIntakePagePanel projects={projects} phase="received" form={{ ...f, url: "https://portal.example-city.ca/a?id=1", urlCleaned: true, title: "<script>x</script>", text: "Awarded to Acme Bins Ltd for $230,000 in 2023." }} />,
  );
  ok(text(got).includes(INTAKE_PAGE_TEXT.receivedFrom(null)) && text(got).includes(INTAKE_TEXT_ZH.urlCleaned) && got.includes("Awarded to Acme Bins Ltd"), "收到了：显示网址、标题与正文预览，写明网址清洗过");
  const fromHost = text(renderToStaticMarkup(<ResearchIntakePagePanel projects={projects} phase="received" form={f} sourceHost="portal.example-city.ca" urlMismatch />));
  ok(fromHost.includes("已收到 portal.example-city.ca 带来的这一页") && fromHost.includes(INTAKE_TEXT_ZH.urlMismatch), "「收到了」写来源主机；网址与来源对不上时写请自己填");
  const done = renderToStaticMarkup(
    <ResearchIntakePagePanel projects={projects} phase="received" form={{ ...f, projectId: "p1", url: "https://a.ca/x", text: "x".repeat(40) }} message="这一页已收下，这一支开始重算" messageOk doneProjectId="p1" />,
  );
  const doneBtn = /<button[^>]*data-testid="research-intake-page-submit"[^>]*>[^<]*/.exec(done)?.[0] ?? "";
  ok(/disabled=""/.test(doneBtn) && doneBtn.endsWith(INTAKE_PAGE_TEXT.submitted) && done.includes('href="/projects/p1?tab=intel"') && text(done).includes(INTAKE_PAGE_TEXT.closeHint) && /text-emerald-700[^>]*>这一页已收下/.test(done), "收下后：按钮变「已提交」不可点、成功句绿色、链接到情报页签、写可以关掉窗口", doneBtn);
  ok(!got.includes("<script>") && got.includes("&lt;b&gt;Chairs&lt;/b&gt;"), "外来文字与项目名按文字显示");
  const submit = /<button[^>]*data-testid="research-intake-page-submit"[^>]*>/.exec(got)?.[0] ?? "";
  ok(/disabled=""/.test(submit) && text(got).includes(INTAKE_PAGE_TEXT.pickProject) && new RegExp(`<option value=""[^>]*>${INTAKE_PAGE_TEXT.pickProject}</option>`).test(got) && !got.includes(">—</option>"), "人自己选项目之前不能提交（下拉写「请选项目」）");
  ok(intakePageProblem({ ...f, projectId: "p1", url: "https://a.ca/x", text: "Awarded to Acme Bins Ltd for $230,000" }, projects) === null, "选了项目、有网址与正文：可以提交");
  ok(intakePageProblem({ ...f, projectId: "p9", url: "https://a.ca/x", text: "x".repeat(30) }, projects) !== null, "不在列表里的项目：不能提交");
  ok(text(renderToStaticMarkup(<ResearchIntakePagePanel projects={[]} phase="no_opener" form={f} />)).includes("本组织里没有你能改的招投标项目"), "没有能补页的项目：写「本组织里没有你能改的招投标项目」");
  ok(["往期同标", "同类项目（初查）", "同类项目（补查）", "同类项目（放宽条件）"].every((x) => got.includes(`>${x}</option>`)) && !got.includes(">条款</option>"), "能选的支只有四支");
}

console.log(`\n结果: ${passed} 通过, 0 失败`);
