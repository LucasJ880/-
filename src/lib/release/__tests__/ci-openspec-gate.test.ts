/**
 * CHAIN-4d：CI 对主规格做严格校验（静态断言，只读文件、不连库、不联网）
 * 运行：npx tsx src/lib/release/__tests__/ci-openspec-gate.test.ts
 *
 * CHAIN-4a 归档（#527，2026-11-19）把一条主规格要求撑到 522 个字符、`openspec validate --specs --strict` 不过，
 * 三天后才靠 CHAIN-4c 手工发现。这里守住 CI 里那一步：不被删掉、不被改成永远成功、不被移出必过条件，
 * 用的 OpenSpec 版本与整棵依赖树锁在 ci/openspec/ 里。
 *
 * 限制：按行解析 ci.yml，约定每一步以 `- name:` 开头、`run:` 用 `|` 块写（与本文件现有写法一致）；
 * 等价改写（如 `- id:` 写在 name 前面）会让本测试误报红，照现有写法改回即可。
 * 升级 OpenSpec 时同改：ci/openspec/package.json 与 package-lock.json、CLAUDE.md、本文件的 VERSION。
 */
import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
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
const VERSION = "1.15.0";
const STEP_NAME = "OpenSpec validate (main specs, strict)";
const LOCAL = "npm ci --prefix ci/openspec --ignore-scripts && ci/openspec/node_modules/.bin/openspec validate --specs --strict";
const RUN_LINES = [
  'npm ci --prefix ci/openspec --ignore-scripts --no-audit --no-fund || { echo "::error::安装 OpenSpec（ci/openspec/package-lock.json）失败：多半是 npm 源暂时不可用，重跑即可；锁文件对不上时看本步日志。"; exit 1; }',
  `ci/openspec/node_modules/.bin/openspec validate --specs --strict --no-interactive || { echo "::error::OpenSpec 主规格严格校验没过：看本步日志里的 ✗ 行。本地复现：${LOCAL}"; exit 1; }`,
];
const SUCCESS = 'echo "All required CI checks passed (eslint baseline + typecheck + openspec specs + test:ci + build)."';
const GATE_LINE = `echo "OpenSpec gate = openspec validate --specs --strict (WARNING counts as failure; see the ✗ lines in step '${STEP_NAME}')."`;
/** 这一步只允许这些键（多一个 shell:、working-directory:、if: 等都要先改这里） */
const STEP_KEYS = ["name", "id", "continue-on-error", "timeout-minutes", "env", "run"];
const SELF = "src/lib/release/__tests__/ci-openspec-gate.test.ts";

const ci = read(".github/workflows/ci.yml").replace(/\r\n/g, "\n");
const lines = ci.split("\n");
/** 不是注释的行（去掉首尾空白） */
const code = (text: string) => text.split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));

/** 取出 `id: <id>` 所在的那一步（从它的 `- name:` 到下一个 `- name:`） */
function stepBlock(id: string): string[] | null {
  const idAt = lines.findIndex((l) => l.trim() === `id: ${id}`);
  if (idAt < 0) return null;
  let start = idAt;
  while (start > 0 && !/^\s+- name:/.test(lines[start])) start -= 1;
  let end = idAt + 1;
  while (end < lines.length && !/^\s+- name:/.test(lines[end])) end += 1;
  return lines.slice(start, end);
}
/** `run: |` 块里不是注释的行 */
function runBlock(step: string[]): string[] {
  const at = step.findIndex((l) => l.trim() === "run: |");
  if (at < 0) return [];
  const indent = (l: string) => l.length - l.trimStart().length;
  const base = indent(step[at]);
  const body: string[] = [];
  for (const l of step.slice(at + 1)) {
    if (l.trim() && indent(l) <= base) break;
    body.push(l);
  }
  return code(body.join("\n"));
}

console.log("\n▶ CHAIN-4d CI 主规格严格校验");
const step = stepBlock("openspec_specs");
const stepCode = step ? code(step.join("\n")) : [];
ok(!!step && stepCode[0] === `- name: ${STEP_NAME}`, `ci.yml 有「${STEP_NAME}」这一步（id: openspec_specs）`, step);
ok(JSON.stringify(step ? runBlock(step) : []) === JSON.stringify(RUN_LINES), "run 块逐行相同：从锁文件装、不跑安装脚本、--specs --strict --no-interactive、失败时 ::error:: 并 exit 1（加 || true、; exit 0 都会变红）", step && runBlock(step));
ok(stepCode.includes('OPENSPEC_TELEMETRY: "0"') && stepCode.includes('DO_NOT_TRACK: "1"'), "这一步关遥测与版本检查（不外发数据）");
{
  // 这一步的直接键与 env 都做白名单：加 shell: 'exit 0'、NODE_OPTIONS 改退出码之类都会变红
  const keyIndent = step ? step[0].indexOf("- name:") + 2 : 0;
  const keys = (step ?? []).filter((l, i) => !l.trim().startsWith("#") && (i === 0 ? true : l.length - l.trimStart().length === keyIndent && /^[\w-]+:/.test(l.trim()))).map((l) => l.trim().replace(/^- /, "").split(":")[0]);
  ok(JSON.stringify(keys) === JSON.stringify(STEP_KEYS), `这一步只有 ${STEP_KEYS.join(" / ")} 这几个键`, keys);
  const envAt = (step ?? []).findIndex((l) => l.trim() === "env:");
  const envLines = envAt < 0 ? [] : (step ?? []).slice(envAt + 1).filter((l, i, arr) => arr.slice(0, i + 1).every((x) => x.length - x.trimStart().length > keyIndent)).map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
  ok(JSON.stringify(envLines) === JSON.stringify(['OPENSPEC_TELEMETRY: "0"', 'DO_NOT_TRACK: "1"']), "env 恰好是这两项（不许再加 NODE_OPTIONS 等）", envLines);
}
ok(!!step && !/secrets\.|github\.token|GITHUB_TOKEN/.test(step.join("\n")), "这一步不用任何仓库机密与 GitHub 令牌");
ok(stepCode.includes("continue-on-error: true") && stepCode.includes("timeout-minutes: 5"), "continue-on-error: true（与 Typecheck / Unit tests / build 同一写法，最后统一判定）；timeout-minutes: 5");
ok(!lines.some((l) => !l.trim().startsWith("#") && /npx\b[^\n]*openspec/.test(l)), "ci.yml 不再用 npx 现装 OpenSpec（依赖树不锁）");
const typecheckAt = lines.findIndex((l) => l.trim() === "id: typecheck"), specsAt = lines.findIndex((l) => l.trim() === "id: openspec_specs"), testCiAt = lines.findIndex((l) => l.trim() === "id: test_ci");
ok(typecheckAt > 0 && typecheckAt < specsAt && specsAt < testCiAt, "位置：Typecheck 之后、Unit tests (CI subset) 之前");
ok(lines.some((l) => l.trim() === 'echo "openspec_specs=${{ steps.openspec_specs.outcome }}"'), "结果写进 Publish step outcomes");
const failAt = lines.findIndex((l) => l.trim() === "- name: Fail job if any required check failed");
const failStep = failAt >= 0 ? lines.slice(failAt) : [];
const ifStart = failStep.findIndex((l) => l.trim().startsWith("if ["));
const ifEnd = failStep.findIndex((l, i) => i >= ifStart && l.includes("; then"));
const condition = ifStart >= 0 && ifEnd >= ifStart ? code(failStep.slice(ifStart, ifEnd + 1).join("\n")) : [];
ok(condition.some((l) => l.includes('[ "${{ steps.openspec_specs.outcome }}" != "success" ]')), "是 Fail job 的必过条件之一（注释掉的不算）", condition);
ok(failStep.slice(1, 3).some((l) => l.trim() === "if: always()"), "Fail job 照旧 always() 执行");
ok(code(failStep.join("\n")).includes(SUCCESS), "成功时的最后一句写上 openspec specs");
ok(code(failStep.join("\n")).includes(GATE_LINE), "失败时的说明逐字写上 OpenSpec gate 与步名");
{
  // 把 Fail job 的 run 块抽出来，代入各步结果真跑一遍 bash：条件里的 || 改成 &&、插 exit 0、加 && false 都会被抓到
  const failStepBlock = failAt >= 0 ? failStep.slice(0, failStep.findIndex((l, i) => i > 0 && /^\s+- name:/.test(l)) >>> 0 || failStep.length) : [];
  ok(!code(failStepBlock.join("\n")).some((l) => l.startsWith("continue-on-error")), "Fail job 自己没有 continue-on-error");
  const script = runBlock(failStepBlock).join("\n");
  const runWith = (specs: string, others = "success") => {
    const filled = script.replace(/\$\{\{ steps\.(\w+)\.outcome \}\}/g, (_, id: string) => (id === "openspec_specs" ? specs : id === "lint_log" ? "failure" : others));
    try {
      execFileSync("bash", ["-e", "-c", filled], { stdio: "pipe" });
      return 0;
    } catch (e) {
      return (e as { status?: number }).status ?? 1;
    }
  };
  ok(script.length > 0 && runWith("success") === 0, "代入全部成功：Fail job 以 0 结束");
  ok(runWith("failure") !== 0 && runWith("skipped") !== 0 && runWith("cancelled") !== 0, "代入 openspec_specs = failure / skipped / cancelled：Fail job 都以非 0 结束");
}

console.log("\n▶ CHAIN-4d OpenSpec 版本与依赖锁");
const pkg = JSON.parse(read("ci/openspec/package.json")) as { private?: boolean; dependencies?: Record<string, string>; scripts?: unknown };
ok(pkg.private === true && JSON.stringify(pkg.dependencies) === JSON.stringify({ "@fission-ai/openspec": VERSION }) && pkg.scripts === undefined, `ci/openspec/package.json 只依赖 @fission-ai/openspec ${VERSION}（精确版本、私有、无脚本）`);
const lock = existsSync(path.join(root, "ci/openspec/package-lock.json")) ? (JSON.parse(read("ci/openspec/package-lock.json")) as { lockfileVersion?: number; packages?: Record<string, { version?: string; resolved?: string; integrity?: string; hasInstallScript?: boolean }> }) : null;
const entries = Object.entries(lock?.packages ?? {}).filter(([k]) => k !== "");
ok(!!lock && (lock.lockfileVersion ?? 0) >= 2 && lock.packages?.["node_modules/@fission-ai/openspec"]?.version === VERSION, `锁文件存在，锁的是 @fission-ai/openspec ${VERSION}`);
const tarballOk = ([key, v]: [string, { version?: string; resolved?: string; integrity?: string }]) => {
  const name = key.slice(key.lastIndexOf("node_modules/") + "node_modules/".length);
  const base = name.split("/").pop();
  return !!v.integrity?.startsWith("sha512-") && v.resolved === `https://registry.npmjs.org/${name}/-/${base}-${v.version}.tgz`;
};
ok(entries.length > 0 && entries.every(tarballOk), `锁文件里每个包（${entries.length} 个）都有 sha512 哈希、下载地址与包名和版本对得上、来自 npm 官方源`, entries.filter((e) => !tarballOk(e)).map(([k]) => k));
ok(entries.every(([, v]) => !v.hasInstallScript), "锁文件里没有带安装脚本的包（CI 另外用 --ignore-scripts）");
ok(read("CLAUDE.md").includes(`@fission-ai/openspec@${VERSION}`), "版本与 CLAUDE.md 的项目事实一致");
ok(read(".gitignore").split("\n").some((l) => l.trim() === "/ci/openspec/node_modules"), "ci/openspec/node_modules 不进仓库");
// 只数 OpenSpec 真会校验的位置：openspec/specs/<域>/…/spec.md，跳过点目录、根层的 spec.md 与软链
const specCount = (function count(dir: string, depth: number): number {
  return readdirSync(dir, { withFileTypes: true }).reduce((n, e) => {
    if (e.name.startsWith(".") || lstatSync(path.join(dir, e.name)).isSymbolicLink()) return n;
    if (e.isDirectory()) return n + count(path.join(dir, e.name), depth + 1);
    return n + (e.name === "spec.md" && depth >= 1 ? 1 : 0);
  }, 0);
})(path.join(root, "openspec/specs"), 0);
ok(specCount > 0, `openspec/specs 下有主规格（${specCount} 份；一份都没有时 OpenSpec 会打印 No items found 并以 0 退出）`);

console.log("\n▶ CHAIN-4d 测试注册");
ok(code(read("scripts/test-all.sh")).some((l) => l.includes(`npx tsx ${SELF}`)) && code(read("scripts/test-ci-unit.sh")).some((l) => l === `npx tsx ${SELF}`), "本测试注册进 test-all.sh 与 test-ci-unit.sh（注释掉的不算）");

console.log(`\nCHAIN-4d CI 主规格严格校验: ${pass} 通过, ${fail} 失败`);
if (fail > 0) process.exit(1);
