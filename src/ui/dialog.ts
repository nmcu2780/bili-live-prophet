// 面板内模态对话框（仿 App 的深色确认框）
import { el } from './dom';

export interface DialogOptions {
  title: string;
  lines: string[];
  confirm: string;
  cancel: string;
}

/** 同时只显示一个；新对话框会以「取消」关闭旧的 */
let closeCurrent: ((ok: boolean) => void) | null = null;

/** 在 container 内弹出对话框；确认返回 true，取消或点遮罩返回 false */
export function showDialog(container: HTMLElement, opts: DialogOptions): Promise<boolean> {
  closeCurrent?.(false);
  const { promise, resolve } = Promise.withResolvers<boolean>();
  const mask = el('div', 'bli-mask');
  const close = (ok: boolean) => {
    mask.remove();
    closeCurrent = null;
    resolve(ok);
  };
  closeCurrent = close;
  mask.onclick = (ev) => {
    if (ev.target === mask) close(false);
  };

  const cancel = el('button', 'bli-dialog-btn', opts.cancel);
  cancel.onclick = () => close(false);
  const ok = el('button', 'bli-dialog-btn', opts.confirm);
  ok.onclick = () => close(true);
  const actions = el('div', 'bli-dialog-actions');
  actions.append(cancel, ok);

  const box = el('div', 'bli-dialog');
  box.append(
    el('div', 'bli-dialog-title', opts.title),
    ...opts.lines.map((l) => el('div', 'bli-dialog-line', l)),
    actions,
  );
  mask.appendChild(box);
  container.appendChild(mask);
  return promise;
}
