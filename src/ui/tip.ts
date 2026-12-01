// 问号提示：说明文字收进「?」，光标移上去才显示。
// 提示框是挂在界面根节点上的一个浮层（position: fixed），不会被副窗的滚动区域裁掉。
import { el } from './dom';

/** 一个「?」图标，悬停时显示 text */
export function tip(text: string): HTMLElement {
  const icon = el('span', 'bli-tip', '?');
  icon.dataset.tip = text;
  return icon;
}

const MARGIN = 8;

/** 在 root 内启用悬停提示（事件委托，只装一次） */
export function installTips(root: HTMLElement): void {
  const pop = el('div', 'bli-tip-pop');
  pop.hidden = true;
  root.appendChild(pop);

  root.addEventListener('mouseover', (ev) => {
    const icon = (ev.target as Element).closest<HTMLElement>('.bli-tip');
    if (!icon?.dataset.tip) return;
    pop.textContent = icon.dataset.tip;
    pop.hidden = false;
    const r = icon.getBoundingClientRect();
    const w = pop.offsetWidth;
    const h = pop.offsetHeight;
    const vw = document.documentElement.clientWidth;
    const vh = document.documentElement.clientHeight;
    const left = Math.max(MARGIN, Math.min(r.left + r.width / 2 - w / 2, vw - MARGIN - w));
    // 默认显示在图标下方，放不下就放上方
    const top = r.bottom + 6 + h <= vh - MARGIN ? r.bottom + 6 : Math.max(MARGIN, r.top - 6 - h);
    pop.style.left = `${left}px`;
    pop.style.top = `${top}px`;
  });
  root.addEventListener('mouseout', (ev) => {
    const from = (ev.target as Element).closest('.bli-tip');
    const to = (ev.relatedTarget as Element | null)?.closest?.('.bli-tip');
    if (from && from !== to) pop.hidden = true;
  });
}
