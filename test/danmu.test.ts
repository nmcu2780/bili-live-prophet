import { describe, expect, it } from 'vitest';
import { parseDanmu } from '../src/domain/danmu';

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
