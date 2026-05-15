import { createReadStream } from 'node:fs';
import { readdir, stat, readFile } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import path from 'node:path';

const SUBAGENTS_DIR = 'subagents';
const META_SUFFIX = '.meta.json';

/**
 * 解析单条 JSONL 记录,如果是 assistant 消息且带 usage,返回标准化 record。
 * 同一 message.id 多条流式分片,后续在 scanProjects 里按 id 去重。
 */
function extractUsageRecord(line, ctx) {
  let obj;
  try {
    obj = JSON.parse(line);
  } catch {
    return null;
  }
  if (obj.type !== 'assistant') return null;
  const msg = obj.message;
  if (!msg || !msg.usage) return null;
  const u = msg.usage;
  return {
    messageId: msg.id ?? null,
    requestId: obj.requestId ?? null,
    sessionId: obj.sessionId ?? ctx.sessionId,
    timestamp: obj.timestamp ?? null,
    model: msg.model ?? 'unknown',
    cwd: obj.cwd ?? ctx.cwd ?? null,
    gitBranch: obj.gitBranch ?? null,
    isSidechain: Boolean(obj.isSidechain),
    agentId: obj.agentId ?? null,
    agentType: obj.attributionAgent ?? ctx.agentType ?? null,
    tokens: {
      input: Number(u.input_tokens ?? 0),
      output: Number(u.output_tokens ?? 0),
      cacheRead: Number(u.cache_read_input_tokens ?? 0),
      cacheWrite: Number(u.cache_creation_input_tokens ?? 0),
    },
    sourceFile: ctx.sourceFile,
  };
}

async function readJsonlUsage(filePath, ctx) {
  const records = [];
  const stream = createReadStream(filePath, { encoding: 'utf8' });
  const rl = createInterface({ input: stream, crlfDelay: Infinity });
  for await (const line of rl) {
    if (!line) continue;
    const rec = extractUsageRecord(line, { ...ctx, sourceFile: filePath });
    if (rec) records.push(rec);
  }
  return records;
}

async function readMetaSafe(metaPath) {
  try {
    const text = await readFile(metaPath, 'utf8');
    return JSON.parse(text);
  } catch {
    return null;
  }
}

async function listEntries(dir) {
  try {
    return await readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }
}

async function scanSubagents(subagentsDir, mainCtx) {
  const records = [];
  const entries = await listEntries(subagentsDir);
  const jsonlFiles = entries.filter(e => e.isFile() && e.name.endsWith('.jsonl'));
  for (const f of jsonlFiles) {
    const filePath = path.join(subagentsDir, f.name);
    const metaPath = filePath.replace(/\.jsonl$/, META_SUFFIX);
    const meta = await readMetaSafe(metaPath);
    const ctx = {
      ...mainCtx,
      agentType: meta?.agentType ?? null,
    };
    const recs = await readJsonlUsage(filePath, ctx);
    records.push(...recs);
  }
  return records;
}

async function scanProjectDir(projectDir) {
  const records = [];
  const entries = await listEntries(projectDir);
  const projectName = path.basename(projectDir);

  for (const e of entries) {
    if (e.isFile() && e.name.endsWith('.jsonl')) {
      const filePath = path.join(projectDir, e.name);
      const sessionId = e.name.replace(/\.jsonl$/, '');
      const recs = await readJsonlUsage(filePath, {
        sessionId,
        projectName,
      });
      records.push(...recs);
    } else if (e.isDirectory()) {
      const subagentsDir = path.join(projectDir, e.name, SUBAGENTS_DIR);
      try {
        const st = await stat(subagentsDir);
        if (st.isDirectory()) {
          const recs = await scanSubagents(subagentsDir, {
            sessionId: e.name,
            projectName,
          });
          records.push(...recs);
        }
      } catch {
        // 没有 subagents 目录,跳过
      }
    }
  }
  return records;
}

/**
 * 扫描 ~/.claude/projects 下所有项目,提取所有 assistant usage 记录。
 * 按 message.id 去重(同一消息流式分片会被记录多次)。
 */
export async function scanProjects(rootDir) {
  const all = [];
  const entries = await listEntries(rootDir);
  for (const e of entries) {
    if (!e.isDirectory()) continue;
    if (e.name === 'memory') continue;
    const recs = await scanProjectDir(path.join(rootDir, e.name));
    all.push(...recs);
  }

  // 按 messageId 去重: 同 id 取 token 字段最大值(防止分片缺失数据)
  const dedup = new Map();
  let noIdCount = 0;
  for (const r of all) {
    const key = r.messageId ?? `__noid__${noIdCount++}`;
    const exist = dedup.get(key);
    if (!exist) {
      dedup.set(key, r);
      continue;
    }
    exist.tokens.input = Math.max(exist.tokens.input, r.tokens.input);
    exist.tokens.output = Math.max(exist.tokens.output, r.tokens.output);
    exist.tokens.cacheRead = Math.max(exist.tokens.cacheRead, r.tokens.cacheRead);
    exist.tokens.cacheWrite = Math.max(exist.tokens.cacheWrite, r.tokens.cacheWrite);
  }
  return [...dedup.values()];
}
