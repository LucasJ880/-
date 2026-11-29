import { IntelHubShell } from "@/components/bid-workflow/intel-hub-shell";
import { OrgImportLeadAliases } from "@/components/tender-intel/org-import-lead-aliases";
import { ORG_ALIAS_TEXT } from "@/lib/tender-import-leads/aggregate-pure";

/**
 * CHAIN-3e：组织级的「是不是同一家」全部裁决（只限组织管理员；入口在项目进口线索面板，情报中心导航不加标签）。
 * 只读审计行，不依赖任何项目的进口记录。
 */
export default function ImportLeadAliasesPage() {
  return (
    <IntelHubShell title={ORG_ALIAS_TEXT.title}>
      <OrgImportLeadAliases />
    </IntelHubShell>
  );
}
