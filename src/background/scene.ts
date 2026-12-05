// 后台：场景插件。PvZ 杂交版——用户在面板里填了主播当前的工坊关卡号后（超过 30 分钟没开新题就自动清掉）：
// - 每道新开的题记下当时的关卡、第几次尝试和关卡数据（逻辑库的关卡特征、数据页都用它）；
// - 记下这一关开打前的计数（base），之后的新增就是直播中（观众跟打）打出来的局；
// - 「跑盘」模式下每隔 REFRESH_GAP_MS 重新取一次，计数存成时间序列；「收集」模式只在填关卡号时取一次。
import {
  appendPvzSnap,
  loadPvzBase,
  loadPvzCurrent,
  loadPvzLevel,
  loadPvzSnaps,
  loadPvzTags,
  loadSettings,
  onStorageChanged,
  removePvzTags,
  savePvzBase,
  savePvzCurrent,
  savePvzLevel,
  savePvzTags,
} from '../app/storage';
import { nextAttempt, parsePvzLevelPage, renumberAttempts, splitIdle, pvzLevelUrl, type PvzCounts, type PvzLevel, type PvzSnap, type PvzTag } from '../domain/pvz';
import type { Prophet } from '../domain/types';
import type { PvzRequest, PvzResult } from '../domain/pvzMessages';

interface RoomRef {
  anchorUid: number;
}

/** 跑盘模式下多久重新取一次关卡数据（后台追踪每 10 秒送一次题目来，到点就取） */
const REFRESH_GAP_MS = 45_000;
/** 开打前的计数最多可以比这一段开始早这么久（填关卡号时取的那一份） */
const BASE_SLACK_SEC = 120;

const fetching = new Map<number, Promise<PvzLevel>>();
const fetchedAt = new Map<number, number>();

/** 从官网关卡页取关卡数据并存下；同一关卡同时只发一个请求 */
export function fetchPvzLevel(id: number): Promise<PvzLevel> {
  const running = fetching.get(id);
  if (running) return running;
  const job = (async () => {
    const res = await fetch(pvzLevelUrl(id), { credentials: 'omit' });
    if (res.status === 404) throw new Error(`官网没有 #${id} 这个关卡`);
    if (!res.ok) throw new Error(`官网返回 HTTP ${res.status}`);
    const level = parsePvzLevelPage(await res.text(), id, Math.floor(Date.now() / 1000));
    if (!level) throw new Error(`官网页面里没找到 #${id} 的关卡数据（可能改版了）`);
    await savePvzLevel(level);
    const { plays, completions, failures, abandons } = level;
    await appendPvzSnap(id, { t: level.fetchedAt, plays, completions, failures, abandons });
    return level;
  })().finally(() => {
    fetching.delete(id);
    // 失败也记时间：下次到点再试，不会每 10 秒打一次官网
    fetchedAt.set(id, Date.now());
  });
  fetching.set(id, job);
  return job;
}

const pick = ({ plays, completions, failures, abandons }: PvzCounts): PvzCounts => ({ plays, completions, failures, abandons });

// 每个主播已记下的题（读一次后放在内存；别处改了 pvz:tag 就作废重读）
const tagCache = new Map<number, Map<string, PvzTag>>();
const ownWrites = new Set<string>();

onStorageChanged((keys) => {
  for (const k of keys) {
    if (!k.startsWith('pvz:tag:')) continue;
    if (ownWrites.delete(k)) continue;
    tagCache.clear();
    return;
  }
});

async function tagsOf(anchorUid: number): Promise<Map<string, PvzTag>> {
  let m = tagCache.get(anchorUid);
  if (!m) {
    m = new Map((await loadPvzTags(anchorUid)).map((t) => [t.prophetId, t]));
    tagCache.set(anchorUid, m);
  }
  return m;
}

async function observe(room: RoomRef, prophets: readonly Prophet[]): Promise<void> {
  const settings = await loadSettings();
  if (settings.scenes[String(room.anchorUid)] !== 'pvz') return;
  const cur = await loadPvzCurrent(room.anchorUid);
  if (!cur) return;
  const tags = await tagsOf(room.anchorUid);
  let info = await loadPvzLevel(cur.level);

  // 这一段开打前的计数：在重新取数之前定下来，取已有数据里最早、又不早于这一段开始的那份
  // （定时取数的序列、这一段已记下的题带的数、存着的关卡数据）
  let base = await loadPvzBase(room.anchorUid, cur.since);
  if (!base) {
    const candidates: PvzSnap[] = (await loadPvzSnaps(cur.level)).filter((x) => x.t >= cur.since - BASE_SLACK_SEC);
    for (const t of tags.values()) {
      if (t.session === cur.since && t.level === cur.level && t.info) candidates.push({ ...pick(t.info), t: t.infoAt ?? t.t });
    }
    if (info && info.fetchedAt >= cur.since - BASE_SLACK_SEC) candidates.push({ ...pick(info), t: info.fetchedAt });
    const earliest = candidates.sort((a, b) => a.t - b.t)[0];
    if (earliest) {
      base = earliest;
      await savePvzBase(room.anchorUid, cur.since, base);
    }
  }

  // 跑盘模式定时重新取；收集模式只在没有、或数据比这一段还旧时取
  const outdated = !info || info.fetchedAt < cur.since - BASE_SLACK_SEC;
  const due = Date.now() - (fetchedAt.get(cur.level) ?? (info?.fetchedAt ?? 0) * 1000) > REFRESH_GAP_MS;
  if (outdated || (cur.mode === 'run' && due)) info = await fetchPvzLevel(cur.level).catch(() => info);
  // 刚填关卡号、之前没有数据：用这次取到的
  if (!base && info && info.fetchedAt >= cur.since - BASE_SLACK_SEC) {
    base = { ...pick(info), t: info.fetchedAt };
    await savePvzBase(room.anchorUid, cur.since, base);
  }

  // 给新开的题记下关卡（填关卡号之前开的题不算；从历史补回来的题没有开题时间，也不算——那是列表里早就有过的题）
  const session = [...tags.values()].filter((t) => t.session === cur.since && t.level === cur.level);
  const added: PvzTag[] = [];
  let snapshot: PvzTag['info'] = null;
  let infoAt: number | undefined;
  if (info) {
    const { fetchedAt: at, ...rest } = info;
    snapshot = rest;
    infoAt = at;
  }
  const open = prophets
    .filter((p) => p.pushTime > 0)
    .map((p) => ({ p, t: p.pushTime }))
    .filter(({ p, t }) => !tags.has(p.id) && t >= cur.since)
    .sort((a, b) => a.t - b.t);
  for (const { p, t } of open) {
    const tag: PvzTag = {
      prophetId: p.id,
      anchorUid: room.anchorUid,
      level: cur.level,
      session: cur.since,
      attempt: nextAttempt([...session, ...added], t),
      t,
      info: snapshot,
      ...(base ? { base } : {}),
      ...(infoAt ? { infoAt } : {}),
    };
    added.push(tag);
  }
  // 超过 30 分钟没开新题：那一关早就结束了（下播、换游戏、忘了填新关卡号）。
  // 之后开的题不属于那一关：误记进来的删掉；当前关卡也过期了就清掉，等用户填新的
  const sessions = new Map<number, PvzTag[]>();
  for (const t of [...tags.values(), ...added]) {
    const list = sessions.get(t.session);
    if (list) list.push(t);
    else sessions.set(t.session, [t]);
  }
  const stale = [...sessions.entries()].flatMap(([since, list]) => splitIdle(list, since).stale);
  if (stale.length) {
    const staleIds = new Set(stale.map((t) => t.prophetId));
    const wrong = stale.filter((t) => tags.has(t.prophetId));
    for (const t of wrong) {
      tags.delete(t.prophetId);
      ownWrites.add(`pvz:tag:${room.anchorUid}:${t.prophetId}`);
    }
    await removePvzTags(wrong);
    if (added.some((t) => staleIds.has(t.prophetId))) {
      await savePvzCurrent(room.anchorUid, null);
      return;
    }
  }
  // 每一段都按时间重新编号：修正以前按旧规则算错的次数（只改编号变了的）
  const bySession = new Map<number, PvzTag[]>();
  for (const t of [...tags.values(), ...added]) {
    const list = bySession.get(t.session);
    if (list) list.push(t);
    else bySession.set(t.session, [t]);
  }
  const fixed = [...bySession.values()].flatMap((list) => renumberAttempts(list));
  const write = new Map([...added, ...fixed].map((t) => [t.prophetId, t]));
  for (const t of write.values()) {
    tags.set(t.prophetId, t);
    ownWrites.add(`pvz:tag:${room.anchorUid}:${t.prophetId}`);
  }
  await savePvzTags([...write.values()]);
}

// 后台追踪和页面都会送题目来：按顺序处理，免得同一道题算两次
let chain: Promise<void> = Promise.resolve();
export function observeScene(room: RoomRef, prophets: readonly Prophet[]): Promise<void> {
  chain = chain.then(() => observe(room, prophets)).catch(() => {});
  return chain;
}

chrome.runtime.onMessage.addListener((msg: PvzRequest, _sender, reply: (r: PvzResult) => void) => {
  if (msg?.type !== 'pvz-fetch') return false;
  fetchPvzLevel(msg.level).then(
    (level) => reply({ ok: true, level }),
    (e: unknown) => reply({ ok: false, error: e instanceof Error ? e.message : String(e) }),
  );
  return true;
});
