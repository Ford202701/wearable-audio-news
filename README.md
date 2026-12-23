# 穿戴音频日报 🎧

每天自动抓取最新「穿戴设备 / 音频设备」新闻，展示**新品上市、价格、发售区域（国家）**，分为**穿戴**、**音频**两栏，每天定时更新。

## 功能

| 需求 | 实现 |
| --- | --- |
| 新产品上市 | 关键词识别，页面打「🆕 新品」标签，可勾选"仅看新品" |
| 价格 | 从标题/摘要自动提取（$ / ¥ / € / £ / 元） |
| 区域国家 | 从标题/摘要自动识别（美国、中国大陆、欧洲……可多个） |
| 穿戴一栏、音频一栏 | 顶部标签页切换，可同时属于两栏（如智能眼镜） |
| 每天更新 | GitHub Actions 每天北京时间 09:00 自动抓取并发布 |

## 部署到 GitHub Pages（一次性操作）

```bash
cd wearable-audio-news
git init -b main
git add -A
git commit -m "init: 穿戴音频日报"

# 在 GitHub 上新建一个仓库后（不要勾选自动生成 README）：
git remote add origin https://github.com/<你的用户名>/<仓库名>.git
git push -u origin main
```

然后打开仓库页面 → **Settings → Pages → Build and deployment → Source 选择 "GitHub Actions"**。

完成后的访问地址：`https://<你的用户名>.github.io/<仓库名>/`

> 之后无需任何操作：Actions 每天自动抓取 → 提交数据 → 重新部署。
> 也可以在仓库 **Actions** 页面手动点 "每日新闻更新 → Run workflow" 立即更新。

## 本地预览 / 本地手动更新

```bash
node scripts/fetch_news.mjs      # 抓取一次并更新 data/
```

然后双击打开 `index.html` 即可（有 news.js 兜底，无需启动服务器）；
或起一个本地服务：`node scripts/serve.mjs 8080`，访问 http://localhost:8080

## 配置

全部在 `scripts/fetch_news.mjs` 顶部的配置区：

- **SOURCES**：RSS 源列表，可增删（国内源、海外源均可）
- **AUDIO_KEYWORDS / WEARABLE_KEYWORDS**：两栏的分类关键词
- **LAUNCH_KEYWORDS**：新品识别关键词
- **REGION_RULES**：地区识别规则
- **cron 时间**：`.github/workflows/daily.yml` 中 `cron: '0 1 * * *'`（UTC 时间，+8 即北京时间）

## 手动补一条新闻

编辑 `data/news.json`，在 `items` 数组开头加一条（字段仿照已有条目），然后运行一次
`node scripts/fetch_news.mjs`（离线也能跑，它会重写 `data/news.js` 兜底文件）。

## 数据结构

```json
{
  "updated": "2026-12-23T01:05:00.000Z",
  "total": 128,
  "items": [
    {
      "id": "a1b2c3d4e5f6",
      "title": "Xiaomi OpenWear Stereo Pro 发布，售价 999 元",
      "url": "https://…",
      "source": "IT之家",
      "date": "2026-12-23",
      "categories": ["audio"],
      "is_launch": true,
      "price": "999元",
      "regions": ["中国大陆", "全球"],
      "summary": "…"
    }
  ]
}
```
