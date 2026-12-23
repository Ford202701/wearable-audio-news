/**
 * 穿戴音频日报 — 每日新闻抓取脚本（零依赖，Node 18+）
 *
 * 流程：抓取 RSS 源 → 关键词筛选「穿戴/音频」→ 提取价格/地区/新品标记
 *      → 去重 → 与 data/news.json 合并 → 输出 news.json + news.js
 *
 * 定时任务：GitHub Actions 每天自动运行（见 .github/workflows/daily.yml）
 * 手动运行：node scripts/fetch_news.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DATA_DIR = path.join(ROOT, 'data');
const JSON_FILE = path.join(DATA_DIR, 'news.json');
const JS_FILE = path.join(DATA_DIR, 'news.js');

// ======================= 配置区 =======================

/** RSS 源：可自行增删 */
const SOURCES = [
  // 国际科技媒体
  { name: 'The Verge', url: 'https://www.theverge.com/rss/index.xml' },
  { name: 'Engadget', url: 'https://www.engadget.com/rss.xml' },
  { name: '9to5Mac', url: 'https://9to5mac.com/feed/' },
  { name: '9to5Google', url: 'https://9to5google.com/feed/' },
  { name: 'GSMArena', url: 'https://www.gsmarena.com/rss-news-reviews.php' },
  { name: 'SoundGuys', url: 'https://www.soundguys.com/feed/' },
  { name: 'Android Authority', url: 'https://www.androidauthority.com/feed/' },
  { name: 'Wareable', url: 'https://www.wareable.com/feed' },
  // 中文科技媒体
  { name: 'IT之家', url: 'https://www.ithome.com/rss/' },
  { name: '爱范儿', url: 'https://www.ifanr.com/feed' },
  { name: '少数派', url: 'https://sspai.com/feed' },
];

const LOOKBACK_DAYS = 3;    // 只收录最近 N 天的资讯
const KEEP_DAYS = 90;       // 数据文件保留最近 N 天
const MAX_PER_FEED = 60;    // 每个源最多解析条数
const TIMEOUT_MS = 20_000;  // 单源请求超时
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126 Safari/537.36';

/** 「音频」栏关键词（命中即归入音频栏） */
const AUDIO_KEYWORDS = [
  'earbuds', 'earbud', 'earphone', 'headphone', 'headset', 'tws',
  'airpods', 'airpod', 'galaxy buds', 'pixel buds', 'linkbuds',
  'soundcore', 'jabra', 'sennheiser', 'bose', 'beats', 'marshall', 'jbl',
  'soundpeats', 'nothing ear', 'sony wh-', 'sony wf-', 'wf-1000', 'wh-1000',
  'bone conduction', 'bone-conduction', 'open-ear', 'open ear', 'openwear',
  'hearable', 'hearing aid', 'smart glasses', 'ai glasses', 'ray-ban meta', 'rayban meta',
  '耳机', '耳塞', '耳夹', '耳挂', '头戴', '降噪', '骨传导', '助听', '开放式耳机',
];

/** 「穿戴」栏关键词（命中即归入穿戴栏） */
const WEARABLE_KEYWORDS = [
  'smartwatch', 'smart watch', 'wearable', 'fitness band', 'fitness tracker',
  'smart ring', 'smart-ring', 'smart band', 'mi band', 'oura', 'garmin',
  'fitbit', 'amazfit', 'whoop', 'apple watch', 'galaxy watch', 'pixel watch',
  'huawei watch', 'watch gt', 'watch ultimate', 'watch d2', 'watch 5', 'watch 4',
  'smart glasses', 'ai glasses', 'ar glasses', 'ray-ban meta', 'rayban meta',
  'vision pro', 'meta quest',
  '智能手表', '智能手环', '手环', '智能戒指', '指环', '智能眼镜', '穿戴', '手表',
];

/** 「新品」标记关键词（命中则打上新品/上市标签） */
const LAUNCH_KEYWORDS = [
  'launch', 'unveil', 'announc', 'debut', 'goes official', 'goes on sale',
  'go on sale', 'now available', 'available now', 'preorder', 'pre-order',
  'priced at', 'starts at', 'release',
  '发布', '上市', '开卖', '开售', '发售', '亮相', '推出', '首发', '预售', '上架', '售价',
];

/** 地区识别规则（按顺序全部匹配，可多个） */
const REGION_RULES = [
  { name: '中国香港', re: /\bHong ?Kong\b|香港|港版/ },
  { name: '中国台湾', re: /\bTaiwan\b|台湾|台版|台北/ },
  { name: '美国', re: /\bU\.?S\.?A?\b|[Uu]nited [Ss]tates|[Aa]merica|北美|美国|美版/ },
  { name: '中国大陆', re: /中国(?!台湾|香港|澳门)|国行|大陆|内地/ },
  { name: '日本', re: /\bJapan\b|日本|日版|东京/ },
  { name: '韩国', re: /\bKorea\b|\bSeoul\b|韩国|首尔|韩版/ },
  { name: '印度', re: /\bIndia\b|印度/ },
  { name: '英国', re: /\bUK\b|\bBritain\b|United Kingdom|英国|英版/ },
  { name: '欧洲', re: /\bEurope\b|欧盟|欧洲|欧版/ },
  { name: '德国', re: /\bGermany\b|\bBerlin\b|德国/ },
  { name: '法国', re: /\bFrance\b|\bParis\b|法国|巴黎/ },
  { name: '加拿大', re: /\bCanada\b|加拿大/ },
  { name: '澳洲', re: /\bAustralia\b|澳大利亚|澳洲/ },
  { name: '东南亚', re: /\bSoutheast Asia\b|东南亚|新加坡|泰国|越南|马来西亚|印尼|菲律宾/ },
  { name: '中东', re: /\bMiddle East\b|中东|迪拜|沙特|阿联酋/ },
  { name: '全球', re: /\bGlobal(?:ly)?\b|worldwide|全球|国际/ },
];

/** 价格正则：$199 / £249 / €299 / ¥1299 / 1299元 / US$99 / NT$6450 */
const PRICE_RE =
  /(?:US|NT|HK|CA|AU|SG|CNY|RMB)?\$\s?\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?|£\s?\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?|€\s?\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?|[¥￥]\s?\d{1,6}(?:,\d{3})*(?:\.\d{1,2})?|\d{1,6}(?:,\d{3})*(?:\.\d{1,2})?\s*(?:元|人民币)/;

// ======================= 工具函数 =======================

const AUDIO_RE = buildKeywordRegex(AUDIO_KEYWORDS);
const WEARABLE_RE = buildKeywordRegex(WEARABLE_KEYWORDS);
const LAUNCH_RE = buildKeywordRegex(LAUNCH_KEYWORDS);

function buildKeywordRegex(keywords) {
  const escaped = keywords.map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return new RegExp(escaped.join('|'), 'i');
}

/** 提取价格（优先标题），金额不合理时返回 '' */
export function extractPrice(title, summary) {
  for (const text of [title, summary]) {
    const m = text && text.match(PRICE_RE);
    if (m) {
      const n = parseFloat(m[0].replace(/[^\d.]/g, ''));
      if (n >= 9 && n <= 99999) return m[0].replace(/\s+/g, '');
    }
  }
  return '';
}

/** 提取发售地区（可能多个） */
export function extractRegions(text) {
  const hits = [];
  for (const rule of REGION_RULES) {
    if (rule.re.test(text) && !hits.includes(rule.name)) hits.push(rule.name);
  }
  return hits;
}

/** 分类：返回 ['wearable'] / ['audio'] / 两者都有 / 空（空=不收录） */
export function categorize(text) {
  const cats = [];
  if (WEARABLE_RE.test(text)) cats.push('wearable');
  if (AUDIO_RE.test(text)) cats.push('audio');
  return cats;
}

/** 是否新品/上市类消息 */
export function isLaunch(text) {
  return LAUNCH_RE.test(text);
}

function decodeEntities(s) {
  const named = {
    amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
    ldquo: '“', rdquo: '”', lsquo: '‘', rsquo: '’',
    hellip: '…', mdash: '—', ndash: '–', copy: '©', reg: '®', trade: '™',
  };
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d))
    .replace(/&([a-z]+);/gi, (m, n) => named[n.toLowerCase()] ?? m);
}

function clean(s) {
  return decodeEntities(
    (s || '')
      .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
      .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
  )
    .replace(/\s+/g, ' ')
    .trim();
}

function extractTag(block, tag) {
  const m = block.match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, 'i'));
  return m ? m[1] : '';
}

function beijingDate(d) {
  return d.toLocaleDateString('sv', { timeZone: 'Asia/Shanghai' });
}

function titleKey(title) {
  return title.toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '');
}

function makeId(url) {
  return crypto.createHash('sha1').update(url).digest('hex').slice(0, 12);
}

// ======================= RSS 解析 =======================

function parseFeed(xml) {
  const isAtom = /<feed[\s>]/i.test(xml);
  const tag = isAtom ? 'entry' : 'item';
  const blocks = [...xml.matchAll(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, 'gi'))].map(
    (m) => m[1]
  );
  const items = [];
  for (const b of blocks.slice(0, MAX_PER_FEED)) {
    const title = clean(extractTag(b, 'title'));
    if (!title) continue;

    let link;
    if (isAtom) {
      const alt = b.match(/<link[^>]*rel="alternate"[^>]*href="([^"]+)"/i);
      const any = b.match(/<link[^>]*href="([^"]+)"/i);
      link = (alt && alt[1]) || (any && any[1]) || '';
    } else {
      link = clean(extractTag(b, 'link'));
      if (!/^https?:\/\//i.test(link)) {
        const href = b.match(/<link[^>]*href="([^"]+)"/i);
        link = href ? href[1] : '';
      }
    }
    if (!/^https?:\/\//i.test(link)) continue;

    const summaryRaw = clean(
      extractTag(b, 'description') || extractTag(b, 'summary') || extractTag(b, 'content') || extractTag(b, 'content:encoded')
    );
    const dateRaw =
      extractTag(b, 'pubDate') || extractTag(b, 'published') || extractTag(b, 'updated') || extractTag(b, 'dc:date');
    const d = dateRaw ? new Date(clean(dateRaw)) : new Date();
    const date = isNaN(d) ? beijingDate(new Date()) : beijingDate(d);

    items.push({
      title,
      url: link.split('?')[0],
      summary: summaryRaw.slice(0, 200),
      date,
      published: isNaN(d) ? new Date().toISOString() : d.toISOString(),
    });
  }
  return items;
}

async function fetchSource(src, attempt = 0) {
  try {
    const res = await fetch(src.url, {
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { 'User-Agent': UA, Accept: 'application/rss+xml, application/xml, text/xml, */*' },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const xml = await res.text();
    const entries = parseFeed(xml);
    console.log(`  ✓ ${src.name}: ${entries.length} 条`);
    return entries;
  } catch (err) {
    if (attempt < 1) return fetchSource(src, attempt + 1);
    console.warn(`  ✗ ${src.name}: ${err.message}`);
    return [];
  }
}

// ======================= 主流程 =======================

export function toNewsItem(entry, sourceName) {
  const text = `${entry.title} ${entry.summary}`;
  const categories = categorize(text);
  if (categories.length === 0) return null; // 不属于穿戴/音频，丢弃
  return {
    id: makeId(entry.url),
    title: entry.title,
    url: entry.url,
    source: sourceName,
    date: entry.date,
    published: entry.published,
    categories,
    is_launch: isLaunch(text),
    price: extractPrice(entry.title, entry.summary),
    regions: extractRegions(text),
    summary: entry.summary,
  };
}

async function main() {
  console.log(`开始抓取 ${SOURCES.length} 个 RSS 源…`);
  const results = await Promise.all(SOURCES.map(fetchSource));
  // results[i] 与 SOURCES[i] 一一对应，给每条记录打上来源名
  const entries = results.flatMap((list, i) => list.map((e) => ({ ...e, source: SOURCES[i].name })));
  console.log(`共取回 ${entries.length} 条，正在筛选分类…`);

  // 与已有数据合并
  const cutoffKeep = beijingDate(new Date(Date.now() - KEEP_DAYS * 86400000));
  const cutoffNew = beijingDate(new Date(Date.now() - LOOKBACK_DAYS * 86400000));
  const existing = fs.existsSync(JSON_FILE) ? JSON.parse(fs.readFileSync(JSON_FILE, 'utf8')) : { items: [] };

  const seenUrls = new Set();
  const seenTitles = new Set();
  for (const it of existing.items) {
    seenUrls.add(it.url);
    seenTitles.add(titleKey(it.title));
  }

  let added = 0;
  const newItems = [];
  for (const e of entries) {
    if (e.date < cutoffNew) continue;
    const item = toNewsItem(e, e.source);
    if (!item) continue;
    if (seenUrls.has(item.url) || seenTitles.has(titleKey(item.title))) continue;
    seenUrls.add(item.url);
    seenTitles.add(titleKey(item.title));
    newItems.push(item);
    added++;
  }

  const all = [...newItems, ...existing.items]
    .filter((it) => it.date >= cutoffKeep)
    .sort((a, b) => (a.date === b.date ? (b.published || '').localeCompare(a.published || '') : b.date.localeCompare(a.date)));

  const payload = {
    updated: new Date().toISOString(),
    total: all.length,
    items: all,
  };

  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(JSON_FILE, JSON.stringify(payload, null, 2), 'utf8');
  fs.writeFileSync(JS_FILE, 'window.NEWS_DATA = ' + JSON.stringify(payload) + ';\n', 'utf8');

  console.log(`新增 ${added} 条，库存 ${all.length} 条 → data/news.json`);
}

// 仅直接运行时执行 main（import 时不执行，便于测试）
const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) main().catch((err) => {
  console.error(err);
  process.exit(1);
});
