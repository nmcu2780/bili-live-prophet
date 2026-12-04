// 展板 AI 页的「预测逻辑库」悬浮窗：内置因子开关与参数、AI 写的自定义因子、当前题的信号
import type { Actions } from '../../app/actions';
import { loadPvzTags, loadRoomProphets } from '../../app/storage';
import type { PvzTag } from '../../domain/pvz';
import type { State, Store } from '../../app/store';
import {
  activeFactorIds,
  backtest,
  buildItems,
  describeRule,
  FACTORS,
  factorName,
  liveSignals,
  selectFactors,
  soloLogic,
  strategyDecider,
  type BacktestResult,
  type BtItem,
  type CustomFactor,
  type Factor,
  type LogicConfig,
  type ParamSpec,
} from '../../domain/logic';
import type { Side } from '../../domain/types';
import { el } from '../dom';
import { icon } from '../icons';

const UP = '#2fcf8f';
const DOWN = '#ff5c61';

/** 回测数据：我的历史 + 追踪直播间记录 + 当前直播间本场已结束的题；带上 PvZ 插件记下的关卡（进行中的题出信号也要用） */
export async function loadItems(state: State): Promise<{ items: BtItem[]; pvz: Map<string, PvzTag> }> {
  const [rooms, tags] = await Promise.all([loadRoomProphets(), loadPvzTags()]);
  const pvz = new Map(tags.map((t) => [t.prophetId, t]));
  const items = buildItems({
    history: state.history,
    rooms,
    live: state.anchorName ? { anchor: state.anchorName, prophets: state.prophets } : undefined,
    pvz,
  });
  return { items, pvz };
}

const sideName = (s: Side) => (s === 1 ? 'A（能）' : 'B（不能）');
export const pctText = (part: number, total: number) => (total ? `${Math.round((part / total) * 100)}%` : '--');

/** 盈亏数字：绿涨红跌 */
export function gainSpan(v: number): HTMLElement {
  const s = el('span', '', v > 0 ? `+${v}` : String(v));
  s.style.color = v > 0 ? UP : v < 0 ? DOWN : '';
  return s;
}

/** 阻止 B 站页面的快捷键截获输入 */
function guardKeys(input: HTMLElement): void {
  input.addEventListener('keydown', (ev) => ev.stopPropagation());
  input.addEventListener('keyup', (ev) => ev.stopPropagation());
}

// ---------- 预测逻辑库 ----------

function paramInput(spec: ParamSpec, value: string | number, onChange: (v: string | number) => void): HTMLElement {
  if (spec.type === 'select') {
    const sel = el('select', 'bli-select');
    for (const o of spec.options ?? []) {
      const opt = el('option', '', o.label);
      opt.value = o.value;
      opt.selected = o.value === value;
      sel.appendChild(opt);
    }
    sel.onchange = () => onChange(sel.value);
    return sel;
  }
  const input = el('input', `bli-input ${spec.type === 'number' ? 'num' : ''}`);
  input.type = spec.type === 'number' ? 'number' : 'text';
  if (spec.min !== undefined) input.min = String(spec.min);
  if (spec.max !== undefined) input.max = String(spec.max);
  if (spec.step !== undefined) input.step = String(spec.step);
  input.value = String(value);
  guardKeys(input);
  input.onchange = () => onChange(spec.type === 'number' ? Number(input.value) : input.value);
  return input;
}

/** 因子行共用的上下文：保存、回测数据、展开状态 */
interface RowCtx {
  logic: LogicConfig;
  save: (next: LogicConfig) => void;
  items: BtItem[];
  /** 回测范围：当前主播有数据就只看当前主播 */
  scope: { inRange: (it: BtItem) => boolean; label: string };
  expanded: Set<string>;
  rerender: () => void;
}

/** 名字后面的「+」：展开 / 收起逻辑说明和回测数据 */
function expandBtn(id: string, ctx: RowCtx): HTMLElement {
  const open = ctx.expanded.has(id);
  const b = el('button', `bli-factor-more${open ? ' open' : ''}`, open ? '−' : '+');
  b.title = open ? '收起' : '展开逻辑和回测数据';
  b.onclick = () => {
    if (open) ctx.expanded.delete(id);
    else ctx.expanded.add(id);
    ctx.rerender();
  };
  return b;
}

function statLine(r: BacktestResult): HTMLElement {
  const box = el('div', 'bli-factor-stats');
  const cell = (label: string, value: HTMLElement | string) => {
    const c = el('span', 'bli-factor-stat');
    c.append(el('small', '', label), value);
    box.appendChild(c);
  };
  cell('下注', `${r.bets}/${r.total}`);
  cell('胜率', pctText(r.wins, r.bets));
  cell('盈亏', gainSpan(r.pnl));
  cell('收益率', r.staked ? `${(r.roi * 100).toFixed(1)}%` : '--');
  cell('回撤', r.maxDrawdown ? `-${r.maxDrawdown}` : '0');
  return box;
}

/** 展开后的内容：逻辑说明 + 回测数据。信号因子看它单独的表现；过滤因子看加不加它对当前策略的影响 */
function factorDetail(id: string, kind: 'signal' | 'filter', logicText: string, ctx: RowCtx): HTMLElement {
  const box = el('div', 'bli-factor-detail');
  box.appendChild(el('div', 'bli-factor-logic', logicText));
  if (!ctx.items.length) {
    box.appendChild(el('div', 'bli-set-hint', '还没有可回测的数据。'));
    return box;
  }
  const run = (logic: LogicConfig) => backtest(ctx.items, strategyDecider(logic), ctx.scope.inRange);
  if (kind === 'signal') {
    box.append(el('div', 'bli-set-hint', `单独回测（${ctx.scope.label}，用当前参数）`), statLine(run(soloLogic(ctx.logic, id))));
  } else {
    const ids = activeFactorIds(ctx.logic).filter((x) => x !== id);
    const without = run(selectFactors(ctx.logic, ids));
    const withIt = run(selectFactors(ctx.logic, [...ids, id]));
    box.append(
      el('div', 'bli-set-hint', `当前策略不加这个过滤（${ctx.scope.label}）`),
      statLine(without),
      el('div', 'bli-set-hint', '加上这个过滤'),
      statLine(withIt),
    );
  }
  return box;
}

function paramText(f: Factor, c: LogicConfig['builtin'][keyof LogicConfig['builtin']]): string {
  return f.params
    .map((p) => {
      const v = c.params[p.key] ?? p.default;
      return `${p.label} ${p.options?.find((o) => o.value === v)?.label ?? v}${p.unit ?? ''}`;
    })
    .join('，');
}

function factorRow(f: Factor, ctx: RowCtx): HTMLElement {
  const { logic, save } = ctx;
  const c = logic.builtin[f.id];
  const setC = (next: typeof c) => save({ ...logic, builtin: { ...logic.builtin, [f.id]: next } });
  const row = el('div', `bli-factor${c.on ? ' on' : ''}`);
  const head = el('div', 'bli-set-row');
  const name = el('span', 'bli-set-label');
  name.append(el('span', `bli-factor-kind ${f.kind}`, f.kind === 'signal' ? '信号' : '过滤'), f.name, expandBtn(f.id, ctx));
  const sw = el('button', `bli-switch${c.on ? ' on' : ''}`);
  sw.onclick = () => setC({ ...c, on: !c.on });
  head.append(name, sw);
  row.appendChild(head);
  if (c.on) {
    const params = el('div', 'bli-factor-params');
    for (const spec of f.params) {
      const label = el('label', 'bli-factor-param');
      label.append(
        spec.label,
        paramInput(spec, c.params[spec.key] ?? spec.default, (v) => setC({ ...c, params: { ...c.params, [spec.key]: v } })),
      );
      if (spec.unit) label.append(spec.unit);
      params.appendChild(label);
    }
    row.appendChild(params);
  }
  if (ctx.expanded.has(f.id)) row.appendChild(factorDetail(f.id, f.kind, `${f.desc}\n参数：${paramText(f, c)}`, ctx));
  return row;
}

/** AI（或用户）写的规则：能开关、删除，展开看规则和回测 */
function customRow(f: CustomFactor, ctx: RowCtx): HTMLElement {
  const { logic, save } = ctx;
  const row = el('div', `bli-factor${f.on ? ' on' : ''}`);
  const head = el('div', 'bli-set-row');
  const name = el('span', 'bli-set-label');
  name.append(el('span', 'bli-factor-kind custom', f.author === 'ai' ? 'AI' : '自定义'), f.name, expandBtn(f.id, ctx));
  const del = el('button', 'bli-ai-tool small');
  del.title = '删除';
  del.appendChild(icon('trash', 14));
  del.onclick = () => save({ ...logic, custom: logic.custom.filter((x) => x.id !== f.id) });
  const sw = el('button', `bli-switch${f.on ? ' on' : ''}`);
  sw.onclick = () => save({ ...logic, custom: logic.custom.map((x) => (x.id === f.id ? { ...x, on: !x.on } : x)) });
  const ctl = el('span', 'bli-factor-ctl');
  ctl.append(del, sw);
  head.append(name, ctl);
  row.append(head, el('div', 'bli-factor-rule', `${describeRule(f)}（权重 ${f.weight}）`));
  if (ctx.expanded.has(f.id)) row.appendChild(factorDetail(f.id, 'signal', f.desc || '（没有说明）', ctx));
  return row;
}

export function logicPanel(store: Store, actions: Actions): HTMLElement {
  const box = el('div', 'bli-ai-pop-body');
  const signals = el('div', 'bli-factor-signals');
  const list = el('div', 'bli-factor-list');
  const custom = el('div', 'bli-factor-list');

  function renderSignals(state: State, items: BtItem[]): void {
    const now = Math.floor(Date.now() / 1000);
    const rows = liveSignals(state.prophets, state.anchorName, items, state.settings.logic, now, pvzTags);
    signals.replaceChildren(el('div', 'bli-set-sub', '当前题目的信号'));
    if (!rows.length) {
      signals.appendChild(el('div', 'bli-set-hint', '这个直播间现在没有进行中的题。'));
      return;
    }
    for (const { prophet: p, decision: d } of rows) {
      const line = el('div', 'bli-signal');
      line.appendChild(el('div', 'bli-signal-q', p.question || '预言'));
      const why = d.votes.map((v) => `${v.name}→${v.side === 1 ? 'A' : 'B'}`).join('，');
      const verdict = d.side
        ? `建议押 ${sideName(d.side)}`
        : d.blockedBy
          ? `不下注（被「${factorName(state.settings.logic, d.blockedBy)}」过滤）`
          : d.votes.length
            ? '不下注（信号相互抵消）'
            : '不下注（没有信号）';
      const v = el('div', `bli-signal-v${d.side ? ' go' : ''}`, verdict);
      line.append(v);
      if (why) line.appendChild(el('div', 'bli-set-hint', why));
      signals.appendChild(line);
    }
  }

  const expanded = new Set<string>();
  let items: BtItem[] = [];
  let pvzTags = new Map<string, PvzTag>();

  function render(): void {
    const state = store.state;
    const logic = state.settings.logic;
    const save = (next: LogicConfig) => void actions.updateSettings({ logic: next }).then(render);
    const mine = items.filter((x) => x.anchor === state.anchorName).length;
    const scope = mine
      ? { inRange: (it: BtItem) => it.anchor === state.anchorName, label: `${state.anchorName} ${mine} 题` }
      : { inRange: () => true, label: `全部 ${items.length} 题` };
    const ctx: RowCtx = { logic, save, items, scope, expanded, rerender: render };
    list.replaceChildren(...FACTORS.map((f) => factorRow(f, ctx)));
    custom.replaceChildren(
      el('div', 'bli-set-sub', '自定义因子'),
      ...(logic.custom.length
        ? logic.custom.map((f) => customRow(f, ctx))
        : [el('div', 'bli-set-hint', '还没有。让 AI 研究数据后写规则（需要在「权限」里允许 AI 编辑逻辑库），比如问「帮我找一个在当前主播这里有效的因子并保存」。')]),
    );
    renderSignals(state, items);
  }

  box.append(
    el(
      'div',
      'bli-set-hint',
      '信号因子按权重投票押 A 或 B，票多的一边胜出；过滤因子不满足就不下注。AI 对话、AI 模拟盘和「回测」页都用这里的设置。',
    ),
    signals,
    list,
    custom,
  );
  render();
  // 回测数据读完再画一次（带上各因子的回测和当前题信号）
  void loadItems(store.state).then((loaded) => {
    items = loaded.items;
    pvzTags = loaded.pvz;
    render();
  });
  return box;
}

