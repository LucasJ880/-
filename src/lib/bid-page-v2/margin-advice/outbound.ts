/**
 * BIDPAGE-5 AI 毛利建议 — 检索词的外发闸（只给服务端用；openspec change quote-margin-advice-market，design D3）
 *
 * 复用调研树的 `outboundBlockReason`（内部数字、成本 / 毛利一类的词、认不清的数字、超长）。调研树的守卫会带进服务端的
 * 网页读取模块（node:dns / node:https…），所以不能放进前端也引用的 contract.ts。
 */
import { internalNumberTokens, outboundBlockReason } from "@/lib/tender-research-tree/guards";
import { MARGIN_ADVICE_QUERY_MAX_CHARS, mentionsNames, searchQueryCore } from "./contract";

/** 调研树外发闸之外，再拦几种利润写法（markup / GP / GM / gross profit / profit / 利润 / 加价） */
const LOCAL_SENSITIVE = /\b(?:mark-?ups?|gp|gm|gross\s*profits?|profits?|net\s*margins?)\b|利润|加价|加成/i;

/**
 * 外发闸（design D3）：复用调研树的 `outboundBlockReason`（内部数字、成本 / 毛利一类的词、认不清的数字、超长），
 * 再拦几种利润写法，再比对项目名、报价名、采购方名称。命中任一项就整条不发，不做局部删改。
 * 查的是关键词部分：代码拼上的固定英文词与年份是常量，不拿来比内部数字（年份撞上某个金额时不误拦，交叉验证建议 2）；
 * 整条检索词仍不许超长。
 */
export function guardSearchQueries(
  queries: readonly string[],
  opts: { internalNumbers: ReadonlyArray<number | null | undefined>; names: ReadonlyArray<string | null | undefined>; year: number },
): { send: string[]; blocked: string[] } {
  const tokens = internalNumberTokens(opts.internalNumbers);
  const send: string[] = [];
  const blocked: string[] = [];
  for (const q of queries) {
    const core = searchQueryCore(q, opts.year);
    const reason = q.length > MARGIN_ADVICE_QUERY_MAX_CHARS || outboundBlockReason(core, { internalNumbers: tokens, maxChars: MARGIN_ADVICE_QUERY_MAX_CHARS });
    (reason || LOCAL_SENSITIVE.test(core) || mentionsNames(core, opts.names) ? blocked : send).push(q);
  }
  return { send, blocked };
}

