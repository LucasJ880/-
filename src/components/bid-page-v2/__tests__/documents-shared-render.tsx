/**
 * BIDPAGE-7 — 改版前「一键生成文档」菜单的静态渲染（openspec change bid-page-documents-step，design D7）
 *
 * 本 change 不改改版前的菜单；这里用固定输入渲染它，输出的 sha256 在 main 上（本 change 动手之前的源码）录下，
 * 写进 documents-step.test.tsx 比对，作为「开关关着时改版前的页面不变」的一项证据。
 * 录法：在与 main 相同的菜单源码上运行 `npx tsx src/components/bid-page-v2/__tests__/documents-shared-render.tsx`，
 * 把打印出来的 sha256 抄进测试。以后有意改菜单（如 RFQ-PDF-2）而首屏渲染变了，按同样的录法重录。
 * 首屏渲染还没取数（文件列表、起草提醒都是挂载后才读），所以只看得到标题、按钮与空状态那句。
 */
import { createHash } from "node:crypto";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ProjectGenerateMenu } from "@/components/project-generate/project-generate-menu";

export function renderLegacyGenerateMenu(): Record<string, string> {
  return {
    menuCanManage: renderToStaticMarkup(<ProjectGenerateMenu projectId="p_fixture" canManage />),
    menuNoManage: renderToStaticMarkup(<ProjectGenerateMenu projectId="p_fixture" canManage={false} />),
  };
}

export const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

if (process.argv[1] && process.argv[1].endsWith("documents-shared-render.tsx")) {
  for (const [k, v] of Object.entries(renderLegacyGenerateMenu())) console.log(`${k}: "${sha256(v)}", // ${v.length} 字`);
}
