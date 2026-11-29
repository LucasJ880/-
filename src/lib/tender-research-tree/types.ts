/**
 * 情报调研树（TREE-2）的对外类型：交接单 research-handoff/v1、树干摘要。
 *
 * 交接单放在分支步骤业务输出的 `researchHandoff` 键里（运行时把它与自己的 workforceHandoff 一起写进
 * outputJson，下游步骤经 priorEvidence 读到全文）。树干摘要写进情报室 summaryJson.researchTree，
 * 只放状态、条数、原因与用量，不放金额、摘录、正文与网址。
 */

export const RESEARCH_HANDOFF_VERSION = "research-handoff/v1" as const;
export const RESEARCH_TREE_SUMMARY_VERSION = 1 as const;

/** 分支类别：① 条款、② 往期同标、③ 同类项目（限量）、第二波甲（全量）、第二波乙（放宽） */
export type BranchKind = "clauses" | "prior_awards" | "similar" | "similar_full" | "similar_relaxed" | "verify";

/**
 * 分支状态：查到 / 没查到 / 被挡（整支没查到且读过被挡的页）/ 到上限（整支没查到且额度用完）/ 未接通 /
 * 无需追查（第二波按分叉规则不跑）/ 开关已关
 */
export type BranchStatus = "found" | "none" | "blocked" | "limit" | "unavailable" | "not_needed" | "flag_off";

/** 未查到的原因（任务书四种）：没有 / 未接通 / 被挡 / 到上限 */
export type NotFoundReason = "none" | "unavailable" | "blocked" | "limit";

export type NotFoundEntry = { reason: NotFoundReason; messageZh: string };

/** 人工补页（TREE-6）的方式：粘贴 / 书签小工具带来的 / 截图（人工抄录）/ PDF（文字层） */
export type IntakeKind = "paste" | "bookmarklet" | "screenshot" | "pdf";

/** 事实与记录来自哪一页人工补页：补页号、方式、提交人（编号与提交时的显示名）、提交时间 */
export type IntakeRef = { intakeId: string; kind: IntakeKind; byUserId: string | null; byName: string | null; at: string };

/**
 * 一条收下的事实：网址是本支实际读到正文的那一页（有跳转时是跳转后的网址，另记请求的网址）；摘录 12–200 字且
 * 逐字出现在那页正文里；值逐字出现在摘录里；值里的数都在摘录里。
 * TREE-6：来源 `manual` 的事实来自人工补的一页（网址是补页的网址，没有网址为空串；系统没有读这个网址），带补页的出处。
 */
export type FoundFact = {
  factType: string;
  value: string;
  url: string;
  /** 跳转过时：本支请求的那个网址（在本支搜索结果里） */
  requestedUrl?: string;
  excerpt: string;
  fetchedAt: string;
  source: "web" | "manual";
  /** 模型给的组名：同一页上属于同一笔授标的事实同组（TREE-3）；没给就按页成一组 */
  group?: string;
  /** 来源 manual 时：哪一页补页 */
  intake?: IntakeRef;
};

/* ───────────────────────────── 授标记录（TREE-3） ───────────────────────────── */

export type Tri = "yes" | "no" | "unknown";

/** 口径标签：含安装 / 含运费 / 多年期 / 多品项（一个都没有 = 不明） */
export type ScopeBasisTag = "installation" | "freight" | "multi_year" | "multi_item";

/** 币种怎么定的：写明的 / 按网站推断的 / 数据集口径 / 不明 */
export type CurrencyBasis = "stated" | "site" | "dataset" | "unknown";

export type RecordFieldKey = "priorTender" | "winner" | "buyer" | "item" | "amount" | "quantity" | "year" | "currency";

/** 记录的一个字段：原值与它的摘录（网页：逐字在页上；联邦数据：代码按原始字段拼的一行） */
export type AwardRecordField = { value: string; excerpt: string };

/** 可比度四项（每项 是 / 否 / 不明）与分数（「是」的个数，0–4） */
export type AwardComparability = {
  sameBuyer: Tri;
  sameSpec: Tri;
  quantityInRange: Tri;
  recent: Tri;
  score: number;
};

/** 一条授标记录：由代码从已核对的事实（或联邦数据的一行）组装；解析值、币种、单价、可比度都由代码算 */
export type ResearchAwardRecordV1 = {
  /** 记录号：来源 + 网址 + 组的哈希（16 位） */
  recordId: string;
  kind: "prior_award" | "comparable_award";
  /** 网页 / 联邦数据 / 人工补页（TREE-6；记录号按补页号 + 组算，网址可以为空串） */
  source: "web" | "open_data" | "manual";
  url: string;
  requestedUrl?: string;
  fetchedAt: string;
  /** 来源 manual 时：哪一页补页、谁什么时候提交的 */
  intake?: IntakeRef;
  /** 联邦数据的合同编号（网页记录为 null） */
  referenceNumber: string | null;
  fields: Partial<Record<RecordFieldKey, AwardRecordField>>;
  basisEvidence: Array<{ tag: ScopeBasisTag; excerpt: string }>;
  /** 解析后的合同额 / 数量（十进制写法，金额两位小数）；解析不出为 null */
  amount: string | null;
  quantity: string | null;
  year: number | null;
  currency: "CAD" | "USD" | null;
  currencyBasis: CurrencyBasis;
  /** 口径标签；空 = 不明 */
  basis: ScopeBasisTag[];
  /** 单价 = 合同额 ÷ 数量（原币，两位小数）；算不了为 null */
  unitPrice: string | null;
  comparability: AwardComparability;
};

/* ───────────────────────────── 核对（TREE-4） ───────────────────────────── */

export const RESEARCH_VERIFY_VERSION = "research-verify/v1" as const;

export type VerifyStatusCode =
  | "excluded"
  | "rejected"
  | "unverifiable"
  | "contradicted"
  | "name_pending"
  | "manual_unverified"
  | "single_source"
  | "basis_unclear"
  | "verified"
  | "not_checked";

/** 核对一步交回的东西：核对项（只有值与网址）、每条的重读 / 重查结果（不含上下文原文）、没算人工剔除的状态 */
export type VerifyHandoffV1 = {
  version: typeof RESEARCH_VERIFY_VERSION;
  items: Array<{
    recordId: string;
    branchKey: string;
    source: "web" | "open_data" | "manual";
    url: string;
    referenceNumber: string | null;
    /** 来源 manual 时：哪一页补页（TREE-6） */
    intake?: IntakeRef;
    values: Partial<Record<"winner" | "amount" | "quantity" | "buyer" | "year", string>>;
    amount: string | null;
    quantity: string | null;
    year: number | null;
    basis: ScopeBasisTag[];
    unitPrice: string | null;
    currency: "CAD" | "USD" | null;
  }>;
  checks: Array<{ recordId: string; outcome: "ok" | "rejected" | "unverifiable"; missing: Array<"winner" | "amount" | "quantity">; reasonZh: string | null }>;
  verdicts: Array<{ recordId: string; status: VerifyStatusCode; statusZh: string; reasonsZh: string[]; contradicts: string[] }>;
  /** 核对用的模型、是否换成了与查找不同的模型；没请求模型为 null */
  verifier: { model: string | null; switched: boolean; noteZh: string | null } | null;
  verifiedCount: number;
  total: number;
};

/* ───────────────────────────── 条款结论（TREE-3） ───────────────────────────── */

export const RESEARCH_CLAUSES_VERSION = "research-clauses/v1" as const;

export type ClauseQuestionKey = "local_content" | "brand" | "equivalents";

/** 一条引文：页码与文件名由代码按段号填，摘录逐字在那一段里 */
export type ClauseCitation = {
  documentId: string;
  documentTitle: string;
  pageNumber: number;
  /** 第 N 页 / 工作表「…」/ 第 N 段 */
  pageLabelZh: string;
  excerpt: string;
};

export type ClauseQuestionResult = {
  key: ClauseQuestionKey;
  /** 答案枚举（见 clauses.ts 的 CLAUSE_ANSWERS） */
  answer: string;
  answerZh: string;
  citations: ClauseCitation[];
  /** 模型的答案不是「未写明」，但出处对不上，改成了「未写明」 */
  downgraded: boolean;
  /** 未写明时的澄清问题草稿（固定模板）；写明了为 null */
  clarification: { en: string; zh: string } | null;
};

export type ClauseFindingsV1 = {
  version: typeof RESEARCH_CLAUSES_VERSION;
  documentCount: number;
  pagesWithText: number;
  /** 扫描件页（没有文字） */
  scannedPages: number;
  /** 规则命中的段数（交给模型的段数） */
  snippetCount: number;
  modelCalled: boolean;
  questions: ClauseQuestionResult[];
  /** 等效品要什么证明（摘录）；没有为 null */
  proof: ClauseCitation | null;
  /** 「限定品牌，不接受替代」与「接受等效品」同时成立（两问互相打架，请人看原文） */
  conflict?: boolean;
};

/** 被挡明细：站与读页层给的原因句 */
export type BlockedSiteDetail = { site: string; messageZh: string };

export type SuggestedBranch = { kind: string; reasonZh: string };

export type BranchUsage = {
  searches: number;
  reads: number;
  modelCalls: number;
  blockedSites: number;
  elapsedMs: number;
  /** 这一支实际用过的模型（TREE-4；旧单没有 → 按空处理） */
  models?: string[];
};

export type ResearchHandoffV1 = {
  version: typeof RESEARCH_HANDOFF_VERSION;
  branchKey: string;
  kind: BranchKind;
  /** 这一支的中文名 */
  labelZh: string;
  status: BranchStatus;
  /** 状态短标签：查到 N 条 / 写明了 N 项 / 都未写明 / 没查到 / 被挡 / 到上限 / 未接通 / 无需追查 / 未开启 */
  statusZh: string;
  /** 第二波为什么跑或为什么不跑（分叉规则给的理由）；第一波为 null */
  reasonZh: string | null;
  found: FoundFact[];
  /** 授标记录（授标支；TREE-2 交的旧单没有这一项，按空处理） */
  records?: ResearchAwardRecordV1[];
  /** 条款结论（条款支；别的支为 null；旧单没有这一项，按 null 处理） */
  clauses?: ClauseFindingsV1 | null;
  /** 核对结果（核对一步，TREE-4；别的支为 null） */
  verify?: VerifyHandoffV1 | null;
  notFound: NotFoundEntry[];
  suggestedBranches: SuggestedBranch[];
  usage: BranchUsage;
  /** 明细：这一支被挡过的站与原因（只在分支里，树干不列） */
  blockedSites: BlockedSiteDetail[];
  /** 模型交回、没过核对被丢弃的事实条数 */
  rejectedFacts: number;
};

/** 树干摘要里的用量：不列被挡站数（查到了的支在树干里不提被挡；被挡明细只在分支的交接单里） */
export type TrunkUsage = Omit<BranchUsage, "blockedSites" | "models">;

export type TrunkBranchSummary = {
  key: string;
  kind: BranchKind;
  labelZh: string;
  status: BranchStatus;
  statusZh: string;
  reasonZh: string | null;
  foundCount: number;
  /** 授标记录数（条款支与旧单为 0） */
  recordCount: number;
  /** 其中核对时已核实的条数（TREE-4；没有核对一步的旧单为 0）。之后的人工剔除不改这里，读取接口按剔除重算 */
  verifiedCount: number;
  notFound: NotFoundEntry[];
  usage: TrunkUsage;
};

/** 树干摘要里的核对一步（TREE-4）：状态、已核实 / 总条数、是否换了模型；不放金额、网址与原因句 */
export type TrunkVerifySummary = {
  status: BranchStatus;
  statusZh: string;
  verifiedCount: number;
  total: number;
  /** 核对用的模型是不是换成了查找没用过的；没有请求模型为 null */
  modelSwitched: boolean | null;
  usage: TrunkUsage;
};

/** 树干摘要里的条款三问（只放答案枚举，不放摘录与页码） */
export type TrunkClausesSummary = Record<ClauseQuestionKey, string>;

/** summaryJson.researchTree：只放摘要（不放金额、摘录、正文与网址） */
export type ResearchTreeSummaryV1 = {
  version: typeof RESEARCH_TREE_SUMMARY_VERSION;
  jobId: string;
  status: "done";
  startedAt: string | null;
  finishedAt: string;
  branches: TrunkBranchSummary[];
  /** 往期同标查到的中标方名（第三批才长反查分支，本批只列出） */
  pendingReverse: string[];
  /** 子代理建议、不在分叉规则表里的分支类别（不自动长；只存类别，不存模型写的理由） */
  unchasedLeads: Array<{ kind: string }>;
  /** 条款三问的答案（没有条款结论为 null） */
  clauses: TrunkClausesSummary | null;
  /** 核对一步（TREE-4；没有这一步的旧单为 null） */
  verify?: TrunkVerifySummary | null;
  usage: TrunkUsage;
};
