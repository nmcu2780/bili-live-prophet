// 数据页的数据浏览：扩展存在本机的各类数据——我的预言、直播间记录、余额快照、弹幕。
// 每类都能按主播 / 直播间和时间筛选；列表一次显示一页，往下点「显示更多」。
import type { State } from '../../app/store';
import { loadPvzSnaps, loadPvzTags, loadRoomProphets } from '../../app/storage';
import { pvzLevelUrl, pvzRates, pvzSessions, type PvzTag } from '../../domain/pvz';
import type { PvzRequest, PvzResult } from '../../domain/pvzMessages';
import { createLevelChart } from './levelChart';
import type { DanmuRecord, DanmuRequest, DanmuRoomStats } from '../../domain/danmu';
import { fmtTime } from '../../domain/format';
import { historyRows, roomRows, type ProphetRow } from '../../domain/rows';
import { ProphetStatus } from '../../domain/types';
import { el } from '../dom';
import { gainSpan } from './aiLogic';
import { createTimeRange, inSpan } from './timeRange';
import { rowList, winBar } from './widgets';

const PAGE = 100;

export interface DataView {
  root: HTMLElement;
  show(state: State): void;
}

/** 列表分页：先放 PAGE 条，点按钮再加一页 */
function paged<T>(list: readonly T[], render: (slice: readonly T[]) => HTMLElement): HTMLElement {
  const box = el('div', 'bli-bt-out');
  let shown = 0;
  const more = el('button', 'bli-btn small', '显示更多');
  const step = () => {
    const next = list.slice(shown, shown + PAGE);
    shown += next.length;
    box.insertBefore(render(next), more);
    more.hidden = shown >= list.length;
    more.textContent = `显示更多（还有 ${list.length - shown} 条）`;
  };
  more.onclick = step;
  box.appendChild(more);
  step();
  return box;
}

function selectOf(options: readonly (readonly [string, string])[], value: string): HTMLSelectElement {
  const s = el('select', 'bli-select');
  for (const [v, label] of options) {
    const o = el('option', '', label);
    o.value = v;
    s.appendChild(o);
  }
  if (options.some(([v]) => v === value)) s.value = value;
  return s;
}

/** 题目列表的汇总：左胜 / 右胜，有我的参与时加上我的盈亏 */
function rowsSummary(rows: readonly ProphetRow[]): HTMLElement[] {
  const decided = rows.filter((r) => r.status === ProphetStatus.Settled && r.correctAnswer > 0);
  const left = decided.filter((r) => r.correctAnswer === 1).length;
  const mine = rows.filter((r) => r.gain !== null);
  const line = el('div', 'bli-set-hint');
  line.append(`共 ${rows.length} 题，已开奖 ${decided.length} 题`);
  if (mine.length) line.append(`，我参与 ${mine.length} 题，盈亏 `, gainSpan(mine.reduce((n, r) => n + (r.gain ?? 0), 0)));
  return [line, ...(decided.length ? [winBar(left, decided.length - left, '左胜', '右胜')] : [])];
}

// ---------- 我的预言 / 直播间记录 ----------

export function createRowsView(kind: 'mine' | 'room'): DataView {
  const root = el('div', 'bli-bt-out');
  const range = createTimeRange();
  let anchor = '';
  /** 直播间记录按主播分组读一次，切筛选不重读 */
  let groups = new Map<string, ProphetRow[]>();
  let state: State | null = null;

  function render(): void {
    if (!state) return;
    const names = [...groups.keys()];
    const anchorSel = selectOf(
      [
        ...(kind === 'mine' ? [['', `全部主播（${[...groups.values()].reduce((n, g) => n + g.length, 0)} 题）`] as const] : []),
        ...names.map((n) => [n, `${n}（${groups.get(n)!.length} 题）`] as const),
      ],
      anchor,
    );
    anchor = anchorSel.value;
    anchorSel.onchange = () => {
      anchor = anchorSel.value;
      render();
    };
    const base = anchor ? (groups.get(anchor) ?? []) : [...groups.values()].flat();
    range.setTimes(base.map((r) => r.time));
    const span = range.span();
    const rows = base.filter((r) => inSpan(span, r.time)).sort((a, b) => b.time - a.time);
    const controls = el('div', 'bli-bt-controls');
    controls.append(anchorSel, range.select);
    const opts = { showAnchor: !anchor, showMine: kind === 'room', coinMode: state.settings.coinMode, empty: '这个范围里没有记录' };
    root.replaceChildren(
      el(
        'div',
        'bli-set-hint',
        kind === 'mine'
          ? '我参与过的预言（本地库，比 B 站接口的 100 条多）。'
          : '追踪的直播间里记下的全部题目（包括我没参与的）。',
      ),
      controls,
      ...(groups.size ? rowsSummary(rows) : []),
      groups.size
        ? paged(rows, (slice) => rowList(slice, opts))
        : el('div', 'bli-empty', kind === 'mine' ? '还没有预言记录' : '还没有直播间记录：在设置里追踪直播间后，开播时会自动记录'),
    );
  }
  range.select.addEventListener('change', render);

  return {
    root,
    show(s) {
      state = s;
      if (kind === 'mine') {
        groups = new Map();
        for (const r of historyRows(s.history)) {
          const name = r.anchorName || '未知主播';
          groups.set(name, [...(groups.get(name) ?? []), r]);
        }
        render();
        return;
      }
      root.replaceChildren(el('div', 'bli-set-hint', '加载数据中…'));
      void loadRoomProphets().then((records) => {
        const byAnchor = new Map<number, typeof records>();
        for (const r of records) byAnchor.set(r.anchorUid, [...(byAnchor.get(r.anchorUid) ?? []), r]);
        groups = new Map();
        for (const list of byAnchor.values()) {
          const name = list[0]!.anchorName || String(list[0]!.roomId);
          groups.set(name, roomRows(list, [], s.history.filter((h) => h.anchorName === name), name));
        }
        if (!anchor && groups.has(s.anchorName)) anchor = s.anchorName;
        render();
      });
    },
  };
}

// ---------- 余额快照 ----------

export function createBalanceView(): DataView {
  const root = el('div', 'bli-bt-out');
  const range = createTimeRange();
  let state: State | null = null;

  function render(): void {
    if (!state) return;
    const all = state.balances;
    range.setTimes(all.map((b) => b.t));
    const span = range.span();
    // 每条带上和前一条的差
    const rows = all
      .map((b, i) => ({ ...b, diff: i ? b.v - all[i - 1]!.v : 0 }))
      .filter((b) => inSpan(span, b.t))
      .reverse();
    const controls = el('div', 'bli-bt-controls');
    controls.append(range.select);
    const change = rows.length ? rows[0]!.v - rows.at(-1)!.v + rows.at(-1)!.diff : 0;
    const summary = el('div', 'bli-set-hint');
    summary.append(`共 ${rows.length} 条快照，这段时间变化 `, gainSpan(change));
    root.replaceChildren(
      el('div', 'bli-set-hint', '余额变化时记下的快照（结算后的余额：在押门票算在内），总数据的余额折线就是用它画的。'),
      controls,
      summary,
      rows.length
        ? paged(rows, (slice) => {
            const t = el('table', 'bli-bt-table');
            const head = el('tr');
            for (const h of ['时间', '余额', '变化']) head.appendChild(el('th', '', h));
            t.appendChild(head);
            for (const b of slice) {
              const diff = el('td');
              diff.appendChild(b.diff ? gainSpan(b.diff) : el('span', '', '--'));
              const tr = el('tr');
              tr.append(el('td', '', fmtTime(b.t)), el('td', '', b.v.toLocaleString('zh-CN')), diff);
              t.appendChild(tr);
            }
            return t;
          })
        : el('div', 'bli-empty', '这个范围里没有余额快照'),
    );
  }
  range.select.addEventListener('change', render);
  return {
    root,
    show(s) {
      state = s;
      render();
    },
  };
}

// ---------- 弹幕 ----------

const GUARD = ['', '总督', '提督', '舰长'];
const KIND = ['', '节奏风暴', '自动'];

export function createDanmuView(): DataView {
  const root = el('div', 'bli-bt-out');
  const range = createTimeRange('today');
  const search = el('input', 'bli-input');
  search.placeholder = '搜索文字';
  search.addEventListener('keydown', (ev) => ev.stopPropagation());
  search.addEventListener('keyup', (ev) => ev.stopPropagation());
  const out = el('div', 'bli-bt-out');
  let rooms: DanmuRoomStats[] = [];
  let room = 0;
  let names = new Map<number, string>();
  let token = 0;

  async function load(): Promise<void> {
    const my = ++token;
    const r = rooms.find((x) => x.room === room);
    if (!r) return;
    // 「某一天」选项：从最早到最晚的每一天
    const days: number[] = [];
    for (let t = r.first / 1000; t <= r.last / 1000 + 86400; t += 86400) days.push(Math.min(t, r.last / 1000));
    range.setTimes(days);
    const span = range.span();
    const from = span ? span[0] * 1000 : r.first;
    const to = span && Number.isFinite(span[1]) ? span[1] * 1000 : r.last + 1;
    out.replaceChildren(el('div', 'bli-set-hint', '加载中…'));
    let list: DanmuRecord[] = [];
    try {
      list = (await chrome.runtime.sendMessage({
        type: 'danmu-query',
        room,
        from,
        to,
        limit: 20000,
      } satisfies DanmuRequest)) as DanmuRecord[];
    } catch {
      // 后台没响应
    }
    if (my !== token) return;
    const q = search.value.trim();
    const shown = (q ? list.filter((d) => d.text.includes(q)) : list).reverse();
    const people = new Set(shown.map((d) => d.who).filter(Boolean)).size;
    out.replaceChildren(
      el(
        'div',
        'bli-set-hint',
        `${shown.length.toLocaleString('zh-CN')} 条${q ? `（含「${q}」）` : ''}，约 ${people} 人${list.length >= 20000 ? '；只取了这个范围里最早的 2 万条，缩小时间范围看全部' : ''}`,
      ),
      shown.length
        ? paged(shown, (slice) => {
            const box = el('div', 'bli-danmu-list');
            for (const d of slice) {
              const row = el('div', 'bli-danmu-row');
              const tags = [d.admin ? '房管' : '', GUARD[d.guard] ?? '', d.medal ? `牌${d.medal}` : '', KIND[d.kind] ?? '', d.emote ? '表情' : '']
                .filter(Boolean)
                .join(' ');
              row.append(
                el('span', 'bli-danmu-time', fmtTime(Math.floor(d.t / 1000)).slice(11)),
                el('span', 'bli-danmu-text', d.text),
                el('span', 'bli-danmu-tags', tags),
              );
              box.appendChild(row);
            }
            return box;
          })
        : el('div', 'bli-empty', '这个范围里没有弹幕'),
    );
  }

  range.select.addEventListener('change', () => void load());
  let typing = 0;
  search.oninput = () => {
    clearTimeout(typing);
    typing = setTimeout(() => void load(), 300) as unknown as number;
  };

  return {
    root,
    show(s) {
      names = new Map(s.settings.tracked.map((t) => [t.roomId, t.anchorName]));
      root.replaceChildren(el('div', 'bli-set-hint', '加载中…'));
      void (async () => {
        try {
          rooms = (await chrome.runtime.sendMessage({ type: 'danmu-stats' } satisfies DanmuRequest)) as DanmuRoomStats[];
        } catch {
          rooms = [];
        }
        const intro = el('div', 'bli-set-hint', '设置里打开「采集弹幕」后，追踪的直播间有预言时（开题前 3 分钟到结算后 5 分钟）采到的弹幕（不存用户名和 UID，「约几人」按每天换一次的匿名编号数）。');
        if (!rooms.length) {
          root.replaceChildren(intro, el('div', 'bli-empty', s.settings.danmuMode !== 'off' ? '还没有采到弹幕：等追踪的直播间开播' : '还没有采集弹幕：在设置 › 直播间追踪里打开「采集弹幕」'));
          return;
        }
        if (!rooms.some((r) => r.room === room)) room = rooms.find((r) => r.room === s.roomId)?.room ?? rooms[0]!.room;
        const roomSel = selectOf(
          rooms.map((r) => [String(r.room), `${names.get(r.room) || r.room}（${r.count.toLocaleString('zh-CN')} 条）`] as const),
          String(room),
        );
        roomSel.onchange = () => {
          room = Number(roomSel.value);
          void load();
        };
        const controls = el('div', 'bli-bt-controls');
        controls.append(roomSel, range.select);
        root.replaceChildren(intro, controls, search, out);
        void load();
      })();
    },
  };
}


// ---------- PvZ 关卡 ----------

/** 场景插件 PvZ 记下的每一关：打了几次、结局（过关 / 放弃），开打前的难度和直播中跟打的通关率 */
export function createPvzView(): DataView {
  const root = el('div', 'bli-bt-out');
  // 变化曲线常驻（图表实例不随表格重画）
  const chart = createLevelChart();
  const range = createTimeRange();
  let render = () => {};
  range.select.addEventListener('change', () => render());
  return {
    root,
    show(s) {
      root.replaceChildren(el('div', 'bli-set-hint', '加载中…'));
      void Promise.all([loadPvzTags(), loadRoomProphets()]).then(([tags, records]) => {
        const results = new Map<string, 1 | 2>();
        for (const r of [...records, ...s.history]) {
          if (r.status === ProphetStatus.Settled && (r.correctAnswer === 1 || r.correctAnswer === 2)) results.set(r.id, r.correctAnswer);
        }
        const names = new Map(records.map((r) => [r.anchorUid, r.anchorName]));
        // 每一段最早和最晚的题：最早的带开打前的数，最晚的带最新的数
        const firstOf = new Map<string, PvzTag>();
        const lastOf = new Map<string, PvzTag>();
        for (const t of tags) {
          const k = `${t.anchorUid}:${t.session}`;
          if (!firstOf.has(k) || t.t < firstOf.get(k)!.t) firstOf.set(k, t);
          if (!lastOf.has(k) || t.t > lastOf.get(k)!.t) lastOf.set(k, t);
        }
        const all = pvzSessions(tags, results, Math.floor(Date.now() / 1000)).reverse();
        const intro = el(
          'div',
          'bli-set-hint',
          '在押注面板「当前关卡」里填过的每一关：主播开了几轮题（第几次尝试），结局按这一关最后一轮的结果算——开「能」算过关，开「不能」算放弃 / 换关。换关号、或超过 30 分钟没开新题，这一关就算结束。上面的图是关卡数据的变化曲线，默认最近一关，点表格里的一行换成那一关。',
        );
        const showChart = (x: (typeof all)[number]) => {
          const name = (lastOf.get(`${x.anchorUid}:${x.session}`) ?? firstOf.get(`${x.anchorUid}:${x.session}`))?.info?.name;
          const label = `#${x.level}${name ? ` ${name}` : ''}`;
          const draw = () =>
            loadPvzSnaps(x.level).then((snaps) =>
              chart.show(label, snaps, x.session, x.outcome ? x.end + 600 : Math.floor(Date.now() / 1000)),
            );
          // 刷新：让后台马上去官网取一次（会追加一个数据点），再重画
          chart.onRefresh = async () => {
            let error: string | null = null;
            try {
              const res = (await chrome.runtime.sendMessage({ type: 'pvz-fetch', level: x.level } satisfies PvzRequest)) as PvzResult;
              if (!res.ok) error = res.error;
            } catch (e) {
              error = `扩展后台没有响应：${e instanceof Error ? e.message : String(e)}`;
            }
            await draw();
            return error;
          };
          void draw();
        };
        render = () => {
          range.setTimes(all.map((x) => x.session));
          const span = range.span();
          const list = all.filter((x) => inSpan(span, x.session));
          const ended = list.filter((x) => x.outcome);
          const cleared = ended.filter((x) => x.outcome === 'clear');
          const summary = el('div', 'bli-set-hint');
          summary.append(
            `${list.length} 关，已结束 ${ended.length} 关`,
            ...(ended.length
              ? [`，平均每关 ${(ended.reduce((n, x) => n + x.attempts, 0) / ended.length).toFixed(1)} 次`]
              : []),
          );
          const controls = el('div', 'bli-bt-controls');
          controls.append(range.select);
          root.replaceChildren(
            intro,
            controls,
            chart.root,
            summary,
            ...(ended.length ? [winBar(cleared.length, ended.length - cleared.length, '过关', '放弃')] : []),
            list.length
              ? paged(list, (slice) => {
                  const t = el('table', 'bli-bt-table');
                  const head = el('tr');
                  for (const h of ['开始', '关卡', '通关率', '次数', '结局']) head.appendChild(el('th', '', h));
                  t.appendChild(head);
                  for (const x of slice) {
                    const k = `${x.anchorUid}:${x.session}`;
                    const first = firstOf.get(k);
                    const last = lastOf.get(k);
                    const info = last?.info ?? first?.info ?? null;
                    const rates = info ? pvzRates(info) : null;
                    const link = el('a', 'bli-pvz-name', `#${x.level}${info?.name ? ` ${info.name}` : ''}`);
                    link.href = pvzLevelUrl(x.level);
                    link.target = '_blank';
                    link.rel = 'noopener noreferrer';
                    const level = el('td');
                    level.append(link, el('div', 'bli-set-hint', [names.get(x.anchorUid), ...(info?.tags ?? [])].filter(Boolean).join(' · ')));
                    const outcome = el('td', '', x.outcome === 'clear' ? '过关' : x.outcome === 'quit' ? '放弃' : '进行中');
                    if (x.outcome) outcome.style.color = x.outcome === 'clear' ? '#2fcf8f' : '#ff5c61';
                    const tr = el('tr', 'clickable');
                    tr.title = '在上面的图里看这一关的数据变化';
                    tr.onclick = () => {
                      showChart(x);
                      chart.root.scrollIntoView({ block: 'nearest' });
                    };
                    tr.append(
                      el('td', '', fmtTime(x.session).slice(5, 16)),
                      level,
                      el('td', '', rates ? `${rates.clear.toFixed(1)}%` : '--'),
                      el('td', '', String(x.attempts)),
                      outcome,
                    );
                    t.appendChild(tr);
                  }
                  return t;
                })
              : el('div', 'bli-empty', tags.length ? '这个范围里没有关卡记录' : '还没有关卡记录：在设置 › 场景插件里给直播间打开 PvZ，再在押注面板里填关卡号'),
          );
          // 默认画最近的一关
          chart.root.hidden = !list[0];
          if (list[0]) showChart(list[0]);
        };
        render();
      });
    },
  };
}
