/**
 * BIDPAGE-2 — 「「需求」」写成「「招标要求」」的纯替换（前端也引用；openspec change bid-page-sourcing-step，design D8）
 *
 * 只换带书名号的这四个字符（页签名），其余一字不动。读开关的那一层在 copy-server.ts（只给服务端）。
 */
export const REQUIREMENTS_TAB_OLD = "「需求」";
export const REQUIREMENTS_TAB_NEW = "「招标要求」";

export function requirementsTabCopyV2(text: string): string {
  return text.split(REQUIREMENTS_TAB_OLD).join(REQUIREMENTS_TAB_NEW);
}

/** 可空的版本：null / undefined 原样返回 */
export function requirementsTabCopyV2Maybe<T extends string | null | undefined>(text: T): T {
  return (typeof text === "string" ? requirementsTabCopyV2(text) : text) as T;
}
