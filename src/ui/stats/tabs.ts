// 展板「总数据」：只看我自己——资产图、胜率 / 称号 / 注数卡片、各直播间（下拉切换）、预言历史
import type { Store, State } from '../../app/store';
import { fmtSigned } from '../../domain/format';
import { historyRows } from '../../domain/rows';
import { calcTitle, groupByAnchor, groupWinRate, isToday, settled, sumGain, TITLE_MIN_GAMES } from '../../domain/stats';
import { el } from '../dom';
import { tip } from '../tip';
import type { BalanceChart } from './balanceChart';
import { divider, gainRow, rowList, secTitle, winBar } from './widgets';

function statCard(value: string, label: string, help: string): HTMLElement {
  const card = el('div', 'bli-stat-card');
  const name = el('i');
  name.append(label, tip(help));
  card.append(el('b', '', value), name);
  return card;
}

export function totalTab(state: State, { chart, store }: { chart: BalanceChart; store: Store }): HTMLElement[] {
  const all = settled(state.history);
  const today = all.filter((h) => isToday(h.publishTime));
  const grp = groupWinRate(all);
  const todayGrp = groupWinRate(today);
  const title = calcTitle(grp.total, grp.wins, sumGain(all));
  chart.update(state);

  const cards = el('div', 'bli-stat-cards');
  cards.append(
    statCard(
      grp.total ? `${grp.rate}%` : '--',
      '胜率',
      `押对 ${grp.wins} 次 / 押错 ${grp.total - grp.wins} 次。今日：押对 ${todayGrp.wins} 次 / 押错 ${todayGrp.total - todayGrp.wins} 次。`,
    ),
    statCard(
      title.title,
      '称号',
      title.progress === undefined
        ? title.comment
        : `${title.comment}（已结算 ${title.progress} / ${TITLE_MIN_GAMES} 局，满 ${TITLE_MIN_GAMES} 局后评定）`,
    ),
    statCard(String(all.length), '注数', `今日 ${today.length} 注，今日预言收益 ${fmtSigned(sumGain(today))} 硬币。`),
  );

  // 各直播间：标题旁下拉选主播，默认当前直播间
  const groups = groupByAnchor(all);
  const picked =
    groups.find((g) => g.name === state.anchorPick) ??
    groups.find((g) => g.name === state.anchorName) ??
    groups[0];
  const roomHead = el('div', 'bli-sec-row');
  roomHead.appendChild(secTitle('各直播间'));
  const nodes: HTMLElement[] = [chart.root, cards, divider(), roomHead];
  if (!picked) {
    nodes.push(el('div', 'bli-empty', '暂无历史数据'));
  } else {
    const select = el('select', 'bli-select');
    for (const g of groups) {
      const opt = el('option', '', g.name === state.anchorName ? `${g.name}（当前）` : g.name);
      opt.value = g.name;
      opt.selected = g === picked;
      select.appendChild(opt);
    }
    select.onchange = () => store.set({ anchorPick: select.value });
    roomHead.appendChild(select);

    const g = groupWinRate(picked.records);
    const head = el('div', 'bli-room-row');
    head.append(el('span', 'bli-room-name', `${g.total} 注`), el('span', 'bli-room-rate', `${g.rate}%`));
    const card = el('div', 'bli-card');
    card.append(head, winBar(g.wins, g.total - g.wins, '押对', '押错'), gainRow('收益', sumGain(picked.records)));
    nodes.push(card);
  }

  nodes.push(
    divider(),
    secTitle('预言历史'),
    rowList(historyRows(state.history), {
      showAnchor: true,
      showMine: false,
      coinMode: state.settings.coinMode,
      empty: '暂无预言记录',
    }),
  );
  return nodes;
}
