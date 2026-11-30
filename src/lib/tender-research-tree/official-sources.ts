/**
 * 核对员（TREE-4）的来源判断（纯函数）：官方来源名单与「不同域名」用的可注册域名近似。
 *
 * 官方名单写死，组织设置不能加（读页层的 allow 名单组织可以加，不能当官方名单用）。只有联邦、省与地区政府的主域名与
 * 美国联邦政府域名；市政网站无法穷举，不在名单里——要两个不同域名印证。设计见 design.md D4。
 */

/** 官方来源：主机等于其中之一，或是其中之一的子域 */
export const OFFICIAL_HOST_SUFFIXES: readonly string[] = Object.freeze([
  // 加拿大联邦
  "canada.ca",
  "gc.ca",
  // 省与地区
  "ontario.ca",
  "gov.on.ca",
  "gov.bc.ca",
  "alberta.ca",
  "saskatchewan.ca",
  "gov.sk.ca",
  "gov.mb.ca",
  "quebec.ca",
  "gouv.qc.ca",
  "gnb.ca",
  "novascotia.ca",
  "gov.ns.ca",
  "gov.nl.ca",
  "princeedwardisland.ca",
  "gov.pe.ca",
  "yukon.ca",
  "gov.yk.ca",
  "gov.nt.ca",
  "gov.nu.ca",
]);

/** 美国政府的顶级域：.gov（联邦、州与地方）、.mil */
const OFFICIAL_TLDS: readonly string[] = Object.freeze(["gov", "mil"]);

/** 主机名（小写、去掉末尾的点与开头的 www.）；网址读不出 → "" */
export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase().replace(/\.+$/, "").replace(/^www\./, "");
  } catch {
    return "";
  }
}

/** 网址是不是官方来源（只看固定名单，不看组织设置） */
export function isOfficialUrl(url: string): boolean {
  const host = hostOf(url);
  if (!host) return false;
  const tld = host.split(".").pop() ?? "";
  if (OFFICIAL_TLDS.includes(tld)) return true;
  return OFFICIAL_HOST_SUFFIXES.some((s) => host === s || host.endsWith(`.${s}`));
}

/** 二级政府段（与两个字母的国家顶级域一起出现时，可注册域名要多取一段） */
const SECOND_LEVEL_LABELS: ReadonlySet<string> = new Set(["gc", "gov", "gouv", "qc", "on", "bc", "ab", "mb", "sk", "ns", "nb", "nl", "pe", "yk", "nt", "nu", "co", "com", "org", "net", "ac", "edu"]);

/**
 * 可注册域名的近似（用来判「两个不同域名」）：取最后两段；倒数第二段是二级政府段或 co / com / org 这类、顶级是两个字母时
 * 取最后三段（tpsgc-pwgsc.gc.ca → tpsgc-pwgsc.gc.ca；buyandsell.gc.ca 与 canadabuys.canada.ca 不同；
 * a.city.example.ca 与 b.city.example.ca 同为 example.ca）。宁可把不同单位当成同一来源（少认），不把同一单位当成两个来源。
 */
export function registrableDomainOf(url: string): string {
  const host = hostOf(url);
  if (!host) return "";
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host) || host.includes(":")) return host;
  const labels = host.split(".").filter(Boolean);
  if (labels.length <= 2) return labels.join(".");
  const tld = labels[labels.length - 1]!;
  const second = labels[labels.length - 2]!;
  if (tld.length === 2 && SECOND_LEVEL_LABELS.has(second)) return labels.slice(-3).join(".");
  return labels.slice(-2).join(".");
}
