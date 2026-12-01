import { describe, expect, it } from 'vitest';
import { md5 } from '../src/api/md5';
import { keyFromUrl, mixinKey, signWbi } from '../src/api/wbi';
import { decodeFrame, encodePacket, Op } from '../src/background/danmaku';
import { mergeRoomProphets, type RoomProphet } from '../src/domain/room';
import { DEFAULT_SETTINGS, fmtStake, normalizeSettings } from '../src/domain/settings';
import type { Prophet } from '../src/domain/types';

describe('md5', () => {
  it('RFC 1321 测试向量', () => {
    expect(md5('')).toBe('d41d8cd98f00b204e9800998ecf8427e');
    expect(md5('abc')).toBe('900150983cd24fb0d6963f7d28e17f72');
    expect(md5('12345678901234567890123456789012345678901234567890123456789012345678901234567890')).toBe(
      '57edf4a22be3c955ac49da2e2107b67a',
    );
    expect(md5('中文')).toBe('a7bac2239fcdcb3a067903d8077c4a07');
  });
});

describe('WBI 签名', () => {
  // B 站社区文档（SocialSisterYi/bilibili-API-collect）给出的示例
  const img = 'https://i0.hdslb.com/bfs/wbi/7cd084941338484aae1ad9425b84077c.png';
  const sub = 'https://i0.hdslb.com/bfs/wbi/4932caff0ff746eab6f01bf08b70ac45.png';
  it('混合密钥', () => {
    expect(mixinKey(keyFromUrl(img), keyFromUrl(sub))).toBe('ea1db124af3c7062474693fa704f4ff8');
  });
  it('签名结果', () => {
    const q = signWbi({ foo: '114', bar: '514', zab: 1919810 }, 'ea1db124af3c7062474693fa704f4ff8', 1702204169);
    expect(q).toBe('bar=514&foo=114&wts=1702204169&zab=1919810&w_rid=8f6f2b5b3d485fe1886cec6a0be8c5d4');
  });
});

describe('弹幕协议', () => {
  it('编码后能解回认证回复与消息', async () => {
    const auth = encodePacket(Op.AuthReply, { code: 0 });
    const msg = encodePacket(Op.Message, { cmd: 'LIVE' });
    const frame = new Uint8Array([...auth, ...msg]);
    expect(await decodeFrame(frame)).toEqual([
      { op: Op.AuthReply, body: { code: 0 } },
      { op: Op.Message, body: { cmd: 'LIVE' } },
    ]);
  });

  it('展开 zlib 压缩包（协议版本 2）', async () => {
    const inner = new Uint8Array([...encodePacket(Op.Message, { cmd: 'PREPARING' }), ...encodePacket(Op.Message, { cmd: 'X' })]);
    const stream = new Blob([inner]).stream().pipeThrough(new CompressionStream('deflate'));
    const zipped = new Uint8Array(await new Response(stream).arrayBuffer());
    const outer = new Uint8Array(16 + zipped.length);
    const view = new DataView(outer.buffer);
    view.setUint32(0, outer.length);
    view.setUint16(4, 16);
    view.setUint16(6, 2);
    view.setUint32(8, Op.Message);
    view.setUint32(12, 0);
    outer.set(zipped, 16);
    const pkts = await decodeFrame(outer);
    expect(pkts.map((p) => (p.op === Op.Message ? p.body.cmd : null))).toEqual(['PREPARING', 'X']);
  });

  it('心跳回复是人气值整数', async () => {
    const pkt = new Uint8Array(20);
    const view = new DataView(pkt.buffer);
    view.setUint32(0, 20);
    view.setUint16(4, 16);
    view.setUint16(6, 1);
    view.setUint32(8, Op.HeartbeatReply);
    view.setUint32(16, 12345);
    expect(await decodeFrame(pkt)).toEqual([{ op: Op.HeartbeatReply, body: 12345 }]);
  });
});

describe('直播间记录合并', () => {
  const ctx = { anchorUid: 7, roomId: 100, anchorName: '主播' };
  const prophet = (countA: number, countB: number, extra: Partial<Prophet> = {}): Prophet => ({
    id: '1',
    status: 1,
    myAnswer: 0,
    question: 'q',
    answerA: '能',
    answerB: '不能',
    ticket: 10,
    countA,
    countB,
    countDown: 200,
    correctAnswer: 0,
    publishTime: 0,
    pushTime: 100,
    ...extra,
  });

  it('人数变化才追加采样，没变化不写', () => {
    const first = mergeRoomProphets(new Map(), [prophet(1, 2)], ctx, 110);
    expect(first[0]!.samples).toEqual([[110, 1, 2]]);
    const map = new Map<string, RoomProphet>([['1', first[0]!]]);
    expect(mergeRoomProphets(map, [prophet(1, 2)], ctx, 120)).toEqual([]);
    const third = mergeRoomProphets(map, [prophet(3, 2)], ctx, 130);
    expect(third[0]!.samples).toEqual([
      [110, 1, 2],
      [130, 3, 2],
    ]);
  });

  it('结算后状态与答案更新，人数不变也写', () => {
    const map = new Map<string, RoomProphet>([['1', mergeRoomProphets(new Map(), [prophet(1, 2)], ctx, 110)[0]!]]);
    const settled = mergeRoomProphets(map, [prophet(1, 2, { status: 3, correctAnswer: 2 })], ctx, 300);
    expect(settled[0]).toMatchObject({ status: 3, correctAnswer: 2 });
    expect(settled[0]!.samples).toHaveLength(1);
  });
});

describe('设置', () => {
  it('投注量按计数制度显示', () => {
    expect(fmtStake(340, 10, 'people')).toBe('340');
    expect(fmtStake(340, 10, 'coins')).toBe('3400');
    expect(fmtStake(1400, 10, 'both')).toBe('1.4w|1400');
    expect(fmtStake(340, 0, 'coins')).toBe('340');
  });
  it('坏的设置回退默认值', () => {
    expect(
      normalizeSettings({ coinMode: 'x', skipConfirm: 1, allowBet: 'yes', ai: { provider: 'x', apiKey: 3 }, tracked: [{ roomId: 1 }] }),
    ).toEqual(DEFAULT_SETTINGS);
    expect(normalizeSettings({ skipConfirm: true, mcpEnabled: true }).mcpEnabled).toBe(true);
    expect(normalizeSettings({ ai: { provider: 'anthropic', apiKey: 'k', model: 'm' } }).ai).toEqual({
      provider: 'anthropic',
      baseUrl: '',
      apiKey: 'k',
      model: 'm',
    });
    expect(normalizeSettings(null)).toEqual(DEFAULT_SETTINGS);
  });
});
