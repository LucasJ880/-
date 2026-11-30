"use client";

/**
 * 审计日志详情里的「变更前 / 变更后」与被藏起来时的那句话（纯展示；FIX-26）。
 * 没有财务查看权的人：接口把成本 / 毛利 / 落地价类的值置空并给出被置空的键路径（redactedPaths）与一句话（costHiddenHint），
 * 这里在被藏的键旁标「（已隐藏）」，键下面还有被藏的值时标「（部分已隐藏）」。
 */
import { AUDIT_COST_HIDDEN_HINT_ZH } from "@/lib/audit/redact-finance";

export const AUDIT_HIDDEN_MARK_ZH = "（已隐藏）";
export const AUDIT_PARTLY_HIDDEN_MARK_ZH = "（部分已隐藏）";

/** 顶层键 key 的隐藏状态：整值被藏 / 下面有值被藏 / 没有。整条数据是数组时 key 是下标，路径写成 afterData[0]… */
export function auditKeyHiddenState(
  rootPath: "beforeData" | "afterData",
  key: string,
  redactedPaths: readonly string[],
  isArray = false,
): "hidden" | "partly" | null {
  const self = isArray ? `${rootPath}[${key}]` : `${rootPath}.${key}`;
  if (redactedPaths.includes(self)) return "hidden";
  return redactedPaths.some((p) => p.startsWith(`${self}.`) || p.startsWith(`${self}[`)) ? "partly" : null;
}

export function AuditCostHiddenNote({ costHidden, hint }: { costHidden: boolean; hint?: string | null }) {
  if (!costHidden) return null;
  return (
    <p className="rounded-lg border border-border bg-background px-3 py-2 text-xs text-muted">
      {hint || AUDIT_COST_HIDDEN_HINT_ZH}
    </p>
  );
}

export function AuditLogDataList({
  title,
  data,
  rootPath,
  redactedPaths,
  tone,
}: {
  title: string;
  data: Record<string, unknown> | unknown[];
  rootPath: "beforeData" | "afterData";
  redactedPaths: readonly string[];
  tone: "before" | "after";
}) {
  const isArray = Array.isArray(data);
  return (
    <div>
      <h4 className="mb-2 text-sm font-semibold text-muted">{title}</h4>
      <div className="rounded-lg border border-border bg-background p-3">
        {Object.entries(data).map(([k, v]) => {
          const hidden = auditKeyHiddenState(rootPath, k, redactedPaths, isArray);
          return (
            <div key={k} className="flex items-start justify-between gap-3 border-b border-border/40 py-1.5 text-xs last:border-0">
              <span className="text-muted">
                {k}
                {hidden === "hidden" ? AUDIT_HIDDEN_MARK_ZH : hidden === "partly" ? AUDIT_PARTLY_HIDDEN_MARK_ZH : ""}
              </span>
              <span className={`break-all text-right font-mono ${tone === "before" ? "text-[#a63d3d]/80" : "text-[#2e7a56]/80"}`}>{JSON.stringify(v)}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
