# Naver News Collector

无需官方 API Key 的 Naver 新闻采集器。默认直接读取 Naver 手机新闻搜索结果，面向韩国医美/医院、K-beauty 和金融主题做增量收录。

> 公开页面没有稳定的 SLA。本项目通过串行请求、1.5 秒请求间隔、请求头轮换、指数退避、`Retry-After` 和断点续跑降低 403/429 风险，但无法保证 Naver 永远不调整页面结构或限制访问。请遵守 Naver 服务条款，不要高频轰炸。

## 能力

- 默认 `SOURCE_MODE=mobile`，不需要 Client ID、Client Secret 或任何账号。
- 当前内置 64 个唯一关键词：医美/医院 30、K-beauty 9、金融 25。
- Naver 文章 ID、原媒体 URL 双重去重；跨关键词命中只保存一条正文和多个别名。
- 实时增量采集遇到上一轮已见文章即停止，避免无意义翻页。
- 403、429、5xx、超时和临时未知页面会自动重试；优先遵守 `Retry-After`。
- 请求串行执行，默认间隔 1500ms，并加入随机抖动，避免瞬间并发。
- 轮换移动端/桌面端 User-Agent 与浏览器请求头，减少固定指纹。
- 按日回填使用 2 秒请求间隔和 JSONL 断点；再次运行同一日期范围会跳过已成功项。
- SQLite 持久化、游标分页查询、CSV/JSONL 导出、SSE 运行事件。
- 默认仅监听 `127.0.0.1`；`.env`、数据库和日志不会进入 Git。

## 快速启动

要求 Node.js 22.5 或更新版本，推荐 Node.js 24/26。

```powershell
Copy-Item .env.example .env
npm ci
npm run crawl
npm start
```

浏览器打开 <http://127.0.0.1:3000/>。

`.env.example` 默认就是无 Key 模式：

```dotenv
SOURCE_MODE=mobile
MOBILE_REQUEST_INTERVAL_MS=1500
MOBILE_RETRY_LIMIT=2
MOBILE_RETRY_DELAY_MS=1200
```

如果 Naver 持续返回 403，把 `MOBILE_REQUEST_INTERVAL_MS` 调到 `2500` 或 `3000`，不要通过增加并发解决。回填 2026-11-11 至 2026-12-07：

```powershell
node scripts/backfill.js 2026-11-11 2026-12-07
```

同一命令可以重复执行，程序会从数据库目录中的回填 JSONL 断点继续，并跳过已经成功的日期/关键词/排序组合。

## 403 与限流策略

1. 所有关键词串行请求，起始间隔 1.5 秒并有随机抖动。
2. 403、408、425、429、5xx、超时或疑似风控页面最多重试 2 次。
3. 有 `Retry-After` 时优先按服务端时间等待；否则指数退避。
4. 真实浏览器风格的 `User-Agent`、`Referer`、`Sec-Fetch-*` 和语言头轮换。
5. 页面结构未知时直接报错，不写入伪造或空文章。
6. 实时采集遇到已见文章立即停止当前关键词翻页。
7. 回填遇到 401/403/429 会保存断点后暂停，避免继续触发限制。

这些是稳健降频措施，不是破解或绕过 Naver 私有鉴权的方案。

## 可选：官方 NAVER API HUB

只用公开页面时不需要这一节。如果以后希望使用官方结构化数据，可以设置：

```dotenv
SOURCE_MODE=auto
NAVER_API_CLIENT_ID=你的ClientID
NAVER_API_CLIENT_SECRET=你的ClientSecret
```

或配置多 Key：

```dotenv
NAVER_API_KEYS_JSON=[{"id":"id-1","secret":"secret-1","label":"key-1","dailyLimit":25000}]
```

官方接口：`GET https://naverapihub.apigw.ntruss.com/search/v1/news`。参考 `docs/NAVER_API_HUB.md`。

## 频率与容量

默认 `POLL_INTERVAL_MS=60000`，14 个关键词每分钟各执行一次。无 Key 模式没有“每日 25000 次”的硬额度，但仍受公开页面访问策略影响，因此默认请求间隔不能设为 0。

可通过以下方式降低被限制概率：

1. 增大 `MOBILE_REQUEST_INTERVAL_MS`。
2. 增大 `POLL_INTERVAL_MS`。
3. 将不同主题拆到不同实例，但每台实例仍应保持串行。
4. 需要历史窗口时使用内置回填与断点，而不是短时间内大量并发。

## 主题配置

编辑 `config/topics.json`：

```json
{
  "topics": [
    {
      "id": "finance",
      "name": "金融",
      "enabled": true,
      "queries": ["금융", "은행", "증권"]
    }
  ]
}
```

当前默认主题：

- `medical-aesthetics`：성형외과、피부과、미용의료、보톡스、필러
- `kbeauty`：K뷰티、K-beauty、kbeauty、화장품
- `finance`：금융、은행、증권、보험、핀테크

NAVER 新闻搜索 API 是按关键词返回结果，不提供“整个门户所有板块”的单一全量接口，因此“全部板块”通过可配置关键词组实现。以后增加板块只需添加 topic，不需要改代码。

## 常用命令

```powershell
# 单次采集
npm run crawl

# 启动 HTTP 服务和调度器
npm start

# 测试
npm test

# 语法及配置检查
npm run check

# 导出金融主题最近数据为 JSONL
npm run export -- --format=jsonl --topic=finance --limit=10000 --out=exports/finance.jsonl

# 导出 CSV
npm run export -- --format=csv --topic=kbeauty --from=2026-12-01T00:00:00+09:00 --out=exports/kbeauty.csv
```

## HTTP API

- `GET /healthz`
- `GET /api/v1/stats`
- `GET /api/v1/topics`
- `GET /api/v1/articles?topic=finance&q=은행&limit=50&cursor=...`
- `GET /api/v1/stream`
- `POST /api/v1/admin/crawl`

手动触发采集：

```powershell
curl.exe -X POST http://127.0.0.1:3000/api/v1/admin/crawl -H "Authorization: Bearer change-me"
```

生产环境务必修改 `ADMIN_TOKEN`。

## 按日回填

`node scripts/backfill.js 2026-11-07 2026-12-07` 按韩国日期查询启用的关键词，起止日期均包含在内。结果写入配置的 SQLite 数据库。回填按搜索日期记录到日，`mobile-backfill` 记录的韩国时间 00:00 表示该日，具体发表时间未知。

数据库目录中的 `backfill-起始日-结束日.jsonl` 记录每个搜索的结果。先按日期完成全部关键词的最新排序搜索，再对满页结果补查相关度排序并标记潜在截断。公开网页请求串行执行，起始间隔至少 2 秒。

遇到访问拒绝或限流会保存断点并停止。如果响应带有 `Retry-After`，它会写入回填日志。等来源恢复并且等待时间到期后，使用相同日期范围和同一数据库继续未完成的搜索。

## 数据与备份

数据库默认位于 `data/naver-news.sqlite`。SQLite 使用 WAL 模式，备份时建议暂停写入或使用 `.backup` 命令。

```powershell
node -e "const {DatabaseSync}=require('node:sqlite'); const db=new DatabaseSync('data/naver-news.sqlite'); db.exec(\".backup 'data/backup.sqlite'\"); db.close()"
```

## Docker

```powershell
Copy-Item .env.example .env
docker compose up -d --build
```

仪表盘默认映射到 <http://127.0.0.1:3000/>。

## 限制与合规

- 仅采集搜索结果公开返回的标题、摘要、链接和发布时间。
- 不绕过登录、付费墙、CAPTCHA 或官方配额。
- 文章正文版权归原媒体所有；对外发布或二次分发前应确认使用条款。
- 手机搜索是兜底路径，页面结构可能变化；官方 API 更稳定。
