#!/usr/bin/env node
import path from 'node:path';
import { exec } from 'node:child_process';
import { mkdir } from 'node:fs/promises';

import { scanProjects } from './lib/scanner.mjs';
import { aggregate } from './lib/aggregator.mjs';
import { renderTerminal, renderHtml } from './lib/renderer.mjs';
import { resolveClaudeRoot, listCandidateRoots } from './lib/paths.mjs';

// 默认产物落到调用方当前工作目录, 不污染全局包安装目录
const DEFAULT_OUT = path.join(process.cwd(), 'claude-token-report.html');

function parseArgs(argv) {
  const args = { root: null, out: DEFAULT_OUT, open: false, json: null };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--root') args.root = argv[++i];
    else if (a === '--out') args.out = argv[++i];
    else if (a === '--open') args.open = true;
    else if (a === '--json') args.json = argv[++i];
    else if (a === '-h' || a === '--help') args.help = true;
    else if (a === '--list-roots') args.listRoots = true;
  }
  return args;
}

function printHelp() {
  console.log(`Claude Token 大盘小工具

用法: node index.mjs [选项]

选项:
  --root <dir>     扫描根目录, 不传则按以下顺序自动发现:
                   1. 环境变量 CLAUDE_CONFIG_DIR/projects
                   2. ~/.claude/projects  (跨平台: Windows / macOS / Linux)
  --out  <path>   HTML 输出路径, 默认 dist/report.html
  --open           生成后用系统默认浏览器打开
  --json <path>    额外导出聚合 JSON
  --list-roots     仅打印自动发现的候选目录后退出
  -h, --help       本帮助
`);
}

function openInBrowser(filePath) {
  const platform = process.platform;
  let cmd;
  // 三大平台分别走系统默认 opener
  if (platform === 'win32') cmd = `start "" "${filePath}"`;
  else if (platform === 'darwin') cmd = `open "${filePath}"`;
  else cmd = `xdg-open "${filePath}"`;
  exec(cmd, err => {
    if (err) console.warn('[WARN] 自动打开失败,请手动打开:', filePath);
  });
}

function printCandidates(candidates) {
  for (let i = 0; i < candidates.length; i++) {
    const c = candidates[i];
    console.log(`  [${i + 1}] ${c.path}   <- ${c.source}`);
  }
}

async function main() {
  const args = parseArgs(process.argv);
  if (args.help) { printHelp(); return; }

  if (args.listRoots) {
    console.log('[INFO] 候选 Claude root (按优先级):');
    printCandidates(listCandidateRoots(args.root));
    return;
  }

  const { resolved, candidates } = await resolveClaudeRoot(args.root);
  if (!resolved) {
    console.error('[FAIL] 未找到任何可用的 Claude 项目目录,以下候选都不存在:');
    printCandidates(candidates);
    console.error('\n请通过 --root <dir> 指定,或设置环境变量 CLAUDE_CONFIG_DIR。');
    process.exit(2);
  }

  console.log(`[INFO] 平台: ${process.platform} | 使用 root: ${resolved.path}  (${resolved.source})`);
  const t0 = Date.now();
  const records = await scanProjects(resolved.path);
  const t1 = Date.now();
  console.log(`[INFO] 扫描完成, 提取 ${records.length} 条 assistant usage, 耗时 ${t1 - t0}ms`);

  if (records.length === 0) {
    console.error('[WARN] 没有找到任何带 usage 的记录, 确认 root 是否正确');
    return;
  }

  const agg = aggregate(records);

  console.log('\n' + renderTerminal(agg) + '\n');

  const outAbs = path.resolve(args.out);
  await mkdir(path.dirname(outAbs), { recursive: true });
  await renderHtml(agg, outAbs);
  console.log(`[INFO] HTML 大盘已生成: ${outAbs}`);

  if (args.json) {
    const jsonAbs = path.resolve(args.json);
    await mkdir(path.dirname(jsonAbs), { recursive: true });
    const { writeFile } = await import('node:fs/promises');
    await writeFile(jsonAbs, JSON.stringify(agg, null, 2), 'utf8');
    console.log(`[INFO] JSON 数据已写入: ${jsonAbs}`);
  }

  args.out = outAbs;

  if (args.open) openInBrowser(args.out);
}

main().catch(err => {
  console.error('[FAIL]', err.stack ?? err);
  process.exit(1);
});
