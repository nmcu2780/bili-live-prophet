// 展板「AI」页：顶部切换「对话」和「模拟盘」，两个都是常驻实例（切走再切回来状态还在）
import type { Actions } from '../../app/actions';
import type { State, Store } from '../../app/store';
import { el } from '../dom';
import { createAiChat } from './aiChat';
import { createPaperView } from './paperView';

export interface AiTab {
  root: HTMLElement;
  update(state: State): void;
}

export function createAiTab(store: Store, actions: Actions): AiTab {
  const chat = createAiChat(store, actions);
  const paper = createPaperView();
  const root = el('div', 'bli-ai-tab');
  const seg = el('div', 'bli-seg');
  const chatBtn = el('button', 'bli-seg-btn', '对话');
  const paperBtn = el('button', 'bli-seg-btn', '模拟盘');
  seg.append(chatBtn, paperBtn);
  const body = el('div', 'bli-ai-tab-body');
  root.append(seg, body);
  let mode: 'chat' | 'paper' = 'chat';

  function show(): void {
    chatBtn.classList.toggle('active', mode === 'chat');
    paperBtn.classList.toggle('active', mode === 'paper');
    body.classList.toggle('scroll', mode === 'paper');
    body.replaceChildren(mode === 'chat' ? chat.root : paper.root);
    update(store.state);
  }
  function update(state: State): void {
    if (mode === 'chat') chat.update(state);
    else paper.update(state);
  }
  chatBtn.onclick = () => {
    mode = 'chat';
    show();
  };
  paperBtn.onclick = () => {
    mode = 'paper';
    show();
  };
  show();
  return { root, update };
}
