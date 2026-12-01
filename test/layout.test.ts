import { describe, expect, it } from 'vitest';
import { fmtClock, fmtCount } from '../src/domain/format';
import {
  clampRect,
  defaultFabPos,
  fabRect,
  MARGIN,
  overlapArea,
  placeWindows,
  PROTECT_H,
  type Rect,
  type Size,
} from '../src/ui/layout';

const inside = (r: Rect, vp: Size) =>
  r.x >= MARGIN && r.y >= MARGIN && r.x + r.w <= vp.w - MARGIN && r.y + r.h <= vp.h - MARGIN;

describe('窗口布局', () => {
  const viewports: Size[] = [
    { w: 1920, h: 1080 },
    { w: 1365, h: 768 },
    { w: 1024, h: 640 },
  ];
  const corners = (vp: Size) => [
    defaultFabPos(vp),
    { x: 0, y: 0 },
    { x: vp.w, y: 0 },
    { x: 0, y: vp.h },
    { x: vp.w / 2, y: vp.h / 2 },
  ];

  const noOverlap = (...rects: Rect[]) => {
    for (let i = 0; i < rects.length; i++)
      for (let j = i + 1; j < rects.length; j++) expect(overlapArea(rects[i]!, rects[j]!)).toBe(0);
  };

  for (const vp of viewports) {
    for (const pos of corners(vp)) {
      it(`${vp.w}x${vp.h} 按钮在 (${pos.x},${pos.y})：展板在右、设置在左，各自都在视口内且互不遮挡`, () => {
        const fab = fabRect(pos, vp);
        const r = placeWindows(fab, vp, { left: false, right: true });
        expect(r.left).toBeNull();
        for (const rect of [fab, r.panel, r.right!]) expect(inside(rect, vp)).toBe(true);
        noOverlap(fab, r.panel, r.right!);
        // 按钮在屏幕正中时两侧都没有整块空间，副窗会退到别处，只保证不遮挡
        const centered = pos.x === vp.w / 2;
        if (!centered) expect(r.right!.x).toBeGreaterThan(r.panel.x + r.panel.w);

        const l = placeWindows(fab, vp, { left: true, right: false });
        for (const rect of [l.panel, l.left!]) expect(inside(rect, vp)).toBe(true);
        noOverlap(fab, l.panel, l.left!);
        if (!centered) expect(l.left!.x + l.left!.w).toBeLessThan(l.panel.x);
      });

      it(`${vp.w}x${vp.h} 按钮在 (${pos.x},${pos.y})：设置和展板同时打开，不遮挡按钮和最新预言`, () => {
        const fab = fabRect(pos, vp);
        const { panel, left, right } = placeWindows(fab, vp, { left: true, right: true });
        const top = { ...panel, h: PROTECT_H };
        for (const rect of [panel, left!, right!]) expect(inside(rect, vp)).toBe(true);
        noOverlap(fab, top, left!);
        noOverlap(fab, top, right!);
        noOverlap(fab, panel);
        // 三个窗口并排放得下（且按钮不在正中）时：设置 | 面板 | 展板
        if (vp.w >= 1100 && pos.x !== vp.w / 2) {
          noOverlap(left!, panel, right!);
          expect(left!.x + left!.w).toBeLessThan(panel.x);
          expect(right!.x).toBeGreaterThan(panel.x + panel.w);
        }
      });
    }
  }

  it('副窗都关闭时面板不遮挡按钮', () => {
    const vp = { w: 1365, h: 768 };
    const fab = fabRect(defaultFabPos(vp), vp);
    const r = placeWindows(fab, vp, { left: false, right: false });
    expect(r.left).toBeNull();
    expect(r.right).toBeNull();
    expect(overlapArea(r.panel, fab)).toBe(0);
  });

  it('视口太窄放不下展板时，展板不遮挡面板顶部的最新预言', () => {
    const vp = { w: 700, h: 720 };
    const fab = fabRect(defaultFabPos(vp), vp);
    const { panel, right } = placeWindows(fab, vp, { left: false, right: true });
    expect(overlapArea(right!, { ...panel, h: PROTECT_H })).toBe(0);
    expect(inside(right!, vp)).toBe(true);
  });

  it('拖出视口的按钮会被拉回', () => {
    const vp = { w: 800, h: 600 };
    expect(clampRect({ x: -50, y: 900, w: 48, h: 48 }, vp)).toEqual({ x: MARGIN, y: 600 - MARGIN - 48, w: 48, h: 48 });
  });
});

describe('格式化', () => {
  const now = 1_000_000_000_000;
  it('fmtClock：一小时内 mm:ss，超过一小时 h:mm:ss，截止后为空', () => {
    expect(fmtClock(now / 1000 + 44, now)).toBe('00:44');
    expect(fmtClock(now / 1000 + 3725, now)).toBe('1:02:05');
    expect(fmtClock(now / 1000, now)).toBe('');
  });
  it('fmtCount：一万以上用 w', () => {
    expect(fmtCount(9999)).toBe('9999');
    expect(fmtCount(14000)).toBe('1.4w');
    expect(fmtCount(20000)).toBe('2w');
  });
});
