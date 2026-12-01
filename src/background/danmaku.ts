// B 站直播弹幕长连接的二进制协议
// 包头 16 字节（大端）：包长 u32 | 头长 u16 (=16) | 协议版本 u16 | 操作码 u32 | 序号 u32
// 协议版本 0/1 正文是 JSON 或整数，2 是 zlib 压缩的若干个包
export const Op = {
  Heartbeat: 2,
  HeartbeatReply: 3,
  Message: 5,
  Auth: 7,
  AuthReply: 8,
} as const;

const HEADER = 16;

export function encodePacket(op: number, body: string | object = ''): Uint8Array<ArrayBuffer> {
  const payload = new TextEncoder().encode(typeof body === 'string' ? body : JSON.stringify(body));
  const buf = new Uint8Array(HEADER + payload.length);
  const view = new DataView(buf.buffer);
  view.setUint32(0, buf.length);
  view.setUint16(4, HEADER);
  view.setUint16(6, 1);
  view.setUint32(8, op);
  view.setUint32(12, 1);
  buf.set(payload, HEADER);
  return buf;
}

export type Packet =
  | { op: typeof Op.AuthReply; body: { code?: number } }
  | { op: typeof Op.HeartbeatReply; body: number }
  | { op: typeof Op.Message; body: { cmd?: string; [k: string]: unknown } };

async function inflate(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** 解出一帧里的全部包（压缩包会递归展开）；认不出的包跳过 */
export async function decodeFrame(frame: ArrayBuffer | Uint8Array): Promise<Packet[]> {
  const bytes = frame instanceof Uint8Array ? frame : new Uint8Array(frame);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out: Packet[] = [];
  let off = 0;
  while (off + HEADER <= bytes.length) {
    const len = view.getUint32(off);
    const headLen = view.getUint16(off + 4);
    const ver = view.getUint16(off + 6);
    const op = view.getUint32(off + 8);
    if (len < headLen || off + len > bytes.length) break;
    const body = bytes.subarray(off + headLen, off + len);
    off += len;

    if (ver === 2) {
      out.push(...(await decodeFrame(await inflate(body))));
      continue;
    }
    try {
      if (op === Op.HeartbeatReply) {
        out.push({ op, body: body.length >= 4 ? new DataView(body.buffer, body.byteOffset).getUint32(0) : 0 });
      } else if (op === Op.Message || op === Op.AuthReply) {
        out.push({ op, body: JSON.parse(new TextDecoder().decode(body)) } as Packet);
      }
    } catch {
      // 正文不是合法 JSON：跳过这个包
    }
  }
  return out;
}
