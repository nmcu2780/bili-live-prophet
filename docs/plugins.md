# 自己写插件（手机版）

插件把某个网站上的数据显示成预言页顶部的一张卡片，例如主播的战绩、排名、当前关卡。它是一段 JSON，只说明「从哪个网址取哪几项数据」，不能运行代码。

## 添加

1. 「设置 › 插件 › 添加插件」，粘贴插件内容，或者填放着插件内容的 `https://` 网址，也可以选文件
2. 看清楚它会访问哪个网站，再点「添加」
3. 先切到要用的直播间，再打开插件的开关。每个直播间分别开关

添加同名的插件会替换旧的。

可以先试这个例子，把网址粘进去：

```
https://raw.githubusercontent.com/nmcu2780/bili-live-prophet/main/docs/plugins/live-room.json
```

## 格式

```json
{
  "name": "战绩查询",
  "description": "按昵称查战绩",
  "input": "昵称",
  "url": "https://api.example.com/player?name={input}",
  "link": "https://example.com/player/{input}",
  "refresh": 60,
  "fields": [
    { "label": "胜率", "json": "data.list.0.rate", "suffix": "%" },
    { "label": "段位", "regex": "<b class=\"rank\">(.*?)</b>" }
  ]
}
```

| 字段 | 必填 | 说明 |
|---|---|---|
| `name` | 是 | 插件名，也用来区分插件 |
| `description` | | 一句话说明 |
| `input` | | 要用户填的内容叫什么，不写就不用填 |
| `url` | 是 | 取数据的网址，必须是 `https://`，域名要写死 |
| `link` | | 点卡片标题打开的网页 |
| `refresh` | | 多少秒取一次，默认 60，最少 10 |
| `fields` | 是 | 要显示的数据，每项写 `json` 或 `regex` 其中一个，`suffix` 是加在后面的单位 |

- `url` 和 `link` 里可以用 `{input}`（用户填的内容）、`{room}`（房间号）、`{anchor}`（主播 UID）
- `json` 是取值的路径，用点隔开，数组用从 0 开始的序号
- `regex` 取第一个括号里的内容，适合只有网页、没有接口的网站

请求不带 B 站登录信息，只有卡片显示着的时候才会取数据。数据只用来显示，不会记进历史。
