/**
 * 聚合层: 把扫描出的 usage record 切成多种维度。
 * 时间维度按本地时区计算 day key, 周一为周首。
 */

const EMPTY_TOKENS = () => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0, count: 0 });

function addTokens(target, src) {
  target.input += src.input;
  target.output += src.output;
  target.cacheRead += src.cacheRead;
  target.cacheWrite += src.cacheWrite;
  target.total += src.input + src.output + src.cacheRead + src.cacheWrite;
  target.count += 1;
}

function dayKey(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function monthKey(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

function weekKey(date) {
  // ISO 8601 周一为第一天
  const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil((((d - yearStart) / 86400000) + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

function formatDurationMs(ms) {
  if (!Number.isFinite(ms) || ms < 0) return '0s';
  const sec = Math.floor(ms / 1000);
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  const parts = [];
  if (h) parts.push(`${h}h`);
  if (m) parts.push(`${m}m`);
  parts.push(`${s}s`);
  return parts.join('');
}

export function aggregate(records) {
  const overall = EMPTY_TOKENS();
  const byDay = new Map();
  const byWeek = new Map();
  const byMonth = new Map();
  const bySession = new Map();
  const byModel = new Map();
  const byProject = new Map();
  const byAgent = new Map(); // 主会话 vs 子代理

  let minTs = Infinity;
  let maxTs = -Infinity;

  for (const r of records) {
    if (!r.timestamp) continue;
    const t = Date.parse(r.timestamp);
    if (!Number.isFinite(t)) continue;
    const dt = new Date(t);
    if (t < minTs) minTs = t;
    if (t > maxTs) maxTs = t;

    addTokens(overall, r.tokens);

    // 时间桶
    const dk = dayKey(dt);
    if (!byDay.has(dk)) byDay.set(dk, EMPTY_TOKENS());
    addTokens(byDay.get(dk), r.tokens);

    const wk = weekKey(dt);
    if (!byWeek.has(wk)) byWeek.set(wk, EMPTY_TOKENS());
    addTokens(byWeek.get(wk), r.tokens);

    const mk = monthKey(dt);
    if (!byMonth.has(mk)) byMonth.set(mk, EMPTY_TOKENS());
    addTokens(byMonth.get(mk), r.tokens);

    // 会话桶
    const sid = r.sessionId ?? 'unknown';
    if (!bySession.has(sid)) {
      bySession.set(sid, {
        sessionId: sid,
        projectName: deriveProjectName(r),
        cwd: r.cwd,
        firstTs: t,
        lastTs: t,
        models: new Set(),
        subAgentTokens: EMPTY_TOKENS(),
        mainTokens: EMPTY_TOKENS(),
        timeline: [], // 每条 assistant 消息的明细
        ...EMPTY_TOKENS(),
      });
    }
    const sess = bySession.get(sid);
    if (t < sess.firstTs) sess.firstTs = t;
    if (t > sess.lastTs) sess.lastTs = t;
    sess.models.add(r.model);
    addTokens(sess, r.tokens);
    if (r.isSidechain) {
      addTokens(sess.subAgentTokens, r.tokens);
    } else {
      addTokens(sess.mainTokens, r.tokens);
    }
    const recTotal = r.tokens.input + r.tokens.output + r.tokens.cacheRead + r.tokens.cacheWrite;
    sess.timeline.push({
      t,
      input: r.tokens.input,
      output: r.tokens.output,
      cacheRead: r.tokens.cacheRead,
      cacheWrite: r.tokens.cacheWrite,
      total: recTotal,
      model: r.model,
      isSidechain: r.isSidechain,
      agentType: r.agentType ?? null,
    });

    // 模型桶
    if (!byModel.has(r.model)) byModel.set(r.model, EMPTY_TOKENS());
    addTokens(byModel.get(r.model), r.tokens);

    // 项目桶
    const pkey = deriveProjectName(r);
    if (!byProject.has(pkey)) byProject.set(pkey, EMPTY_TOKENS());
    addTokens(byProject.get(pkey), r.tokens);

    // 主 vs 子
    const akey = r.isSidechain ? 'subagent' : 'main';
    if (!byAgent.has(akey)) byAgent.set(akey, EMPTY_TOKENS());
    addTokens(byAgent.get(akey), r.tokens);
  }

  // 会话列表后处理
  const sessions = [...bySession.values()].map(s => {
    // timeline 按时间升序
    const timeline = s.timeline
      .sort((a, b) => a.t - b.t)
      .map(p => ({
        t: new Date(p.t).toISOString(),
        input: p.input,
        output: p.output,
        cacheRead: p.cacheRead,
        cacheWrite: p.cacheWrite,
        total: p.total,
        model: p.model,
        isSidechain: p.isSidechain,
        agentType: p.agentType,
      }));
    return {
      sessionId: s.sessionId,
      projectName: s.projectName,
      cwd: s.cwd,
      firstTs: new Date(s.firstTs).toISOString(),
      lastTs: new Date(s.lastTs).toISOString(),
      durationMs: s.lastTs - s.firstTs,
      durationLabel: formatDurationMs(s.lastTs - s.firstTs),
      models: [...s.models],
      input: s.input,
      output: s.output,
      cacheRead: s.cacheRead,
      cacheWrite: s.cacheWrite,
      total: s.total,
      messageCount: s.count,
      mainTokens: s.mainTokens,
      subAgentTokens: s.subAgentTokens,
      timeline,
    };
  });

  // 会话总耗时(各会话 first-last 相加)
  const totalSessionDurationMs = sessions.reduce((acc, s) => acc + s.durationMs, 0);

  // 时间区间(首个 -> 末个 record)
  const spanMs = Number.isFinite(minTs) ? maxTs - minTs : 0;

  return {
    generatedAt: new Date().toISOString(),
    overall,
    span: {
      firstTs: Number.isFinite(minTs) ? new Date(minTs).toISOString() : null,
      lastTs: Number.isFinite(maxTs) ? new Date(maxTs).toISOString() : null,
      spanMs,
      spanLabel: formatDurationMs(spanMs),
    },
    totalSessions: sessions.length,
    totalSessionDurationMs,
    totalSessionDurationLabel: formatDurationMs(totalSessionDurationMs),
    byDay: sortMapToArray(byDay),
    byWeek: sortMapToArray(byWeek),
    byMonth: sortMapToArray(byMonth),
    byModel: mapToEntries(byModel),
    byProject: mapToEntries(byProject),
    byAgent: mapToEntries(byAgent),
    sessions: sessions.sort((a, b) => b.total - a.total),
  };
}

function deriveProjectName(r) {
  if (r.cwd) return r.cwd;
  if (r.sourceFile) {
    // 从路径推断 projectName: ~/.claude/projects/<projectName>/...
    const m = r.sourceFile.match(/projects[\\/]([^\\/]+)/);
    if (m) return m[1];
  }
  return 'unknown';
}

function sortMapToArray(map) {
  return [...map.entries()]
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .map(([key, v]) => ({ key, ...v }));
}

function mapToEntries(map) {
  return [...map.entries()]
    .map(([key, v]) => ({ key, ...v }))
    .sort((a, b) => b.total - a.total);
}

export { formatDurationMs };
