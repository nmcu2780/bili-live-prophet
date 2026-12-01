// 窗口布局：纯函数，按视口计算悬浮按钮、主面板、二级页面副窗的位置
export interface Point {
  x: number;
  y: number;
}
export interface Size {
  w: number;
  h: number;
}
export interface Rect extends Point, Size {}

/** 窗口与视口边缘的最小距离 */
export const MARGIN = 8;
export const FAB_SIZE = 48;
const PANEL_W = 360;
const PANEL_MAX_H = 640;
/** 设置（左侧副窗）宽度 */
const SETTINGS_W = 340;
/** 展板（右侧副窗）宽度：要放 K 线，宽一些 */
const BOARD_W = 420;
/** 主面板顶部受保护区域（标题栏 + 规则 + 第一张预言卡），副窗不得遮挡 */
export const PROTECT_H = 300;
const GAP_FAB = 12;
const GAP_SIDE = 8;

type Side = 'left' | 'right' | 'above' | 'below';
interface Avoid {
  rect: Rect;
  weight: number;
}

/** 把矩形挪进视口；比视口还大时贴住左上边距 */
export function clampRect(r: Rect, vp: Size): Rect {
  const clamp = (v: number, size: number, limit: number) => Math.max(MARGIN, Math.min(v, limit - MARGIN - size));
  return { ...r, x: clamp(r.x, r.w, vp.w), y: clamp(r.y, r.h, vp.h) };
}

export function overlapArea(a: Rect, b: Rect): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
}

const centerX = (r: Rect) => r.x + r.w / 2;
const centerY = (r: Rect) => r.y + r.h / 2;

/**
 * 在 target 四周按 sides 顺序生成候选位置，挪进视口后选加权遮挡最小的；
 * 同分取先出现的。startX / startY 决定对齐 target 的起边还是止边。
 */
function placeBeside(
  target: Rect,
  size: Size,
  vp: Size,
  opts: { gap: number; sides: Side[]; startX: boolean; startY: boolean; avoid: Avoid[] },
): { rect: Rect; score: number } {
  const xs = [target.x, target.x + target.w - size.w];
  const ys = [target.y, target.y + target.h - size.h];
  if (!opts.startX) xs.reverse();
  if (!opts.startY) ys.reverse();

  let best: { rect: Rect; score: number } | null = null;
  for (const side of opts.sides) {
    const raw: Point[] =
      side === 'left' || side === 'right'
        ? ys.map((y) => ({ x: side === 'left' ? target.x - opts.gap - size.w : target.x + target.w + opts.gap, y }))
        : xs.map((x) => ({ x, y: side === 'above' ? target.y - opts.gap - size.h : target.y + target.h + opts.gap }));
    for (const p of raw) {
      const rect = clampRect({ ...p, ...size }, vp);
      const score = opts.avoid.reduce((s, a) => s + a.weight * overlapArea(rect, a.rect), 0);
      if (!best || score < best.score) best = { rect, score };
    }
  }
  return best!;
}

export function defaultFabPos(vp: Size): Point {
  return { x: vp.w - 24 - FAB_SIZE, y: vp.h - 120 - FAB_SIZE };
}

export function fabRect(pos: Point, vp: Size): Rect {
  return clampRect({ ...pos, w: FAB_SIZE, h: FAB_SIZE }, vp);
}

const panelSize = (vp: Size): Size => ({
  w: Math.min(PANEL_W, vp.w - 2 * MARGIN),
  h: Math.min(PANEL_MAX_H, vp.h - 2 * MARGIN),
});

/** 贴着悬浮按钮摆放 size 大小的矩形：优先上方，不遮挡按钮 */
function besideFab(fab: Rect, size: Size, vp: Size): { rect: Rect; score: number } {
  const rightHalf = centerX(fab) > vp.w / 2;
  return placeBeside(fab, size, vp, {
    gap: GAP_FAB,
    sides: ['above', 'below', rightHalf ? 'left' : 'right', rightHalf ? 'right' : 'left'],
    startX: !rightHalf,
    startY: centerY(fab) <= vp.h / 2,
    avoid: [{ rect: fab, weight: 1 }],
  });
}

export interface WindowRects {
  panel: Rect;
  /** 设置（面板左侧）；未打开为 null */
  left: Rect | null;
  /** 展板（面板右侧）；未打开为 null */
  right: Rect | null;
}

/**
 * 主面板 + 两侧副窗：设置在面板左边展开，展板在右边展开。
 * 把「设置 + 面板 + 展板」当成一块摆在按钮旁边（面板会因此平移）；视口放不下这一块时，
 * 面板单独贴按钮摆，副窗逐个退回 placeSide 兜底。
 */
export function placeWindows(fab: Rect, vp: Size, open: { left: boolean; right: boolean }): WindowRects {
  const ps = panelSize(vp);
  const settingsW = Math.min(SETTINGS_W, vp.w - 2 * MARGIN);
  const boardW = Math.min(BOARD_W, vp.w - 2 * MARGIN);
  const leftW = open.left ? settingsW + GAP_SIDE : 0;
  const groupW = leftW + ps.w + (open.right ? GAP_SIDE + boardW : 0);
  if (groupW <= vp.w - 2 * MARGIN) {
    const group = besideFab(fab, { w: groupW, h: ps.h }, vp);
    if (group.score === 0) {
      const { x, y } = group.rect;
      const px = x + leftW;
      return {
        panel: { x: px, y, ...ps },
        left: open.left ? { x, y, w: settingsW, h: ps.h } : null,
        right: open.right ? { x: px + ps.w + GAP_SIDE, y, w: boardW, h: ps.h } : null,
      };
    }
  }
  const panel = besideFab(fab, ps, vp).rect;
  const right = open.right ? placeSide(panel, fab, vp, boardW, 'right', []) : null;
  const left = open.left ? placeSide(panel, fab, vp, settingsW, 'left', right ? [right] : []) : null;
  return { panel, left, right };
}

/**
 * 副窗的兜底摆放：放在主面板旁边（优先 prefer 那一侧），不遮挡面板、按钮和已摆好的其他副窗。
 * 视口放不下时缩短高度，退到面板受保护区域下方，保证最新预言始终可见。
 */
function placeSide(panel: Rect, fab: Rect, vp: Size, width: number, prefer: 'left' | 'right', others: Rect[]): Rect {
  const size = { w: width, h: panel.h };
  const protectedTop: Rect = { ...panel, h: Math.min(PROTECT_H, panel.h) };
  const sides: Side[] = prefer === 'right' ? ['right', 'left', 'below', 'above'] : ['left', 'right', 'below', 'above'];
  // 受保护区域、悬浮按钮、其他副窗都不能盖住；面板其余部分尽量不盖
  const avoid = [
    { rect: protectedTop, weight: 1000 },
    { rect: fab, weight: 1000 },
    ...others.map((rect) => ({ rect, weight: 1000 })),
    { rect: panel, weight: 1 },
  ];
  // 按钮夹在面板旁边时，紧贴面板的位置会盖住按钮，再试贴着「面板 + 按钮」整体摆放
  const union: Rect = {
    x: Math.min(panel.x, fab.x),
    y: Math.min(panel.y, fab.y),
    w: Math.max(panel.x + panel.w, fab.x + fab.w) - Math.min(panel.x, fab.x),
    h: Math.max(panel.y + panel.h, fab.y + fab.h) - Math.min(panel.y, fab.y),
  };
  const opts = { gap: GAP_SIDE, sides, startX: prefer === 'left', startY: true, avoid };
  const nearPanel = placeBeside(panel, size, vp, opts);
  const nearUnion = placeBeside(union, size, vp, opts);
  const best = nearUnion.score < nearPanel.score ? nearUnion : nearPanel;
  if (overlapArea(best.rect, protectedTop) === 0 && overlapArea(best.rect, fab) === 0) return best.rect;

  // 放不下：只占受保护区域以下的高度，横向选一个不盖按钮和其他副窗的位置（可以盖面板下半部分）
  const below = protectedTop.y + protectedTop.h + GAP_SIDE;
  const h = Math.max(0, panel.y + panel.h - below);
  const xs = [best.rect.x, panel.x - GAP_SIDE - size.w, panel.x + panel.w + GAP_SIDE, panel.x, panel.x + panel.w - size.w];
  let pick: { rect: Rect; score: number } | null = null;
  for (const x of xs) {
    const rect = clampRect({ x, y: below, w: size.w, h }, vp);
    const score = avoid.reduce((s, a) => s + a.weight * overlapArea(rect, a.rect), 0);
    if (!pick || score < pick.score) pick = { rect, score };
  }
  return pick!.rect;
}
