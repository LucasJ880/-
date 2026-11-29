/**
 * CHAIN-4d：CI 对主规格做严格校验（静态断言，只读文件、不连库、不联网）
 * 运行：npx tsx src/lib/release/__tests__/ci-openspec-gate.test.ts
 *
 * CHAIN-4a 归档把一条主规格要求撑到 522 字、`openspec validate --specs --strict` 不过，
 * 两周后才靠 CHAIN-4c 手工发现。这里守住 CI 里那一步不被删掉、改版本或移出必过条件。
 */
import { readFileSync } from "node:fs";
import path from "node:path";

let pass = 0;
let fail = 0;
function ok(cond: boolean, name: string, detail?: unknown) {
  if (cond) {
    pass += 1;
    console.log(`  ✓ ${name}`);
  } else {
    fail += 1;
    console.log(`  ✗ ${name}`, detail ?? "");
  }
}

const root = process.cwd();
const read = (p: string) => readFileSync(path.join(root, p), "utf8");
const ci = read(".github/workflows/ci.yml");
const COMMAND = "npx --yes @fission-ai/openspec@1.15.0 validate --specs --strict --no-interactive";
const SELF = "src/lib/release/__tests__/ci-openspec-gate.test.ts";

/** 取出 `id: openspec_specs` 所在的那一步（从它的 `- name:` 到下一个 `- name:`） */
function stepBlock(yml: string, id: string): string | null {
  const lines = yml.split("\n");
  const idAt = lines.findIndex((l) => l.trim() === `id: ${id}`);
  if (idAt < 0) return null;
  let start = idAt;
  while (start > 0 && !/^\s+- name:/.test(lines[start])) start -= 1;
  let end = idAt + 1;
  while (end < lines.length && !/^\s+- name:/.test(lines[end])) end += 1;
  return lines.slice(start, end).join("\n");
}

console.log("\n▶ CHAIN-4d CI 主规格严格校验");
const step = stepBlock(ci, "openspec_specs");
ok(!!step && /- name: OpenSpec specs \(strict\)/.test(step), "ci.yml 有「OpenSpec specs (strict)」这一步（id: openspec_specs）", step);
ok(!!step && step.includes(`run: ${COMMAND}`), "命令逐字：版本钉死 1.15.0、--specs --strict --no-interactive", step);
ok((ci.match(/@fission-ai\/openspec@/g) ?? []).length === 1, "ci.yml 里只有这一处调用 OpenSpec（版本只写一处）");
ok(read("CLAUDE.md").includes("@fission-ai/openspec@1.15.0"), "版本与 CLAUDE.md 的项目事实一致");
ok(!!step && /OPENSPEC_TELEMETRY: "0"/.test(step) && /DO_NOT_TRACK: "1"/.test(step), "这一步关掉遥测与版本检查");
ok(!!step && !step.includes("secrets."), "这一步不用任何仓库机密");
ok(!!step && /continue-on-error: true/.test(step), "与既有各步同一写法：失败不打断后面各步，最后统一判定");
const typecheckAt = ci.indexOf("id: typecheck"), specsAt = ci.indexOf("id: openspec_specs"), testCiAt = ci.indexOf("id: test_ci");
ok(typecheckAt > 0 && typecheckAt < specsAt && specsAt < testCiAt, "位置：Typecheck 之后、Unit tests (CI subset) 之前");
ok(ci.includes('echo "openspec_specs=${{ steps.openspec_specs.outcome }}"'), "结果写进 Publish step outcomes");
const failStep = ci.slice(ci.indexOf("- name: Fail job if any required check failed"));
ok(failStep.includes('[ "${{ steps.openspec_specs.outcome }}" != "success" ]'), "是 Fail job 的必过条件之一");
ok(/if: always\(\)/.test(failStep.split("\n").slice(0, 3).join("\n")), "Fail job 照旧 always() 执行");
ok(read("scripts/test-all.sh").includes(`npx tsx ${SELF}`) && read("scripts/test-ci-unit.sh").includes(`npx tsx ${SELF}`), "本测试注册进 test-all.sh 与 test-ci-unit.sh");

console.log(`\nCHAIN-4d CI 主规格严格校验: ${pass} 通过, ${fail} 失败`);
if (fail > 0) process.exit(1);
