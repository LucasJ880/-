/**
 * BIDPAGE-7 第 ③ 步「出文件」的文件列表（只给服务端；openspec change bid-page-documents-step，design D9）
 *
 * 与改版前菜单读的 `GET /api/projects/{id}/generate-pdf` 不同的只有三处（那个接口不改）：
 * - 读本项目的全部生成记录（至多 500 份），不只最近 30 份——每类的「最新一份」不会因为别的类生成得多而被挤掉；
 * - 看不到金额的人（报价内部成本权限 ∧ 财务查看权，与汇总接口同一判定）在这里就拿不到内部项目分析与给客户的报价单；
 *   以前的做法生成、可能带我方报价或成本的文件（`amount-risk.ts`）只给类型、第几版、生成时间，不给标题与文件地址；
 * - 只回页面用得到的字段（不回 metaJson：给客户的报价单在那里带合计）。
 * 乱码时代的文件照旧滤掉（同一个判定）。只读：不写任何东西。
 */
import { db } from "@/lib/db";
import { isProxyUrl, toProxyUrl } from "@/lib/files/blob-url";
import { isLegacyGarbledGeneratedDoc } from "@/lib/projects/generate/legacy-doc-filter";
import { legacyDocMayCarryAmounts } from "./amount-risk";
import { AMOUNT_DOC_TYPES, type GeneratedDoc } from "./contract";

export const DOCUMENTS_LIST_MAX = 500;

/** 与生成接口同一写法：历史数据可能存了私有存储直链 → 转成代理地址 */
function browserUrl(url: string | null): string | null {
  if (!url) return null;
  return isProxyUrl(url) ? url : toProxyUrl(url);
}

export async function loadDocumentsList(input: { projectId: string; canViewAmounts: boolean }): Promise<{ documents: GeneratedDoc[] }> {
  const rows = await db.projectGeneratedDocument.findMany({
    where: { projectId: input.projectId },
    orderBy: [{ createdAt: "desc" }, { version: "desc" }],
    take: DOCUMENTS_LIST_MAX,
    select: { id: true, docType: true, version: true, title: true, stale: true, createdAt: true, fileUrl: true, blobUrl: true, metaJson: true },
  });
  const documents = rows
    .filter((d) => !isLegacyGarbledGeneratedDoc(d))
    .filter((d) => input.canViewAmounts || !AMOUNT_DOC_TYPES.has(d.docType))
    .map((d): GeneratedDoc => {
      const base = { id: d.id, docType: d.docType, version: d.version, stale: d.stale, createdAt: d.createdAt.toISOString() };
      if (!input.canViewAmounts && legacyDocMayCarryAmounts(d)) return { ...base, title: "", fileUrl: null, blobUrl: null, restricted: true };
      return { ...base, title: d.title, fileUrl: browserUrl(d.fileUrl), blobUrl: browserUrl(d.blobUrl) };
    });
  return { documents };
}
