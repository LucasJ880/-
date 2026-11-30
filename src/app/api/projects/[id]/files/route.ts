import { NextRequest, NextResponse } from "next/server";
import { isProxyUrl, putPrivateBlob, toProxyUrl } from "@/lib/files/blob-access";
import { db } from "@/lib/db";
import { canParseFileType } from "@/lib/files/parse-content";
import { USER_UPLOAD_SOURCE } from "@/lib/files/document-source";
import { validateUploadedFileAsync } from "@/lib/files/upload-guard";
import { requireProjectReadAccess } from "@/lib/projects/access";
import { notifyProjectFilesUploaded } from "@/lib/notifications/collab/files-notify";

function asBrowserFileUrl(url: string | null | undefined): string {
  if (!url) return "";
  if (isProxyUrl(url)) return url;
  if (/blob\.vercel-storage\.com/i.test(url) || /^https?:\/\//i.test(url)) {
    return toProxyUrl(url);
  }
  return url;
}

const MAX_FILE_SIZE = 20 * 1024 * 1024; // 20MB
const ALLOWED_EXTENSIONS = [
  "pdf", "doc", "docx", "xls", "xlsx", "ppt", "pptx",
  "jpg", "jpeg", "png", "webp", "gif",
  "txt", "csv", "zip", "rar", "7z",
  "dwg", "dxf", "msg", "eml",
];

/**
 * GET /api/projects/:id/files
 * 获取项目文件列表
 *
 * Query:
 *   take (default 100, max 500)
 *   skip (default 0)
 */
export async function GET(
  request: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const { id } = await ctx.params;
  const access = await requireProjectReadAccess(request, id);
  if (access instanceof NextResponse) return access;

  const url = new URL(request.url);
  const take = Math.min(
    Math.max(parseInt(url.searchParams.get("take") ?? "100", 10) || 100, 1),
    500
  );
  const skip = Math.max(parseInt(url.searchParams.get("skip") ?? "0", 10) || 0, 0);

  const [documents, total] = await Promise.all([
    db.projectDocument.findMany({
      where: { projectId: id },
      orderBy: [{ sortOrder: "asc" }, { createdAt: "desc" }],
      take,
      skip,
    }),
    db.projectDocument.count({ where: { projectId: id } }),
  ]);

  return NextResponse.json({
    documents: documents.map((d) => ({
      ...d,
      url: asBrowserFileUrl(d.url),
      blobUrl: d.blobUrl ? asBrowserFileUrl(d.blobUrl) : d.blobUrl,
    })),
    total,
    take,
    skip,
  });
}

/**
 * POST /api/projects/:id/files
 * 上传文件到项目（multipart/form-data）
 * 需项目读权限（成员/owner/admin）；阻止跨组织上传与误触发分析入队。
 */
export async function POST(
  request: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const { id: projectId } = await ctx.params;
  const access = await requireProjectReadAccess(request, projectId);
  if (access instanceof NextResponse) return access;

  const user = access.user;
  const project = access.project;

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json({ error: "请求格式无效，需要 multipart/form-data" }, { status: 400 });
  }

  const files = formData.getAll("files");
  if (files.length === 0) {
    return NextResponse.json({ error: "未选择文件" }, { status: 400 });
  }

  // 可选：与 files 一一对应的相对路径（文件夹上传用）
  const relativePaths = formData
    .getAll("relativePaths")
    .map((v) => (typeof v === "string" ? v.trim() : ""));

  type TenderAnalysisResponse = {
    enqueued: boolean;
    runId?: string;
    status?: string;
    reason?: string;
    suggestion?: "mark_as_tender";
  };

  const results: Array<{
    id: string;
    title: string;
    url: string;
    blobUrl: string;
    fileType: string;
    fileSize: number;
    tenderAnalysis?: TenderAnalysisResponse;
  }> = [];

  const errors: Array<{ name: string; reason: string }> = [];
  let tenderAnalysis: TenderAnalysisResponse | undefined;

  let index = 0;
  for (const entry of files) {
    const pathHint = relativePaths[index] || "";
    index += 1;

    if (!(entry instanceof File)) {
      errors.push({ name: "unknown", reason: "非文件对象" });
      continue;
    }

    const file = entry;
    // 展示名：优先相对路径（去掉顶层文件夹名），便于区分同名文件
    let displayTitle = file.name;
    if (pathHint.includes("/")) {
      const parts = pathHint.split("/").filter(Boolean);
      displayTitle =
        parts.length > 1 ? parts.slice(1).join("/") : parts[0] || file.name;
    }

    const check = await validateUploadedFileAsync(file, {
      maxSize: MAX_FILE_SIZE,
      allowedExtensions: ALLOWED_EXTENSIONS,
      checkMagicBytes: true,
    });
    if (!check.ok) {
      errors.push({ name: displayTitle || file.name, reason: check.reason });
      continue;
    }

    const { ext, safeName, buffer, mime } = check;

    try {
      const timestamp = Date.now();
      const pathname = `projects/${projectId}/${timestamp}_${safeName}`;

      // 私有 Blob；DB 存代理 URL（浏览器经 /api/files 鉴权读取）
      const blob = await putPrivateBlob({ pathname, body: buffer, contentType: mime });

      const parsable = canParseFileType(ext);
      const doc = await db.projectDocument.create({
        data: {
          projectId,
          title: displayTitle.slice(0, 240) || file.name,
          url: blob.proxyUrl,
          blobUrl: blob.proxyUrl,
          fileType: ext,
          fileSize: file.size,
          source: USER_UPLOAD_SOURCE,
          uploadedById: user.id,
          parseStatus: parsable ? "pending" : "done",
        },
      });

      let fileTenderAnalysis: TenderAnalysisResponse | undefined;
      try {
        const { maybeEnqueueTenderAnalysisAfterUpload } = await import(
          "@/lib/tender-auto-analysis/enqueue"
        );
        fileTenderAnalysis = await maybeEnqueueTenderAnalysisAfterUpload({
          projectId,
          documentId: doc.id,
          buffer,
          fileType: ext,
          title: doc.title,
          userId: user.id,
          orgId: project.orgId ?? "",
        });
        // 优先保留已成功入队的结果；否则用最近一次结果
        if (!tenderAnalysis || fileTenderAnalysis.enqueued) {
          tenderAnalysis = fileTenderAnalysis;
        }
      } catch (enqueueErr) {
        console.error("[files] tender analysis enqueue failed", {
          projectId,
          documentId: doc.id,
          error:
            enqueueErr instanceof Error
              ? enqueueErr.message
              : String(enqueueErr),
        });
        fileTenderAnalysis = {
          enqueued: false,
          reason: "enqueue_error",
        };
        if (!tenderAnalysis) tenderAnalysis = fileTenderAnalysis;
      }

      results.push({
        id: doc.id,
        title: doc.title,
        url: doc.url,
        blobUrl: blob.proxyUrl,
        fileType: ext,
        fileSize: file.size,
        tenderAnalysis: fileTenderAnalysis,
      });
    } catch (err) {
      errors.push({
        name: file.name,
        reason: err instanceof Error ? err.message : "上传失败",
      });
    }
  }

  if (results.length > 0) {
    const { markGeneratedDocsStale } = await import(
      "@/lib/projects/generate/generate-docs"
    );
    await markGeneratedDocsStale(projectId).catch(() => {});

    // COLLAB-2：一次上传请求一条通知，发给 active 项目成员与负责人（design D8）；不向外抛错
    await notifyProjectFilesUploaded({
      project,
      documents: results,
      actor: user,
    });
  }

  return NextResponse.json(
    {
      uploaded: results,
      errors,
      total: results.length,
      ...(tenderAnalysis ? { tenderAnalysis } : {}),
    },
    { status: results.length > 0 ? 201 : 400 }
  );
}
