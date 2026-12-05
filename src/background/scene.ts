// 后台：场景插件。PvZ 杂交版——用户在面板里填了主播当前的工坊关卡号后（超过 30 分钟没开新题就自动清掉）：
// - 每道新开的题记下当时的关卡、第几次尝试和关卡数据（逻辑库的关卡特征、数据页都用它）；
// - 「跑盘」模式下每轮结算后重新取一次关卡数据，下一轮用最新的；「收集」模式只在填关卡号时取一次。
import {
  loadPvzCurrent,
  loadPvzLevel,
  loadPvzTags,
  loadSettings,
  onStorageChanged,
  removePvzTags,
  savePvzCurrent,
  savePvzLevel,
  savePvzTags,
} from '../app/storage';
import { nextAttempt, parsePvzLevelPage, renumberAttempts, splitIdle, pvzLevelUrl, type PvzLevel, type PvzTag } from '../domain/pvz';
import { ProphetStatus, type Prophet } from '../domain/types';
import type { PvzRequest, PvzResult } from '../domain/pvzMessages';

interface RoomRef {
  anchorUid: number;
}

/** 跑盘模式下同一关卡两次取数据至少隔这么久（一轮两道题会先后结算） */
const REFRESH_GAP_MS = 30_000;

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
    fetchedAt.set(id, Date.now());
    return level;
  })().finally(() => fetching.delete(id));
  fetching.set(id, job);
  return job;
}

// 每个主播已记下的题（读一次后放在内存；别处改了 pvz:tag 就作废重读）
const tagCache = new Map<number, Map<string, PvzTag>>();
const ownWrites = new Set<string>();
/** 每个主播已经见过结算的题：新结算的才触发重新取数据 */
const settledSeen = new Map<number, Set<string>>();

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

  // 新结算的题（记过关卡的）：跑盘模式下重新取关卡数据
  const settledNow = prophets.filter((p) => p.status === ProphetStatus.Settled).map((p) => p.id);
  const seen = settledSeen.get(room.anchorUid);
  if (!seen) settledSeen.set(room.anchorUid, new Set(settledNow));
  else {
    const fresh = settledNow.filter((id) => !seen.has(id) && tags.has(id));
    for (const id of settledNow) seen.add(id);
    const stale = !info || Date.now() - (fetchedAt.get(cur.level) ?? 0) > REFRESH_GAP_MS;
    if (cur.mode === 'run' && fresh.length && stale) info = await fetchPvzLevel(cur.level).catch(() => info);
  }
  if (!info) info = await fetchPvzLevel(cur.level).catch(() => null);

  // 给新开的题记下关卡（填关卡号之前开的题不算；从历史补回来的题没有开题时间，也不算——那是列表里早就有过的题）
  const session = [...tags.values()].filter((t) => t.session === cur.since && t.level === cur.level);
  const added: PvzTag[] = [];
  let snapshot: PvzTag['info'] = null;
  if (info) {
    const { fetchedAt: _fetched, ...rest } = info;
    snapshot = rest;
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
