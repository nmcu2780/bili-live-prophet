# B站直播间预言

在 B 站**网页端**直播间使用「预言（硬币竞猜）」的浏览器扩展。B 站官方只在手机 App 里提供这个功能。

扩展在网页上加了下注面板、数据统计和余额走势图，可以接入 AI 帮你分析，还有一个类似量化交易的「因子库 + 回测」。

> ⚠️ 非官方第三方工具，与哔哩哔哩无关。用到的是 B 站移动端接口，可能随改版失效，也可能触发风控。预言要消耗硬币，请量力而为，风险自负。

![主面板与展板](docs/screenshots/main.png)

<sub>截图里的主播、账号、余额和记录都是虚构的演示数据，没有登录任何真实账号。</sub>

## 功能

**预言面板**
- 查看当前主播的预言：倒计时、两边人数和占比、门票、猜对能拿多少硬币
- 一键下注（可以关掉确认框），已结算的题直接显示盈亏
- AI 下过单的题，卡片上会标出 AI 选的一边、可能收益，结算后显示 AI 的输赢
- 可选：在当前预言下面列出自己最近 100 条预言历史

**展板**
- **总数据**：硬币余额折线（今日 / 7 天 / 30 天 / 全部），胜率、称号、各直播间战绩。只记结算后的余额，下注时扣掉的门票不算亏损
- **直播间数据**：追踪的直播间里每一道题（包括你没参与的），以及人数随时间的变化
- **AI**：「对话」填一个模型 API 就能用，见下文；「模拟盘」看 AI 每一单的选择、理由和成绩，可按天筛选
- **数据**：策略回测

**本地数据库**
- B 站的历史接口只返回最近 100 条，扩展会把记录存在本地，越用越全
- 可以在设置里追踪直播间：开播后后台自动记录每一道题
- 可选：采集追踪直播间开播期间的弹幕（研究用，存在本机，保留 30 天；不存用户名和 UID），AI 可以通过 `get_danmaku` 读取，用来分析哪些弹幕信息和结果相关
- 支持导出 JSON、清空数据

## AI

AI 可以查询这里的所有数据（当前预言、历史、直播间记录、余额、逻辑库、模拟盘）。接入方式有两种：

| 方式 | 适合 | 怎么接 |
|---|---|---|
| 填 API | 只想在网页上直接对话 | 设置 › AI 接入 › 模型：填接口地址、Key 和模型名。支持 OpenAI 兼容接口（DeepSeek、通义、Kimi、OpenRouter、本地 Ollama 等）和 Anthropic |
| MCP | 已经在用 Claude Code、Codex、pi 等 AI 工具 | 设置里打开「启用 MCP 接入」，再把扩展目录里的 `mcp-bridge.mjs` 加到 AI 工具的 MCP 配置里（设置页有可复制的命令，需要 Node.js 20+） |

<p>
<img src="docs/screenshots/ai-chat.png" width="400" alt="AI 对话">
<img src="docs/screenshots/logic.png" width="400" alt="预测逻辑库">
</p>

- 输入框里可以上传图片和文本文件（也可以直接粘贴截图）；图片需要模型支持识图
- **权限**由你在 AI 页的盾牌按钮里控制，默认全部关闭：
  - 编辑逻辑库
  - 模拟下注
  - 自动模拟下注（每出一道新题，AI 自己分析并下模拟单）
  - 真实下注（只在你明确要求时才下）
- API Key 只存在本机扩展里，只在扩展后台使用，不会进入 B 站页面，导出数据时也会去掉。第一次使用某个接口地址时，浏览器会弹窗请你授权访问该域名

### 预测逻辑库与回测

逻辑库相当于量化交易里的因子库：每个因子是一条可以量化的规则。

- **信号因子**投票押 A 或 B，按权重计票，票多的一边胜出
  - 内置：押冷门、跟大众、主播倾向、连续结果、题目关键词
- **过滤因子**不满足条件就不下注
  - 内置：赔率范围、门票上限
- **自定义因子**由 AI 研究数据后写成规则保存进来，例如「冷门一边占 20%–35% 时押冷门」
- 点因子名后面的「+」，可以看它的逻辑说明和单独回测的成绩

「数据」页把策略套到过去的题目上，看每题押一张门票会赚还是亏，并和「全押 A / 全押 B」对比。「AI › 模拟盘」记录 AI 的模拟单和真实单，题目结算后按真实结果算盈亏，用来检验 AI 自己的判断。

<p>
<img src="docs/screenshots/backtest.png" width="400" alt="策略回测">
<img src="docs/screenshots/paper.png" width="400" alt="AI 模拟盘">
</p>

回测按封盘时的人数估算赔率，实际下注时人数还在变；样本少时结果偶然性很大，只能当参考。

## 安装

1. 到 [Releases](https://github.com/nmcu2780/bili-live-prophet/releases/latest) 下载最新的 `bili-live-prophet-v*.zip`，解压到一个固定的文件夹（之后别删）
2. 打开浏览器的扩展管理页（Chrome：`chrome://extensions`，Edge：`edge://extensions`，其他 Chromium 内核浏览器同理）
3. 打开「开发者模式」
4. 点「加载已解压的扩展程序」，选择刚才解压出的文件夹
5. 打开任意 B 站直播间，右下角会出现紫色水晶球按钮（可拖动）

扩展直接使用你在网页上的 B 站登录状态，不需要另外登录。

**更新**：下载新版本解压后覆盖原文件夹，再在扩展管理页点这个扩展的「重新加载」。本地数据保存在浏览器里，覆盖文件不会丢失。

## 开发

从源码构建需要 Node.js 20+：

```bash
npm install
npm run build      # 构建到 dist/，在扩展管理页加载 dist/ 即可
npm run watch      # 改代码自动重新构建
npm run check      # TypeScript 类型检查
npm test           # 单元测试（vitest）
npm run package    # 构建并打成 bili-live-prophet-v<版本>.zip
```

发布：改好 `manifest.json` 和 `package.json` 的版本号，推送 `v<版本>` 标签后，GitHub Actions 会运行检查和测试，然后把 zip 发布到 Releases。

| 目录 | 内容 |
|---|---|
| `src/api` | B 站接口、WBI 签名 |
| `src/domain` | 纯函数：预言、历史、余额走势、逻辑库与回测、模拟盘 |
| `src/app` | 状态、动作、本地存储 |
| `src/ui` | 界面（Shadow DOM，不受 B 站页面样式影响） |
| `src/background` | 后台：直播间追踪（弹幕长连接）、AI 对话、MCP、模拟盘结算 |
| `src/ai`, `src/mcp` | 模型调用与工具循环、MCP 桥接程序 |

## 用到的接口

| 功能 | 接口 |
|---|---|
| 房间、主播 | `/room/v1/Room/room_init`、`/xlive/web-room/v1/index/getRoomBaseInfo` |
| 预言列表与余额 | `/xlive/app-ucenter/v1/elden/get_by_user` |
| 下注 | `/xlive/app-ucenter/v1/elden/user_join`（CSRF 用 Cookie 里的 `bili_jct`） |
| 我的历史 | `/xlive/app-ucenter/v1/elden/hsitory_user`（拼写来自 B 站，固定返回最近 100 条） |
| 余额校验 | `/xlive/app-ucenter/v1/elden/is_in_fans_group` |
| 开播信号 | `getDanmuInfo`（WBI 签名）+ 弹幕 WebSocket |

## 隐私

- 所有数据（预言历史、直播间记录、余额快照、AI 对话、设置）只存在浏览器扩展的本地存储里，不上传到任何服务器
- 扩展只会访问 B 站接口，以及你自己填写并授权的模型接口
- MCP 桥接程序只监听 `127.0.0.1`，并且只接受浏览器扩展发起的连接，网页连不进来

## 致谢

本项目参考并改写自 [tiyoga/bili-live-interact](https://github.com/tiyoga/bili-live-interact)（MIT License）。预言接口的用法、界面布局和图标都来自该项目；之后改写为 TypeScript，并加入了本地数据库、K 线、直播间追踪、AI 与回测等功能。

## 许可

[MIT](LICENSE)
