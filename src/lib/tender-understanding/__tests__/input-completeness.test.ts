/**
 * Tender 输入完整性门（清单 / 角色 / 分块 / 补遗 / 完整性）
 * 运行：npx tsx src/lib/tender-understanding/__tests__/input-completeness.test.ts
 */
import assert from "node:assert";
import fs from "node:fs";
import path from "node:path";

import { analyzeTender } from "../analyzer";
import { applyAddendumPrecedence } from "../precedence";
import type { AnalyzerPage } from "../contract";
import {
  buildChunkCoverage,
  buildTenderPackage,
  characterCoverage,
  chunkUnionCoversPages,
  classifyTenderPackageRole,
  INCOMPLETE_COMPLIANCE_NOTICE,
  paginateUntilComplete,
  TENDER_PACKAGE_COMPLETE,
  pagesFromPlainText,
  TENDER_PACKAGE_INCOMPLETE,
  toAnalyzerInput,
  type InventoryDocument,
} from "../package-input";
import { makeOk, scriptedInvoker } from "./helpers";

const { ok, count } = makeOk();

function inv(
  overrides: Partial<InventoryDocument> &
    Pick<InventoryDocument, "documentId" | "title">,
): InventoryDocument {
  const contentText = overrides.contentText ?? "";
  const pages = overrides.pages ?? [];
  return {
    fileType: "pdf",
    parseStatus: "done",
    characterCount: characterCoverage(pages) || contentText.length,
    pageCount: pages.length || overrides.pageCount || null,
    sortOrder: 0,
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    source: "upload",
    contentHash: null,
    pages,
    contentText,
    ...overrides,
  };
}

function fillerPage(n: number, extra = ""): AnalyzerPage {
  return {
    pageNumber: n,
    contentText: `Filler material for page ${n}. ${extra}`.repeat(20),
  };
}

async function run(): Promise<void> {
  await ok("分页直到完整：12 条、pageSize=5 → 全部返回", async () => {
    const items = Array.from({ length: 12 }, (_, i) => ({ id: `d${i + 1}` }));
    let fetches = 0;
    const all = await paginateUntilComplete({
      pageSize: 5,
      fetchPage: async ({ take, skip }) => {
        fetches += 1;
        return items.slice(skip, skip + take);
      },
    });
    assert.equal(all.length, 12);
    assert.equal(fetches, 3);
    assert.deepEqual(
      all.map((x) => x.id),
      items.map((x) => x.id),
    );
  });

  await ok(">8 项目文档 → 全部相关文档进入清单", () => {
    const inventory = Array.from({ length: 12 }, (_, i) =>
      inv({
        documentId: `d${i + 1}`,
        title:
          i === 0
            ? "RFP-2026-100 Main.pdf"
            : i === 8
              ? "Pricing Form.xlsx"
              : i === 9
                ? "Terms and Conditions.pdf"
                : i === 11
                  ? "Document 12.pdf"
                  : `Package File ${i + 1}.pdf`,
        sortOrder: i + 1,
        contentText:
          i === 11
            ? "Addendum 3 revises the closing date to 30 September 2026."
            : `Solicitation package document ${i + 1}. The bidder shall review this file. `.repeat(
                3,
              ),
        fileType: i === 8 ? "xlsx" : "pdf",
      }),
    );
    const pkg = buildTenderPackage({ projectId: "p1", inventory });
    assert.equal(pkg.completeness.counts.TOTAL_DOCUMENTS, 12);
    assert.equal(pkg.manifest.length, 12);
    assert.equal(pkg.includedDocuments.length, 12);
    assert.ok(pkg.manifest.some((m) => m.documentId === "d9"));
    assert.ok(pkg.manifest.some((m) => m.documentId === "d12"));
  });

  await ok("Addendum 是文档 #12 → 仍被发现并纳入", () => {
    const inventory = Array.from({ length: 12 }, (_, i) =>
      inv({
        documentId: `d${i + 1}`,
        title: i === 11 ? "Document 12.pdf" : `File ${i + 1}.pdf`,
        sortOrder: i + 1,
        contentText:
          i === 11
            ? "Addendum 3: this addendum revises insurance limits."
            : `Package part ${i + 1}. The contractor shall comply. `.repeat(4),
      }),
    );
    const pkg = buildTenderPackage({ projectId: "p1", inventory });
    const add = pkg.manifest.find((m) => m.documentId === "d12")!;
    assert.equal(add.documentRole, "ADDENDUM");
    assert.equal(add.sourceRole, "ADDENDUM");
    assert.equal(add.includedForAnalysis, true);
    assert.equal(add.sourceOrder, 12);
  });

  await ok("Pricing Form 无 tender 关键词 → included", () => {
    assert.equal(classifyTenderPackageRole("Pricing Form.xlsx", "Item,Qty,Unit Price"), "PRICING_FORM");
    const pkg = buildTenderPackage({
      projectId: "p1",
      inventory: [
        inv({
          documentId: "price",
          title: "Pricing Form.xlsx",
          fileType: "xlsx",
          contentText: "Item,Qty,Unit Price\nDesk,10,120",
        }),
      ],
    });
    const row = pkg.manifest[0]!;
    assert.equal(row.includedForAnalysis, true);
    assert.equal(row.documentRole, "PRICING_FORM");
    assert.equal(row.exclusionReason, null);
  });

  await ok("Terms & Conditions 泛文件名 → included", () => {
    assert.equal(
      classifyTenderPackageRole("Terms and Conditions.pdf", "These terms apply."),
      "TERMS_AND_CONDITIONS",
    );
    const pkg = buildTenderPackage({
      projectId: "p1",
      inventory: [
        inv({
          documentId: "gc",
          title: "conditions-final.pdf",
          contentText:
            "GENERAL CONDITIONS of Contract. The contractor shall maintain insurance.",
        }),
      ],
    });
    const row = pkg.manifest[0]!;
    assert.equal(row.includedForAnalysis, true);
    assert.ok(
      row.documentRole === "GENERAL_CONDITIONS" ||
        row.documentRole === "TERMS_AND_CONDITIONS" ||
        row.documentRole === "OTHER_TENDER_EVIDENCE",
    );
  });

  await ok("强制要求在约 100 页文档末尾 → 可达", () => {
    const pages = Array.from({ length: 100 }, (_, i) =>
      i === 99
        ? {
            pageNumber: 100,
            contentText:
              "The bidder MUST submit Form A and a bid bond by the closing date.",
          }
        : fillerPage(i + 1),
    );
    const pkg = buildTenderPackage({
      projectId: "p1",
      inventory: [
        inv({
          documentId: "long",
          title: "RFP Volume 1.pdf",
          pages,
          pageCount: 100,
        }),
      ],
    });
    const joined = pkg.includedDocuments[0]!.pages
      .map((p) => p.contentText)
      .join("\n");
    assert.ok(joined.includes("MUST submit Form A"));
    assert.ok(pkg.chunks.some((c) => c.pageEnd === 100 || c.pageStart === 100));
    assert.ok(
      pkg.includedDocuments[0]!.pages.some((p) =>
        p.contentText.includes("MUST submit Form A"),
      ),
    );
    assert.ok(
      chunkUnionCoversPages(pkg.includedDocuments[0]!.pages, pkg.chunks),
    );
  });

  await ok("长文档 → 全文 chunk 覆盖（字符合计 = 原文）", () => {
    const content = `${"Section heading\n"} ${"lorem ipsum dolor sit amet. ".repeat(8000)}`;
    const pages = pagesFromPlainText(content);
    assert.equal(characterCoverage(pages), content.length);
    assert.ok(pages.length > 1);
    const pkg = buildTenderPackage({
      projectId: "p1",
      inventory: [
        inv({
          documentId: "blob",
          title: "Specification.pdf",
          contentText: content,
          pageCount: pages.length,
        }),
      ],
    });
    const doc = pkg.includedDocuments[0]!;
    const chunks = buildChunkCoverage(doc);
    assert.ok(chunks.length >= 1);
    assert.ok(chunkUnionCoversPages(doc.pages, chunks));
    assert.ok(pkg.completeness.mandatoryEvidenceCoverage === 1);
  });

  await ok("多份 Addenda → 全部进入 precedence 输入", async () => {
    const inventory = [
      inv({
        documentId: "d_base",
        title: "RFP.pdf",
        sortOrder: 1,
        pages: [
          {
            pageNumber: 1,
            contentText:
              "The contractor must provide a warranty of 5 years on all installed systems.",
          },
        ],
      }),
      ...Array.from({ length: 8 }, (_, i) =>
        inv({
          documentId: `d_fill_${i + 2}`,
          title: `Schedule ${i + 2}.pdf`,
          sortOrder: i + 2,
          contentText: `Schedule ${i + 2}. The bidder shall complete this schedule. `.repeat(4),
        }),
      ),
      inv({
        documentId: "d_add1",
        title: "Addendum 1.pdf",
        sortOrder: 10,
        pages: [
          {
            pageNumber: 1,
            contentText:
              "Addendum 1: warranty requirement is revised to 4 years on all installed systems.",
          },
        ],
      }),
      inv({
        documentId: "d_add2",
        title: "Addendum 2.pdf",
        sortOrder: 11,
        pages: [
          {
            pageNumber: 1,
            contentText:
              "Addendum 2: the contractor must submit a site safety plan.",
          },
        ],
      }),
      inv({
        documentId: "d_add3",
        title: "Document 12.pdf",
        sortOrder: 12,
        pages: [
          {
            pageNumber: 1,
            contentText:
              "Addendum 3: this addendum revises closing to 1 October 2026.",
          },
        ],
      }),
    ];
    const pkg = buildTenderPackage({ projectId: "p1", inventory });
    const addenda = pkg.includedDocuments.filter((d) => d.sourceRole === "ADDENDUM");
    assert.equal(addenda.length, 3);
    assert.deepEqual(
      addenda.map((d) => d.documentId).sort(),
      ["d_add1", "d_add2", "d_add3"],
    );

    const invoker = scriptedInvoker({
      extract: (prompt) => {
        if (prompt.includes("documentId d_add1")) {
          return {
            requirements: [
              {
                category: "WARRANTY",
                statement:
                  "Warranty requirement is revised to 4 years on all installed systems",
                actor: "contractor",
                action: "provide warranty",
                object: "installed systems",
                mandatory: true,
                mandatorySignal: "revised",
                deadline: null,
                quantity: "4",
                unit: "years",
                submissionStage: null,
                technicalArea: null,
                revisionAction: "REVISES",
                revisionTargetHint: "warranty",
                sourceDocumentId: "d_add1",
                pageNumber: 1,
                sourceSnippet:
                  "warranty requirement is revised to 4 years on all installed systems",
                confidence: "HIGH",
              },
            ],
          };
        }
        if (prompt.includes("documentId d_add2")) {
          return {
            requirements: [
              {
                category: "SAFETY",
                statement: "the contractor must submit a site safety plan",
                actor: "contractor",
                action: "submit",
                object: "site safety plan",
                mandatory: true,
                mandatorySignal: "must",
                deadline: null,
                quantity: null,
                unit: null,
                submissionStage: null,
                technicalArea: null,
                revisionAction: null,
                revisionTargetHint: null,
                sourceDocumentId: "d_add2",
                pageNumber: 1,
                sourceSnippet: "the contractor must submit a site safety plan",
                confidence: "HIGH",
              },
            ],
          };
        }
        if (prompt.includes("documentId d_add3")) {
          return {
            facts: [
              {
                factType: "closing_datetime",
                claim: "closing revised to 1 October 2026",
                rawValue: "1 October 2026",
                sourceDocumentId: "d_add3",
                pageNumber: 1,
                sourceSnippet: "this addendum revises closing to 1 October 2026",
                confidence: "HIGH",
              },
            ],
          };
        }
        return {
          requirements: [
            {
              category: "WARRANTY",
              statement:
                "The contractor must provide a warranty of 5 years on all installed systems",
              actor: "contractor",
              action: "provide warranty",
              object: "installed systems",
              mandatory: true,
              mandatorySignal: "must",
              deadline: null,
              quantity: "5",
              unit: "years",
              submissionStage: null,
              technicalArea: null,
              revisionAction: null,
              revisionTargetHint: null,
              sourceDocumentId: "d_base",
              pageNumber: 1,
              sourceSnippet:
                "The contractor must provide a warranty of 5 years on all installed systems",
              confidence: "HIGH",
            },
          ],
        };
      },
    });
    const { result } = await analyzeTender(toAnalyzerInput("p1", pkg), { invoker });
    const addendumDocIds = new Set(
      result.addendumChanges.map((c) => c.addendumDocumentId),
    );
    assert.ok(addendumDocIds.has("d_add1"), "Addendum 1 进入 precedence");
    assert.ok(
      result.requirements.some((r) =>
        r.evidence.some((e) => e.documentId === "d_add2"),
      ),
      "Addendum 2 要求进入结果",
    );
    assert.ok(
      result.facts.some((f) => f.evidence.some((e) => e.documentId === "d_add3")),
      "Addendum 3 事实进入结果",
    );
    const precedence = applyAddendumPrecedence(toAnalyzerInput("p1", pkg), []);
    assert.ok(Array.isArray(precedence.requirements));
  });

  await ok("排除的文档 → exclusionReason 被记录", () => {
    const pkg = buildTenderPackage({
      projectId: "p1",
      inventory: [
        inv({
          documentId: "rfp",
          title: "RFP.pdf",
          contentText: "Request for Proposal. The bidder shall submit.",
        }),
        inv({
          documentId: "photo",
          title: "site-photo.jpg",
          fileType: "jpg",
          parseStatus: "done",
          contentText: "",
        }),
        inv({
          documentId: "pending",
          title: "Addendum 4.pdf",
          parseStatus: "pending",
          contentText: "",
        }),
      ],
    });
    const photo = pkg.manifest.find((m) => m.documentId === "photo")!;
    const pending = pkg.manifest.find((m) => m.documentId === "pending")!;
    assert.equal(photo.includedForAnalysis, false);
    assert.ok(photo.exclusionReason);
    assert.equal(pending.includedForAnalysis, false);
    assert.equal(pending.exclusionReason, "PARSE_PENDING");
    assert.equal(pending.documentRole, "ADDENDUM");
  });

  await ok("不完整包 → TENDER_PACKAGE_INCOMPLETE", () => {
    const pkg = buildTenderPackage({
      projectId: "p1",
      inventory: [
        inv({
          documentId: "rfp",
          title: "RFP.pdf",
          contentText: "Request for Proposal. The bidder shall submit two copies.",
        }),
        inv({
          documentId: "add",
          title: "Addendum 1.pdf",
          parseStatus: "pending",
          contentText: "",
        }),
      ],
    });
    assert.equal(pkg.completeness.status, TENDER_PACKAGE_INCOMPLETE);
    assert.ok(pkg.completeness.addendumCoverage < 1);
    assert.ok(INCOMPLETE_COMPLIANCE_NOTICE.includes("完整合规审查尚不能保证"));
  });

  await ok("无静默字符截断：全文切块覆盖 250k 字符", () => {
    const content = `Mandatory clause.\n${"word ".repeat(50_000)}`;
    const pages = pagesFromPlainText(content);
    assert.equal(characterCoverage(pages), content.length);
    assert.ok(content.length > 100_000);
    const last = pages[pages.length - 1]!;
    assert.equal(
      pages.reduce((a, p) => a + p.contentText.length, 0),
      content.length,
    );
    assert.ok(last.contentText.length > 0);
  });

  // ── FIX-19：agent「标书分析」技能的清单与完整性判定只认招标文件包的文件 ──
  const UP_BLOB = "/api/files/projects/p1/1764000000000_RFP.pdf";
  const rfp = () =>
    inv({
      documentId: "up",
      title: "RFP Window Coverings.pdf",
      blobUrl: UP_BLOB,
      url: UP_BLOB,
      pages: [
        {
          pageNumber: 1,
          contentText:
            "REQUEST FOR PROPOSAL - Window Coverings. Bidders must submit a bid bond. The closing date is 1 September 2026.",
        },
      ],
    });
  const generatedBrief = (content: string) =>
    inv({
      documentId: "gen",
      title: "China Supplier Sourcing Brief v1",
      source: "generated",
      blobUrl: "/api/files/projects/p1/generated/china_supplier_brief-v1-1764000000000.pdf",
      url: "/api/files/projects/p1/generated/china_supplier_brief-v1-1764000000000.pdf",
      contentHash: "hash_gen",
      pages: [{ pageNumber: 1, contentText: content }],
    });
  const quoteImport = () =>
    inv({
      documentId: "qi",
      title: "供应商报价表.xlsx",
      fileType: "xlsx",
      source: "quote_import",
      blobUrl: "/api/files/projects/p1/quote-imports/q1/1764000000000_quote.xlsx",
      url: "/api/files/projects/p1/quote-imports/q1/1764000000000_quote.xlsx",
      contentHash: "hash_qi",
      pages: [{ pageNumber: 1, contentText: "Item,Qty,Unit Price\nRoller blind,10,120\nZebra blind,4,98" }],
    });
  const checklist = () =>
    inv({
      documentId: "ck",
      title: "投标准备清单",
      fileType: "json",
      source: "ai_checklist",
      url: "internal://bid-checklist",
      contentText: "",
    });

  await ok("FIX-19：上传 RFP + 被解析过的生成简报 + 报价导入表 + 投标准备清单 → 完整，相关文档 1、纳入 1", () => {
    const pkg = buildTenderPackage({
      projectId: "p1",
      inventory: [
        rfp(),
        generatedBrief("China supplier sourcing brief for the RFP. Suppliers must quote FOB Ningbo. Tender closing 1 September 2026."),
        quoteImport(),
        checklist(),
      ],
    });
    const c = pkg.completeness;
    assert.equal(c.status, TENDER_PACKAGE_COMPLETE, JSON.stringify(c));
    assert.equal(c.counts.TENDER_RELEVANT_DOCUMENTS, 1);
    assert.equal(c.counts.DOCUMENTS_ANALYZED, 1);
    assert.equal(c.counts.TOTAL_DOCUMENTS, 4);
    assert.equal(c.counts.DOCUMENTS_EXCLUDED, 3);
    assert.equal(c.packageCoverage, 1);
    assert.equal(c.reasons.some((r) => r.startsWith("相关文档")), false, JSON.stringify(c.reasons));
    assert.deepEqual(pkg.includedDocuments.map((d) => d.documentId), ["up"]);
  });

  await ok("FIX-19：生成文件、报价导入、投标准备清单标排除（SYSTEM_GENERATED）；没有内容的外部链接照旧按角色与解析状态排除；上传照旧纳入", () => {
    const pkg = buildTenderPackage({
      projectId: "p1",
      inventory: [
        rfp(),
        generatedBrief("China supplier sourcing brief. Suppliers must quote."),
        quoteImport(),
        checklist(),
        inv({
          documentId: "ext",
          title: "Tender Notice.pdf",
          source: "external_link",
          parseStatus: "pending",
          url: "https://bidtogo.example/notice.pdf",
        }),
      ],
    });
    const by = new Map(pkg.manifest.map((m) => [m.documentId, m] as const));
    for (const id of ["gen", "qi", "ck"]) {
      assert.equal(by.get(id)!.includedForAnalysis, false, id);
      assert.equal(by.get(id)!.exclusionReason, "SYSTEM_GENERATED", id);
      assert.equal(by.get(id)!.analysisStatus, "EXCLUDED", id);
    }
    // 外部系统建项带来的链接：青砚没有它的内容，不纳入；原因照旧按角色 / 解析状态给（这里标题不像招标文件，是 NON_TENDER），不是系统文件
    assert.equal(by.get("ext")!.includedForAnalysis, false);
    assert.equal(by.get("ext")!.exclusionReason, "NON_TENDER");
    assert.equal(by.get("up")!.includedForAnalysis, true);
    assert.equal(by.get("up")!.exclusionReason, null);
    assert.equal(pkg.manifest.length, 5);
  });

  await ok("FIX-19：外部系统建项的项目（上传 RFP + 两份待解析的外部链接 PDF）照旧判不完整、补遗覆盖率 0（与改动前相同）", () => {
    const link = (id: string, title: string) =>
      inv({ documentId: id, title, source: "external_link", parseStatus: "pending", url: `https://bidtogo.example/${id}.pdf` });
    const pkg = buildTenderPackage({
      projectId: "p1",
      inventory: [rfp(), link("notice", "Tender Notice.pdf"), link("add2", "Addendum No. 2.pdf")],
    });
    const c = pkg.completeness;
    assert.equal(c.status, TENDER_PACKAGE_INCOMPLETE, JSON.stringify(c));
    assert.equal(c.addendumCoverage, 0, JSON.stringify(c));
    assert.equal(c.counts.TENDER_RELEVANT_DOCUMENTS, 2);
    assert.equal(c.counts.DOCUMENTS_ANALYZED, 1);
    assert.ok(c.reasons.some((r) => r.startsWith("补遗/修订 1 份中仅 0 份进入分析")), JSON.stringify(c.reasons));
    assert.deepEqual(pkg.includedDocuments.map((d) => d.documentId), ["up"]);
    for (const m of pkg.manifest.filter((x) => x.documentId !== "up")) {
      assert.notEqual(m.exclusionReason, "SYSTEM_GENERATED", m.title);
      assert.equal(m.includedForAnalysis, false, m.title);
    }

    const onlyLinks = buildTenderPackage({
      projectId: "p1",
      inventory: [link("notice", "Tender Notice.pdf"), link("add2", "Addendum No. 2.pdf")],
    });
    assert.equal(onlyLinks.completeness.status, TENDER_PACKAGE_INCOMPLETE, JSON.stringify(onlyLinks.completeness));
    assert.equal(onlyLinks.includedDocuments.length, 0);
  });

  await ok("FIX-19：没有内容的外部链接即使库里残留正文也不交给模型（不进文件包）", () => {
    const pkg = buildTenderPackage({
      projectId: "p1",
      inventory: [
        rfp(),
        inv({
          documentId: "extText",
          title: "Tender Notice.pdf",
          source: "external_link",
          url: "https://bidtogo.example/notice.pdf",
          contentText: "Tender notice. Bidders must register before closing. ".repeat(4),
        }),
      ],
    });
    const m = pkg.manifest.find((x) => x.documentId === "extText")!;
    assert.equal(m.includedForAnalysis, false);
    assert.notEqual(m.exclusionReason, "SYSTEM_GENERATED");
    assert.deepEqual(pkg.includedDocuments.map((d) => d.documentId), ["up"]);
  });

  await ok("FIX-19 兜底：external_link + 有存储内容 + 不在系统目录 → 照上传纳入；在 /generated/ 下 → 排除", () => {
    const pkg = buildTenderPackage({
      projectId: "p1",
      inventory: [
        inv({
          documentId: "legacy",
          title: "Old RFP.pdf",
          source: "external_link",
          blobUrl: UP_BLOB,
          url: UP_BLOB,
          contentHash: "hash_legacy",
          pages: [{ pageNumber: 1, contentText: "REQUEST FOR PROPOSAL. Bidders must comply with all terms." }],
        }),
        inv({
          documentId: "legacyGen",
          title: "Old memo.pdf",
          source: "external_link",
          blobUrl: "/api/files/projects/p1/generated/analyst_memo-v1-1.pdf",
          url: "/api/files/projects/p1/generated/analyst_memo-v1-1.pdf",
          pages: [{ pageNumber: 1, contentText: "Tender memo. Bidders must." }],
        }),
      ],
    });
    const by = new Map(pkg.manifest.map((m) => [m.documentId, m] as const));
    assert.equal(by.get("legacy")!.includedForAnalysis, true);
    assert.equal(by.get("legacyGen")!.exclusionReason, "SYSTEM_GENERATED");
    assert.equal(pkg.completeness.status, TENDER_PACKAGE_COMPLETE);
    assert.equal(pkg.completeness.counts.TENDER_RELEVANT_DOCUMENTS, 1);
  });

  await ok("FIX-19：正文像补遗的生成文件不算补遗（补遗数 0）；只有系统文件 → 完整、纳入 0", () => {
    const withAddendumLike = buildTenderPackage({
      projectId: "p1",
      inventory: [rfp(), generatedBrief("Addendum No. 1 revises the closing date. Suppliers must re-quote.")],
    });
    assert.equal(withAddendumLike.manifest.find((m) => m.documentId === "gen")!.exclusionReason, "SYSTEM_GENERATED");
    assert.equal(withAddendumLike.completeness.addendumCoverage, 1);
    assert.equal(withAddendumLike.completeness.reasons.some((r) => r.includes("补遗")), false, JSON.stringify(withAddendumLike.completeness.reasons));
    assert.equal(withAddendumLike.completeness.status, TENDER_PACKAGE_COMPLETE);

    const onlySystem = buildTenderPackage({
      projectId: "p1",
      inventory: [generatedBrief("Tender brief. Bidders must."), checklist()],
    });
    assert.equal(onlySystem.completeness.status, TENDER_PACKAGE_COMPLETE, JSON.stringify(onlySystem.completeness));
    assert.equal(onlySystem.includedDocuments.length, 0);
    assert.equal(onlySystem.completeness.counts.TENDER_RELEVANT_DOCUMENTS, 0);
    assert.equal(onlySystem.completeness.counts.TOTAL_DOCUMENTS, 2);
    assert.equal(onlySystem.completeness.reasons.length, 0);
  });

  await ok("skill 不再用 take:8 / 100k / 前 2000 字关键词作为证据门", () => {
    const skillPath = path.join(
      process.cwd(),
      "src/lib/agent/skills/tender-analysis.ts",
    );
    const src = fs.readFileSync(skillPath, "utf8");
    assert.equal(/\btake:\s*8\b/.test(src), false);
    assert.equal(src.includes("100_000"), false);
    assert.equal(/slice\(0,\s*Math\.min\(remaining,\s*40_000\)/.test(src), false);
    assert.equal(/content\.slice\(0,\s*2000\)/.test(src), false);
    assert.ok(src.includes("loadTenderPackageInventory"));
    assert.ok(src.includes("TENDER_PACKAGE_INCOMPLETE"));
    assert.ok(src.includes("createTenderCompletion"));
    assert.ok(src.includes("analyzeTender"));
  });
}

run()
  .then(() => {
    console.log(`input-completeness: ${count()} passed`);
  })
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
