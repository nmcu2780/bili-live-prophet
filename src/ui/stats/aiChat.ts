// 展板「AI」页：和设置里填的模型对话，模型可以调用工具查这里的数据。
// 对话在扩展后台进行（API Key 不进页面），这里只负责界面。
// 输入框下方一排按钮：上传文件 / 权限 / 预测逻辑库 …… 模型 / 新对话 / 历史对话 / 发送；权限、逻辑库、历史打开悬浮窗。
import type { Attachment, ChatTurn } from '../../ai/chat';
import { AI_PORT, type AiPortIn, type AiPortOut, type AiRequest } from '../../ai/messages';
import type { Actions } from '../../app/actions';
import { deleteChat, loadChats, saveChat, type ChatSession } from '../../app/storage';
import type { State, Store } from '../../app/store';
import { fmtTime } from '../../domain/format';
import { el } from '../dom';
import { icon, type IconName } from '../icons';
import { tip } from '../tip';
import { logicPanel } from './aiLogic';

export interface AiChat {
  root: HTMLElement;
  update(state: State): void;
}

const TOOL_LABELS: Record<string, string> = {
  get_status: '查看状态',
  get_permissions: '查看权限',
  get_live_prophets: '查询当前预言',
  get_history: '查询我的历史',
  get_room_records: '查询直播间记录',
  get_danmaku: '查询弹幕',
  get_balance: '查询余额走势',
  list_factors: '查看逻辑库',
  run_strategy: '回测因子组合',
  save_factor: '写入逻辑库',
  delete_factor: '删除自定义因子',
  paper_bet: '模拟下注',
  get_paper_bets: '查看模拟盘',
  place_bet: '真实下注',
};

// ---------- 附件 ----------

const MAX_FILES = 4;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_TEXT_BYTES = 200 * 1024;
/** 按扩展名认作文本文件（有些系统给这些文件的 MIME 是空的） */
const TEXT_EXT = ['txt', 'md', 'csv', 'tsv', 'json', 'jsonl', 'log', 'xml', 'yaml', 'yml', 'html', 'js', 'ts', 'py'];

function readDataUrl(file: File): Promise<string> {
  const { promise, resolve, reject } = Promise.withResolvers<string>();
  const r = new FileReader();
  r.onload = () => resolve(String(r.result));
  r.onerror = () => reject(new Error(`读取 ${file.name} 失败`));
  r.readAsDataURL(file);
  return promise;
}

/** 图片转 base64；文本文件读成文字；其他类型（PDF、Word…）不支持 */
async function readAttachment(file: File): Promise<Attachment> {
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  if (file.type.startsWith('image/')) {
    if (file.size > MAX_IMAGE_BYTES) throw new Error(`${file.name} 超过 5 MB`);
    const url = await readDataUrl(file);
    return { kind: 'image', name: file.name || '粘贴的图片', mime: file.type, data: url.slice(url.indexOf(',') + 1) };
  }
  if (file.type.startsWith('text/') || file.type === 'application/json' || TEXT_EXT.includes(ext)) {
    if (file.size > MAX_TEXT_BYTES) throw new Error(`${file.name} 超过 200 KB`);
    return { kind: 'text', name: file.name, text: await file.text() };
  }
  throw new Error(`${file.name}：只支持图片和文本文件（txt、csv、json、md 等）`);
}

function attachmentChip(a: Attachment): HTMLElement {
  const chip = el('span', 'bli-ai-file');
  chip.title = a.kind === 'image' ? '图片：需要模型支持识图' : '文本文件：内容会直接发给模型';
  chip.append(icon(a.kind === 'image' ? 'image' : 'file', 13), el('span', 'bli-ai-file-name', a.name));
  return chip;
}
const SUGGESTIONS = [
  '按我的逻辑库，现在这题押哪边？',
  '帮我研究这个主播的数据，找出有效的因子写进逻辑库',
  '你模拟盘最近表现怎么样？',
];

type PopKind = 'perm' | 'logic' | 'history';

const POP_TITLES: Record<PopKind, { title: string; help: string }> = {
  perm: { title: 'AI 权限', help: 'AI 在扩展里能做什么。对 MCP 接入的 AI 工具同样有效。' },
  logic: {
    title: '预测逻辑库',
    help: '类似量化交易的「因子库」：每个因子是一条可量化的规则（比如冷门占比、主播最近的倾向），打开的因子组合成你的预测策略。AI 也能自己写规则（自定义因子）。效果去「数据」页看。',
  },
  history: { title: '历史对话', help: '保存在本机扩展里，最多 50 个。' },
};

export function createAiChat(store: Store, actions: Actions): AiChat {
  const root = el('div', 'bli-ai');
  const notice = el('div', 'bli-ai-notice');
  const list = el('div', 'bli-ai-list');

  // ---- 输入区 ----
  const input = el('textarea', 'bli-ai-input');
  input.rows = 2;
  input.placeholder = '问点什么（Enter 发送，Shift+Enter 换行）';
  const toolBtn = (name: IconName, title: string) => {
    const b = el('button', 'bli-ai-tool');
    b.title = title;
    b.appendChild(icon(name));
    return b;
  };
  const attachBtn = toolBtn('plus', '上传文件给 AI（图片或文本文件，也可以直接粘贴图片）');
  const permBtn = toolBtn('shield', '权限');
  const logicBtn = toolBtn('book', '预测逻辑库');
  const newBtn = toolBtn('squarePen', '新对话');
  const historyBtn = toolBtn('history', '历史对话');
  const modelBtn = el('button', 'bli-ai-model');
  modelBtn.title = '在设置里更换模型';
  const modelName = el('span', 'bli-ai-model-name');
  modelBtn.append(modelName, icon('chevronDown', 14));
  const sendBtn = el('button', 'bli-ai-send');
  // 待发送的附件
  const files = el('div', 'bli-ai-files');
  const fileMsg = el('div', 'bli-ai-file-msg');
  fileMsg.hidden = true;
  // 透明的文件框盖在「+」上，让用户直接点到它（脚本里 click() 打开文件选择框在扩展里不可靠）
  const fileInput = el('input', 'bli-ai-attach-input');
  fileInput.type = 'file';
  fileInput.multiple = true;
  fileInput.accept = `image/*,text/*,${TEXT_EXT.map((e) => `.${e}`).join(',')}`;
  fileInput.title = attachBtn.title;
  const attach = el('span', 'bli-ai-attach');
  attach.append(attachBtn, fileInput);
  const left = el('div', 'bli-ai-tools-l');
  left.append(attach, permBtn, logicBtn);
  const right = el('div', 'bli-ai-tools-r');
  right.append(modelBtn, newBtn, historyBtn, sendBtn);
  const tools = el('div', 'bli-ai-tools');
  tools.append(left, right);
  const composer = el('div', 'bli-ai-composer');
  composer.append(files, input, fileMsg, tools);

  // ---- 悬浮窗 ----
  const pop = el('div', 'bli-ai-pop');
  pop.hidden = true;
  const dock = el('div', 'bli-ai-dock');
  dock.append(pop, composer);
  root.append(notice, list, dock);

  const popButtons: Record<PopKind, HTMLButtonElement> = {
    perm: permBtn,
    logic: logicBtn,
    history: historyBtn,
  };
  let popKind: PopKind | null = null;

  function closePop(): void {
    popKind = null;
    pop.hidden = true;
    pop.replaceChildren();
    for (const b of Object.values(popButtons)) b.classList.remove('active');
  }

  function openPop(kind: PopKind): void {
    if (popKind === kind) return closePop();
    closePop();
    popKind = kind;
    popButtons[kind].classList.add('active');
    const head = el('div', 'bli-ai-pop-head');
    const title = el('span', 'bli-ai-pop-title', POP_TITLES[kind].title);
    title.appendChild(tip(POP_TITLES[kind].help));
    const close = el('button', 'bli-icon-btn', '×');
    close.onclick = closePop;
    head.append(title, close);
    const body = kind === 'perm' ? permPanel() : kind === 'logic' ? logicPanel(store, actions) : historyPanel();
    pop.replaceChildren(head, body);
    pop.hidden = false;
    // 不超出对话区顶部
    const room = dock.getBoundingClientRect().top - root.getBoundingClientRect().top - 8;
    pop.style.maxHeight = `${Math.min(kind === 'logic' ? Infinity : 360, room)}px`;
  }

  permBtn.onclick = () => openPop('perm');
  logicBtn.onclick = () => openPop('logic');
  historyBtn.onclick = () => openPop('history');
  modelBtn.onclick = () => store.set({ settingsOpen: true });
  // 点悬浮窗和按钮以外的地方关闭
  root.addEventListener('mousedown', (ev) => {
    if (!popKind) return;
    const t = ev.target as Node;
    if (pop.contains(t) || Object.values(popButtons).some((b) => b.contains(t))) return;
    closePop();
  });

  function permPanel(): HTMLElement {
    const box = el('div', 'bli-ai-pop-body');
    const read = el('div', 'bli-set-row');
    read.append(el('span', 'bli-set-label', '读取数据'), el('span', 'bli-set-hint', '始终允许'));
    type Flag = 'allowBet' | 'allowPaperBet' | 'autoPaper' | 'allowEditLogic';
    const rows: { key: Flag; label: string; help: string }[] = [
      {
        key: 'allowEditLogic',
        label: '允许 AI 编辑逻辑库',
        help: 'AI 可以研究数据后写、改、删「自定义因子」（只影响建议和模拟，不花硬币）。',
      },
      {
        key: 'allowPaperBet',
        label: '允许 AI 模拟下注',
        help: 'AI 可以下模拟单：不花硬币，题目结算后按真实结果记盈亏，成绩在「AI › 模拟盘」里看。',
      },
      {
        key: 'autoPaper',
        label: '自动模拟下注',
        help: '每出一道新题，AI 自己选因子、回测、决定押哪边并下模拟单（看它跑实盘怎么样）。需要先允许模拟下注、接入模型；每道题会调用几次模型，消耗 API 额度。追踪中的直播间开播时、或你开着当前直播间的面板时生效。',
      },
      {
        key: 'allowBet',
        label: '允许 AI 真实下注',
        help: '打开后 AI 可以调用下注工具（会扣门票硬币），并且只在你明确要求时下注；自动模拟永远不会真实下注。',
      },
    ];
    const sws = rows.map(({ key, label, help }) => {
      const sw = el('button', 'bli-switch');
      sw.onclick = () => void actions.updateSettings({ [key]: !store.state.settings[key] }).then(sync);
      const name = el('span', 'bli-set-label');
      name.append(label, tip(help));
      const row = el('div', 'bli-set-row');
      row.append(name, sw);
      box.appendChild(row);
      return { key, sw, row };
    });
    function sync(): void {
      const s = store.state.settings;
      for (const { key, sw, row } of sws) {
        sw.classList.toggle('on', s[key]);
        // 自动模拟依赖模拟下注
        if (key === 'autoPaper') row.classList.toggle('bli-disabled', !s.allowPaperBet);
      }
    }
    box.prepend(read);
    sync();
    return box;
  }

  // ---- 对话记录 ----
  let chat: ChatSession = newSession();
  let port: chrome.runtime.Port | null = null;
  /** 设置里已填 API Key 和模型 */
  let ready = false;

  function newSession(): ChatSession {
    return { id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, title: '', updatedAt: 0, turns: [] };
  }

  // ---- 附件 ----
  let pending: Attachment[] = [];

  function flashFileMsg(text: string): void {
    fileMsg.textContent = text;
    fileMsg.hidden = false;
    setTimeout(() => (fileMsg.hidden = true), 4000);
  }

  function renderPending(): void {
    files.replaceChildren(
      ...pending.map((a, i) => {
        const chip = attachmentChip(a);
        const del = el('button', 'bli-ai-file-del');
        del.title = '移除';
        del.appendChild(icon('x', 12));
        del.onclick = () => {
          pending = pending.filter((_, j) => j !== i);
          renderPending();
        };
        chip.appendChild(del);
        return chip;
      }),
    );
    files.hidden = !pending.length;
  }

  async function addFiles(list: Iterable<File>): Promise<void> {
    for (const f of list) {
      if (pending.length >= MAX_FILES) {
        flashFileMsg(`一次最多 ${MAX_FILES} 个文件`);
        break;
      }
      try {
        pending.push(await readAttachment(f));
      } catch (e) {
        flashFileMsg(e instanceof Error ? e.message : String(e));
      }
    }
    renderPending();
  }

  fileInput.onchange = () => {
    void addFiles([...(fileInput.files ?? [])]).then(() => (fileInput.value = ''));
  };
  input.onpaste = (ev) => {
    const imgs = [...(ev.clipboardData?.files ?? [])].filter((f) => f.type.startsWith('image/'));
    if (!imgs.length) return;
    ev.preventDefault();
    void addFiles(imgs);
  };
  renderPending();

  function historyPanel(): HTMLElement {
    const box = el('div', 'bli-ai-pop-body');
    const render = (chats: ChatSession[]) => {
      if (!chats.length) {
        box.replaceChildren(el('div', 'bli-set-hint', '还没有历史对话。'));
        return;
      }
      box.replaceChildren(
        ...chats.map((c) => {
          const row = el('div', `bli-chat-row${c.id === chat.id ? ' active' : ''}`);
          const info = el('div', 'bli-chat-info');
          info.append(
            el('div', 'bli-chat-title', c.title || '（空对话）'),
            el('div', 'bli-set-hint', `${fmtTime(Math.floor(c.updatedAt / 1000))} · ${c.turns.length} 条`),
          );
          info.onclick = () => {
            stop();
            chat = structuredClone(c);
            renderTurns();
            closePop();
          };
          const del = el('button', 'bli-ai-tool small');
          del.title = '删除';
          del.appendChild(icon('trash', 15));
          del.onclick = () => {
            if (c.id === chat.id) {
              stop();
              chat = newSession();
              renderTurns();
            }
            void deleteChat(c.id).then(render);
          };
          row.append(info, del);
          return row;
        }),
      );
    };
    box.appendChild(el('div', 'bli-set-hint', '加载中…'));
    void loadChats().then(render);
    return box;
  }

  const scrollDown = () => (list.scrollTop = list.scrollHeight);
  function bubble(role: 'user' | 'assistant' | 'error', text: string, attachments: Attachment[] = []): HTMLElement {
    const b = el('div', `bli-ai-msg ${role}`, text);
    if (attachments.length) {
      const box = el('div', 'bli-ai-files in-msg');
      box.append(...attachments.map(attachmentChip));
      b.appendChild(box);
    }
    list.appendChild(b);
    return b;
  }

  function showEmpty(): void {
    const box = el('div', 'bli-ai-empty');
    box.appendChild(el('div', 'bli-set-hint', '可以这样问：'));
    for (const s of SUGGESTIONS) {
      const chip = el('button', 'bli-chip', s);
      chip.onclick = () => {
        input.value = s;
        send();
      };
      box.appendChild(chip);
    }
    box.appendChild(el('div', 'bli-set-hint', '回答可能有误，下注前自己判断。'));
    list.replaceChildren(box);
  }

  function renderTurns(): void {
    if (!chat.turns.length) return showEmpty();
    list.replaceChildren();
    for (const t of chat.turns) bubble(t.role, t.content, t.attachments);
    scrollDown();
  }

  function setBusy(busy: boolean): void {
    sendBtn.replaceChildren(icon(busy ? 'stop' : 'arrowUp', 18));
    sendBtn.title = busy ? '停止' : '发送';
    sendBtn.classList.toggle('busy', busy);
  }

  function stop(): void {
    port?.disconnect();
    port = null;
    setBusy(false);
  }

  function persist(): void {
    chat.updatedAt = Date.now();
    chat.title ||= chat.turns.find((t) => t.role === 'user')?.content.slice(0, 40) ?? '';
    void saveChat(structuredClone(chat));
  }

  function send(): void {
    if (port) return stop();
    const attachments = pending;
    const text = input.value.trim() || (attachments.length ? '请看附件。' : '');
    if (!text) return;
    if (!ready) {
      notice.animate([{ opacity: 0.3 }, { opacity: 1 }], { duration: 400 });
      return;
    }
    closePop();
    if (!chat.turns.length) list.replaceChildren();
    input.value = '';
    pending = [];
    renderPending();
    const session = chat;
    session.turns.push({ role: 'user', content: text, ...(attachments.length ? { attachments } : {}) });
    bubble('user', text, attachments);
    const steps = el('div', 'bli-ai-steps');
    const thinking = el('div', 'bli-ai-step', '思考中…');
    steps.appendChild(thinking);
    list.appendChild(steps);
    scrollDown();
    setBusy(true);

    const p = chrome.runtime.connect({ name: AI_PORT });
    port = p;
    p.onMessage.addListener((msg: AiPortOut) => {
      if (msg.type === 'tool') {
        steps.insertBefore(el('div', 'bli-ai-step', `· ${TOOL_LABELS[msg.name] ?? msg.name}`), thinking);
      } else if (msg.type === 'tool_done') {
        if (!msg.ok) steps.insertBefore(el('div', 'bli-ai-step err', `${TOOL_LABELS[msg.name] ?? msg.name}失败`), thinking);
      } else if (msg.type === 'done') {
        thinking.remove();
        session.turns.push({ role: 'assistant', content: msg.text });
        bubble('assistant', msg.text || '（模型没有回复内容）');
        persist();
        stop();
      } else if (msg.type === 'error') {
        thinking.remove();
        // 失败的这一问不进上下文
        session.turns.pop();
        const b = bubble('error', msg.message);
        if (msg.needPermission) {
          const grant = el('button', 'bli-btn small', '去授权');
          grant.onclick = () => void chrome.runtime.sendMessage({ type: 'ai-permission' } satisfies AiRequest);
          b.appendChild(grant);
        }
        stop();
      }
      scrollDown();
    });
    p.onDisconnect.addListener(() => {
      if (port !== p) return;
      thinking.textContent = '已停止';
      port = null;
      setBusy(false);
    });
    const { roomId, anchorName } = store.state;
    const turns: ChatTurn[] = session.turns;
    p.postMessage({ type: 'chat', turns, context: { roomId, anchorName } } satisfies AiPortIn);
  }

  sendBtn.onclick = send;
  newBtn.onclick = () => {
    stop();
    closePop();
    chat = newSession();
    showEmpty();
    input.focus();
  };
  input.onkeydown = (ev) => {
    // 阻止 B 站页面的快捷键截获输入
    ev.stopPropagation();
    if (ev.key === 'Escape' && popKind) return closePop();
    if (ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing) {
      ev.preventDefault();
      // 回答中按 Enter 不打断（停止用按钮）
      if (!port) send();
    }
  };
  input.onkeyup = (ev) => ev.stopPropagation();
  setBusy(false);
  showEmpty();

  function update(state: State): void {
    const ai = state.settings.ai;
    ready = !!ai.apiKey && !!ai.model;
    notice.textContent = ready ? '' : '还没接入模型：点右下角「未接入模型」去设置里填接口和 Key。';
    notice.hidden = ready;
    modelName.textContent = ready ? ai.model : '未接入模型';
  }

  return { root, update };
}
