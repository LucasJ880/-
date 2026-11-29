import { IntelHubShell } from "@/components/bid-workflow/intel-hub-shell";
import { OrgImportLeadAliases } from "@/components/tender-intel/org-import-lead-aliases";
import { ORG_ALIAS_TEXT } from "@/lib/tender-import-leads/aggregate-pure";

/**
 * CHAIN-3e：组织级的「是不是同一家」全部裁决（只限组织管理员；入口在项目进口线索面板，情报中心导航不加标签）。
 * 组织先认地址里的 `?orgId=`（面板链接带上项目所属组织），没有才用当前组织；接口照样按地址里的组织核对成员身份。
 * 只读审计行，不依赖任何项目的进口记录。
 */
export default async function ImportLeadAliasesPage({ searchParams }: { searchParams: Promise<{ orgId?: string | string[] }> }) {
  const { orgId } = await searchParams;
  // 地址里重复写了 orgId（?orgId=a&orgId=b）时取第一个
  const first = Array.isArray(orgId) ? orgId[0] : orgId;
  return (
    <IntelHubShell title={ORG_ALIAS_TEXT.shellTitle}>
      <OrgImportLeadAliases orgIdFromQuery={typeof first === "string" ? first.trim() || null : null} />
    </IntelHubShell>
  );
}
