import { PricingControlCenter } from "@/components/quote-engine/pricing-control-center";
import { resolveProModeZh } from "@/lib/bid-page-v2/zh-copy/server";

export default async function QuoteEnginePage({ params }: { params: Promise<{ id: string; quoteId: string }> }) {
  const { id, quoteId } = await params;
  // BIDPAGE-8：新页面开关对项目所属组织开着（且是招投标项目）时写中文；开关没设时不读库，与改动前相同
  const zh = await resolveProModeZh(id);
  return zh ? <PricingControlCenter projectId={id} quoteId={quoteId} zh /> : <PricingControlCenter projectId={id} quoteId={quoteId} />;
}
