/**
 * BIDPAGE-2 — 共用组件「不传新页面属性」时的静态渲染（openspec change bid-page-sourcing-step，design D10）
 *
 * 询价抽屉、询价区、审批面板新旧页面共用；新页面给它们加了可选属性，旧页面不传。这里用固定输入渲染不传新属性的样子，
 * 输出的 sha256 在改组件之前（与 main 相同的源码）录下，写进 sourcing-step.test.tsx 比对。
 * 录法：在没改这三个组件的源码上运行 `npx tsx src/components/bid-page-v2/__tests__/sourcing-shared-render.tsx`，
 * 把打印出来的 sha256 抄进测试。输入全是虚构数据，不含任何真实项目。
 */
import { createHash } from "node:crypto";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { RfqWebEntryDrawer } from "@/components/inquiry/rfq-web-entry-drawer";
import { RfqApprovalPanel } from "@/components/inquiry/rfq-approval-panel";
import { ProjectInquirySection } from "@/components/inquiry/project-inquiry-section";

const noop = () => undefined;

function entryFixture(o: { replyBy: string | null; suppliers: "some" | "none"; enabled: boolean }) {
  return {
    available: true as const,
    state: o.enabled
      ? { enabled: true, reason: null, message: "可以问 2 家供应商要价，回复截止：请尽快。", action: null, warnings: [] }
      : { enabled: false, reason: "no_confirmed_requirements", message: "还没有确认的要求，先去确认要求。", action: { label: "去「需求」确认要求", href: "/projects/p_fixture?tab=requirements" }, warnings: [] },
    suppliers:
      o.suppliers === "some"
        ? [
            { id: "s_a", name: "合成供应商甲", contactEmail: "a@fixture.test", ready: true, blockedReason: null, isDefault: false },
            { id: "s_b", name: "合成供应商乙", contactEmail: null, ready: false, blockedReason: "no_email", isDefault: false },
          ]
        : [],
    defaults: { incoterm: null, incotermFromPrefs: false },
    preview: { fromName: "合成公司", fromEmail: "rfq@fixture.test", replyBy: o.replyBy, confirmedRequirementCount: 3, excludedCount: 0 },
    pendingSends: [],
    pendingChases: [],
    engineRounds: {},
    autoIngest: { message: "供应商回信会自动进表。", action: null },
    timeZone: "America/Toronto",
    followUp: null,
  };
}

const approval = { approvalId: "ap_fixture", orgId: "org_fixture", href: "/capabilities/approvals/ap_fixture", canApprove: true, canReject: true, payloadHash: "h", status: "pending" };
const email = (stale: "identity" | null) => ({
  supplierName: "合成供应商甲",
  to: "a@fixture.test",
  subject: "询价：合成货品",
  body: "您好，请报价。",
  ...(stale ? { attachment: { filename: "rfq.pdf", sizeBytes: 1000, pages: 1, previewHref: "/x", stale } } : {}),
});

/** 共用组件不传新页面属性时的静态渲染（名称 → HTML） */
export function renderSharedWithoutNewProps(): Record<string, string> {
  return {
    drawerNoReplyBy: renderToStaticMarkup(
      <RfqWebEntryDrawer open onClose={noop} projectId="p_fixture" entry={entryFixture({ replyBy: null, suppliers: "some", enabled: true }) as never} onChanged={noop} onDecision={noop} />,
    ),
    drawerReplyBy: renderToStaticMarkup(
      <RfqWebEntryDrawer open onClose={noop} projectId="p_fixture" entry={entryFixture({ replyBy: "2026-12-20T00:00:00.000Z", suppliers: "some", enabled: true }) as never} onChanged={noop} onDecision={noop} />,
    ),
    drawerEmpty: renderToStaticMarkup(
      <RfqWebEntryDrawer open onClose={noop} projectId="p_fixture" entry={entryFixture({ replyBy: null, suppliers: "none", enabled: true }) as never} onChanged={noop} onDecision={noop} />,
    ),
    approvalPanel: renderToStaticMarkup(<RfqApprovalPanel projectId="p_fixture" inquiryId="inq_fixture" roundNumber={1} approval={approval} emails={[email(null)] as never} onDone={noop} />),
    approvalPanelStale: renderToStaticMarkup(<RfqApprovalPanel projectId="p_fixture" inquiryId="inq_fixture" roundNumber={1} approval={approval} emails={[email("identity")] as never} onDone={noop} />),
    inquirySectionManage: renderToStaticMarkup(<ProjectInquirySection projectId="p_fixture" orgId="org_fixture" canManage />),
    inquirySectionRead: renderToStaticMarkup(<ProjectInquirySection projectId="p_fixture" orgId="org_fixture" canManage={false} />),
  };
}

export const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

if (process.argv[1] && process.argv[1].endsWith("sourcing-shared-render.tsx")) {
  for (const [k, v] of Object.entries(renderSharedWithoutNewProps())) console.log(`${k}: "${sha256(v)}", // ${v.length} 字`);
}
