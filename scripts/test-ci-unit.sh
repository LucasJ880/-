#!/bin/bash
# CI 单元测试子集：不依赖生产库、不执行 migrate、不写业务数据。
# 全量 scripts/test-all.sh 仍可本地运行；CI 保持可观测与时限可控。
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

# 与 .github/workflows/ci.yml 对齐：runtime-isolation 在非 test 环境默认禁 cron，
# 本地不设 NODE_ENV 会让鉴权契约测试被 503 淹没（CI 绿、本地红）。
export NODE_ENV=test

echo "═══════════════════════════════════════════════════"
echo "  青砚 CI unit subset"
echo "═══════════════════════════════════════════════════"

npx tsx scripts/check-release-safety.test.ts
npx tsx scripts/check-preview-db-isolation.test.ts
npx tsx src/lib/testing/__tests__/assert-safe-test-database.test.ts
npx tsx src/lib/db-safety/__tests__/production-operation-guard.test.ts
npx tsx src/lib/db-safety/__tests__/b0-production-guard.test.ts
npx tsx src/lib/tender-auto-analysis/__tests__/enqueue-helpers.test.ts
npx tsx src/lib/tender-auto-analysis/__tests__/enqueue-outcome.test.ts
npx tsx src/lib/tender-auto-analysis/__tests__/package-ready.test.ts
npx tsx src/lib/tender-auto-analysis/__tests__/auto-flags.test.ts
npx tsx src/lib/tender-auto-analysis/__tests__/v2-map.test.ts
npx tsx src/lib/tender-auto-analysis/__tests__/executive-brief.test.ts
npx tsx src/lib/tender-auto-analysis/__tests__/chat-context.test.ts
npx tsx src/lib/trade/__tests__/chat-attachments.test.ts
npx tsx src/lib/tender-auto-analysis/__tests__/v2-persist-fence.test.ts
npx tsx src/lib/tender-auto-analysis/__tests__/v2-resumable.test.ts
npx tsx src/lib/tender-auto-analysis/__tests__/v2-slice-deadline.test.ts
npx tsx src/lib/tender-auto-analysis/__tests__/document-units.test.ts
npx tsx src/lib/tender-auto-analysis/__tests__/alerts.test.ts
npx tsx src/lib/release/__tests__/drift.test.ts
npx tsx src/lib/release/__tests__/ci-openspec-gate.test.ts
npx tsx src/lib/tender-understanding/__tests__/extract-prompt-locator.test.ts
npx tsx src/lib/tender-auto-analysis/__tests__/worker-budget-guards.test.ts
npx tsx src/lib/tender-auto-analysis/__tests__/package-coverage.test.ts
npx tsx src/lib/files/__tests__/extracted-text.test.ts
npx tsx src/lib/files/__tests__/extracted-text-other-paths.test.ts
# FIX-19（openspec change tender-package-exclude-generated）：招标文件包只认上传（含旧数据兜底）——纯函数与写入 / 读取接线
npx tsx src/lib/files/__tests__/document-source.test.ts
npx tsx src/lib/tender-auto-analysis/__tests__/page-parse.test.ts
npx tsx src/lib/workforce-runtime/__tests__/step-failure-visibility.test.ts
NODE_ENV=test npx tsx src/lib/workforce-runtime/__tests__/invocation-deadline.test.ts
# FIX-15：真实模型请求链路（本机假模型服务，只连 127.0.0.1，约 15 秒）
NODE_ENV=test npx tsx src/lib/workforce-runtime/__tests__/invocation-deadline-real-sdk.test.ts
npx tsx src/lib/tender-auto-analysis/__tests__/tender-identity.test.ts
npx tsx src/lib/tender-analyst/__tests__/analyst-synthesis.test.ts
npx tsx src/lib/projects/generate/__tests__/tender-doc-html.test.ts
npx tsx src/lib/tender-intel/__tests__/canadabuys.test.ts
npx tsx src/lib/tender-intel/__tests__/canadabuys-auto.test.ts
npx tsx src/lib/tender-intel/__tests__/websearch.test.ts
npx tsx src/lib/tender-intel/__tests__/awards.test.ts
npx tsx src/lib/tender-intel/__tests__/award-semantics.test.ts
npx tsx src/lib/tender/__tests__/workbench-state.test.ts
npx tsx src/lib/tender/__tests__/stage-status-catch-up.test.ts
NODE_ENV=test npx tsx src/lib/tender/__tests__/stage-status-catch-up-db.isolated.test.ts
npx tsx src/lib/workforce-runtime/read-model/__tests__/projection-golden.test.ts
npx tsx src/lib/workforce-runtime/read-model/__tests__/service-read-only.test.ts
npx tsx src/lib/workforce-runtime/read-model/__tests__/api-access.test.ts
npx tsx src/lib/workforce-runtime/read-model/__tests__/list-service.test.ts
npx tsx src/lib/workforce-runtime/read-model/__tests__/stop-reason.test.ts
npx tsx 'src/app/(main)/workforce/__tests__/operator-ux.test.ts'
npx tsx src/lib/tender-workforce/__tests__/t1b-pure.test.ts
# FIX-18（openspec change tender-analysis-single-entry）：招标分析只留一个入口——卡片与面板显示纯函数、在跑判定、卡片颜色与发起接线（无 DB）
npx tsx src/lib/tender-workforce/__tests__/single-entry.test.ts
# FIX-20b（openspec change tender-job-continue-from-failed）：招标一键分析从失败的这一步继续——可继续判定纯函数与源码断言（无 DB）
npx tsx src/lib/tender-workforce/__tests__/continue-eligibility.test.ts
npx tsx src/lib/workforce-runtime/__tests__/t5-plan-seam.test.ts
npx tsx src/lib/workforce-runtime/__tests__/t5-execution-policy.test.ts
npx tsx src/lib/tender-workforce/__tests__/t5-seg2-v2-spine.test.ts
npx tsx src/lib/workforce-runtime/__tests__/t5-seg25-work-domain.test.ts
npx tsx src/lib/workforce-runtime/__tests__/readable-domains.test.ts
npx tsx src/lib/tender-workforce/__tests__/t5-seg3-v2-convergence.test.ts
npx tsx src/lib/tender-workforce/__tests__/t5-p11-resumability.test.ts
npx tsx src/lib/workforce-runtime/__tests__/obs-p1-latency-self-trigger.test.ts
npx tsx src/lib/assistant/__tests__/durable-followup-pure.test.ts
npx tsx src/components/assistant/__tests__/followup-outcome-render.test.tsx
npx tsx src/lib/tender-intel/__tests__/obs-p5-intel-loop.test.ts
npx tsx src/lib/tender-intel/__tests__/intel-slots-p1p2.test.ts
# P2-0：结果表单中标方 + 竞争对手域排除我方（DB e2e 无隔离库自动跳过）
npx tsx src/lib/tender-intel/__tests__/outcome-winner-db.isolated.test.ts
# P2-0b：竞争对手 / 采购机构画像（纯函数 + 路由 DB e2e，无隔离库自动跳过）
npx tsx src/lib/tender-intel/__tests__/org-profiles.test.ts
npx tsx src/lib/tender-intel/__tests__/org-profiles-db.isolated.test.ts
# P2-0c：授标去重（不同招标编号不判疑似重复；DB 测试无隔离库自动跳过）
npx tsx src/lib/tender-intel/__tests__/award-dedupe-db.isolated.test.ts
# P2-0d：授标记录人工处理（DB e2e 无隔离库自动跳过）
npx tsx src/lib/tender-intel/__tests__/award-review-db.isolated.test.ts
npx tsx src/lib/tender-intel/__tests__/award-manual-entry.test.ts
NODE_ENV=test npx tsx src/lib/tender-intel/__tests__/award-manual-entry-db.isolated.test.ts
npx tsx src/lib/tender-intel/__tests__/intel-auto-flow.test.ts
npx tsx src/lib/pdf/__tests__/cjk-pdf.test.ts
npx tsx src/components/project-detail/__tests__/workbench-command-deck.test.ts
npx tsx src/lib/tender-auto-analysis/__tests__/obs-p2p3-single-pipeline.test.ts
npx tsx src/lib/tender-intel/__tests__/bid-strategy-memo.test.ts
npx tsx src/lib/tender-intel/__tests__/memo-pricing.test.ts
npx tsx src/lib/tender-intel/__tests__/intel-ops.test.ts
npx tsx src/lib/tender-understanding/__tests__/taxonomy-p2.test.ts
npx tsx src/lib/tender-auto-analysis/__tests__/bid-fit-usability.test.ts
npx tsx src/lib/tender-pricing/__tests__/pricing-helper.test.ts
NODE_ENV=test npx tsx src/lib/tender-pricing/__tests__/pricing-helper-save-db.isolated.test.ts
NODE_ENV=test npx tsx src/lib/tender-pricing/__tests__/pricing-helper-lock-db.isolated.test.ts
npx tsx src/lib/tender-room/__tests__/summary-json.test.ts
NODE_ENV=test npx tsx src/lib/tender-room/__tests__/room-summary-merge-db.isolated.test.ts
npx tsx src/lib/tender-room/__tests__/summary-write-guard.test.ts
NODE_ENV=test npx tsx src/lib/tender-room/__tests__/room-summary-writers-db.isolated.test.ts
npx tsx src/lib/projects/__tests__/files-route-guard.test.ts
npx tsx src/lib/projects/__tests__/project-routes-guard.test.ts
npx tsx src/lib/projects/generate/__tests__/rfi-export.test.ts
npx tsx src/lib/tender-bid-draft/__tests__/bid-draft.test.ts
npx tsx src/lib/tender-decision-gates/__tests__/decision-gates.test.tsx
NODE_ENV=test npx tsx src/lib/tender-decision-gates/__tests__/decision-gates-db.isolated.test.ts
npx tsx src/lib/tender-compliance-memory/__tests__/compliance-memory.test.ts
npx tsx src/lib/tender-profile/__tests__/tender-profile.test.ts
npx tsx src/lib/quote-engine/__tests__/quote-calc.test.ts
npx tsx src/lib/quote-engine/__tests__/quote-engine-contract.test.ts
npx tsx src/lib/quote-engine/__tests__/quote-import.test.ts
npx tsx src/lib/quote-engine/__tests__/quote-ops-customer.test.ts
npx tsx src/lib/quote-engine/__tests__/quote-ops-contract.test.ts
npx tsx src/lib/project-finance/__tests__/performance.test.ts
npx tsx src/lib/tender-auto-analysis/__tests__/obs-p4-page-limit.test.ts
npx tsx --test src/lib/corporate-memory/__tests__/t3-schema-contract.test.ts
npx tsx --test src/lib/corporate-memory/__tests__/t3-pure.test.ts
npx tsx --test src/lib/project-finance/__tests__/p15-pure.test.ts
npx tsx --test src/lib/project-finance/__tests__/p15-authz-contract.test.ts
npx tsx --test src/lib/project-finance/__tests__/p16-pure.test.ts
npx tsx --test src/lib/project-finance/__tests__/p16-authz-contract.test.ts
npx tsx src/lib/tender-auto-analysis/__tests__/package-fingerprint.test.ts
npx tsx src/lib/tender-auto-analysis/__tests__/extract-core.test.ts
npx tsx src/lib/tender-auto-analysis/__tests__/requirement-batch-confirm.test.ts
NODE_ENV=test npx tsx src/lib/tender-auto-analysis/__tests__/requirement-batch-confirm-db.isolated.test.ts
# FIX-22（openspec change tender-requirements-tab-converge）：「招标要求」页签收口；纯函数与接线，隔离库那份在 CI 里跳过
npx tsx src/lib/tender-auto-analysis/__tests__/requirements-tab-converge.test.ts
NODE_ENV=test npx tsx src/lib/tender-auto-analysis/__tests__/requirements-tab-converge-db.isolated.test.ts
npx tsx src/lib/tender-eval/__tests__/eval-harness.test.ts
npx tsx src/lib/tender-understanding/__tests__/addendum-disposition.test.ts
npx tsx src/lib/tender-understanding/__tests__/input-completeness.test.ts
npx tsx src/lib/tender-understanding/__tests__/org-context.test.ts
npx tsx src/lib/tender-understanding/__tests__/v2-generic.test.ts
npx tsx src/lib/tender-understanding/__tests__/v2-hallucination.test.ts
npx tsx src/lib/tender-understanding/__tests__/v2-evidence.test.ts
npx tsx src/lib/common/__tests__/with-auth-schema-drift.test.ts
npx tsx src/lib/env/__tests__/runtime-isolation.test.ts
npx tsx src/lib/env/__tests__/runtime-isolation-entrypoints.test.ts
npx tsx src/lib/env/__tests__/wave15-seed-target-guard.test.ts
npx tsx scripts/public-route-auth-contracts.test.ts
npx tsx src/lib/automation/__tests__/local-time.test.ts
npx tsx src/lib/automation/__tests__/org-timezone.test.ts
npx tsx src/lib/trade/__tests__/daily-cron-org-scope.isolated.test.ts
npx tsx scripts/check-swc-nullish-logical.test.ts
npx tsx src/lib/navigation/__tests__/nav-active-matcher.test.ts
npx tsx src/lib/navigation/__tests__/navigation-ia.test.ts
npx tsx src/lib/tenancy/__tests__/tenant-context.test.ts
npx tsx src/lib/agent-tasks/__tests__/dto.test.ts
npx tsx src/app/api/agent/tasks/__tests__/authz-contract.test.ts
npx tsx src/lib/agent-tasks/__tests__/recent-route-args.test.ts
npx tsx src/lib/trade/__tests__/outreach-sequence.test.ts
npx tsx src/lib/trade/__tests__/product-sample.test.ts
npx tsx src/lib/trade/__tests__/website-inquiry.test.ts
npx tsx src/lib/trade/__tests__/website-inquiry-async.test.ts
npx tsx src/lib/trade/__tests__/booth-cards.test.ts
npx tsx src/lib/trade/__tests__/booth-summary.test.ts
npx tsx src/lib/trade/__tests__/style-references.test.ts
npx tsx src/lib/trade/__tests__/email-sender.test.ts
npx tsx src/lib/trade/__tests__/booth-cards-db.isolated.test.ts
npx tsx src/lib/trade/__tests__/website-inquiry-async-db.isolated.test.ts
npx tsx src/lib/trade/__tests__/embed-intake.test.ts
npx tsx src/lib/trade/__tests__/embed-intake-db.isolated.test.ts
npx tsx src/lib/trade/__tests__/email-forward-parse.test.ts
npx tsx src/lib/trade/__tests__/email-inbound.test.ts
npx tsx src/lib/trade/__tests__/email-inbound-db.isolated.test.ts
# WhatsApp / 微信来信进 Revenue Spine + 电话 E.164 去重（PRD F2.2–F2.4；DB e2e 无隔离库自动跳过）
npx tsx src/lib/revenue-spine/__tests__/phone-match.test.ts
npx tsx src/lib/trade/__tests__/whatsapp-inbound.test.ts
npx tsx src/lib/trade/__tests__/channels-to-spine-db.isolated.test.ts
# WhatsApp phoneNumberId / 公众号原始 ID 跨组织唯一（保存时检查 + 上线前检查脚本；DB 测试无隔离库自动跳过）
npx tsx src/lib/trade/__tests__/inbound-org.test.ts
npx tsx src/lib/trade/__tests__/channel-inbound-id-db.isolated.test.ts
npx tsx src/lib/trade/__tests__/inbox-service.test.ts
npx tsx src/lib/trade/__tests__/inquiry-rules.test.ts
npx tsx src/lib/trade/__tests__/inquiry-sla.test.ts
npx tsx src/lib/trade/__tests__/inquiry-design-rules.test.ts
npx tsx src/lib/navigation/__tests__/trade-layout.test.ts
npx tsx src/lib/navigation/__tests__/navigation-workspace.test.ts
npx tsx src/lib/navigation/__tests__/position-nav.test.ts
npx tsx src/lib/navigation/__tests__/route-gate.test.ts
npx tsx src/lib/navigation/__tests__/entry-visibility.test.ts
# NAV-1a（openspec change nav-1a-single-name）：入口名称单一来源——纯函数 + 源码断言，无 DB
npx tsx src/lib/navigation/__tests__/entry-naming.test.ts
npx tsx src/lib/approval/__tests__/audience.test.ts
npx tsx src/lib/preview/__tests__/preview.test.ts
npx tsx src/lib/search/__tests__/search-where.test.ts
npx tsx src/lib/autopilot/__tests__/access.test.ts
npx tsx src/lib/autopilot/__tests__/sanitize.test.ts
npx tsx src/lib/autopilot/__tests__/repository-org.test.ts
npx tsx src/lib/autopilot/__tests__/taxonomy.test.ts
npx tsx src/lib/autopilot/__tests__/instrumentation.test.ts
npx tsx src/lib/autopilot/__tests__/service-access.test.ts
npx tsx src/lib/autopilot/__tests__/security-layers.test.ts
npx tsx src/lib/autopilot/__tests__/durability-matrix.test.ts
npx tsx src/lib/autopilot/__tests__/durability-benchmark.test.ts
npx tsx src/lib/autopilot/__tests__/coverage.test.ts
npx tsx src/lib/autopilot/__tests__/human-signals.test.ts
npx tsx src/lib/autopilot/__tests__/observe-dashboard.test.ts
npx tsx src/lib/autopilot/__tests__/evaluate.test.ts
npx tsx src/lib/autopilot/__tests__/evaluate-dashboard.test.ts
npx tsx src/lib/autopilot/__tests__/evaluate-judge.test.ts
npx tsx src/lib/autopilot/__tests__/a2p2-contract.test.ts
npx tsx src/lib/autopilot/__tests__/a2p2-routing.test.ts
npx tsx src/lib/autopilot/__tests__/a2p2-evidence-privacy.test.ts
npx tsx src/lib/autopilot/__tests__/a2p2-evidence-builder.test.ts
npx tsx src/lib/autopilot/__tests__/a2p2-evidence-sufficiency.test.ts
npx tsx src/lib/autopilot/__tests__/a2p2-evidence-tender-adapter.test.ts
npx tsx src/lib/autopilot/__tests__/a2p2-semantic-judge-input.test.ts
npx tsx src/lib/autopilot/__tests__/a2p2-semantic-judge-parser.test.ts
npx tsx src/lib/autopilot/__tests__/a2p2-semantic-judge-gate.test.ts
npx tsx src/lib/autopilot/__tests__/a2p2-semantic-judge.test.ts
npx tsx src/lib/autopilot/__tests__/a2p2-recovery-select.test.ts
npx tsx src/lib/autopilot/__tests__/a2p2-recovery-loop.test.ts
npx tsx src/lib/autopilot/__tests__/a2p2-exception-envelope.test.ts
npx tsx src/lib/autopilot/__tests__/a2p2-a2-closure-matrix.test.ts
npx tsx src/lib/agent-core/__tests__/run-hooks.test.ts
npx tsx src/lib/agent-runtime/__tests__/sequence-retry.test.ts
npx tsx src/lib/marketing/__tests__/sales-digital-employee-access.test.ts
npx tsx src/lib/marketing/__tests__/route-access.test.ts
npx tsx src/lib/marketing/__tests__/marketing-middleware-access.test.ts
npx tsx src/lib/marketing/__tests__/activepieces.test.ts
npx tsx src/lib/marketing/__tests__/growth-center.test.ts
npx tsx src/lib/marketing/__tests__/marketing-economics.test.ts
npx tsx --test src/lib/marketing/__tests__/crm-source-attribution.test.ts
npx tsx src/lib/sales/__tests__/archived-customer-visibility.test.ts
npx tsx src/lib/sales/__tests__/action-notify.test.ts
npx tsx src/lib/notifications/__tests__/delivery-gate.test.ts
npx tsx src/lib/notifications/__tests__/mark-all-read.test.ts
npx tsx src/lib/blinds/__tests__/quote-fees.test.ts
npx tsx src/lib/blinds/__tests__/cost-rates.test.ts
npx tsx src/lib/blinds/__tests__/pricelist-2026-10-addons.test.ts
npx tsx src/lib/blinds/__tests__/order-form-pricing-parity.test.ts
npx tsx src/lib/sales/quote-import/__tests__/validate.test.ts
npx tsx src/lib/sales/quote-import/__tests__/map.test.ts
npx tsx src/lib/sales/quote-import/__tests__/compare.test.ts
npx tsx src/lib/sales/quote-import/__tests__/audit.test.ts
npx tsx src/lib/sunny-process/__tests__/blinds-oracle.test.ts
npx tsx src/lib/sunny-process/__tests__/domestic-oracle.test.ts
npx tsx src/lib/sunny-process/__tests__/drapes-oracle.test.ts
npx tsx src/lib/sunny-process/__tests__/real-orders.test.ts
npx tsx src/lib/sunny-process/__tests__/zebra-ratios.test.ts
npx tsx src/lib/sunny-process/__tests__/line-moves.test.ts
npx tsx src/lib/sunny-process/__tests__/vinyl-oracle.test.ts
npx tsx src/lib/sunny-process/__tests__/quote-mapping.test.ts
npx tsx src/lib/sunny-process/__tests__/autogen.test.ts
npx tsx src/lib/sunny-process/__tests__/export-workbook.test.ts
npx tsx src/lib/visualizer/__tests__/render-job.test.ts
npx tsx src/lib/visualizer/__tests__/texture-fill.test.ts
npx tsx src/lib/bid-workflow/__tests__/bid-workflow-phase1.test.ts
npx tsx src/lib/bid-workflow/__tests__/schema-drift.test.ts
npx tsx src/lib/bid-workflow/__tests__/supplier-link-idempotency.test.ts
npx tsx src/lib/bid-workflow/__tests__/china-supplier-brief.test.ts
npx tsx src/lib/bid-workflow/__tests__/project-identity-deny.test.ts
npx tsx src/lib/tender/__tests__/detail-tabs.test.ts
npx tsx src/components/project-detail/__tests__/tender-detail-ia.test.ts
npx tsx src/components/project-detail/__tests__/project-context-panel.test.ts
npx tsx src/lib/mention-gateway/__tests__/m0-safety-gate.test.ts
npx tsx src/lib/mention-gateway/__tests__/m1-gateway.test.ts
npx tsx src/lib/mention-gateway/__tests__/m1-tool-policy.test.ts
npx tsx src/lib/mention-gateway/__tests__/m1-static-policy.test.ts
npx tsx src/lib/mention-gateway/__tests__/m1-final-review.test.ts
npx tsx src/lib/tenancy/__tests__/b1-tenant-authz.test.ts
npx tsx src/lib/agent-core/__tests__/b1-tenant-context-static.test.ts
npx tsx src/lib/pending-actions/__tests__/b2-approval-cas-static.test.ts
npx tsx src/lib/pending-actions/__tests__/b2-approval-cas.isolated.test.ts
npx tsx src/lib/pending-actions/__tests__/draft-idempotency.test.ts
npx tsx src/lib/quote-engine/__tests__/b3-ledger-producer.test.ts
npx tsx src/lib/quote-engine/__tests__/b3-ledger-producer.isolated.test.ts
npx tsx src/lib/tender-bid-draft/__tests__/b4-memory-gate-static.test.ts
npx tsx src/lib/tender-bid-draft/__tests__/b4-memory-gate.isolated.test.ts
npx tsx src/lib/agent-runtime/__tests__/b5-supervisor-cancel-static.test.ts
npx tsx src/lib/agent-runtime/__tests__/b5-supervisor-cancel.isolated.test.ts
npx tsx src/lib/agent-runtime/__tests__/concurrency-slot-release.isolated.test.ts
npx tsx src/lib/agent-runtime-v2/__tests__/legacy-followup-safety.test.ts
npx tsx src/lib/mention-gateway/__tests__/m2c-tool-policy.test.ts
npx tsx src/lib/mention-gateway/__tests__/m2a-identity-policy.test.ts
# Supplier Intelligence M1-S1（DB 套件无 DATABASE_URL 时自跳过）
npx tsx src/lib/supplier-intel/__tests__/score-contract.test.ts
npx tsx src/lib/supplier-intel/__tests__/submission-parser.test.ts
npx tsx src/lib/supplier-intel/__tests__/governance.test.ts
npx tsx src/lib/supplier-intel/__tests__/supplier-intel-db.isolated.test.ts
npx tsx src/lib/supplier-intel/__tests__/search-brief.test.ts
npx tsx src/lib/supplier-intel/__tests__/providers-policy.test.ts
npx tsx src/lib/supplier-intel/__tests__/adapters.test.ts
npx tsx src/lib/supplier-intel/__tests__/entity-resolution.test.ts
npx tsx src/lib/supplier-intel/__tests__/supplier-intel-s2-db.isolated.test.ts
npx tsx src/lib/supplier-intel/__tests__/supplier-intel-s2fr-db.isolated.test.ts
# Supplier Intelligence M1-S2 Final Remediation（BL-2/BL-3/BL-4：纯核在 CI 真实执行；DB 套件无隔离库自跳过）
npx tsx src/lib/supplier-intel/__tests__/identity-scan.test.ts
npx tsx src/lib/supplier-intel/__tests__/egress-plan.test.ts
npx tsx src/lib/supplier-intel/__tests__/run-finalization.test.ts
npx tsx src/lib/supplier-intel/__tests__/supplier-intel-s2rem-db.isolated.test.ts

# Supplier Intelligence S2 Trust-Boundary Closure（R1 信号项目 ACL / R2 canonical 来源判定）
npx tsx src/lib/supplier-intel/__tests__/signal-scope.test.ts
npx tsx src/lib/supplier-intel/__tests__/canonical-source.test.ts
npx tsx src/lib/supplier-intel/__tests__/supplier-intel-s2tb-db.isolated.test.ts

# Supplier Intelligence S3-A 国内采购工作台（纯核在 CI 真实执行；DB 套件无隔离库自跳过）
npx tsx src/lib/supplier-intel/__tests__/procurement-view.test.ts

# S3-A Final Review 整改（FR1 执行声明所有权 / FR2 异步上下文隔离）
npx tsx src/lib/supplier-intel/__tests__/run-execution-claim.test.ts
npx tsx src/lib/supplier-intel/__tests__/scope-guard.test.ts

# S4-A 强制项硬门 / 确定性匹配（纯核）
npx tsx src/lib/supplier-intel/__tests__/mandatory-gate.test.ts
npx tsx src/lib/supplier-intel/__tests__/deterministic-match.test.ts

# S3-B 供应商能力与资质归一（DB 套件无隔离库自跳过）
npx tsx src/lib/supplier-intel/__tests__/evidence-display.test.ts
npx tsx src/lib/supplier-intel/__tests__/supplier-intel-s3b-db.isolated.test.ts

# S4-A 评估运行 + 硬门（DB 套件无隔离库自跳过）
npx tsx src/lib/supplier-intel/__tests__/supplier-intel-s4a-db.isolated.test.ts
# S4-B：找厂优先级 / 评分组件 / 项目排名 read-model（纯核）+ 评分收口 DB 套件（隔离库，否则跳过）
npx tsx src/lib/supplier-intel/__tests__/discovery-priority.test.ts
npx tsx src/lib/supplier-intel/__tests__/score-components.test.ts
npx tsx src/lib/supplier-intel/__tests__/project-ranking-model.test.ts
npx tsx src/lib/supplier-intel/__tests__/score-breakdown-view.test.ts
npx tsx src/lib/supplier-intel/__tests__/supplier-intel-s4b-db.isolated.test.ts
npx tsx src/lib/supplier-intel/__tests__/supplier-intel-s3a-db.isolated.test.ts

# Mengxin FDE V1 — Revenue Spine（阶段状态机 / RFQ 抽取 / 评分与草稿守卫；DB e2e 无隔离库自动跳过）
npx tsx src/lib/revenue-spine/__tests__/opportunity-stage.test.ts
npx tsx src/lib/revenue-spine/__tests__/rfq-extract.test.ts
npx tsx src/lib/revenue-spine/__tests__/scoring-draft.test.ts
npx tsx src/lib/revenue-spine/__tests__/tricky-inquiries.test.ts
npx tsx src/lib/revenue-spine/__tests__/no-reply-followup.test.ts
npx tsx src/lib/revenue-spine/__tests__/booth-email.test.ts
npx tsx src/lib/revenue-spine/__tests__/commercial-facts.test.ts
npx tsx src/lib/trade/__tests__/message-normalize.test.ts
npx tsx src/lib/revenue-spine/__tests__/revenue-spine-db.isolated.test.ts
# 老板今日询盘 / 早报 / 新草稿提醒；微信回数字不批询盘回复；微信绑定只改本人（DB e2e 无隔离库自动跳过）
npx tsx src/lib/revenue-spine/__tests__/owner-today.test.ts
npx tsx src/lib/revenue-spine/__tests__/owner-brief.test.ts
npx tsx src/lib/ai-grader/actions/__tests__/wechat-confirm-scope.test.ts
npx tsx src/lib/messaging/__tests__/binding-preferences.test.ts
npx tsx src/lib/revenue-spine/__tests__/owner-today-db.isolated.test.ts

# 厂家入驻向导（PRD F6）：纯函数 + 路由静态契约；DB e2e 无隔离库自动跳过
npx tsx src/lib/organizations/__tests__/onboarding-rules.test.ts
npx tsx src/lib/organizations/__tests__/onboarding-db.isolated.test.ts
# USR-1：平台邀请码绑定企业 + 用户管理按企业隔离（DB e2e 无隔离库自动跳过）
npx tsx src/lib/users/__tests__/list-scope.test.ts
npx tsx src/lib/users/__tests__/list-status.test.ts
npx tsx src/lib/organizations/__tests__/org-scoped-users-db.isolated.test.ts
# 首响 SLA 分级提醒 / 工作时间日历 / SLA 指标（DB e2e 无隔离库自动跳过）
npx tsx src/lib/revenue-spine/__tests__/sla-tiers.test.ts
npx tsx src/lib/revenue-spine/__tests__/sla-metrics.test.ts
npx tsx src/lib/revenue-spine/__tests__/sla-tiers-db.isolated.test.ts
npx tsx src/lib/ai-grader/actions/__tests__/wechat-confirm-policy.test.ts
npx tsx src/lib/messaging/__tests__/binding-proof.test.ts
npx tsx src/lib/messaging/__tests__/wechat-binding-confirm-db.isolated.test.ts
npx tsx src/lib/muse-bridge/__tests__/muse-bridge-pure.test.ts
npx tsx src/lib/muse-bridge/__tests__/sales-pure.test.ts
npx tsx src/lib/muse-bridge/__tests__/inquiry-pure.test.ts
npx tsx src/lib/muse-bridge/__tests__/followup-pure.test.ts
# PERM-4a：签约单改总价审批判定（纯函数）
npx tsx src/lib/sales/__tests__/signed-quote-amount.test.ts
npx tsx src/lib/sales/__tests__/period-pure.test.ts
npx tsx src/lib/sales/__tests__/period-insights.test.ts
# STAT-1：期间周预设与按人报价明细
npx tsx src/lib/sales/__tests__/period-drilldown-pure.test.ts
# OPS-REV：运营中心只读的全公司销售额汇总（DB e2e 无隔离库自动跳过）
npx tsx src/lib/sales/period/__tests__/revenue-summary.test.ts
npx tsx src/lib/sales/period/__tests__/revenue-summary-db.isolated.test.ts
# KPI-2：期间看板 AI 解读纯函数核心
npx tsx src/lib/sales/__tests__/period-narrative-pure.test.ts
# CAL-1：日历观察纯函数核心
npx tsx src/lib/calendar-watch/__tests__/calendar-watch-pure.test.ts
# CAL-2：网站预约转入纯函数核心
npx tsx src/lib/calendar-watch/__tests__/website-booking-intake-pure.test.ts
# CAL-3：日历变更推送纯函数
npx tsx src/lib/calendar-watch/__tests__/calendar-change-push-pure.test.ts
# PERM-4b：运营 / 增长中心 / 平台用户管理权限判定（纯函数 + 源码断言）
npx tsx src/lib/operations/__tests__/ops-access.test.ts
# PERM-5b：数字员工岗位绑定与工具授权（纯函数 + 源码断言）
npx tsx src/lib/authorization/__tests__/digital-employee.test.ts
npx tsx src/lib/authorization/__tests__/platform-role-collapse.test.ts
npx tsx src/lib/authorization/__tests__/residual-reads.test.ts
npx tsx src/lib/trade/__tests__/trade-access.test.ts
npx tsx src/lib/trade/__tests__/trade-recipients.test.ts
# NAV-1c（openspec change nav-1c-reply-entry）：回复入口——纯函数 + 源码断言，无 DB
npx tsx src/lib/trade/__tests__/reply-entry.test.ts
# NAV-6（openspec change nav-6-inbox-reply-clarity）：阶段显示名、收件箱说法、回复能力标记——纯函数 + 源码断言，无 DB
npx tsx src/lib/trade/__tests__/reply-clarity.test.ts
# NAV-3（openspec change nav-3-approval-draft-editable）：审批草稿可改——纯函数 + 源码断言，无 DB
npx tsx src/lib/trade/__tests__/approval-draft-edit.test.ts
npx tsx src/lib/authorization/__tests__/position-binding-console.test.ts
npx tsx src/lib/authorization/__tests__/mengxin-positions.test.ts
npx tsx src/lib/rbac/__tests__/platform-admin-scope.test.ts
npx tsx src/lib/rbac/__tests__/effective-platform-role.test.ts
# PERM-5a：会计视图（提成口径 / 时间窗口 / 工作区导航 / 接口源码断言）
npx tsx src/lib/accounting/__tests__/accounting.test.ts
# PERM-4c1：项目财务 / 报价引擎按岗位（决策表 + 源码断言）
npx tsx src/lib/project-finance/__tests__/finance-access.test.ts
# CHAIN-2c：更换项目负责人（纯判定 + 四个入口与卡片的源码断言；DB 用例无隔离库时跳过）
npx tsx src/lib/projects/__tests__/owner-change.test.ts
NODE_ENV=test npx tsx src/lib/projects/__tests__/owner-change-db.isolated.test.ts
# CHAIN-2e：比价落地价与报价引擎按财务查看权（隔离库执行，CI 无隔离库时跳过）
NODE_ENV=test npx tsx src/lib/project-finance/__tests__/finance-view-compare-quote-db.isolated.test.ts
npx tsx scripts/wave15-smoke-readonly.ts --self-check-only

npx tsx src/lib/ai/__tests__/client-tuning.test.ts
npx tsx src/lib/ai/model-policy/__tests__/flags.test.ts
npx tsx src/lib/ai/model-policy/__tests__/resolve.test.ts
npx tsx src/lib/ai/model-policy/__tests__/reasoning.test.ts
npx tsx src/lib/ai/model-policy/__tests__/compat.test.ts
npx tsx src/lib/ai/model-policy/__tests__/retry.test.ts
npx tsx src/lib/ai/model-policy/__tests__/guardrails.test.ts
npx tsx src/lib/ai/model-policy/__tests__/failure-modes.test.ts
npx tsx src/lib/ai/model-policy/__tests__/benchmark-harness.test.ts
npx tsx src/lib/ai/model-policy/__tests__/tender.test.ts
npx tsx src/lib/ai/model-policy/__tests__/tender-org-propagation.test.ts

# 组织驾驶舱 A-1 岗位注册表穷举（openspec change org-cockpit-posts；纯逻辑，无 DB）
npx tsx src/lib/cockpit/__tests__/posts.test.ts
npx tsx src/lib/cockpit/__tests__/schedule.test.ts
npx tsx src/lib/cockpit/__tests__/waiting.test.ts
npx tsx src/lib/cockpit/__tests__/timeline.test.ts
npx tsx src/lib/cockpit/__tests__/posts-read-model.test.ts
npx tsx src/lib/cockpit/__tests__/presentation.test.ts
npx tsx src/lib/cockpit/__tests__/audit-labels.test.ts
npx tsx src/lib/cockpit/__tests__/home-state.test.ts
npx tsx src/components/cockpit/__tests__/org-cockpit-view.test.tsx
npx tsx src/lib/cockpit/__tests__/workload.test.ts
npx tsx src/lib/cockpit/__tests__/workload-read-model.test.ts
# 组织驾驶舱 A-5 岗位日结（openspec change org-cockpit-daily-digest；纯逻辑 + 假依赖，无 DB）
npx tsx src/lib/cockpit/__tests__/daily-digest.test.ts
npx tsx src/components/cockpit/__tests__/org-cockpit-workload.test.tsx
npx tsx src/lib/revenue-spine/fde/__tests__/draft-diff.test.ts
npx tsx src/lib/revenue-spine/fde/__tests__/draft-feedback.test.ts
npx tsx src/lib/revenue-spine/__tests__/score-calibration.test.ts
npx tsx src/lib/revenue-spine/__tests__/score-calibration-read-model.test.ts
npx tsx src/components/revenue/__tests__/score-calibration-panel.test.tsx
npx tsx src/lib/revenue-spine/__tests__/v2-readiness.test.ts
npx tsx src/components/revenue/__tests__/v2-readiness-panel.test.tsx
npx tsx src/lib/revenue-spine/__tests__/autonomy.test.ts
npx tsx src/lib/revenue-spine/__tests__/fact-extract.test.ts
npx tsx src/lib/revenue-spine/__tests__/fact-proposals.test.ts
npx tsx src/lib/revenue-spine/__tests__/draft-preferences.test.ts
npx tsx src/lib/revenue-spine/__tests__/followup-preferences.test.ts
npx tsx src/lib/proactive/__tests__/manager-notify.test.ts
# fix-gcal-push-calendar-id：Google 日历写路径取已选日历列表第一项
npx tsx src/lib/__tests__/google-calendar-write-id.test.ts
# 协作通知 COLLAB-1（openspec change hide-wechat-entry）：微信入口开关——纯函数 + 服务端静态渲染 + 源码断言，无 DB
npx tsx src/lib/messaging/__tests__/wechat-entry-flag.test.ts
npx tsx src/components/wechat-entry/__tests__/wechat-entry-render.test.tsx
npx tsx src/lib/navigation/__tests__/wechat-entry-nav.test.ts
# 协作通知 COLLAB-2（openspec change collab-notify）：@ 必通知、任务与工艺单动态、未读升级邮件与每日汇总——纯逻辑 + 假依赖 + 源码断言，无 DB
npx tsx src/lib/notifications/__tests__/collab-preferences.test.ts
npx tsx src/lib/notifications/__tests__/collab-redact.test.ts
npx tsx src/lib/notifications/__tests__/collab-events.test.ts
npx tsx src/lib/notifications/__tests__/notification-href.test.ts
npx tsx src/lib/notifications/__tests__/type-visibility.test.ts
npx tsx src/lib/settings/__tests__/sender-copy.test.ts
npx tsx src/lib/agent-core/__tests__/tool-list-modules.test.ts
npx tsx src/lib/mail-read/__tests__/mail-read-pure.test.ts
npx tsx src/lib/agent-core/__tests__/mail-tool-visibility.test.ts
npx tsx src/lib/agent-core/tools/__tests__/mail-tools.test.ts
npx tsx src/lib/agent-core/__tests__/mail-untrusted-guard.test.ts
npx tsx src/lib/ai-markdown/__tests__/url-policy.test.ts
npx tsx src/components/__tests__/ai-markdown.test.tsx
npx tsx src/lib/common/__tests__/sanitize-html.test.ts
npx tsx src/lib/security/__tests__/csp.test.ts
npx tsx src/lib/mail-watch/__tests__/mail-watch-pure.test.ts
npx tsx src/lib/notifications/__tests__/collab-mentions.test.ts
npx tsx src/lib/notifications/__tests__/collab-mention-input.test.ts
npx tsx src/lib/notifications/__tests__/collab-wiring.test.ts
npx tsx src/lib/notifications/__tests__/collab-email-escalation.test.ts
npx tsx src/lib/notifications/__tests__/collab-email-digest.test.ts
# PROC-1（openspec change procurement-records-requests）：采购监控 / 资料申请 / 披露分析——纯函数，无 DB、无网络
npx tsx src/lib/procurement-records/__tests__/procurement-pure.test.ts
npx tsx src/lib/procurement-records/__tests__/records-request-pure.test.ts
# P2-3a（openspec change tender-notice-follow）：采购监控「跟这个标」
npx tsx src/lib/procurement-records/__tests__/tender-follow-pure.test.ts
NODE_ENV=test npx tsx src/lib/procurement-records/__tests__/tender-follow-db.isolated.test.ts
# P2-1（openspec change tender-notice-daily-view）：新标视图与扫描时间
npx tsx src/lib/procurement-records/__tests__/new-notices-pure.test.ts
NODE_ENV=test npx tsx src/lib/procurement-records/__tests__/new-notices-db.isolated.test.ts
npx tsx src/lib/procurement-records/__tests__/notice-brief-pure.test.ts
NODE_ENV=test npx tsx src/lib/procurement-records/__tests__/notice-brief-db.isolated.test.ts
npx tsx src/lib/procurement-records/__tests__/fit-score-pure.test.ts
NODE_ENV=test npx tsx src/lib/procurement-records/__tests__/fit-score-db.isolated.test.ts
# P2-1b（openspec change canadabuys-closing-tz）：CanadaBuys 截标时间按东部当地时间
npx tsx src/lib/procurement-records/__tests__/closing-tz-pure.test.ts
NODE_ENV=test npx tsx src/lib/procurement-records/__tests__/closing-tz-db.isolated.test.ts
npx tsx src/lib/procurement-records/__tests__/disclosure-analysis-pure.test.ts

# P1-6G：比价解读数字校验（纯逻辑，无 DB / 无 AI）
# CHAIN-2e：比价矩阵财务查看权裁剪、无金额结论、模型输入，以及两条比价接口与追踪页的接线（源码断言）
npx tsx src/lib/tender-rfq/__tests__/compare.test.ts
npx tsx src/lib/tender-rfq/__tests__/interpretation-guard.test.ts

# FIX-24：报价备注自动段防冒充——附件文件名 / 证据 / 币种不能变成回读字段（纯逻辑，无 DB / 无 AI）
npx tsx src/lib/tender-rfq/__tests__/notes-forgery.test.ts

# W-1：询价 Web 入口（纯逻辑，无 DB / 无 AI）
npx tsx src/lib/tender-rfq/__tests__/web-entry-pure.test.ts

# T-1：询价进展通知（纯逻辑 + 源码接线断言，无 DB / 无 AI）
npx tsx src/lib/tender-rfq/__tests__/tracking-notify-pure.test.ts
npx tsx src/lib/tender-rfq/__tests__/tracking-notify-wiring.test.ts
npx tsx src/lib/tender-rfq/__tests__/tracking-notify.test.ts
npx tsx src/lib/tender-rfq/__tests__/followup-coverage.test.ts
NODE_ENV=test npx tsx src/lib/tender-rfq/__tests__/followup-auto-db.isolated.test.ts
npx tsx src/lib/tender-rfq/__tests__/auto-draft-pure.test.ts
npx tsx src/lib/tender-rfq/__tests__/attachment.test.ts
NODE_ENV=test npx tsx src/lib/tender-rfq/__tests__/attachment-db.isolated.test.ts
npx tsx src/lib/tender-rfq/__tests__/sheet-download.test.ts
NODE_ENV=test npx tsx src/lib/tender-rfq/__tests__/sheet-download-db.isolated.test.ts
npx tsx src/lib/tender-rfq/__tests__/intel-recipients.test.ts
npx tsx src/lib/tender-intel/__tests__/sourcing-suggestions.test.ts
NODE_ENV=test npx tsx src/lib/tender-intel/__tests__/sourcing-suggestions-db.isolated.test.ts
NODE_ENV=test npx tsx src/lib/tender-intel/__tests__/memo-legacy-db.isolated.test.ts
NODE_ENV=test npx tsx src/lib/tender-intel/__tests__/memo-orchestrate-db.isolated.test.ts
npx tsx src/lib/tender-import-leads/__tests__/import-leads.test.ts
NODE_ENV=test npx tsx src/lib/tender-import-leads/__tests__/import-leads-db.isolated.test.ts
NODE_ENV=test npx tsx src/lib/tender-import-leads/__tests__/alias-decisions-db.isolated.test.ts
NODE_ENV=test npx tsx src/lib/tender-import-leads/__tests__/readiness-count-db.isolated.test.ts
NODE_ENV=test npx tsx src/lib/tender-intel/__tests__/award-readiness-db.isolated.test.ts
npx tsx src/lib/__tests__/google-email-mime.test.ts
NODE_ENV=test npx tsx src/lib/tender-rfq/__tests__/auto-draft-db.isolated.test.ts
npx tsx src/lib/tender-rfq/__tests__/auto-followup-optin.test.ts
npx tsx src/lib/tender-rfq/__tests__/supplier-groups.test.ts
NODE_ENV=test npx tsx src/lib/tender-rfq/__tests__/supplier-groups-db.isolated.test.ts
npx tsx src/lib/tender-rfq/__tests__/analysis-update-note.test.tsx
NODE_ENV=test npx tsx src/lib/tender-rfq/__tests__/analysis-update-note-db.isolated.test.ts
npx tsx src/lib/tender-pricing/__tests__/compare-cost-source.test.tsx
NODE_ENV=test npx tsx src/lib/tender-pricing/__tests__/compare-cost-source-db.isolated.test.ts
npx tsx src/lib/tender-pricing/__tests__/finance-view.test.ts
NODE_ENV=test npx tsx src/lib/tender-pricing/__tests__/pricing-helper-finance-db.isolated.test.ts
npx tsx src/lib/tender-pricing/__tests__/target-margin-finance-view.test.ts
NODE_ENV=test npx tsx src/lib/tender-pricing/__tests__/target-margin-finance-db.isolated.test.ts
# 情报调研树（TREE-1）
npx tsx src/lib/text/__tests__/html-to-text.test.ts
npx tsx src/lib/web-reader/__tests__/web-reader-pure.test.ts
npx tsx src/lib/web-reader/__tests__/web-reader.test.ts
NODE_ENV=test npx tsx src/lib/web-reader/__tests__/web-reader-context-db.isolated.test.ts
npx tsx src/lib/web-reader/__tests__/web-reader-edges.test.ts
npx tsx src/lib/web-reader/__tests__/web-reader-transport.test.ts
# 情报调研树（TREE-2）
npx tsx src/lib/tender-research-tree/__tests__/research-tree-pure.test.ts
npx tsx src/lib/web-reader/__tests__/tree2-research-branch.test.ts
NODE_ENV=test npx tsx src/lib/tender-research-tree/__tests__/research-tree-start-db.isolated.test.ts
NODE_ENV=test npx tsx src/lib/web-reader/__tests__/tree2-research-tree-job-db.isolated.test.ts
# 情报调研树（TREE-3）
npx tsx src/lib/tender-research-tree/__tests__/research-branches-pure.test.ts
npx tsx src/lib/web-reader/__tests__/tree3-research-branches.test.ts
NODE_ENV=test npx tsx src/lib/tender-research-tree/__tests__/research-branches-db.isolated.test.ts
npx tsx src/lib/tender-research-tree/__tests__/research-verify-pure.test.ts
npx tsx src/lib/web-reader/__tests__/tree4-research-verify.test.ts
NODE_ENV=test npx tsx src/lib/tender-research-tree/__tests__/research-verify-db.isolated.test.ts
# 情报调研树（TREE-5）
npx tsx src/lib/tender-research-tree/__tests__/research-trunk-view-pure.test.ts
NODE_ENV=test npx tsx src/lib/web-reader/__tests__/tree5-research-trunk-view-db.isolated.test.ts
npx tsx src/components/tender-intel/__tests__/research-tree-card.test.tsx
# 情报调研树（TREE-6 一键送页）
npx tsx src/lib/tender-research-tree/__tests__/research-intake-pure.test.ts
npx tsx src/lib/web-reader/__tests__/tree6-research-intake.test.ts
npx tsx src/components/tender-intel/__tests__/research-intake-dialog.test.tsx
npx tsx src/components/tender-analysis/__tests__/research-clauses-card.test.tsx
# 情报调研树（TREE-7）
npx tsx src/lib/tender-research-tree/__tests__/research-records-request-pure.test.ts
NODE_ENV=test npx tsx src/lib/tender-research-tree/__tests__/research-records-request-db.isolated.test.ts
# 情报调研树（TREE-8 直接问采购方）
npx tsx src/lib/tender-research-tree/__tests__/research-buyer-question-pure.test.ts
NODE_ENV=test npx tsx src/lib/tender-research-tree/__tests__/research-buyer-question-db.isolated.test.ts
npx tsx src/lib/tender-rfq/__tests__/tracker-pure.test.tsx
NODE_ENV=test npx tsx src/lib/tender-rfq/__tests__/tracker-db.isolated.test.ts
npx tsx src/lib/tender-rfq/__tests__/settings-form.test.tsx
NODE_ENV=test npx tsx src/lib/tender-rfq/__tests__/settings-form-db.isolated.test.ts
npx tsx src/lib/tender-rfq/__tests__/rfq-timing-settings.test.tsx
NODE_ENV=test npx tsx src/lib/tender-rfq/__tests__/rfq-timing-settings-db.isolated.test.ts
npx tsx src/lib/organizations/__tests__/settings-write-guard.test.ts
NODE_ENV=test npx tsx src/lib/organizations/__tests__/settings-write-db.isolated.test.ts
NODE_ENV=test npx tsx src/lib/organizations/__tests__/org-row-lock-db.isolated.test.ts
# TI-1：招标价格表行项
npx tsx src/lib/tender-price-schedule/__tests__/schedule-contract.test.ts
npx tsx src/lib/tender-price-schedule/__tests__/unit-conversion.test.ts
npx tsx src/lib/tender-price-schedule/__tests__/dimension-match.test.ts
npx tsx src/lib/tender-price-schedule/__tests__/closing-and-export.test.ts
# TI-2：逐行投标成本核算表
npx tsx src/lib/tender-bid-cost/__tests__/line-cost.test.ts
npx tsx src/lib/tender-bid-cost/__tests__/freight.test.ts
npx tsx src/lib/tender-bid-cost/__tests__/pricing.test.ts
npx tsx src/lib/tender-bid-cost/__tests__/reconcile.test.ts
npx tsx src/lib/tender-bid-cost/__tests__/sheet-view.test.ts
# TI-3a：竞争情报的线索契约
npx tsx src/lib/tender-competition/__tests__/document-holders.test.ts
npx tsx src/lib/tender-competition/__tests__/leads-and-sources.test.ts
npx tsx src/lib/tender-competition/__tests__/amount-measures.test.ts
# TI-3b：可投标判定与阶段策略表
npx tsx src/lib/tender-bid-readiness/__tests__/evidence-status.test.ts
npx tsx src/lib/tender-bid-readiness/__tests__/certification-and-staleness.test.ts
npx tsx src/lib/tender-bid-readiness/__tests__/readiness.test.ts
npx tsx src/lib/tender-bid-readiness/__tests__/stage-policy.test.ts
# TI-4a：投标工作区的存取接口
npx tsx src/lib/tender-bid-workspace/__tests__/workspace-contract.test.ts
npx tsx src/lib/tender-bid-workspace/__tests__/workspace-view.test.ts
NODE_ENV=test npx tsx src/lib/tender-bid-workspace/__tests__/bid-workspace-db.isolated.test.ts
NODE_ENV=test npx tsx src/lib/tender-bid-workspace/__tests__/readiness-submission-db.isolated.test.ts
npx tsx src/lib/tender-bid-workspace/__tests__/panel-helpers.test.ts
npx tsx src/lib/tender-bid-workspace/__tests__/line-entry.test.ts
npx tsx src/lib/tender-bid-workspace/__tests__/schedule-prefill.test.ts
NODE_ENV=test npx tsx src/lib/tender-bid-workspace/__tests__/schedule-prefill-db.isolated.test.ts
npx tsx src/lib/tender-next-step/__tests__/web-next-step.test.ts
NODE_ENV=test npx tsx src/lib/tender-next-step/__tests__/web-next-step-db.isolated.test.ts
npx tsx src/lib/tender/__tests__/stage-auto.test.ts
NODE_ENV=test npx tsx src/lib/tender/__tests__/stage-auto-db.isolated.test.ts
npx tsx src/lib/tender-next-step/__tests__/web-progress.test.ts
npx tsx src/components/tender/__tests__/project-progress-section.test.tsx
npx tsx src/lib/tender/__tests__/stage-tasks.test.ts
NODE_ENV=test npx tsx src/lib/tender/__tests__/stage-tasks-db.isolated.test.ts
npx tsx src/lib/tender-submission/__tests__/submission-record.test.ts
NODE_ENV=test npx tsx src/lib/tender-submission/__tests__/submission-record-db.isolated.test.ts
npx tsx src/lib/tender-submission-checklist/__tests__/checklist.test.ts
NODE_ENV=test npx tsx src/lib/tender-submission-checklist/__tests__/checklist-db.isolated.test.ts
npx tsx src/components/tender/__tests__/submission-checklist-card.test.tsx
npx tsx src/lib/bid-page-v2/__tests__/next-step.test.ts
npx tsx src/components/bid-page-v2/__tests__/bid-page-v2.test.tsx
NODE_ENV=test npx tsx src/lib/bid-page-v2/__tests__/bid-page-summary-db.isolated.test.ts
npx tsx src/lib/bid-page-v2/__tests__/quote-line.test.ts
npx tsx src/components/bid-page-v2/__tests__/quote-step.test.tsx
NODE_ENV=test npx tsx src/lib/bid-page-v2/__tests__/quote-line-db.isolated.test.ts
npx tsx src/lib/bid-page-v2/__tests__/lump-sum.test.ts
npx tsx src/components/bid-page-v2/__tests__/lump-sum-editor.test.tsx
NODE_ENV=test npx tsx src/lib/bid-page-v2/__tests__/lump-sum-db.isolated.test.ts
npx tsx src/lib/bid-page-v2/__tests__/quote-confirm.test.ts
npx tsx src/components/bid-page-v2/__tests__/quote-actions.test.tsx
NODE_ENV=test npx tsx src/lib/bid-page-v2/__tests__/quote-confirm-db.isolated.test.ts
npx tsx src/lib/bid-page-v2/__tests__/margin-advice.test.ts
npx tsx src/components/bid-page-v2/__tests__/margin-advice.test.tsx
NODE_ENV=test npx tsx src/lib/bid-page-v2/__tests__/margin-advice-db.isolated.test.ts
npx tsx src/lib/bid-page-v2/__tests__/sourcing.test.ts
npx tsx src/components/bid-page-v2/__tests__/sourcing-step.test.tsx
NODE_ENV=test npx tsx src/lib/bid-page-v2/__tests__/sourcing-db.isolated.test.ts
npx tsx src/lib/bid-page-v2/__tests__/documents.test.ts
npx tsx src/components/bid-page-v2/__tests__/documents-step.test.tsx
NODE_ENV=test npx tsx src/lib/bid-page-v2/__tests__/documents-db.isolated.test.ts
npx tsx src/lib/bid-page-v2/__tests__/zh-copy.test.ts
npx tsx src/lib/bid-page-v2/__tests__/zh-guard.test.ts
npx tsx src/components/quote-engine/__tests__/pro-mode-zh.test.tsx
NODE_ENV=test npx tsx src/lib/bid-page-v2/__tests__/zh-copy-db.isolated.test.ts
# FIX-26a（openspec change quote-pdf-no-margin）：报价单 PDF 永远不印利润率
npx tsx src/lib/quote/__tests__/export-customer-pdf.test.ts
# FIX-26（openspec change legacy-quote-finance-gate）：旧报价单的财务查看裁剪（纯函数 + 渲染 + 源码断言）与审计详情裁剪守卫，无 DB
npx tsx src/lib/quote/__tests__/legacy-quote-finance-view.test.ts
npx tsx src/lib/audit/__tests__/audit-detail-redaction.test.ts

# R1 架构边界冻结守卫（QYANE_RUNTIME_CONVERGENCE_T3_5）
bash scripts/test-runtime-architecture.sh

npx tsx src/lib/tender-workforce/__tests__/job-failure-surfacing.test.ts
# 测试注册校验（fix-taskflow-status-drift）：只加进本 CI 子集、没注册进 scripts/test-all.sh 的测试文件直接让 CI 失败
bash scripts/check-test-registry.sh

echo ""
echo "CI unit subset PASS"
