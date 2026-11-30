/**
 * BIDPAGE-2 — 询价说明里「「需求」」→「「招标要求」」的出口替换（只给服务端；openspec change bid-page-sourcing-step，design D8）
 *
 * 新页面开关对本组织开着时替换，关着时原样返回（逐字不变，附录 C 决定 A）。开关只在服务端读得到，所以放在这里；
 * 纯替换在 copy.ts（前端审批面板也用）。
 */
import { isBidPageV2EnabledForOrg } from "../flags";
import { requirementsTabCopyV2 } from "./copy";

export function copyForOrg(orgId: string | null | undefined, text: string): string {
  return isBidPageV2EnabledForOrg(orgId) ? requirementsTabCopyV2(text) : text;
}

/** 说明 + 出路（`{ message, action: { label, href } | null }`）一起过一遍；开关关着时返回同一个对象 */
export function userMessageForOrg<T extends { message: string; action: { label: string; href: string } | null }>(orgId: string | null | undefined, m: T): T {
  if (!isBidPageV2EnabledForOrg(orgId)) return m;
  return { ...m, message: requirementsTabCopyV2(m.message), action: m.action ? { ...m.action, label: requirementsTabCopyV2(m.action.label) } : null };
}
