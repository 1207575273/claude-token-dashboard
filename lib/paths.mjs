import path from 'node:path';
import os from 'node:os';
import { access } from 'node:fs/promises';

/**
 * Claude Code 的项目目录解析:
 * - 优先级: 显式 --root > 环境变量 CLAUDE_CONFIG_DIR > 用户主目录 ~/.claude/projects
 * - os.homedir() 在 Windows/Mac/Linux 都能拿到正确的家目录, 无需写死路径
 * - 参考: github.com/anthropics/claude-code (CLAUDE_CONFIG_DIR 用于覆盖配置根)
 */

const ENV_CONFIG_DIR = 'CLAUDE_CONFIG_DIR';
const PROJECTS_SUBDIR = 'projects';

async function pathExists(p) {
  try {
    await access(p);
    return true;
  } catch {
    return false;
  }
}

/**
 * 列出本机所有候选 Claude root, 调用方可遍历找到第一个存在的。
 * 不直接接受 explicit 是为了让 index.mjs 在校验失败时清晰展示完整候选链。
 */
export function listCandidateRoots(explicit) {
  const list = [];
  if (explicit) {
    list.push({ path: explicit, source: 'CLI --root 参数' });
  }
  const envDir = process.env[ENV_CONFIG_DIR];
  if (envDir) {
    list.push({
      path: path.join(envDir, PROJECTS_SUBDIR),
      source: `环境变量 ${ENV_CONFIG_DIR}`,
    });
  }
  list.push({
    path: path.join(os.homedir(), '.claude', PROJECTS_SUBDIR),
    source: `默认 ~/.claude/${PROJECTS_SUBDIR} (${process.platform})`,
  });
  return list;
}

/**
 * 解析最终使用的 root: 返回首个存在的候选, 如全部不存在则返回 null + 候选列表。
 */
export async function resolveClaudeRoot(explicit) {
  const candidates = listCandidateRoots(explicit);
  for (const c of candidates) {
    if (await pathExists(c.path)) {
      return { resolved: c, candidates };
    }
  }
  return { resolved: null, candidates };
}
