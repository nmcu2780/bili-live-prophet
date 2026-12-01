// 指针拖动：移动超过阈值算拖动，否则算点击
import type { Point } from './layout';

const DRAG_THRESHOLD = 4;

export function makeDraggable(
  el: HTMLElement,
  opts: { getPos(): Point; setPos(p: Point): void; onTap(): void; onDragEnd(): void },
): void {
  let start: Point | null = null;
  let origin: Point = { x: 0, y: 0 };
  let dragging = false;

  el.addEventListener('pointerdown', (ev) => {
    if (ev.button !== 0) return;
    start = { x: ev.clientX, y: ev.clientY };
    origin = opts.getPos();
    dragging = false;
    el.setPointerCapture(ev.pointerId);
  });

  el.addEventListener('pointermove', (ev) => {
    if (!start) return;
    const dx = ev.clientX - start.x;
    const dy = ev.clientY - start.y;
    if (!dragging && Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
    if (!dragging) {
      dragging = true;
      el.classList.add('bli-dragging');
    }
    opts.setPos({ x: origin.x + dx, y: origin.y + dy });
  });

  const finish = (tap: boolean) => {
    if (!start) return;
    start = null;
    el.classList.remove('bli-dragging');
    if (dragging) opts.onDragEnd();
    else if (tap) opts.onTap();
  };
  el.addEventListener('pointerup', () => finish(true));
  el.addEventListener('pointercancel', () => finish(false));
}
