/**
 * 建议区间（TREE-4 算、TREE-5 显示；纯函数，不调模型）：只用「已核实、没被剔除、有单价、有币种」的记录，
 * 按（币种, 口径标签集合）分组，不少于 3 条的组给最小、最大、中位数与条数。不换汇、不跨口径合并。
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
};

export type PriceRange = {
  currency: "CAD" | "USD";
  /** 口径标签（排好序）；空 = 不明（不明的记录不会是已核实，这里只为完整） */
  basis: ScopeBasisTag[];
  count: number;
  min: string;
  max: string;
  median: string;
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
  const groups = new Map<string, { currency: "CAD" | "USD"; basis: ScopeBasisTag[]; items: Array<{ id: string; p: Dec }> }>();
  for (const r of records) {
    if (!r.verified || r.excluded || !r.currency) continue;
    const p = decFromString(r.unitPrice);
    if (!p) continue;
    const basis = [...new Set(r.basis)].sort();
    const key = `${r.currency}|${basis.join(",")}`;
    const g = groups.get(key) ?? { currency: r.currency, basis, items: [] };
    g.items.push({ id: r.recordId, p });
    groups.set(key, g);
  }
  const out: PriceRange[] = [];
  for (const g of groups.values()) {
    if (g.items.length < MIN_RECORDS_FOR_RANGE) continue;
    const sorted = g.items.slice().sort((a, b) => cmpDec(a.p, b.p));
    const n = sorted.length;
    const median = n % 2 === 1 ? decToFixed(sorted[(n - 1) / 2]!.p, 2) : meanOf2(sorted[n / 2 - 1]!.p, sorted[n / 2]!.p);
    out.push({
      currency: g.currency,
      basis: g.basis,
      count: n,
      min: decToFixed(sorted[0]!.p, 2),
      max: decToFixed(sorted[n - 1]!.p, 2),
      median,
      recordIds: sorted.map((x) => x.id),
    });
  }
  return out.sort((a, b) => b.count - a.count || a.currency.localeCompare(b.currency));
}
