// 后台：AI 模拟盘的结算和自动模拟下注。
// - 结算：每次拿到某主播的最新题目（追踪直播间的记录、页面上的刷新、定时检查），把这个主播未结算的单按结果算盈亏。
// - 自动模拟：设置里打开「自动模拟下注」后，看到新的进行中题目就让接入的模型自己分析、选因子、调用 paper_bet。
import { fetchNavWbi, fetchProphets } from '../api/endpoints';
import { runChat, type RunTool } from '../ai/chat';
import { loadPaper, loadSettings, savePaper } from '../app/storage';
import { fixGains, settlePaper, type PaperBet } from '../domain/paper';
import { ProphetStatus, type Prophet } from '../domain/types';
import { runTool } from './mcp';
import { expandProphets } from './vanished';

export interface RoomRef {
  anchorUid: number;
  roomId: number;
  anchorName: string;
}

/** 正在让 AI 决定的题（同一题不重复触发） */
const deciding = new Set<string>();

/** 拿到某主播最新的题目：结算这个主播未结算的单，必要时触发自动模拟 */
export async function observeProphets(room: RoomRef, prophets: readonly Prophet[]): Promise<void> {
  const nowSec = Math.floor(Date.now() / 1000);
  const all = await loadPaper();
  const open = all.filter((b) => b.status === 'open' && b.anchorUid === room.anchorUid);
  const changed = [...settlePaper(open, prophets, nowSec), ...fixGains(all)];
  if (changed.length) await savePaper(changed);

  const s = await loadSettings();
  if (!s.autoPaper || !s.allowPaperBet || !s.ai.apiKey || !s.ai.model) return;
  const decided = new Set(all.filter((b) => !b.real).map((b) => b.id));
  // 离截止至少 20 秒，否则来不及分析
  const fresh = prophets.filter(
    (p) => p.status === ProphetStatus.Ongoing && p.countDown - nowSec > 20 && !decided.has(p.id) && !deciding.has(p.id),
  );
  if (fresh.length) void autoDecide(room, fresh);
}

async function autoDecide(room: RoomRef, prophets: Prophet[]): Promise<void> {
  for (const p of prophets) deciding.add(p.id);
  const nowSec = Math.floor(Date.now() / 1000);
  const list = prophets
    .map(
      (p) =>
        `- prophet_id ${p.id}：「${p.question}」A=${p.answerA || '能'}，B=${p.answerB || '不能'}，门票 ${p.ticket}，现在人数 A ${p.countA} : B ${p.countB}，还剩 ${p.countDown - nowSec} 秒`,
    )
    .join('\n');
  const prompt = [
    `【自动模拟下注】${room.anchorName || '主播'} 的直播间（room_id ${room.roomId}）出了新题：`,
    list,
    '',
    '像量化交易一样自己做决定，不花真硬币：',
    '1. list_factors 看逻辑库；get_paper_bets 看你之前模拟盘的成绩。',
    '2. 用 run_strategy（带 room_id、anchor_name；用 use_factors / extra_rules 比较不同因子组合）找出在这个主播历史上真正有效的因子。',
    '3. 有可能的话可以写新规则：先用 extra_rules 回测，确实有效、且有编辑逻辑库的权限时再 save_factor 保存。',
    '4. 每道题都必须调用一次 paper_bet：side 选 A、B 或 SKIP（没有优势就 SKIP），factors 填依据的因子 id，reason 写一两句理由。',
    '时间有限，工具调用尽量少。绝对不要调用 place_bet。最后用一句话总结。',
  ].join('\n');
  // 这一轮由自动模拟记下的单；别人（对话里的 AI、MCP）先记的单不归它
  const recorded = new Set<string>();
  const run: RunTool = async (name, args) => {
    if (name === 'place_bet') throw new Error('自动模拟时不能真实下注');
    if (name === 'paper_bet') {
      // 分析途中用户关掉了自动模拟：不再下单
      if (!(await loadSettings()).autoPaper) throw new Error('用户已经关闭自动模拟下注，不要再下单');
      const result = await runTool(name, args);
      recorded.add(String(args.prophet_id ?? ''));
      return result;
    }
    return runTool(name, args);
  };
  try {
    const s = await loadSettings();
    const text = await runChat(
      s.ai,
      [{ role: 'user', content: prompt }],
      { roomId: room.roomId, anchorName: room.anchorName },
      run,
      () => {},
      AbortSignal.timeout(180_000),
    );
    await markAuto(room, prophets, text, recorded);
  } catch (e) {
    await markAuto(room, prophets, `自动分析失败：${e instanceof Error ? e.message : String(e)}`, recorded);
  } finally {
    for (const p of prophets) deciding.delete(p.id);
  }
}

/**
 * 这批题里自动模拟记下的单标成自动；没人记过的补一笔「跳过」，免得下次再触发。
 * 别人先记的单保持原样；用户中途关掉了自动模拟就不补「跳过」。
 */
async function markAuto(room: RoomRef, prophets: Prophet[], text: string, recorded: ReadonlySet<string>): Promise<void> {
  const byId = new Map((await loadPaper()).filter((b) => !b.real).map((b) => [b.id, b]));
  const stillOn = (await loadSettings()).autoPaper;
  const nowSec = Math.floor(Date.now() / 1000);
  const changes: PaperBet[] = [];
  for (const p of prophets) {
    const old = byId.get(p.id);
    if (old) {
      if (recorded.has(p.id)) changes.push({ ...old, auto: true });
      continue;
    }
    if (!stillOn) continue;
    changes.push({
      id: p.id,
      real: false,
      auto: true,
      anchorUid: room.anchorUid,
      roomId: room.roomId,
      anchorName: room.anchorName,
      question: p.question,
      answerA: p.answerA,
      answerB: p.answerB,
      ticket: p.ticket,
      side: 0,
      factors: [],
      reason: text.slice(0, 500),
      at: nowSec,
      countsAtBet: { a: p.countA, b: p.countB },
      status: 'skip',
    });
  }
  await savePaper(changes);
}

/** 定时检查：还有未结算的单就去拉对应主播的题目 */
export async function settleStale(): Promise<void> {
  const open = (await loadPaper()).filter((b) => b.status === 'open');
  if (!open.length) return;
  const { uid } = await fetchNavWbi();
  if (!uid) return;
  const rooms = new Map(open.map((b) => [b.anchorUid, { anchorUid: b.anchorUid, roomId: b.roomId, anchorName: b.anchorName }]));
  for (const room of rooms.values()) {
    try {
      const { prophets } = await fetchProphets(room.anchorUid, uid);
      await observeProphets(room, await expandProphets(room.anchorUid, uid, prophets));
    } catch {
      // 网络失败下次再试
    }
  }
}
