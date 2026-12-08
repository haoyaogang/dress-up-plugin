#!/usr/bin/env node
/**
 * 换装小屋 · 面板服务（虚拟 + 真人 双模式）
 *
 * 为什么要有这个 Node 服务：
 *   1) 面板是 webview，file:// 下 ES module 会被 CORS 拦死，必须走 http；
 *   2) 真人换装要调图片模型。★ 模型与 API Key 不归插件管：统一走宿主的 image.edit
 *      能力（经宿主注入的能力接口调用）；本服务只负责「收图 → 调能力 → 落盘 / 缓存 / 索引」，
 *      不持有任何 Key，也不读宿主任一内部文件。
 *   3) catalog.js 由这里 import 一次，MCP 工具与面板共用同一份清单。
 *
 * ★ 真人换装的技术真相（改之前必须理解，否则会设计错）：
 *   照片换装不是「图层叠加」，而是「AI 图生图重绘」。每次改动= 一次模型调用（实测 20–30 秒）。
 *   把「人物图 + 服装图」一起作为参考图喂模型，它自己看衣服长什么样，不需要用户打描述
 *   （多图参考的具体字段由宿主多模态链路按模型适配，插件不再需要关心）。
 *   代价：单次慢、有随机性 → 必须做结果缓存 + 前端明确的进度提示。
 */

import { createServer } from 'node:http';
import { readFile, writeFile, mkdir, unlink, readdir, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, dirname, normalize, extname, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/* ★ 端口契约（2026-12-08）：优先读 LINGXI_PLUGIN_PORT（宿主动态分配），
   PANEL_PORT 为历史变量，43995 为兜底 —— 三者依次降级。 */
const PORT = Number(process.env.LINGXI_PLUGIN_PORT || process.env.PANEL_PORT || 43995);
const UI_DIR = dirname(fileURLToPath(import.meta.url));
const PLUGIN_ROOT = process.env.PLUGIN_ROOT || join(UI_DIR, '..');
const DATA_DIR = join(PLUGIN_ROOT, 'data');
const LOOKS_DIR = join(DATA_DIR, 'looks');
const LOOKS_INDEX = join(LOOKS_DIR, 'index.json');
/** 真人模式资产：persons=我的人物、garments=我上传的衣服、tryon=换装结果 */
const PERSON_DIR = join(DATA_DIR, 'persons');
const GARMENT_DIR = join(DATA_DIR, 'garments');
const TRYON_DIR = join(DATA_DIR, 'tryon');
const ASSET_INDEX = join(DATA_DIR, 'assets.json');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
};

/** 服装部位 → 供 prompt 使用的中文名（模型靠它理解「这是帽子还是裤子」） */
const SLOT_LABEL = {
  top: '上衣',
  bottom: '下装',
  outer: '外套',
  dress: '连衣裙',
  hat: '帽子',
  shoes: '鞋子',
  acc: '配饰',
};

function sendJson(res, code, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}

/** 读 POST body。上传/换装都走 base64 JSON，正常 1–8MB，上限放到 40MB 兜住手机原图 */
function readBody(req, limitBytes = 40 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limitBytes) {
        reject(new Error(`请求体超过 ${Math.round(limitBytes / 1024 / 1024)}MB 上限，请压缩图片后重试`));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf-8')) : {});
      } catch (err) {
        reject(new Error(`请求体不是合法 JSON：${err.message}`));
      }
    });
    req.on('error', reject);
  });
}

/** 把 URL 路径安全映射到磁盘路径。★ 必须挡 ../ 穿越，否则面板服务等于把硬盘读出去了 */
function resolveStatic(urlPath, baseDir) {
  const clean = decodeURIComponent(urlPath.split('?')[0]).replace(/^\/+/, '');
  const full = normalize(join(baseDir, clean));
  if (!full.startsWith(normalize(baseDir) + sep)) return null;
  return full;
}

/* ============================================================
 * 出图（唯一出口）—— 交给宿主的能力网关，插件自己不再碰模型与 API Key
 *
 * 为什么改掉原来的「读 ~/.lingxi-ai/llm-models.json + 直连 /images/generations」：
 *   1) Key 散落在插件里，用户换图片模型时插件不跟随，得改两处配置；
 *   2) 插件的模型调用不进宿主统一日志 / 额度 / 错误兜底；
 *   3) 每家模型网关的请求体差异都要在插件里再实现一遍。
 *   现在统一走宿主已开放的 image.edit 能力：面板前端可用 pluginHost.call，
 *   本进程（独立 Node，拿不到 contextBridge）走 127.0.0.1 能力网关，
 *   两条入口最终命中同一套内置执行器（见主进程 capability-runner.ts）。
 * ============================================================ */

/**
 * 宿主能力接口地址与凭据 —— 由插件管理器启动本进程时以「环境变量」注入。
 *
 * ★ 为什么不读宿主的配置文件：
 *   本插件是要打包给客户安装的分发物，能依赖的只有宿主承诺的接口约定。
 *   ~/.lingxi-ai/*.json 属于宿主的私有实现细节（路径、结构随时可能变，
 *   客户机上也可能不同），插件去读它等于把自己钉死在某个宿主版本上。
 *   环境变量与既有的 COWART_URL / PLUGIN_ROOT 是同一套注入约定。
 *
 * ★ 不注入的情况：有人绕过面板、直接从命令行 `node ui/server.mjs` 起服务。
 *   此时拿不到接口，AI 出图会用不了 —— 必须明确报错，而不是静默降级成乱出图。
 */
const CAPABILITY_URL = String(process.env.LINGXI_CAPABILITY_URL || '').trim();
const CAPABILITY_TOKEN = String(process.env.LINGXI_CAPABILITY_TOKEN || '').trim();

/**
 * 调宿主能力（image.generate / image.edit / image.understand / image.process）。
 * 宿主已做能力白名单与安装授权校验，这里只负责把错误翻成人话。
 */
async function callCapability(capability, params) {
  if (!CAPABILITY_URL || !CAPABILITY_TOKEN) {
    throw new Error(
      '没有拿到宿主能力接口。请从应用左侧栏打开「换装小屋」面板再试' +
      '（直接从命令行启动的插件服务调用不到系统图片模型）'
    );
  }
  const res = await fetch(CAPABILITY_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-lingxi-token': CAPABILITY_TOKEN },
    body: JSON.stringify({ plugin: 'dressup-studio', capability, params }),
  });

  let data;
  try {
    data = await res.json();
  } catch {
    throw new Error(`宿主返回非 JSON（HTTP ${res.status}）`);
  }
  if (!data?.ok) {
    const hint =
      data?.code === 'NOT_AUTHORIZED' ? '（插件未获授权使用图片能力，请在插件管理里重新授权）'
        : data?.code === 'PLUGIN_NOT_INSTALLED' ? '（换装小屋未安装或已禁用）'
          : data?.code === 'BAD_TOKEN' ? '（网关 token 失效，请重启应用）'
            : '';
    throw new Error(`宿主出图失败${hint}：${data?.message || '未知错误'}`);
  }
  return data.result;
}

/**
 * 从 image_edit 的返回文本里取结果路径。
 * ★ 为什么解析文本而不是要结构化：image_edit 面向 AI 返回的是格式化说明，
 *   这里只是复用同一套执行器；若为插件再给核心工具加一套结构化返回，
 *   两套格式必然漂移。解析失败不猜，直接把原文抛出去让问题可见。
 */
function parseEditResult(text) {
  const s = String(text || '');
  if (/^❌/.test(s.trim())) throw new Error(s.replace(/^❌\s*/, '').slice(0, 400));

  const local = s.match(/本地文件[：:]\s*(.+)/)?.[1]?.trim();
  if (local && local !== '(无本地文件)' && existsSync(local)) return { localPath: local };

  const url = s.match(/在线地址[：:]\s*(\S+)/)?.[1]?.trim();
  if (url && /^https?:/i.test(url)) return { url };

  throw new Error(`出图成功但无法定位结果文件：${s.slice(0, 300)}`);
}

/**
 * 出图。返回 { buf, mime } —— 与改造前保持同一契约，三个调用点都不用改。
 * @param {string} prompt 编辑/生成指令
 * @param {string|string[]} [images] 参考图；第 1 张作底图，其余作为额外参考图
 */
async function callImageModel(prompt, images) {
  const list = (Array.isArray(images) ? images : images ? [images] : []).filter(Boolean);
  const [base, ...extras] = list;
  if (!base) throw new Error('出图缺少底图');

  const result = await callCapability('image.edit', {
    image: base,
    instruction: prompt,
    // 换装 / 白底化共同的底线：人还是那个人，底还是那个底
    keep: '人物身份与五官、发型、肤色、体型、站姿、构图与取景范围、纯白背景',
    // ★ references 绝不能拼 dataURL：宿主 image-edit.ts 用 split(/[,，\n]/) 切分
    //   （逗号、中文逗号、换行全算分隔符），而 dataURL 里 base64 前那个逗号是语法必需，
    //   一切就变成「data:image/jpeg;base64」+「/9j/4AAQ...」两个非法片段，网关报：
    //   image must be an HTTP URL or a data:image/<format>;base64 URL with a lowercase format
    //   所以额外参考图一律传【本地绝对路径】（不含逗号），
    //   宿主 normalizeRef 会在切分之后把路径读成 dataURL，两全。
    references: extras.join('\n'),
    resolution: '2K',
  });

  const { localPath, url } = parseEditResult(result);

  let buf;
  if (localPath) {
    buf = await readFile(localPath);
  } else {
    // 宿主未落本地文件时（少数模型只回 URL），自己抓回来
    const bin = await fetch(url);
    if (!bin.ok) throw new Error(`下载生成图失败 HTTP ${bin.status}`);
    buf = Buffer.from(await bin.arrayBuffer());
  }
  if (!buf?.length) throw new Error('出图结果为空');
  return { buf, mime: '.jpg' };
}

/**
 * 人物白底化：把用户上传的生活照变成「白底全身、穿基础装」的可换装底图。
 * ★ prompt 里必须显式要求去掉帽子/围巾/外套/配饰 —— 否则原图里戴的帽子会被当成"身体一部分"
 *   带进后续所有换装结果，用户怎么换都摘不掉（这是最容易踩的坑）。
 * ★ 也必须显式禁止裸体：不给基础装约束时，模型会把"白底人像"理解成人体展示图。
 */
function promptPerson() {
  return [
    '参考图是一张真实人物照片。请基于这个人生成一张标准的「全身正面人像底图」。',
    '【身份锁定】严格保留这个人的脸型、五官、发型、发色、肤色、体型、年龄感与整体辨识度，必须是同一个人。',
    '【姿态与取景】自然直立，双臂自然垂放在身体两侧，正面朝镜头，全身完整入画（头顶到脚底，头顶留一点空隙），镜头略低于胸口、平视。',
    '【着装】只穿基础款：上身白色纯棉短袖T恤，下身深灰色直筒长裤（若为女性可用同色系及膝A字裙），脚穿白色平底鞋。不带任何图案、logo、文字。',
    '【必须去掉】原图中的帽子、墨镜、围巾、外套、包、首饰、手持物、宠物、背景人物，全部去掉。',
    '【背景与光线】纯白色无缝背景（RGB 255,255,255），摄影棚均匀柔光，无投影、无地面阴影、无边框。',
    '【风格】写实摄影照片质感，皮肤与发丝细节真实，8K 清晰。不要插画、不要卡通、不要 3D 渲染、不要油画。',
  ].join('\n');
}

/**
 * 服装单品白底化：把用户拍的/截的衣服照片提取成电商单品图。
 * ★ 必须明确「去除人物、衣架、阴影」，否则模型会把穿在模特身上的衣服连同半个人一起抠下来，
 *   后面换装时参考图里有第二个人，模型会精神分裂。
 */
function promptGarment(slot) {
  const label = SLOT_LABEL[slot] || '服装';
  return [
    `参考图是一件${label}。请把它提取成一张「电商单品图」。`,
    `【主体】画面中只有这一件${label}，完整、不裁切、居中摆放。`,
    '【必须去掉】人物、模特、身体部位、衣架、挂钩、衣夹、其他衣物、背景杂物、阴影、水印、吊牌文字、价格标签。',
    '【摆放】正面平视，尽量展平/自然撑开，形状与版型完整可辨；细节（纽扣、拉链、纹理、图案、绣标）真实还原。',
    '【背景与光线】纯白色背景（RGB 255,255,255），商业摄影均匀布光，边缘干净利落，无投影。',
    '【风格】写实商品照片，颜色准确不偏色。不要插画、不要卡通。',
  ].join('\n');
}

/**
 * 真人换装：把「人物底图 + 若干服装单品」喂给模型合成。
 *
 * ★ 为什么每次都传「人物底图 + 全部单品」而不是「上次结果 + 新单品」：
 *   链式叠加每步都会损失脸部和体型一致性（实测两三次后脸就变了）。
 *   用原始底图重算，无论换几次衣服，脸始终是同一张。
 */
function promptTryOn(items) {
  const list = items.map((it, i) => `${i + 2}. 第 ${i + 1} 件：${SLOT_LABEL[it.slot] || '服装'}`).join('\n');
  return [
    '参考图1：人物（白底全身正面站姿，穿基础款）。',
    `参考图2 起：要穿在 TA 身上的服装单品，共 ${items.length} 件。`,
    list,
    '【任务】生成参考图1 这个人的新全身照：让 TA 穿上上述全部单品。',
    '【严格保持】参考图1 的脸部、五官、妆容、发型、发色、肤色、体型、身高比例、站姿、镜头角度与取景范围，全部不变，必须一眼认出是同一人。',
    '【只变服装】服装之外的一切都不许变。同类单品若有多件，以最后一件为准。',
    '【背景与光线】纯白色背景（RGB 255,255,255），摄影棚均匀柔光，无投影、无地面阴影。',
    '【风格】写实摄影照片质感，衣服版型贴合真实身材，不夸张、不扭曲。不要插画、不要卡通。',
  ].join('\n');
}

/* ============================================================
 * 真人模式 · 资产存取
 *
 * 为什么资产要单独建索引而不是扫目录：
 *   扫目录只能拿到文件名，拿不到「这是帽子还是上衣」「哪个是原图哪个是成品」，
 *   而衣橱要按部位分组展示、要标注来源，所以必须有一份结构化索引。
 *   索引与文件同源（都落 data/），丢索引最多重扫一次，不会丢用户资产。
 * ============================================================ */

const ASSET_KINDS = { person: PERSON_DIR, garment: GARMENT_DIR, tryon: TRYON_DIR };

async function loadAssets() {
  const empty = { persons: [], garments: [], tryons: [] };
  if (!existsSync(ASSET_INDEX)) return empty;
  try {
    const raw = JSON.parse(await readFile(ASSET_INDEX, 'utf-8'));
    return { ...empty, ...raw };
  } catch {
    // 索引损坏当空处理：宁可让用户重新上传，也不能让面板整个白屏
    return empty;
  }
}

async function saveAssets(list) {
  await mkdir(DATA_DIR, { recursive: true });
  await writeFile(ASSET_INDEX, JSON.stringify(list, null, 2), 'utf-8');
}

/** dataURL → 落盘文件。★ 只接受 png/jpeg/webp，其他一律拒（防止塞 svg 进来当脚本跑） */
async function saveDataUrl(dataUrl, dir, baseName) {
  // callImageModel 返回 {buf,mime}，用户上传是 dataURL 字符串，两种都要接
  const input = dataUrl && typeof dataUrl === "object" && Buffer.isBuffer(dataUrl.buf)
    ? "data:image/jpeg;base64," + dataUrl.buf.toString("base64")
    : String(dataUrl || "").trim();
  const m = /^data:image\/(png|jpeg|jpg|webp);base64,([\s\S]+)$/i.exec(input);
  if (!m) throw new Error('图片格式不支持，请上传 PNG / JPG / WebP');
  const ext = m[1].toLowerCase() === 'jpeg' ? 'jpg' : m[1].toLowerCase();
  const buf = Buffer.from(m[2], 'base64');
  if (buf.length < 1024) throw new Error('图片内容为空或过小，请换一张');
  await mkdir(dir, { recursive: true });
  const file = `${baseName}.${ext}`;
  await writeFile(join(dir, file), buf);
  return { file, bytes: buf.length };
}

/** 资产 id：时间戳 + 随机后缀，避免同一秒连传两张撞号 */
function assetId(prefix) {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
}

/**
 * 素材库版本号（assets.json 的 mtime + size）。
 *
 * ★ 为什么需要它：右侧 AI 对话生成图片后，会经 MCP 工具调 /api/import 直接写库，
 *   面板是另一个进程、没有 WebSocket，不会自己知道有新素材。
 *   前端每 3 秒拉这个极小的版本号，变了才去拉全量资产列表 ——
 *   比每 3 秒拉整个列表省事，也不会打断正在进行的换装生成。
 */
async function assetsRevision() {
  try {
    const st = await stat(ASSET_INDEX);
    return `${Math.round(st.mtimeMs)}-${st.size}`;
  } catch {
    return '0-0';
  }
}

/* ============================================================
 * 外部推图：右侧 AI 对话生成 → 插入左侧素材库
 *
 * ★ 关键设计：默认「原图直接入库」，不跑 AI 重绘。
 *   因为右侧 AI 生成出来的图本身就是成品（用户让它画了一个人 / 一件衣服），
 *   再走一遍白底化 = 多花 20–30 秒 + 一次模型额度，还会把用户想要的画面改掉。
 *   确需统一成「白底全身底图 / 电商单品图」时才传 whiteBg:true，走原链路。
 *
 * ★ 这里只接受 dataURL，不接受本地路径：
 *   面板服务是独立监听进程，若允许传任意路径就等于开了任意文件读取口子
 *   （传个 ../../xxx 就能读走别的文件）。让 MCP 那一侧负责把路径读成 dataURL，
 *   落盘前再经 saveDataUrl 的格式 / 大小校验，边界清楚。
 * ============================================================ */
async function importAsset(payload = {}) {
  const kind = String(payload.kind || '').trim();
  const image = payload.image;
  const name = payload.name ? String(payload.name).trim().slice(0, 40) : '';
  // ★ 必须严格 === true：不传、传 'false'、传 0 都当 false，避免误触发昂贵的白底化
  const whiteBg = payload.whiteBg === true;

  if (kind === 'person') {
    if (whiteBg) return await createPersonFromPhoto(image, name);
    const id = assetId('p');
    const saved = await saveDataUrl(image, PERSON_DIR, id);
    const assets = await loadAssets();
    const entry = {
      id,
      kind: 'person',
      name: name || `AI 生成人物 ${assets.persons.length + 1}`,
      file: saved.file,
      // 没有原图 / 成品之分，两者指向同一张，前端取 sourceFile 的地方不会崩
      sourceFile: saved.file,
      size: saved.bytes,
      createdAt: new Date().toISOString(),
      importedFrom: 'ai',
    };
    assets.persons.unshift(entry);
    await saveAssets(assets);
    return entry;
  }

  if (kind === 'garment') {
    const slot = String(payload.slot || '').trim();
    if (whiteBg) return await createGarmentFromPhoto(image, slot, name);
    if (!SLOT_LABEL[slot]) {
      throw new Error(
        `插入衣物必须指定部位，slot 应为 ${Object.keys(SLOT_LABEL).join('/')}，收到「${slot || '空'}」`,
      );
    }
    const id = assetId('g');
    const saved = await saveDataUrl(image, GARMENT_DIR, id);
    const assets = await loadAssets();
    const entry = {
      id,
      kind: 'garment',
      slot,
      name: name || `${SLOT_LABEL[slot]} ${assets.garments.filter((g) => g.slot === slot).length + 1}`,
      file: saved.file,
      sourceFile: saved.file,
      size: saved.bytes,
      createdAt: new Date().toISOString(),
      importedFrom: 'ai',
    };
    assets.garments.unshift(entry);
    await saveAssets(assets);
    return entry;
  }

  throw new Error("kind 必须是 'person'（人物底图）或 'garment'（衣物单品）");
}

/* ============================================================
 * 真人模式 · 三个生成动作
 * ============================================================ */

/** 上传的人物照 → 白底基础装全身像（必须穿衣服，不能裸着） */
async function createPersonFromPhoto(sourceDataUrl, displayName) {
  const raw = await saveDataUrl(sourceDataUrl, PERSON_DIR, `raw_${Date.now()}`);
  // 原图也留一份：模型生成失败时用户可以退回去重试，不至于白传一次
  const source = await readFile(join(PERSON_DIR, raw.file));
  const sourceUrl = `data:image/${raw.file.endsWith('.png') ? 'png' : 'jpeg'};base64,${source.toString('base64')}`;

  const generated = await callImageModel(promptPerson(), [sourceUrl]);

  const id = assetId('p');
  const saved = await saveDataUrl(generated, PERSON_DIR, id);
  const assets = await loadAssets();
  const entry = {
    id,
    kind: 'person',
    name: displayName || `我的人物 ${assets.persons.length + 1}`,
    file: saved.file,
    sourceFile: raw.file,
    size: saved.bytes,
    createdAt: new Date().toISOString(),
  };
  assets.persons.unshift(entry);
  await saveAssets(assets);
  return entry;
}

/** 上传的服装照 → 白底单品图 */
async function createGarmentFromPhoto(sourceDataUrl, slot, displayName) {
  if (!SLOT_LABEL[slot]) throw new Error(`未知部位：${slot}`);
  const raw = await saveDataUrl(sourceDataUrl, GARMENT_DIR, `raw_${Date.now()}`);
  const source = await readFile(join(GARMENT_DIR, raw.file));
  const sourceUrl = `data:image/${raw.file.endsWith('.png') ? 'png' : 'jpeg'};base64,${source.toString('base64')}`;

  const generated = await callImageModel(promptGarment(slot), [sourceUrl]);

  const id = assetId('g');
  const saved = await saveDataUrl(generated, GARMENT_DIR, id);
  const assets = await loadAssets();
  const entry = {
    id,
    kind: 'garment',
    slot,
    name: displayName || `${SLOT_LABEL[slot]} ${assets.garments.filter((g) => g.slot === slot).length + 1}`,
    file: saved.file,
    sourceFile: raw.file,
    size: saved.bytes,
    createdAt: new Date().toISOString(),
  };
  assets.garments.unshift(entry);
  await saveAssets(assets);
  return entry;
}

/**
 * 真人换装：以「人物白底图」为底，把选中的单品图一起喂给模型合成。
 *
 * ★ 为什么不采用「结果图继续当下一轮底图」的链式叠加：
 *   每生成一次都会重新绘制全图，脸和背景会逐轮漂移，穿到第三件就不像本人了。
 *   所以每次都从同一张「基础人物图」重新合成整套，牌面稳定、可随时换掉某一件。
 *   代价是每次都要重跑一次模型（约 30 秒），因此下面做了同组合结果缓存。
 */
async function createTryOn(personId, garmentIds, extraSlotChoice = {}) {
  const assets = await loadAssets();
  const person = assets.persons.find((p) => p.id === personId);
  if (!person) throw new Error('找不到这个人物，请先在「我的人物」里上传');

  const picked = garmentIds
    .map((id) => assets.garments.find((g) => g.id === id))
    .filter(Boolean);
  if (!picked.length) throw new Error('至少选一件衣服');

  // 缓存键：人物 + 排序后的单品组合，同组合直接返回，省掉一次 30 秒等待
  const cacheKey = `${personId}|${picked.map((g) => g.id).sort().join(',')}`;
  const cached = assets.tryons.find((t) => t.cacheKey === cacheKey);
  if (cached && existsSync(join(TRYON_DIR, cached.file))) {
    return { entry: cached, cached: true };
  }

  const toDataUrl = async (dir, file) => {
    const buf = await readFile(join(dir, file));
    return `data:image/${file.endsWith('.png') ? 'png' : 'jpeg'};base64,${buf.toString('base64')}`;
  };

  // 参考图顺序：第 1 张必须是人物，后续按部位排（上衣→下装→外套→鞋→帽→配饰）
  const order = ['top', 'bottom', 'dress', 'outer', 'shoes', 'hat', 'acc'];
  const sorted = [...picked].sort((a, b) => order.indexOf(a.slot) - order.indexOf(b.slot));

  // ★ 第 1 张（底图）可以传 dataURL；额外参考图必须传【本地路径】：
  //   它们会被 references 参数用换行拼起来，而宿主要先按 /[,，\n]/ 切分，
  //   dataURL 的 base64 逗号会被切断（详见 callImageModel 里的注释）。
  //   路径不含逗号，切完仍是完整路径，宿主自己读成 dataURL。
  const images = [await toDataUrl(PERSON_DIR, person.file)];
  for (const g of sorted) images.push(join(GARMENT_DIR, g.file));

  const items = sorted.map((g) => ({ slot: g.slot, name: g.name }));
  const generated = await callImageModel(promptTryOn(items, extraSlotChoice), images);

  const id = assetId('t');
  const saved = await saveDataUrl(generated, TRYON_DIR, id);
  const entry = {
    id,
    kind: 'tryon',
    personId,
    garmentIds: sorted.map((g) => g.id),
    slots: sorted.map((g) => g.slot),
    file: saved.file,
    cacheKey,
    size: saved.bytes,
    createdAt: new Date().toISOString(),
  };

  // 索引重读一次：生成耗时 30 秒，期间用户可能又传了别的资产，覆盖写会丢
  const fresh = await loadAssets();
  fresh.tryons.unshift(entry);
  await saveAssets(fresh);
  return { entry, cached: false };
}

/* ============================================================
 * 虚拟模式 · 搭配存档（保留原有契约：前端发 {png,name,state}）
 * ============================================================ */

async function loadLooksIndex() {
  if (!existsSync(LOOKS_INDEX)) return [];
  try {
    const raw = JSON.parse(await readFile(LOOKS_INDEX, 'utf-8'));
    return Array.isArray(raw) ? raw : [];
  } catch {
    return []; // 索引坏了就当空，绝不能因此让面板白屏
  }
}

async function saveLooksIndex(list) {
  await mkdir(LOOKS_DIR, { recursive: true });
  await writeFile(LOOKS_INDEX, JSON.stringify(list, null, 2), 'utf-8');
}

/**
 * 虚拟模式删除搭配。
 *
 * ★ 支持三种形态：
 *   DELETE /api/looks/<id>     删单张（卡片右上角 ×）
 *   POST   /api/looks/delete   { ids: [...] } 批量删（管理模式下多选）
 *   POST   /api/looks/clear    清空全部
 *
 * ★ 必须「索引 + 文件」一起删：
 *   只删索引 → PNG 永远留在磁盘上，日积月累吃空间且无法回收；
 *   只删文件 → 画廊里留下打不开的裂图，点一下就报错。
 *
 * ★ id 必须做白名单校验：id 会被拼进文件路径，若允许 `../` 就能删到
 *   persons/garments 甚至插件外部的任意文件。这里只放行「字母数字下划线横线」，
 *   且解析后强制校验目标仍在 LOOKS_DIR 内。
 */
async function handleDeleteLooks(ids, res) {
  const list = await loadLooksIndex();
  const want = new Set(
    (Array.isArray(ids) ? ids : [ids])
      .map((x) => String(x || '').trim())
      .filter((x) => /^[A-Za-z0-9_-]+$/.test(x)),
  );
  if (!want.size) return sendJson(res, 400, { ok: false, error: '缺少要删除的 id（只允许字母/数字/下划线/横线）' });

  const keep = [];
  const removed = [];
  for (const item of list) {
    if (want.has(item.id)) removed.push(item);
    else keep.push(item);
  }
  if (!removed.length) return sendJson(res, 404, { ok: false, error: '没有找到对应的搭配' });

  // 先落索引，再删文件：即使删文件中途失败，索引也已经干净，画廊不会出现裂图
  await saveLooksIndex(keep);
  for (const item of removed) {
    const fileName = `${item.id}.png`;
    const target = normalize(join(LOOKS_DIR, fileName));
    // 双保险：解析后必须仍在 LOOKS_DIR 内（防符号链接 / 拼接穿越）
    if (!target.startsWith(normalize(LOOKS_DIR) + sep)) continue;
    await unlink(target).catch(() => {});
  }
  return sendJson(res, 200, { ok: true, removed: removed.map((x) => x.id), remaining: keep.length });
}

/** 虚拟模式存搭配：PNG 落盘 + 索引记 state（画廊点一下能还原整套） */
async function handleSaveLook(req, res) {
  const raw = (await readBody(req)) || {};
  const { png, state, meta, name } = raw;
  const lookState = state || meta || null;
  if (typeof png !== 'string' || !png.startsWith('data:image/png;base64,')) {
    return sendJson(res, 400, { ok: false, error: '缺少 png（data:image/png;base64,...）' });
  }
  const id = `look_${Date.now()}`;
  await mkdir(LOOKS_DIR, { recursive: true });
  await writeFile(join(LOOKS_DIR, `${id}.png`), Buffer.from(png.split(',')[1], 'base64'));
  const list = await loadLooksIndex();
  list.unshift({ id, name: name || '', createdAt: new Date().toISOString(), state: lookState, url: `/looks/${id}.png` });
  await saveLooksIndex(list.slice(0, 60));
  sendJson(res, 200, { ok: true, id, url: `/looks/${id}.png` });
}

/* ============================================================
 * HTTP 路由
 * ============================================================ */

/** 真人模式资产 API：人物 / 服装 / 换装结果 */
async function handleAssetApi(pathOnly, req, res) {
  // 清单：前端启动时拉一次，画人物条与衣橱
  if (pathOnly === '/api/assets' && req.method === 'GET') {
    const a = await loadAssets();
    return sendJson(res, 200, { ok: true, ...a });
  }

  // 外部推图（右侧 AI 对话生成后插入左侧素材库）→ 默认原图入库，不重绘
  if (pathOnly === '/api/import' && req.method === 'POST') {
    const body = await readBody(req);
    const entry = await importAsset(body);
    return sendJson(res, 200, { ok: true, entry });
  }

  // 上传人物照 → 生成白底基础人物（约 20 秒，同步返回）
  if (pathOnly === '/api/person' && req.method === 'POST') {
    const { photo, name } = (await readBody(req));
    if (typeof photo !== 'string' || !photo.startsWith('data:image/')) {
      return sendJson(res, 400, { ok: false, error: '缺少 photo（data:image/...;base64,...）' });
    }
    const entry = await createPersonFromPhoto(photo, name);
    return sendJson(res, 200, { ok: true, person: entry });
  }

  // 上传服装照 → 生成白底单品（slot 决定用哪种 prompt）
  if (pathOnly === '/api/garment' && req.method === 'POST') {
    const { photo, slot, name } = (await readBody(req));
    if (typeof photo !== 'string' || !photo.startsWith('data:image/')) {
      return sendJson(res, 400, { ok: false, error: '缺少 photo（data:image/...;base64,...）' });
    }
    if (!SLOT_LABEL[slot]) {
      return sendJson(res, 400, { ok: false, error: `slot 无效，应为 ${Object.keys(SLOT_LABEL).join('/')}` });
    }
    const entry = await createGarmentFromPhoto(photo, slot, name);
    return sendJson(res, 200, { ok: true, garment: entry });
  }

  // 真人换装：人物 + 服装 id 列表 → 合成图（命中缓存则秒回）
  if (pathOnly === '/api/tryon' && req.method === 'POST') {
    const { personId, garmentIds } = (await readBody(req));
    if (!personId || !Array.isArray(garmentIds)) {
      return sendJson(res, 400, { ok: false, error: '需要 personId 与 garmentIds 数组' });
    }
    const result = await createTryOn(personId, garmentIds);
    return sendJson(res, 200, { ok: true, tryon: result.entry, cached: result.cached });
  }

  // 删除资产（同时删文件，避免磁盘越用越大）
  if (pathOnly.startsWith('/api/asset/') && req.method === 'DELETE') {
    const [, , , kind, id] = pathOnly.split('/');
    const dir = ASSET_KINDS[kind];
    if (!dir || !id) return sendJson(res, 400, { ok: false, error: '需要 /api/asset/<person|garment|tryon>/<id>' });
    const assets = await loadAssets();
    const bucket = kind === 'person' ? 'persons' : kind === 'garment' ? 'garments' : 'tryons';
    const hit = assets[bucket].find((x) => x.id === id);
    if (!hit) return sendJson(res, 404, { ok: false, error: '没有这个资产' });
    assets[bucket] = assets[bucket].filter((x) => x.id !== id);
    await saveAssets(assets);
    await unlink(join(dir, hit.file)).catch(() => {});
    return sendJson(res, 200, { ok: true });
  }

  return false;
}

const server = createServer(async (req, res) => {
  const pathOnly = (req.url || '/').split('?')[0];

  try {
    // 健康检查：MCP 探活靠它，删了会导致 AI 工具永远拉起新实例
    if (pathOnly === '/api/health') return sendJson(res, 200, { ok: true, port: PORT, mode: 'photo+avatar' });

    // 素材库版本号：前端轮询它感知「右侧 AI 插入的新素材」
    if (pathOnly === '/api/revision') return sendJson(res, 200, { ok: true, rev: await assetsRevision() });

    // 虚拟模式衣橱清单
    if (pathOnly === '/api/catalog') return sendJson(res, 200, await loadCatalog());

    // 虚拟模式搭配存档
    if (pathOnly === '/api/looks' && req.method === 'GET') {
      return sendJson(res, 200, { ok: true, looks: await loadLooksIndex() });
    }
    if (pathOnly === '/api/looks' && req.method === 'POST') return await handleSaveLook(req, res);

    /* 搭配删除（三种形态，见 handleDeleteLooks 注释） */
    if (pathOnly.startsWith('/api/looks/') && req.method === 'DELETE') {
      return await handleDeleteLooks([decodeURIComponent(pathOnly.slice('/api/looks/'.length))], res);
    }
    if (pathOnly === '/api/looks/delete' && req.method === 'POST') {
      const body = (await readBody(req)) || {};
      return await handleDeleteLooks(body.ids, res);
    }
    if (pathOnly === '/api/looks/clear' && req.method === 'POST') {
      const list = await loadLooksIndex();
      // 空画廊清空是合法的幂等操作，不该报 400/404（用户连点两次也不该看到报错）
      if (!list.length) return sendJson(res, 200, { ok: true, removed: [], remaining: 0 });
      return await handleDeleteLooks(list.map((x) => x.id), res);
    }

    // 真人模式资产
    if (pathOnly.startsWith('/api/')) {
      const handled = await handleAssetApi(pathOnly, req, res);
      if (handled !== false) return;
      return sendJson(res, 404, { ok: false, error: '未知接口 ' + pathOnly });
    }

    // 搭配图（虚拟模式画廊）
    if (pathOnly.startsWith('/looks/')) {
      return await serveFile(res, resolveStatic(pathOnly.slice(7), LOOKS_DIR));
    }

    // 真人模式资产图：/a/person/xxx.jpg、/a/garment/xxx.jpg、/a/tryon/xxx.jpg
    const assetMatch = pathOnly.match(/^\/a\/(person|garment|tryon)\/(.+)$/);
    if (assetMatch) {
      return await serveFile(res, resolveStatic(assetMatch[2], ASSET_KINDS[assetMatch[1]]));
    }

    // 前端静态文件
    return await serveFile(res, resolveStatic(pathOnly === '/' ? 'index.html' : pathOnly, UI_DIR));
  } catch (err) {
    // 面板内任何异常都回 JSON，前端 toast 能显示出来，不至于白屏
    console.error('[dressup-studio]', err);
    sendJson(res, 500, { ok: false, error: String(err?.message || err) });
  }
});

/** 统一静态输出；文件缺失给 404 而不是抛异常 */
async function serveFile(res, filePath) {
  if (!filePath || !existsSync(filePath)) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('not found');
  }
  res.writeHead(200, {
    'Content-Type': MIME[extname(filePath).toLowerCase()] || 'application/octet-stream',
    // ★ 代码类文件必须 no-cache：面板升级后如果浏览器命中旧 CSS/JS 缓存，
    //   会看到“改了没生效”的假象（实测踩过：.photo-stage 圆角一直读的是旧样式）
    'Cache-Control': ['.html', '.js', '.mjs', '.css'].includes(extname(filePath).toLowerCase())
      ? 'no-cache, must-revalidate'
      : 'public, max-age=86400',
  });
  res.end(await readFile(filePath));
}

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.log(`[dressup-studio] 端口 ${PORT} 已被占用，面板应已在运行 → http://127.0.0.1:${PORT}`);
    process.exit(0);
  }
  console.error('[dressup-studio] 服务异常', err);
  process.exit(1);
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`[dressup-studio] 换装小屋面板已启动 → http://127.0.0.1:${PORT}（虚拟 + 真人双模式）`);
});

/**
 * 虚拟模式衣橱清单：直接 import ui/catalog.js，保证面板、MCP 看到同一份数据。
 * ★ 必须带 ?t= 时间戳破缓存，否则改完 catalog.js 重启服务仍读到旧的 ESM 缓存。
 */
async function loadCatalog() {
  const mod = await import(pathToFileURL(join(UI_DIR, 'catalog.js')).href + `?t=${Date.now()}`);
  return {
    characters: (mod.CHARACTERS || []).map((c) => ({ id: c.id, name: c.name, tag: c.tag, skin: c.palette?.skin })),
    items: (mod.ITEMS || []).map((it) => ({
      id: it.id, name: it.name, slot: it.slot, layer: it.layer, palette: it.palette || [],
    })),
    slots: Object.keys(SLOT_LABEL),
  };
}
