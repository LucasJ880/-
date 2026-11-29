/**
 * 建议区间（TREE-4 算、TREE-5 显示；纯函数，不调模型）：只用「已核实、没被剔除、有单价、有币种」的记录，
 * 按（币种, 口径标签集合）分组；同一笔授标的几个来源（awardKey 相同）只算一个数据点；不少于 3 笔不同授标的组给最小、
 * 最大、中位数与笔数。不换汇、不跨口径合并。
 * 设计见 openspec/changes/research-cross-verify/design.md D12。
 */

import { decFromString, decToFixed, type Dec } from "./awards";
import type { ScopeBasisTag } from "./types";

export const MIN_RECORDS_FOR_RANGE = 3;

export type RangeInput = {
  recordId: string;
  verified: boolean;
  excluded: boolean;
  unitPrice: string | null;
  currency: "CAD" | "USD" | null;
  basis: ScopeBasisTag[];
  /** 同一笔授标的记录共用一个键（verify.ts awardKeysOf）；缺省 = 记录号（各算一笔） */
  awardKey?: string;
};

export type PriceRange = {
  currency: "CAD" | "USD";
  /** 口径标签（排好序）；空 = 不明（不明的记录不会是已核实，这里只为完整） */
  basis: ScopeBasisTag[];
  /** 不同授标的笔数（同一笔授标的几个来源算一笔） */
  count: number;
  min: string;
  max: string;
  median: string;
  /** 进了这个区间的记录（含同一笔授标的几个来源） */
  recordIds: string[];
};

function cmpDec(a: Dec, b: Dec): number {
  const ten = BigInt(10);
  const s = Math.max(a.scale, b.scale);
  const x = a.int * ten ** BigInt(s - a.scale);
  const y = b.int * ten ** BigInt(s - b.scale);
  return x < y ? -1 : x > y ? 1 : 0;
}

/** 两个十进制的平均，四舍五入到分 */
function meanOf2(a: Dec, b: Dec): string {
  const ten = BigInt(10);
  const s = Math.max(a.scale, b.scale);
  const sum = a.int * ten ** BigInt(s - a.scale) + b.int * ten ** BigInt(s - b.scale);
  // sum / 2，按 s 位小数；再到两位小数
  return decToFixed({ int: sum * BigInt(5), scale: s + 1 }, 2);
}

export function priceRangesOf(records: ReadonlyArray<RangeInput>): PriceRange[] {
  const groups = new Map<string, { currency: "CAD" | "USD"; basis: ScopeBasisTag[]; awards: Map<string, Dec>; conflicted: Set<string>; ids: Map<string, string[]> }>();
  const sortedIn = records.slice().sort((a, b) => a.recordId.localeCompare(b.recordId));
  for (const r of sortedIn) {
    if (!r.verified || r.excluded || !r.currency) continue;
    const p = decFromString(r.unitPrice);
    if (!p) continue;
    const basis = [...new Set(r.basis)].sort();
    const key = `${r.currency}|${basis.join(",")}`;
    const g = groups.get(key) ?? { currency: r.currency, basis, awards: new Map<string, Dec>(), conflicted: new Set<string>(), ids: new Map<string, string[]>() };
    const award = r.awardKey ?? r.recordId;
    const prev = g.awards.get(award);
    if (!prev) g.awards.set(award, p);
    // 兜底：同一笔授标的几个来源单价对不上（差到分）→ 这一笔整个不进区间（不挑其中一条的单价）
    else if (decToFixed(prev, 2) !== decToFixed(p, 2)) g.conflicted.add(award);
    g.ids.set(award, [...(g.ids.get(award) ?? []), r.recordId]);
    groups.set(key, g);
  }
  const out: PriceRange[] = [];
  for (const g of groups.values()) {
    for (const a of g.conflicted) {
      g.awards.delete(a);
      g.ids.delete(a);
    }
    if (g.awards.size < MIN_RECORDS_FOR_RANGE) continue;
    const sorted = [...g.awards.values()].map((p) => ({ p })).sort((a, b) => cmpDec(a.p, b.p));
    const n = sorted.length;
    const median = n % 2 === 1 ? decToFixed(sorted[(n - 1) / 2]!.p, 2) : meanOf2(sorted[n / 2 - 1]!.p, sorted[n / 2]!.p);
    out.push({
      currency: g.currency,
      basis: g.basis,
      count: n,
      min: decToFixed(sorted[0]!.p, 2),
      max: decToFixed(sorted[n - 1]!.p, 2),
      median,
      recordIds: [...g.ids.values()].flat(),
    });
  }
  return out.sort((a, b) => b.count - a.count || a.currency.localeCompare(b.currency));
}
