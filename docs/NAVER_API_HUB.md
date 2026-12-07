# NAVER API HUB 新闻搜索

## 官方入口

- 文档：<https://api.ncloud-docs.com/docs/naver-api-hub-search-news>
- 公共请求格式：<https://api.ncloud-docs.com/docs/naver-api-hub-overview>
- 接口：`GET https://naverapihub.apigw.ntruss.com/search/v1/news`

## 请求头

```text
X-NCP-APIGW-API-KEY-ID: {Client ID}
X-NCP-APIGW-API-KEY: {Client Secret}
```

## 查询参数

| 参数 | 说明 |
| --- | --- |
| `query` | UTF-8 编码的搜索词 |
| `display` | 1..100，默认 10 |
| `start` | 1..1000，默认 1 |
| `sort` | `sim` 或 `date` |
| `format` | `json` 或 `xml` |

## 返回字段

- `title`：标题，匹配词可能包含 `<b>`
- `originallink`：原媒体 URL
- `link`：Naver 新闻 URL；未收录到 Naver 新闻时可能是原媒体 URL
- `description`：摘要
- `pubDate`：Naver 提供时间

程序会清洗 HTML、规范 URL、优先使用 Naver 文章 ID 去重。

## 配额策略

NAVER 文档给出的搜索 API 限制约为 25,000 次/天。本项目：

1. 默认每分钟执行一次配置查询。
2. 有空缺时翻页，遇到旧文章即停止。
3. 多 Key 按最少使用量轮询。
4. 接近限额时自动增大轮询间隔。
5. API 不可用时使用手机新闻搜索兜底。

多 Key 是多个合法 Application 的额度聚合，不是绕过单 Application 的限制。
