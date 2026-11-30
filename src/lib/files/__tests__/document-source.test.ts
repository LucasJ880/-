/**
 * FIX-19 文件来源判定：哪些项目文件属于招标文件包（纯函数 + 源码接线，零 DB，进 CI 子集）
 *   npx tsx src/lib/files/__tests__/document-source.test.ts
 *
 * 口径（协调会话 2026-11-29 按推荐定，Lucas 授权）：白名单 + 旧数据兜底——
 * 来源为 upload 的进；来源为空或 external_link、有存储内容（blobUrl 或 contentHash）、
 * 存储地址（blobUrl，没有时取 url）不在 /generated/、/quote-imports/ 下的也进；其余一律不进。
 * 真实的行进不进包由 src/lib/tender-auto-analysis/__tests__/package-source-db.isolated.test.ts 证明。
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

import { USER_UPLOAD_SOURCE, isContentlessExternalLink, isTenderPackageDocument } from "../document-source";
import {
  NOT_TENDER_PACKAGE_ROLE_LABEL,
  packageDocumentRoleLabel,
} from "@/lib/tender-auto-analysis/display-labels";

let pass = 0;
let fail = 0;
function ok(cond: boolean, name: string, detail?: unknown) {
  if (cond) {
    pass++;
    console.log(`  ✓ ${name}`);
  } else {
    fail++;
    console.error(`  ✗ ${name}`, detail !== undefined ? JSON.stringify(detail).slice(0, 1500) : "");
  }
}

const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
/** 去掉注释，注释里提到的写法不算数 */
const code = (p: string) =>
  read(p)
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:"'`\\])\/\/[^\n]*/g, "$1");

const UPLOAD_BLOB = "/api/files/projects/p1/1764000000000_RFP.pdf";
const GENERATED_BLOB = "/api/files/projects/p1/generated/analyst_memo-v1-1764000000000.pdf";
const QUOTE_IMPORT_BLOB = "/api/files/projects/p1/quote-imports/q1/1764000000000_quote.xlsx";

console.log("FIX-19 document-source");

// ── 1. 判定的真值表 ─────────────────────────────────────────
{
  ok(USER_UPLOAD_SOURCE === "upload", "上传来源的常量就是库里上传接口写的值 upload");

  ok(
    isTenderPackageDocument({ source: "upload", blobUrl: UPLOAD_BLOB, url: UPLOAD_BLOB, contentHash: "h" }) &&
      isTenderPackageDocument({ source: "upload", blobUrl: null, url: "", contentHash: null }),
    "来源为 upload：进包（不看存储内容，缺指纹由选包照旧报错）",
  );
  ok(
    isTenderPackageDocument({ source: "upload", blobUrl: GENERATED_BLOB, url: GENERATED_BLOB, contentHash: "h" }),
    "来源为 upload：不看存储地址（白名单这一半只看来源）",
  );

  for (const source of ["generated", "generated_customer_quotation", "ai_checklist", "quote_import"]) {
    ok(
      !isTenderPackageDocument({ source, blobUrl: UPLOAD_BLOB, url: UPLOAD_BLOB, contentHash: "h" }),
      `系统来源 ${source}：有存储内容、地址不在系统目录下也不进包`,
    );
  }
  for (const source of ["", "Upload", "UPLOAD", " upload", "external", "bidtogo", "other"]) {
    ok(
      !isTenderPackageDocument({ source, blobUrl: UPLOAD_BLOB, url: UPLOAD_BLOB, contentHash: "h" }),
      `未知来源 ${JSON.stringify(source)}：不进包（只认恰好等于 upload 或旧默认值）`,
    );
  }

  // 旧数据兜底
  ok(
    isTenderPackageDocument({ source: "external_link", blobUrl: UPLOAD_BLOB, url: UPLOAD_BLOB, contentHash: "h" }),
    "旧数据兜底：external_link + 有存储地址与指纹 + 不在系统目录 → 进包",
  );
  ok(
    isTenderPackageDocument({ source: "external_link", blobUrl: UPLOAD_BLOB, url: UPLOAD_BLOB, contentHash: null }),
    "旧数据兜底：external_link + 只有存储地址（没有指纹）→ 进包（选包再从存储补写指纹）",
  );
  ok(
    isTenderPackageDocument({ source: "external_link", blobUrl: null, url: "https://blob.test/p1/rfp.pdf", contentHash: "h" }),
    "旧数据兜底：external_link + 只有指纹 + 链接不在系统目录 → 进包",
  );
  ok(
    isTenderPackageDocument({ source: null, blobUrl: UPLOAD_BLOB, url: UPLOAD_BLOB, contentHash: "h" }) &&
      isTenderPackageDocument({ source: undefined, blobUrl: UPLOAD_BLOB, url: UPLOAD_BLOB, contentHash: "h" }),
    "旧数据兜底：来源为空（null / 没给）按旧默认值看待",
  );
  ok(
    !isTenderPackageDocument({ source: "external_link", blobUrl: null, url: "https://bidtogo.example/notice.pdf", contentHash: null }) &&
      !isTenderPackageDocument({ source: "external_link", blobUrl: "  ", url: "https://bidtogo.example/notice.pdf", contentHash: " " }) &&
      !isTenderPackageDocument({ source: null, blobUrl: null, url: null, contentHash: null }),
    "旧数据兜底：external_link 没有存储内容（没有存储地址也没有指纹，或只有空白）→ 不进包（真正的外部链接）",
  );
  ok(
    !isTenderPackageDocument({ source: "external_link", blobUrl: GENERATED_BLOB, url: GENERATED_BLOB, contentHash: "h" }) &&
      !isTenderPackageDocument({ source: "external_link", blobUrl: GENERATED_BLOB, url: GENERATED_BLOB, contentHash: null }),
    "旧数据兜底：external_link 有存储地址但在 /generated/ 下 → 不进包",
  );
  ok(
    !isTenderPackageDocument({ source: "external_link", blobUrl: QUOTE_IMPORT_BLOB, url: QUOTE_IMPORT_BLOB, contentHash: "h" }),
    "旧数据兜底：external_link 存储地址在 /quote-imports/ 下 → 不进包",
  );
  ok(
    !isTenderPackageDocument({
      source: "external_link",
      blobUrl: "https://abc.public.blob.vercel-storage.com/projects/p1/generated/internal_analysis-v1-1.pdf",
      url: "x",
      contentHash: "h",
    }),
    "旧数据兜底：存储完整地址（旧 public store）里有 /generated/ 也算系统目录",
  );
  ok(
    !isTenderPackageDocument({ source: "external_link", blobUrl: null, url: GENERATED_BLOB, contentHash: "h" }),
    "旧数据兜底：没有存储地址时按 url 判目录（与生产核对第 2 条的 COALESCE(blobUrl, url) 一致）",
  );
  ok(
    isTenderPackageDocument({ source: "external_link", blobUrl: UPLOAD_BLOB, url: GENERATED_BLOB, contentHash: "h" }),
    "旧数据兜底：有存储地址时只看存储地址，不看 url（COALESCE 取第一个非空）",
  );
  ok(
    isTenderPackageDocument({
      source: "external_link",
      blobUrl: "/api/files/projects/p1/1700000000000_generated_schedule.pdf",
      url: "/api/files/projects/p1/1700000000000_generated_schedule.pdf",
      contentHash: "h",
    }),
    "旧数据兜底：文件名里带 generated（不是 /generated/ 目录）→ 照常进包（目录要两侧都有斜杠）",
  );
  ok(
    !isTenderPackageDocument({ source: "EXTERNAL_LINK", blobUrl: UPLOAD_BLOB, url: UPLOAD_BLOB, contentHash: "h" }) &&
      !isTenderPackageDocument({ source: "External_Link", blobUrl: UPLOAD_BLOB, url: UPLOAD_BLOB, contentHash: "h" }),
    "旧数据兜底只认恰好等于 external_link 的来源，大小写不同算别的来源值 → 不进包",
  );
}

// ── 1b. 没有存储内容的外部链接（agent「标书分析」技能照旧按解析状态与角色判排除原因） ──
{
  ok(
    isContentlessExternalLink({ source: "external_link", blobUrl: null, url: "https://bidtogo.example/notice.pdf", contentHash: null }) &&
      isContentlessExternalLink({ source: null, blobUrl: "  ", url: "https://bidtogo.example/notice.pdf", contentHash: "" }),
    "来源为空或 external_link、没有存储地址也没有指纹 → 是没有内容的外部链接",
  );
  ok(
    !isContentlessExternalLink({ source: "external_link", blobUrl: UPLOAD_BLOB, url: UPLOAD_BLOB, contentHash: null }) &&
      !isContentlessExternalLink({ source: "external_link", blobUrl: null, url: "https://blob.test/a.pdf", contentHash: "h" }) &&
      !isContentlessExternalLink({ source: "generated", blobUrl: null, url: "internal://x", contentHash: null }) &&
      !isContentlessExternalLink({ source: "ai_checklist", blobUrl: null, url: "internal://bid-checklist", contentHash: null }) &&
      !isContentlessExternalLink({ source: "upload", blobUrl: null, url: "", contentHash: null }),
    "有存储内容的旧行、系统来源（含没有存储地址的投标准备清单）、上传都不算没有内容的外部链接",
  );
}

// ── 2. 旧分析文件列表的角色标签 ───────────────────────────────
{
  const upload = { source: "upload", blobUrl: UPLOAD_BLOB, url: UPLOAD_BLOB, contentHash: "h" };
  const expected: Record<string, string> = {
    ADDENDUM: "补遗",
    ATTACHMENT: "附件",
    SUPPLEMENT: "附件",
    PRICING: "报价",
    FORM: "表格",
    DRAWING: "图纸",
    UNKNOWN: "未分类",
    PRIMARY: "主文件",
    SOMETHING_NEW: "主文件",
  };
  const got = Object.fromEntries(Object.keys(expected).map((r) => [r, packageDocumentRoleLabel(r, upload)]));
  ok(JSON.stringify(got) === JSON.stringify(expected), "上传文件：7 种角色标签与改动前相同（未知角色仍显示「主文件」）", got);
  ok(
    NOT_TENDER_PACKAGE_ROLE_LABEL === "不是上传的招标文件（重新分析后不再纳入）",
    "非招标文件包文件的标签文案",
  );
  const generated = { source: "generated", blobUrl: GENERATED_BLOB, url: GENERATED_BLOB, contentHash: "h" };
  ok(
    ["PRIMARY", "ADDENDUM", "PRICING", "UNKNOWN"].every((r) => packageDocumentRoleLabel(r, generated) === NOT_TENDER_PACKAGE_ROLE_LABEL) &&
      packageDocumentRoleLabel("PRIMARY", { source: "quote_import", blobUrl: QUOTE_IMPORT_BLOB, url: QUOTE_IMPORT_BLOB, contentHash: "h" }) === NOT_TENDER_PACKAGE_ROLE_LABEL,
    "生成文件 / 报价导入：不论记录时是什么角色，都标「不是上传的招标文件（重新分析后不再纳入）」",
  );
  ok(
    packageDocumentRoleLabel("PRIMARY", { source: "external_link", blobUrl: UPLOAD_BLOB, url: UPLOAD_BLOB, contentHash: "h" }) === "主文件",
    "兜底纳入的旧上传文件：标签照旧（与选包同一判定）",
  );
}

// ── 3. 写入端：只有六处写 ProjectDocument，各自的来源值与存储目录 ─────────
function listSourceFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(join(process.cwd(), dir))) {
    const rel = join(dir, name);
    if (statSync(join(process.cwd(), rel)).isDirectory()) {
      if (name === "__tests__" || name === "node_modules") continue;
      listSourceFiles(rel, out);
    } else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name)) {
      out.push(rel);
    }
  }
  return out;
}
const SRC_FILES = listSourceFiles("src");

/** 取出每个匹配调用的参数文本（从左括号到配对的右括号；源码已去注释，字符串里的括号极少，够用） */
function callBlocks(src: string, re: RegExp): string[] {
  const out: string[] = [];
  for (const m of src.matchAll(re)) {
    const start = (m.index ?? 0) + m[0].length - 1;
    let depth = 0;
    for (let i = start; i < src.length; i++) {
      const ch = src[i];
      if (ch === "(") depth++;
      else if (ch === ")") {
        depth--;
        if (depth === 0) {
          out.push(src.slice(start, i + 1));
          break;
        }
      }
    }
  }
  return out;
}
{
  const writers = SRC_FILES.filter((f) => /\bprojectDocument\s*\.\s*(create|createMany|createManyAndReturn|upsert)\s*\(/.test(code(f)))
    .map((f) => relative(process.cwd(), join(process.cwd(), f)))
    .sort();
  const expected = [
    "src/app/api/projects/[id]/checklist/route.ts",
    "src/app/api/projects/[id]/files/route.ts",
    "src/app/api/v1/projects/route.ts",
    "src/lib/projects/generate/generate-docs.ts",
    "src/lib/quote-engine/import/import-service.ts",
    "src/lib/quote-engine/quotation-pdf.ts",
  ];
  ok(
    JSON.stringify(writers) === JSON.stringify(expected),
    "src 非测试代码里新建 ProjectDocument 的恰好是这 6 个文件（新增写入方要先决定来源值，再改这里）",
    writers,
  );
  const raw = SRC_FILES.filter((f) => /(INSERT\s+INTO|UPDATE)\s+"?ProjectDocument"?\s*[\s("]/i.test(code(f)));
  ok(raw.length === 0, "没有用原生 SQL 写或改 ProjectDocument", raw);

  // 嵌套写法：Project 的 documents 关系（Project.documents → ProjectDocument）在 project.create / update / upsert 里建文件
  const nested: string[] = [];
  for (const f of SRC_FILES) {
    for (const block of callBlocks(code(f), /\bproject\s*\.\s*(create|createMany|createManyAndReturn|update|updateMany|upsert)\s*\(/g)) {
      if (/\bdocuments\s*:\s*\{\s*(create|createMany|upsert|connectOrCreate)\b/.test(block)) nested.push(f);
    }
  }
  ok(nested.length === 0, "没有在建项 / 改项目时嵌套新建 ProjectDocument（documents: { create … }）", nested);

  // 改写来源、存储地址或链接：update / updateMany / upsert 的 data 里不许出现这三列（只有 6 个写入方定来源）
  const rewrites: string[] = [];
  for (const f of SRC_FILES) {
    for (const block of callBlocks(code(f), /\bprojectDocument\s*\.\s*(update|updateMany|updateManyAndReturn|upsert)\s*\(/g)) {
      if (/\b(source|blobUrl|url)\s*:/.test(block.replace(/\bwhere\s*:\s*\{[^{}]*\}/g, ""))) rewrites.push(f);
    }
  }
  ok(rewrites.length === 0, "没有 update / updateMany / updateManyAndReturn / upsert 改写文件的来源、存储地址或链接", rewrites);

  const upload = code("src/app/api/projects/[id]/files/route.ts");
  ok(
    /source:\s*USER_UPLOAD_SOURCE\b/.test(upload) && /from\s+"@\/lib\/files\/document-source"/.test(upload),
    "项目文件上传接口写共享常量 USER_UPLOAD_SOURCE",
  );
  ok(/pathname\s*=\s*`projects\/\$\{projectId\}\/\$\{timestamp\}_\$\{safeName\}`/.test(upload), "上传文件的存储路径是 projects/<项目>/<时间>_<文件名>（不在系统目录下）");

  const gen = code("src/lib/projects/generate/generate-docs.ts");
  ok(/source:\s*"generated"/.test(gen) && /projects\/\$\{target\.projectId\}\/generated\//.test(gen), "一键生成与其它生成入口：来源 generated，存储在 generated/ 下");
  const cq = code("src/lib/quote-engine/quotation-pdf.ts");
  ok(/source:\s*"generated_customer_quotation"/.test(cq) && /projects\/\$\{input\.projectId\}\/generated\/customer-quotation-/.test(cq), "客户报价 PDF：来源 generated_customer_quotation，存储在 generated/ 下");
  const ck = code("src/app/api/projects/[id]/checklist/route.ts");
  ok(/CHECKLIST_SOURCE\s*=\s*"ai_checklist"/.test(ck) && /source:\s*CHECKLIST_SOURCE/.test(ck) && !/blobUrl/.test(ck) && !/contentHash/.test(ck), "投标准备清单：来源 ai_checklist，没有存储地址也没有指纹");
  const qi = code("src/lib/quote-engine/import/import-service.ts");
  ok(/source:\s*"quote_import"/.test(qi) && /projects\/\$\{input\.projectId\}\/quote-imports\//.test(qi), "报价工具导入：来源 quote_import，存储在 quote-imports/ 下");
  const v1 = code("src/app/api/v1/projects/route.ts");
  const v1Create = v1.slice(v1.indexOf("projectDocument.createMany"), v1.indexOf("projectDocument.createMany") + 400);
  ok(
    v1Create.length > 0 && !/\bsource\s*:/.test(v1Create) && !/\bblobUrl\s*:/.test(v1Create) && !/\bcontentHash\s*:/.test(v1Create),
    "外部系统建项：不写来源（落库默认 external_link）、不写存储地址与指纹 → 兜底规则也不纳入",
    v1Create,
  );
  const literal = SRC_FILES.filter((f) => /source:\s*"upload"/.test(code(f)));
  ok(literal.length === 0, "src 非测试代码里不再有 source: \"upload\" 字面量（写入与查询都用共享常量）", literal);
}

// ── 4. 读取端接线：选包、就绪、覆盖、agent 技能、项目情报、备忘录、业主回复、分析详情 ──
{
  const pkg = code("src/lib/tender-auto-analysis/package.ts");
  const loop = pkg.slice(pkg.indexOf("for (const row of rows)"));
  ok(
    /source:\s*true/.test(pkg) && /url:\s*true/.test(pkg) && /blobUrl:\s*true/.test(pkg) && /contentHash:\s*true/.test(pkg),
    "选包：查询带上来源、存储地址、链接与指纹",
  );
  const judge = loop.indexOf("isTenderPackageDocument(row)");
  ok(
    judge > 0 && judge < loop.indexOf("readBlobBuffer(") && judge < loop.indexOf("isAnalyzableFileType("),
    "选包：循环里第一步按来源判定，在读存储补写指纹（readBlobBuffer）之前",
  );
  ok(/row\.pageCount > PACKAGE_ANALYSIS_MAX_PDF_PAGES/.test(pkg), "选包：页数上限的写法不变（obs-p4 源码探针仍匹配）");

  const ready = code("src/lib/tender-auto-analysis/package-ready.ts");
  ok(
    /isTenderPackageDocument\(r\)/.test(ready) && /source:\s*r\.source/.test(ready) && /blobUrl:\s*r\.blobUrl/.test(ready) && /url:\s*r\.url/.test(ready),
    "就绪：候选先按同一判定过滤，取数映射带来源、存储地址、链接",
  );

  const cov = code("src/lib/tender-auto-analysis/package-coverage.ts");
  ok(
    /isTenderPackageDocument\(/.test(cov) && /r\.source \?\? USER_UPLOAD_SOURCE/.test(cov) && /blobUrl:\s*true/.test(cov) && /url:\s*true/.test(cov),
    "覆盖：「上传 N」用同一判定（纯函数调用没给来源时仍按上传算），取数带存储地址与链接",
  );

  const pi = code("src/lib/tender-understanding/package-input.ts");
  ok(/isTenderPackageDocument\(doc\)/.test(pi) && !/SYSTEM_SOURCES/.test(pi), "agent 技能清单：用同一判定排除，不再有只认 ai_checklist 的 SYSTEM_SOURCES");
  ok(/exclusionReason !== "SYSTEM_GENERATED"/.test(pi), "agent 技能完整性：相关文档与补遗都去掉被判为系统文件的项");
  const lp = code("src/lib/tender-understanding/load-package.ts");
  ok(/blobUrl:\s*true/.test(lp) && /url:\s*true/.test(lp) && /blobUrl:\s*row\.blobUrl/.test(lp), "agent 技能取数：带存储地址与链接（兜底规则要用）");

  const intel = code("src/lib/files/intelligence-extractor.ts");
  ok(/isTenderPackageDocument\b/.test(intel) && !/not:\s*"ai_checklist"/.test(intel), "项目情报：只取同一判定认的文件，不再是「不是投标准备清单就取」");
  ok(/\.filter\(isTenderPackageDocument\)\s*\.slice\(0,\s*10\)/.test(intel) && /where:\s*\{\s*id:\s*\{\s*in:\s*documentIds\s*\}\s*\}/.test(intel), "项目情报：先按判定过滤、再取前 10 份，正文查询只取这些 id（行为测试在隔离库 package-source-db）");

  const memo = code("src/lib/tender-analyst-memo/v2/pipeline.ts");
  ok(/\)\s*\.filter\(isTenderPackageDocument\)/.test(memo) && /source:\s*true/.test(memo) && /documentId:\s*\{\s*in:\s*docs\.map\(/.test(memo), "分析师备忘录 v2 语料：文件按同一判定过滤后，页面只按过滤后的文件取（行为测试在隔离库 package-source-db）");

  const reply = code("src/lib/tender-auto-analysis/reply-resolution.ts");
  ok(/source:\s*USER_UPLOAD_SOURCE/.test(reply), "业主回复匹配：候选仍只在来源为 upload 的文件里找（常量替换字面量，语义不变）");

  const runRoute = code("src/app/api/projects/[id]/tender-analysis/runs/[runId]/route.ts");
  ok(/packageDocumentRoleLabel\(d\.role,\s*d\.document\)/.test(runRoute) && !/roleLabelOf/.test(runRoute), "分析详情：角色标签改用共享标签函数，入参带文件来源");
  ok(/document:\s*\{\s*select:\s*\{[^}]*source:\s*true[^}]*blobUrl:\s*true[^}]*url:\s*true[^}]*contentHash:\s*true/.test(runRoute), "分析详情：文档查询多选来源、存储地址、链接、指纹（只用来判标签）");
  const docsMap = runRoute.slice(runRoute.indexOf("documents: run.documents.map"));
  const docsBlock = docsMap.slice(0, docsMap.indexOf("}))") + 3);
  ok(
    docsBlock.length > 10 &&
      ["documentId:", "role:", "roleLabel:", "title:", "pageCount:"].every((k) => docsBlock.includes(k)) &&
      !/\b(source|blobUrl|url|contentHash|contentText)\s*:/.test(docsBlock),
    "分析详情：响应的 documents 每项只有文档编号、角色、角色标签、标题、页数，没有来源、存储地址、指纹或正文",
    docsBlock,
  );
}

// ── 5. 界面与技能回复的文案 ─────────────────────────────────
{
  const panel = code("src/components/tender-analysis/analysis-panel.tsx");
  const amberRows = panel.match(/d\.roleLabel === NOT_TENDER_PACKAGE_ROLE_LABEL \? "text-amber-700"/g) ?? [];
  ok(
    /import\s*\{[^}]*NOT_TENDER_PACKAGE_ROLE_LABEL[^}]*\}\s*from\s*"@\/lib\/tender-auto-analysis\/display-labels"/.test(panel) && amberRows.length === 2,
    "分析面板：文件列表里「不是上传的招标文件」那一行与排除行一样标琥珀色（新、旧两种文件列表各一处）",
    amberRows.length,
  );
  const skill = code("src/lib/agent/skills/tender-analysis.ts");
  ok(
    skill.includes("未找到可分析的标书/招标文档：已上传的文件可能读不出文字（如扫描件）或不是招标文件；请在「项目文件」上传招标文件（系统生成的文件、报价导入、外部链接不算）") && !skill.includes("无需分析"),
    "agent「标书分析」技能：没有可分析的招标文件时说明可能的原因（读不出文字或不是招标文件）并提示上传（不再说「无需分析」）",
  );
}

console.log(`\ndocument-source: ${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
