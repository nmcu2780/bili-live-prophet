# B站直播间预言

在电脑和手机上更方便地使用 B 站直播间的「预言（硬币竞猜）」。

| | 适合 | 有什么 |
|---|---|---|
| **浏览器扩展** | 在网页端看直播 | 网页上没有的下注面板、数据统计、余额走势、AI 分析、因子库和回测 |
| **Android App** | 在手机 B 站 App 里看直播 | 悬浮球盖在 B 站上面，点开就能下注；数据统计、后台追踪、预测市场 |
| **iOS App（实验）** | 同上 | 和安卓版同一套界面，没有悬浮球和后台追踪；作者没有设备，需要反馈 |

三个版本都在 [Releases](https://github.com/nmcu2780/bili-live-prophet/releases/latest) 下载，安装方法见[下文](#安装)。

> ⚠️ 非官方第三方工具，与哔哩哔哩无关。用的是 B 站移动端接口，可能随改版失效，也可能触发风控。预言要消耗硬币，请量力而为，风险自负。

![主面板与展板](docs/screenshots/main.png)

<sub>截图里的主播、账号、余额和记录都是虚构的演示数据，没有登录任何真实账号。</sub>

## 浏览器扩展

**预言面板**
- 查看当前主播的预言：倒计时、两边人数和占比、门票、猜对能拿多少硬币
- 一键下注（可以关掉确认框），已结算的题直接显示盈亏
- AI 下过单的题，卡片上会标出 AI 选的一边、可能收益，结算后显示 AI 的输赢
- 封盘后显示押两边各能赚多少，不管有没有下注
- 可选：列出当前直播间最近 12 小时的全部预言，或自己最近 100 条预言历史

**展板**
- **总数据**：硬币余额折线（今日 / 7 天 / 30 天 / 全部），胜率、称号、各直播间战绩。只记结算后的余额，下注时扣掉的门票不算亏损
- **直播间数据**：追踪的直播间里每一道题（包括你没参与的），以及人数随时间的变化
- **AI**：「对话」填一个模型 API 就能用，见下文；「模拟盘」看 AI 每一单的选择、理由和成绩，可按天筛选
- **数据**：量化回测（自选最多三条策略画累计盈亏，横轴可按题目或按时间），以及本机存的全部数据：我的预言、直播间题目、余额快照、AI 模拟单、弹幕，都能按主播和日期筛选

**本地数据库**
- B 站的历史接口只返回最近 100 条，扩展会把记录存在本地，越用越全
- 可以在设置里追踪直播间：开播后后台自动记录每一道题
- 可选：采集追踪直播间有预言时的弹幕（开题前 3 分钟到最后一道结算后 5 分钟）（研究用，存在本机，保留 30 天；不存用户名和 UID），AI 可以通过 `get_danmaku` 读取，用来分析哪些弹幕信息和结果相关
- 支持导出 JSON、清空数据

**场景插件**（设置 › 场景插件，按直播间打开）
- **PvZ 杂交版（创意工坊关卡）**：押注面板顶部多一张「当前关卡」卡片。主播换关时填工坊关卡号，扩展从 [植物大战僵尸杂交版官网](https://www.pvzhe.com/levels) 的关卡页取这一关的完成 / 失败 / 放弃人数和标签，每轮题目记下当时的关卡和第几次尝试
  - 「收集」模式只在填关卡号时取一次数据；「跑盘」模式每轮结算后重新取一次
  - 逻辑库多出关卡通关率、失败率、放弃率、游玩次数、第几次尝试、关卡标签、主播最近过关率、主播平均尝试次数等特征，可以写规则回测
  - 「数据 › 关卡」列出每一关试了几次、结局（最后一轮开「能」算过关，开「不能」算放弃），以及通关率、失败率、放弃率、游玩次数的变化曲线

<img src="docs/screenshots/pvz.png" width="300" alt="PvZ 当前关卡">

### AI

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

#### 预测逻辑库与回测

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

## 手机版

<p>
<img src="docs/screenshots/android-prophet.png" width="200" alt="预言">
<img src="docs/screenshots/android-board.png" width="200" alt="展板">
<img src="docs/screenshots/android-form.png" width="200" alt="预测表单">
<img src="docs/screenshots/android-market.png" width="200" alt="预测市场">
</p>

独立 App，不修改 B 站 App。

- 扫码登录 B 站，登录信息加密后只存在手机上
- **悬浮球**（仅 Android）：盖在 B 站 App 上面，点开就是预言、展板和市场；有题在开时，球上显示倒计时和题数
- **切换直播间**：自动识别刚在 B 站 App 里打开的直播间（读账号的观看历史，可以关），也可以填房间号或链接；Android 上还能从 B 站的「分享」选「切到这个直播间的预言」
- **展板**，「总数据」从上到下三块，「官方市场」单独列出我参与过的预测和总成绩：
  - 总数据：硬币余额、盈亏和余额走势
  - 数据统计：个人胜率、盈亏比、称号、每注平均获利；任选一个直播间的数据（盈亏比、总投入、回报率、人多的一边赢的比例等）；官方市场的准确率和投入返还
  - 预测表单：收集到的全部直播间预言（不管参没参与）和我参与过的官方市场预测排在一起，每道都显示主播和两边的盈利；可以按直播间、日期、我的结果、题目里的字、进度、哪边赢和门票筛选，并统计筛选出来的题
- **市场**：「直播市场」找出正在进行预言的直播间，可以按主播名、标题、房间号或标签搜索；「官方市场」浏览和参与 B 站[预测广场](https://www.bilibili.com/blackboard/era/FrfMUTqjlci54bkq.html)的预测和专题
- **追踪直播间**：在「展板 › 数据统计」里选中直播间再打开，开播后自动记录每一道题。Android 在后台也会记，iOS 只在 App 打开时记
- **插件**：在设置里按直播间打开。自带「PvZ 杂交版」，记录每一关的通关率变化和尝试次数，打开后展板里会多出「关卡」；也可以[自己写插件](docs/plugins.md)，把别的网站上的数据显示在预言页
- **数据互通**：扩展「设置 › 导出 JSON」的文件可以直接导入，反过来也行

AI、量化回测、模拟盘和弹幕采集只在浏览器扩展里有。

> iOS 版只在模拟器里检查过，没有在真机上用过。试用后请到 [Issues](https://github.com/nmcu2780/bili-live-prophet/issues) 反馈：写上机型、系统版本、哪一步有问题，最好带截图。

## 安装

都在 [Releases](https://github.com/nmcu2780/bili-live-prophet/releases/latest) 下载。

### 浏览器扩展

1. 下载 `bili-live-prophet-v*.zip`，解压到一个固定的文件夹（之后别删）
2. 打开浏览器的扩展管理页（Chrome：`chrome://extensions`，Edge：`edge://extensions`，其他 Chromium 内核浏览器同理）
3. 打开「开发者模式」
4. 点「加载已解压的扩展程序」，选择刚才解压出的文件夹
5. 打开任意 B 站直播间，右下角会出现紫色的星星按钮（可拖动）

扩展直接使用你在网页上的 B 站登录状态，不需要另外登录。

**更新**：下载新版本解压后覆盖原文件夹，再在扩展管理页点这个扩展的「重新加载」。本地数据保存在浏览器里，覆盖文件不会丢失。

### Android

需要 Android 8 以上。

1. 下载 `bili-live-prophet-v*-android.apk`，打开安装（第一次要允许浏览器或文件管理器安装应用）
2. 打开 App，用 B 站 App 扫码登录
3. 在「设置」里打开悬浮球，按提示允许「显示在其他应用上层」

更新时直接覆盖安装。如果系统的深色模式让图标变黑、底色发灰，在系统深色模式的应用列表里把「直播预言」排除。

### iOS

需要 iOS 16 以上。`bili-live-prophet-v*-ios-unsigned.ipa` **没有签名**，不能直接安装，要用 AltStore、Sideloadly 这类工具以自己的 Apple ID 签名后安装；免费账号签的 7 天后要重签。

## 开发

### 浏览器扩展

从源码构建需要 Node.js 20+：

```bash
npm install
npm run build      # 构建到 dist/，在扩展管理页加载 dist/ 即可
npm run watch      # 改代码自动重新构建
npm run check      # TypeScript 类型检查
npm test           # 单元测试（vitest）
npm run package    # 构建并打成 bili-live-prophet-v<版本>.zip
```

发布在本机完成：改好 `manifest.json`、`package.json`、`android/build.gradle.kts` 和 `ios/project.yml` 的版本号，把更新说明写进 `docs/releases/v<版本>.md`，跑完检查和测试，打包扩展 zip 和正式签名的 APK，再用 `gh release create` 上传。ipa 只能在 macOS 上打，取 `ios` 工作流的产物。

| 目录 | 内容 |
|---|---|
| `src/api` | B 站接口、WBI 签名 |
| `src/domain` | 纯函数：预言、历史、余额走势、逻辑库与回测、模拟盘 |
| `src/app` | 状态、动作、本地存储 |
| `src/ui` | 界面（Shadow DOM，不受 B 站页面样式影响） |
| `src/background` | 后台：直播间追踪（弹幕长连接）、AI 对话、MCP、模拟盘结算 |
| `src/ai`, `src/mcp` | 模型调用与工具循环、MCP 桥接程序 |

### Android

需要 JDK 17–21 和 Android SDK 37（在 `local.properties` 里写 `sdk.dir`）。

```bash
./gradlew :android:assembleRelease         # APK 在 android/build/outputs/apk/release
./gradlew :core:jvmTest :android:testDebugUnitTest
./gradlew :android:recordRoborazziDebug    # 用虚构数据渲染每个页面的截图
```

没有 `keystore.properties` 时用调试签名，和 Releases 里的 APK 签名不同，不能互相覆盖安装。

| 目录 | 内容 |
|---|---|
| `core` | Kotlin Multiplatform：题目模型、平台接口和 B 站实现、余额走势、PvZ、后台追踪，不依赖 Android |
| `ui` | 安卓和 iOS 共用的 Compose 界面和 SQLite 存储，两边各自编译；系统相关的部分在 `Platform` 接口后面 |
| `android` | 悬浮窗、前台服务等安卓专有的部分 |
| `ios` | iOS 专有的部分和 Xcode 工程（XcodeGen），由 GitHub Actions 打包。`./gradlew :ios:compileKotlinIosArm64` 可以在 Linux 上检查编译 |

## 用到的接口

| 功能 | 接口 |
|---|---|
| 房间、主播 | `/room/v1/Room/room_init`、`/xlive/web-room/v1/index/getRoomBaseInfo` |
| 预言列表与余额 | `/xlive/app-ucenter/v1/elden/get_by_user` |
| 下注 | `/xlive/app-ucenter/v1/elden/user_join`（CSRF 用 Cookie 里的 `bili_jct`） |
| 我的历史 | `/xlive/app-ucenter/v1/elden/hsitory_user`（拼写来自 B 站，固定返回最近 100 条） |
| 余额校验 | `/xlive/app-ucenter/v1/elden/is_in_fans_group` |
| 开播信号 | `getDanmuInfo`（WBI 签名）+ 弹幕 WebSocket |
| PvZ 关卡数据（插件） | `https://www.pvzhe.com/levels/{关卡号}` 关卡页（只在填关卡号、跑盘模式每轮结算后取这一关） |

## 隐私

- 所有数据（预言历史、直播间记录、余额快照、AI 对话、设置）只存在浏览器扩展或手机 App 的本地存储里，不上传到任何服务器
- 只会访问 B 站接口、你自己填写并授权的模型接口（仅扩展），以及打开插件后插件要用的网站：PvZ 是 pvzhe.com，手机版自己添加的插件会在添加前写明（都不带 Cookie）
- 手机版的登录 Cookie 用系统密钥加密保存，导出的数据里没有
- MCP 桥接程序只监听 `127.0.0.1`，并且只接受浏览器扩展发起的连接，网页连不进来

## 致谢

本项目参考并改写自 [tiyoga/bili-live-interact](https://github.com/tiyoga/bili-live-interact)（MIT License）。预言接口的用法、界面布局和图标都来自该项目；之后改写为 TypeScript，并加入了本地数据库、K 线、直播间追踪、AI 与回测等功能。

## 许可

[MIT](LICENSE)
