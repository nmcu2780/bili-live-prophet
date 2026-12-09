import { describe, expect, it } from 'vitest';
import { DANMU_AFTER_MS, DANMU_BEFORE_MS, DanmuGate, parseDanmu } from '../src/domain/danmu';

const ROOM = 1000;
const ANCHOR = 42;

/** 按 DANMU_MSG 的位置拼一条 info */
function msg(opts: { text?: string; uid?: number; crc?: string; admin?: number; medal?: unknown[]; guard?: number; kind?: number }) {
  const meta = [0, 1, 25, 0xffffff, 1_700_000_000_123, 0, 0, opts.crc ?? 'abcd1234', 0, opts.kind ?? 0, 0, '', 0];
  return {
    cmd: 'DANMU_MSG:4:0:2:2:2:0',
    info: [meta, opts.text ?? '过了过了', [opts.uid ?? 7, '某人', opts.admin ?? 0], opts.medal ?? [], [10], '', 0, opts.guard ?? 0],
  };
}

describe('parseDanmu', () => {
  it('取出文字、时间、房管和大航海，发送者用 UID', () => {
    const d = parseDanmu(msg({ admin: 1, guard: 3 }), ROOM, ANCHOR)!;
    expect(d).toMatchObject({ room: ROOM, t: 1_700_000_000_123, text: '过了过了', admin: true, guard: 3, kind: 0 });
    expect(d.senderKey).toBe('u7');
  });

  it('只认本直播间的粉丝牌（按房间号或主播 UID）', () => {
    const own = [12, '牌子', '主播', ROOM];
    const byAnchor = [9, '牌子', '主播', 1, 0, 0, 0, 0, 0, 0, 0, 0, ANCHOR];
    const other = [20, '别家', '别的主播', 2, 0, 0, 0, 0, 0, 0, 0, 0, 99];
    expect(parseDanmu(msg({ medal: own }), ROOM, ANCHOR)!.medal).toBe(12);
    expect(parseDanmu(msg({ medal: byAnchor }), ROOM, ANCHOR)!.medal).toBe(9);
    expect(parseDanmu(msg({ medal: other }), ROOM, ANCHOR)!.medal).toBe(0);
  });

  it('UID 被隐藏时用 CRC32 区分发送者', () => {
    expect(parseDanmu(msg({ uid: 0 }), ROOM, ANCHOR)!.senderKey).toBe('cabcd1234');
  });

  it('不是弹幕或没有文字时返回 null', () => {
    expect(parseDanmu({ cmd: 'SEND_GIFT', info: [] }, ROOM, ANCHOR)).toBeNull();
    expect(parseDanmu(msg({ text: '' }), ROOM, ANCHOR)).toBeNull();
    expect(parseDanmu(null, ROOM, ANCHOR)).toBeNull();
  });
});

describe('DanmuGate：只在有预言时采', () => {
  const MIN = 60_000;
  const d = (t: number) => ({ t });

  it('没有预言时不存；开题时补存开题前 3 分钟的弹幕', () => {
    const g = new DanmuGate<{ t: number }>();
    expect(g.offer(d(0), 0)).toBe(false);
    expect(g.offer(d(5 * MIN), 5 * MIN)).toBe(false);
    expect(g.observe(false, 6 * MIN)).toEqual([]);
    // 8 分钟开题：只补 5 分钟那条（0 分钟那条超过 3 分钟）
    expect(g.observe(true, 8 * MIN)).toEqual([d(5 * MIN)]);
    expect(g.offer(d(9 * MIN), 9 * MIN)).toBe(true);
  });

  it('最后一道结算后再采 5 分钟，之后停', () => {
    const g = new DanmuGate<{ t: number }>();
    g.observe(true, 0);
    g.observe(false, 10 * MIN);
    expect(g.offer(d(10 * MIN + DANMU_AFTER_MS - 1), 10 * MIN + DANMU_AFTER_MS - 1)).toBe(true);
    expect(g.offer(d(10 * MIN + DANMU_AFTER_MS), 10 * MIN + DANMU_AFTER_MS)).toBe(false);
  });

  it('结算后 5 分钟内又开新题：一直采，不重复补存', () => {
    const g = new DanmuGate<{ t: number }>();
    g.observe(true, 0);
    g.observe(false, MIN);
    expect(g.observe(true, 2 * MIN)).toEqual([]);
    g.observe(true, 2 * MIN + DANMU_AFTER_MS + DANMU_BEFORE_MS);
    expect(g.offer(d(20 * MIN), 20 * MIN)).toBe(true);
  });
});
