/**
 * FIX-19 文件来源判定：一份项目文件（ProjectDocument）算不算招标文件包里的文件。
 *
 * 纯函数与常量：不连库、不联网，前端组件也能引用。选包、就绪、覆盖计数、agent「标书分析」技能
 * （以及经它取页的调研树条款员）、项目情报、分析师备忘录语料、分析详情的角色标签都用这一个判定（openspec change
 * tender-package-exclude-generated，口径由协调会话 2026-11-29 按推荐定、Lucas 授权）：
 *
 * - 白名单：来源恰好为 USER_UPLOAD_SOURCE（只有项目文件上传接口写它）→ 是。
 * - 旧数据兜底：来源为 null / 没给，或恰好为库里的默认值 external_link（空串、大小写不同都算别的来源值），
 *   且有存储内容（blobUrl 或 contentHash 去掉首尾空白后不为空），且存储地址（blobUrl，没有时取 url）
 *   不在系统目录 /generated/、/quote-imports/ 下 → 是。
 *   按代码历史（git log --all 追到根提交，2026-03-18）：上传接口自 2026-04-01 建立（839a57e4）起一直写 upload，
 *   source / blobUrl 两列也是那个提交加的，所以预期没有被兜底纳入的行；兜底给手工修数、脚本这类代码之外写进来的行留余地。
 *   外部系统建项写的外部链接没有存储内容，系统生成的文件都存在系统目录下，兜底不会把它们放进来。
 * - 其余一律不是：generated（一键生成与其它生成入口）、generated_customer_quotation（客户报价 PDF）、
 *   ai_checklist（投标准备清单）、quote_import（报价工具导入的供应商报价），以及任何别的来源值。
 *   今后新增的写入方写 upload 才进；不写来源、又把文件存在系统目录外的，会被兜底纳入——
 *   src/lib/files/__tests__/document-source.test.ts 把现有 6 个写入方写成断言，新增写入方先让它失败、逼它先定来源值。
 *
 * 文件抽屉的「上传」分组（src/components/project-files/project-file-manager.tsx）仍只认 source === "upload"，
 * 不用这个判定：兜底纳入的旧上传在抽屉里照旧显示在「外部链接」下（只是显示，另开任务按来源分组）。
 */

/** 项目文件上传接口写入的来源值；写入方与读取方都引用它，不再各写字面量 */
export const USER_UPLOAD_SOURCE = "upload";

/** ProjectDocument.source 在库里的默认值（prisma/schema.prisma）：不写来源的写入方落成它 */
const LEGACY_DEFAULT_SOURCE = "external_link";

/** 系统文件的存储目录：生成文件与客户报价在 generated/ 下，报价导入在 quote-imports/ 下 */
const SYSTEM_STORAGE_SEGMENTS = ["/generated/", "/quote-imports/"] as const;

/** 判定要用的四列；取数时一并 select，纯函数调用里可以不给 */
export type DocumentOriginFields = {
  source: string | null | undefined;
  blobUrl?: string | null;
  url?: string | null;
  contentHash?: string | null;
};

function nonBlank(v: string | null | undefined): string | null {
  return typeof v === "string" && v.trim().length > 0 ? v : null;
}

function isLegacyDefaultSource(source: string | null | undefined): boolean {
  return source == null || source === LEGACY_DEFAULT_SOURCE;
}

/** 这份文件属于招标文件包（白名单 + 旧数据兜底，见文件头） */
export function isTenderPackageDocument(doc: DocumentOriginFields): boolean {
  if (doc.source === USER_UPLOAD_SOURCE) return true;
  if (!isLegacyDefaultSource(doc.source)) return false;
  const blobUrl = nonBlank(doc.blobUrl);
  if (!blobUrl && !nonBlank(doc.contentHash)) return false;
  const storage = blobUrl ?? doc.url ?? "";
  return !SYSTEM_STORAGE_SEGMENTS.some((segment) => storage.includes(segment));
}

/**
 * 没有存储内容的外部链接：来源为 null / 没给或 external_link，存储地址与内容指纹都为空（或只有空白）。
 * 它们不进招标文件包（青砚没有它们的内容）；agent「标书分析」技能对它们照旧按角色与解析状态给排除原因、
 * 照旧计入相关文档与补遗（外部系统建项的项目仍提示不完整），不像系统生成的文件那样标 SYSTEM_GENERATED。
 */
export function isContentlessExternalLink(doc: DocumentOriginFields): boolean {
  return isLegacyDefaultSource(doc.source) && !nonBlank(doc.blobUrl) && !nonBlank(doc.contentHash);
}
