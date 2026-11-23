/**
 * 本组织、本项目的调研 Job 的查询条件（发起服务、读取、重查树沿用的结果共用）。单独一个小文件、不引运行时的
 * 重模块，免得 deps.ts 引它时绕出循环引用。
 */

import type { Prisma } from "@prisma/client";
import { WORKFORCE_JOB_RUN_TYPE } from "@/lib/workforce-runtime/constants";

export function researchJobWhere(orgId: string, projectId: string): Prisma.AgentRunWhereInput {
  return {
    orgId,
    runType: WORKFORCE_JOB_RUN_TYPE,
    AND: [
      { metadata: { path: ["researchTree"], equals: true } },
      { metadata: { path: ["researchProjectId"], equals: projectId } },
      { metadata: { path: ["workDomain"], equals: "tender" } },
    ],
  };
}
