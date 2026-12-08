#!/usr/bin/env node
/**
 * 换装小屋 · MCP Server（stdio，零依赖）
 *
 * 设计原则：本进程**不重复实现业务逻辑**，只做「AI ↔ 面板服务」的桥。
 *   衣橱清单、搭配存档、PNG 落盘全部由 ui/server.mjs 负责（唯一实现点），
 *   这里通过 http://127.0.0.1:43995/api/* 调用它。
 *   好处：用户在面板点「保存搭配」和 AI 调工具，走的是同一条链路，行为不会分叉。
 *
 * ★ 兜底启动：用户没点开面板时服务是没起的，AI 调工具就会失败。
 *   所以本进程启动时先探活，探不到就 detached 拉起 ui/server.mjs
 *   （stdio 必须 ignore，否则子进程输出会污染 JSON-RPC 协议流）。
 */

import { createInterface } from 'node:readline';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const PLUGIN_ROOT = process.env.PLUGIN_ROOT || join(dirname(fileURLToPath(import.meta.url)), '..');
const PLUGIN_NAME = process.env.PLUGIN_NAME || 'dressup-studio';
// ★ 端口契约（2026-12-08）：LINGXI_PLUGIN_URL 是宿主动态分配后的真实地址，优先于历史变量 COWART_URL
const PANEL_URL = process.env.LINGXI_PLUGIN_URL || process.env.COWART_URL || 'http://127.0.0.1:43995';
const PROTOCOL_VERSION = '2024-11-05';

const SERVER_INFO = { name: `${PLUGIN_NAME}-mcp`, version: '1.0.0' };

/* ============================================================
 * 面板探活 / 兜底启动
 * ============================================================ */

async function isPanelAlive() {
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 1200);
    const res = await fetch(`${PANEL_URL}/api/health`, { signal: ctrl.signal });
    clearTimeout(timer);
    return res.ok;
  } catch {
    return false;
  }
}

let spawnPromise = null;
/** 面板没起就拉起来；并发调用共享同一个 promise，避免起两个实例抢端口 */
function ensurePanel() {
  if (spawnPromise) return spawnPromise;
  spawnPromise = (async () => {
    if (await isPanelAlive()) return true;

    const serverPath = join(PLUGIN_ROOT, 'ui', 'server.mjs');
    if (!existsSync(serverPath)) {
      spawnPromise = null;
      return false;
    }

    const child = spawn(process.execPath, [serverPath], {
      cwd: PLUGIN_ROOT,
      detached: true,                          // 脱离 MCP 进程，MCP 退出后面板继续服务
      stdio: ['ignore', 'ignore', 'ignore'],   // ★ 绝不继承 stdio
      env: { ...process.env, PLUGIN_ROOT },
    });
    child.unref();

    // 最多等 6 秒（Node 起 http 服务通常 < 1 秒）
    for (let i = 0; i < 24; i++) {
      await new Promise((r) => setTimeout(r, 250));
      if (await isPanelAlive()) return true;
    }
    // ★ 启动失败必须清掉缓存：否则这一次 false 会被永久复用，
    //   之后即使服务已经起来，所有调用仍直接报「面板服务没起来」。
    spawnPromise = null;
    return false;
  })();
  return spawnPromise;
}

/** 调面板 API，返回解析后的 JSON；网络失败给出人能看懂的提示 */
async function panelApi(pathname, options = {}) {
  const alive = await ensurePanel();
  if (!alive) {
    throw new Error(`面板服务没起来（${PANEL_URL}）。请在左侧栏点「换装小屋」打开面板，或手动运行 node ui/server.mjs`);
  }
  const res = await fetch(`${PANEL_URL}${pathname}`, options);
  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(`面板返回的不是 JSON：${text.slice(0, 200)}`);
  }
  if (!res.ok || data.ok === false) {
    throw new Error(data.error || `HTTP ${res.status}`);
  }
  return data;
}

/* ============================================================
 * 工具清单
 * ============================================================ */

const SLOT_NAMES = {
  top: '上衣',
  bottom: '下装',
  outer: '外套',
  dress: '连衣裙',
  hat: '帽子',
  shoes: '鞋子',
  acc: '配饰',
};

const TOOLS = [
  {
    name: 'dressup_panel',
    description: '打开/确认「换装小屋」面板服务，返回面板地址。用户说要换装、搭配衣服时先调它，把地址给用户',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'dressup_wardrobe',
    description: '查看换装小屋的内置人物和可穿衣物清单（可按部位过滤）。回答「有哪些人物/有哪些衣服」时用',
    inputSchema: {
      type: 'object',
      properties: {
        slot: {
          type: 'string',
          description: '按部位过滤：top/bottom/outer/dress/hat/shoes/acc，留空返回全部',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'dressup_photo_assets',
    description: '列出「我的真人素材」：上传过的真人人物照（已转白底）与真人衣物单品。换真人衣服前先调它拿 id',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'dressup_import_image',
    description:
      '把一张图片插入「换装小屋」素材库：kind=person 当人物换装底图，kind=garment 当可穿衣物（需 slot）。' +
      '适合把刚生成/刚拿到的图片直接插到左侧面板。默认原图入库；whiteBg=true 才会额外跑一次 AI 白底化（约 20–30 秒）。' +
      /* ★ 规格必须写进工具描述：换装是 AI 图像合成（图生图），底图不达标再怎么调也出不来好结果。
       *   默认 whiteBg=false 不重绘，所以规格只能在「生成那一刻」满足，事后补不回来。
       *   把要求放在这里，模型调用前就能看到，比插进去发现没法用再重画省事。 */
      '★ kind=person 必须：全身正面、纯白背景无投影、只穿基础款、不戴帽子/墨镜/围巾/首饰/手持物——' +
      '底图不达标会直接导致换装效果崩坏。kind=garment 必须是白底电商单品图（画面只有这一件，无人物/衣架/水印）。' +
      '详见 dressup-usage 技能中的生图规格。',
    inputSchema: {
      type: 'object',
      properties: {
        image: {
          type: 'string',
          description: '图片：本地绝对路径 / http(s) 链接 / data:image/...;base64 三者皆可',
        },
        kind: {
          type: 'string',
          enum: ['person', 'garment'],
          description: 'person=人物换装底图；garment=衣物单品',
        },
        slot: {
          type: 'string',
          description: 'kind=garment 时必填：top/bottom/dress/outer/hat/shoes/acc',
        },
        name: { type: 'string', description: '素材名（可省略，自动命名）' },
        whiteBg: {
          type: 'boolean',
          description:
            '是否先跑 AI 白底化再入库。默认 false —— AI 生成的图通常已是成品，重绘会改掉效果且多花 20–30 秒',
        },
      },
      required: ['image', 'kind'],
      additionalProperties: false,
    },
  },
  {
    name: 'dressup_tryon',
    description: '真人换装：把指定人物与若干件真人衣物合成一张全身效果图（每次约 20–30 秒，相同组合会命中缓存秒回）',
    inputSchema: {
      type: 'object',
      properties: {
        personId: { type: 'string', description: '人物 id，来自 dressup_photo_assets' },
        garmentIds: { type: 'array', items: { type: 'string' }, description: '衣物 id 数组，可多件（上衣/裤子/鞋/帽子混搭）' },
      },
      required: ['personId', 'garmentIds'],
      additionalProperties: false,
    },
  },
  {
    name: 'dressup_looks',
    description: '列出用户已保存的搭配（含缩略图 URL、人物、穿了哪些衣服）',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'dressup_delete_look',
    description: '删除一套已保存的搭配。需要先调 dressup_looks 拿到 id',
    inputSchema: {
      type: 'object',
      properties: {
        lookId: { type: 'string', description: '搭配 id，形如 look_1730000000000' },
      },
      required: ['lookId'],
      additionalProperties: false,
    },
  },
];

/* ============================================================
 * 工具实现
 * ============================================================ */

function textResult(obj) {
  return { content: [{ type: 'text', text: typeof obj === 'string' ? obj : JSON.stringify(obj, null, 2) }] };
}

/** 扩展名 → MIME。只认这三种，与面板 saveDataUrl 的白名单保持一致 */
const MIME_BY_EXT = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' };

/**
 * 把「本地路径 / http(s) 链接 / dataURL」统一成 dataURL。
 *
 * ★ 为什么在 MCP 这一侧转，而不是把路径直接丢给面板：
 *   面板是常驻监听服务，若它接受任意本地路径，等于开了个任意文件读取口
 *   （传 ../../xxx 就能读走宿主任何文件）。路径解析放在 MCP（用户自己发起的工具调用）这侧，
 *   面板只收已经变成图片内容的 dataURL，边界干净。
 */
async function toDataUrl(src) {
  const s = String(src || '').trim();
  if (!s) throw new Error('image 不能为空：请给本地绝对路径、http(s) 链接或 dataURL');

  if (/^data:image\//i.test(s)) return s;

  if (/^https?:\/\//i.test(s)) {
    const res = await fetch(s);
    if (!res.ok) throw new Error(`下载图片失败 HTTP ${res.status}：${s}`);
    const type = String(res.headers.get('content-type') || 'image/jpeg').split(';')[0].trim();
    if (!/^image\//i.test(type)) throw new Error(`链接返回的不是图片（Content-Type: ${type}）`);
    const buf = Buffer.from(await res.arrayBuffer());
    if (!buf.length) throw new Error('下载到的图片是空的');
    return `data:${type};base64,${buf.toString('base64')}`;
  }

  // 当成本地路径处理（容忍 file:// 前缀）
  const p = s.replace(/^file:\/\//i, '');
  const ext = extname(p).toLowerCase();
  const mime = MIME_BY_EXT[ext];
  if (!mime) {
    throw new Error(`不支持的图片格式「${ext || '无扩展名'}」，只支持 png / jpg / jpeg / webp`);
  }
  if (!existsSync(p)) throw new Error(`找不到文件：${p}`);
  const buf = await readFile(p);
  if (!buf.length) throw new Error('文件内容为空');
  return `data:${mime};base64,${buf.toString('base64')}`;
}

async function callTool(name, args) {
  switch (name) {
    case 'dressup_panel': {
      const alive = await ensurePanel();
      if (!alive) {
        throw new Error('面板启动失败，请手动运行：node ui/server.mjs（插件目录下）');
      }
      return textResult({
        url: PANEL_URL,
        hint: '在泰极左侧栏点「换装小屋」打开面板；把衣服从右侧衣橱拖到人物身上即可穿上',
      });
    }

    case 'dressup_wardrobe': {
      const slot = String(args?.slot || '').trim();
      const catalog = await panelApi('/api/catalog');
      // 真人模式资产：与虚拟衣橱分开统计，避免 AI 把两套体系混在一起说
      const assets = await panelApi('/api/assets');
      const items = slot ? catalog.items.filter((i) => i.slot === slot) : catalog.items;

      // 按部位分组输出，AI 转述给用户时更好读
      const grouped = {};
      for (const it of items) {
        const label = SLOT_NAMES[it.slot] || it.slot;
        grouped[label] = grouped[label] || [];
        grouped[label].push({ id: it.id, name: it.name, 配色数: it.palette?.length || 0 });
      }

      return textResult({
        真人人物: assets.persons.map((p) => ({ id: p.id, name: p.name })),
        真人衣物: (slot ? assets.garments.filter((g) => g.slot === slot) : assets.garments).map((g) => ({
          id: g.id,
          name: g.name,
          slot: g.slot,
        })),
        // ★ 中文摘要给人看，英文结构化字段给程序看（探针/后续工具都靠它），两套都保留
        人物: catalog.characters.map((c) => `${c.name}（${c.tag}）`),
        衣物: grouped,
        合计: `${catalog.characters.length} 个人物 / ${items.length} 件衣物`,
        slot: slot || 'all',
        count: items.length,
        items: items.map((i) => ({ id: i.id, name: i.name, slot: i.slot, colors: i.palette || [] })),
      });
    }

    case 'dressup_photo_assets': {
      const a = await panelApi('/api/assets');
      return textResult({
        人物: a.persons.map((p) => ({ id: p.id, name: p.name, 图: `${PANEL_URL}/a/person/${p.file}` })),
        衣物: a.garments.map((g) => ({ id: g.id, name: g.name, slot: g.slot, 图: `${PANEL_URL}/a/garment/${g.file}` })),
        成品: a.tryons.length,
        合计: `${a.persons.length} 个人物 / ${a.garments.length} 件衣物 / ${a.tryons.length} 张成品`
      });
    }

    case 'dressup_import_image': {
      const kind = String(args?.kind || '').trim();
      if (kind !== 'person' && kind !== 'garment') {
        throw new Error("kind 必须是 'person'（人物底图）或 'garment'（衣物单品）");
      }
      const slot = String(args?.slot || '').trim();
      if (kind === 'garment' && !slot) {
        throw new Error(`插入衣物必须给 slot：${Object.keys(SLOT_NAMES).join('/')}`);
      }
      const dataUrl = await toDataUrl(args?.image);
      const data = await panelApi('/api/import', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          image: dataUrl,
          kind,
          slot,
          name: args?.name ? String(args.name) : '',
          whiteBg: args?.whiteBg === true,
        }),
      });
      const e = data.entry;
      return textResult({
        已插入: e.name,
        id: e.id,
        类型: e.kind === 'person' ? '人物（换装底图）' : `衣物（${SLOT_NAMES[e.slot] || e.slot}）`,
        图: `${PANEL_URL}/a/${e.kind === 'person' ? 'person' : 'garment'}/${e.file}`,
        处理方式: args?.whiteBg === true ? '已 AI 白底化' : '原图直接入库（未重绘）',
        说明:
          e.kind === 'person'
            ? '面板顶部人物条会出现这个人；若用户还没有人物，会自动选中它'
            : '面板右侧对应部位下会出现这件衣服，点一下就能给人换上',
      });
    }

    case 'dressup_tryon': {
      const personId = String(args?.personId || '').trim();
      const garmentIds = Array.isArray(args?.garmentIds) ? args.garmentIds : [];
      if (!personId) throw new Error('personId 不能为空，先调 dressup_photo_assets 拿人物 id');
      if (!garmentIds.length) throw new Error('garmentIds 不能为空，至少一件衣物');
      const data = await panelApi('/api/tryon', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ personId, garmentIds }),
      });
      return textResult({
        成品图: `${PANEL_URL}/a/tryon/${data.tryon.file}`,
        命中缓存: Boolean(data.cached),
        说明: data.cached ? '这套之前生成过，直接返回' : '刚刚生成（每次约 20–30 秒）',
      });
    }
    case 'dressup_looks': {
      const data = await panelApi('/api/looks');
      const looks = (data.looks || []).map((l) => ({
        id: l.id,
        名称: l.name || '未命名',
        人物: l.state?.characterName || l.state?.characterId || '',
        缩略图: `${PANEL_URL}${l.url}`,
        保存时间: l.createdAt,
      }));
      return textResult({ 数量: looks.length, 搭配: looks });
    }

    case 'dressup_delete_look': {
      const lookId = String(args?.lookId || '').trim();
      if (!lookId) throw new Error('lookId 不能为空');
      await panelApi(`/api/looks/${encodeURIComponent(lookId)}`, { method: 'DELETE' });
      return textResult({ ok: true, deleted: lookId });
    }

    default:
      throw new Error(`未知工具：${name}`);
  }
}

/* ============================================================
 * JSON-RPC over stdio（MCP 传输层）
 *   ★ 每行一个 JSON；notifications/* 是单向通知，绝对不许回包
 * ============================================================ */

function send(msg) {
  process.stdout.write(JSON.stringify(msg) + '\n');
}

async function handleMessage(msg) {
  const { id, method, params } = msg;
  const isNotification = id === undefined || id === null;

  try {
    switch (method) {
      case 'initialize':
        send({
          jsonrpc: '2.0',
          id,
          result: {
            protocolVersion: PROTOCOL_VERSION,
            capabilities: { tools: {} },
            serverInfo: SERVER_INFO,
          },
        });
        return;

      case 'tools/list':
        send({ jsonrpc: '2.0', id, result: { tools: TOOLS } });
        return;

      case 'tools/call': {
        const toolName = params?.name;
        const toolArgs = params?.arguments || {};
        try {
          const result = await callTool(toolName, toolArgs);
          send({ jsonrpc: '2.0', id, result });
        } catch (err) {
          // 工具级错误按 MCP 规范放 isError，让 AI 看到原因而不是整个请求失败
          send({
            jsonrpc: '2.0',
            id,
            result: { isError: true, content: [{ type: 'text', text: `调用失败：${err.message}` }] },
          });
        }
        return;
      }

      default:
        if (isNotification) return; // notifications/initialized 等，单向，不回包
        send({ jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } });
    }
  } catch (err) {
    if (!isNotification) {
      send({ jsonrpc: '2.0', id, error: { code: -32603, message: String(err?.message || err) } });
    }
  }
}

const rl = createInterface({ input: process.stdin });
rl.on('line', (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let msg;
  try {
    msg = JSON.parse(trimmed);
  } catch {
    return; // 非 JSON 行（日志噪声）直接丢，别让协议流挂掉
  }
  handleMessage(msg);
});
