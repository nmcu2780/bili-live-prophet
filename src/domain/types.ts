/** 选项：1 = A（左），2 = B（右） */
export type Side = 1 | 2;
/** 我的选择 / 正确答案：0 表示未选或未定 */
export type Answer = 0 | Side;

export const ProphetStatus = {
  NotStarted: 0,
  Ongoing: 1,
  Pending: 2,
  Settled: 3,
  Cancelled: 4,
} as const;

export const STATUS_LABELS: readonly string[] = ['未开始', '进行中', '等待结算', '已结束', '已取消'];

/** 当前直播间的一条预言（get_by_user） */
export interface Prophet {
  id: string;
  status: number;
  myAnswer: Answer;
  question: string;
  answerA: string;
  answerB: string;
  /** 门票（硬币） */
  ticket: number;
  countA: number;
  countB: number;
  /** 截止时间戳（秒） */
  countDown: number;
  correctAnswer: Answer;
  /** 结算/发布时间戳（秒） */
  publishTime: number;
  /** 开盘（推送）时间戳（秒）；接口没给时为 0 */
  pushTime: number;
}

/** 用户的一条预言历史（hsitory_user） */
export interface HistoryRecord {
  id: string;
  question: string;
  answerA: string;
  answerB: string;
  status: number;
  correctAnswer: Answer;
  publishTime: number;
  myAnswer: Answer;
  /** 硬币变化 */
  coinChange: number;
  anchorName: string;
  /** 左 / 右投注人数；接口没给时为 null */
  counts: { a: number; b: number } | null;
  /** 门票；旧版本存下的记录没有这个字段，读入时补 0（未知） */
  ticket: number;
}

/** 统计只关心的字段 */
export type Outcome = Pick<HistoryRecord, 'status' | 'myAnswer' | 'correctAnswer'>;
