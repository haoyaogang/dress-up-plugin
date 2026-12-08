/**
 * 换装小屋 · 前端交互（第 1 段：状态 / 人物渲染 / 服装渲染）
 *
 * 三条链路（改代码时按链路看，别串）：
 *   ① 人物链路：切换人物 → 只重绘 hairBack / body / head / hairFront 四层，衣服不受影响
 *   ② 服装链路：拖拽或点选 → 写 state.wearing → renderClothes() 全量重绘衣物层
 *   ③ 存档链路：SVG 内联样式 → canvas → PNG → POST /api/looks → 画廊回读
 *
 * ★ 为什么整层重绘而不是局部补丁：一件衣服就是一个 <g>，图层之间只靠 DOM 顺序叠放，
 *   互斥规则（连衣裙顶掉上下装等）在 wear() 里一次算清。重绘 <1ms，比维护增量状态可靠。
 * ★ 改了 wearing 之后必须同时调 renderClothes() 和 renderCloset()：
 *   前者画身上，后者刷衣橱卡片的「已穿」角标 —— 曾经漏掉后者，导致角标永远不出现。
 * ★ 导出必须内联 CSS：SVG 交给 canvas 时外部样式表不生效，CSS 变量要靠各层 <g> 上
 *   已有的 style="--main:..." 带过去，所以换色只能改 layer 的 style，不能改元素 fill。
 */

import { CHARACTERS, ITEMS } from './catalog.js';
// 真人模式模块：面板默认走真人（换真人照片），虚拟纸娃娃作为备用玩法
import { initPhotoMode, enterPhotoMode } from './photo.js';

/** 衣物层（数组顺序无关，叠放顺序由 index.html 的 DOM 决定） */
const CLOTH_LAYERS = ['backpack', 'bottom', 'shoes', 'top', 'outer', 'accTop', 'scarf', 'hat', 'glasses'];

/** 分类页签；acc 里三件互不冲突，可同时穿 */
const CATEGORIES = [
  { id: 'top', name: '上衣' },
  { id: 'bottom', name: '下装' },
  { id: 'outer', name: '外套' },
  { id: 'dress', name: '连衣裙' },
  { id: 'hat', name: '帽子' },
  { id: 'shoes', name: '鞋子' },
  { id: 'acc', name: '配饰' },
];

const state = {
  characterId: CHARACTERS[0].id,
  /** key：普通部位直接用 slot，配饰用 acc:<id>（允许多件叠加） */
  wearing: {},
  selectedKey: null,
  activeTab: 'top',
};

/** 撤销栈：只存 wearing 与人物 id 的快照，体积小、够用 */
const history = [];

const $ = (id) => document.getElementById(id);

/* ============================================================
 * 人物渲染（链路①）
 * ============================================================ */

function currentCharacter() {
  return CHARACTERS.find((c) => c.id === state.characterId) || CHARACTERS[0];
}

function renderCharacter() {
  const char = currentCharacter();
  const p = char.palette;
  const U = 'mn';
  const u = (id) => `url(#${U}${id})`;

  /* ★ 已从「卡通纸娃娃」改为「店铺人台（dress form）」。
     让它不 low 的关键不是换配色，而是靠渐变 + 内阴影做出体积：
       · 躯干 / 四肢用横向 linearGradient → 圆柱受光（左暗 → 中亮 → 右暗）
       · 头部用 radialGradient → 球面
       · 再叠左右轮廓内阴影、胸部体块、亚麻中缝、腰线接缝、底座厚度与地面投影
     底座与支撑杆画在 hairBack 层（整棵 SVG 最底层），
     支撑杆上端被躯干压住一截，看起来才是「插进人台里」而不是浮在前面。

     ★ 几何坐标必须严格沿用 ANCHORS 那套（肩 190 / 腰 310 / 腿 296-426 / 脚 441），
       一个都不能挪：20 件衣服的 path 全按这套坐标硬编码，挪了全部错位。 */
  $('layer-hairBack').innerHTML = `
    <defs>
      <linearGradient id="${U}Body" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0" stop-color="${p.shade}"/>
        <stop offset=".2" stop-color="${p.body}"/>
        <stop offset=".42" stop-color="${p.hi}"/>
        <stop offset=".68" stop-color="${p.body}"/>
        <stop offset="1" stop-color="${p.shade}"/>
      </linearGradient>
      <linearGradient id="${U}Limb" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0" stop-color="${p.shade}"/>
        <stop offset=".36" stop-color="${p.hi}"/>
        <stop offset=".72" stop-color="${p.body}"/>
        <stop offset="1" stop-color="${p.shade}"/>
      </linearGradient>
      <linearGradient id="${U}Neck" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0" stop-color="${p.deep}"/>
        <stop offset=".38" stop-color="${p.body}"/>
        <stop offset="1" stop-color="${p.shade}"/>
      </linearGradient>
      <radialGradient id="${U}Head" cx=".38" cy=".3" r=".85">
        <stop offset="0" stop-color="${p.hi}"/>
        <stop offset=".48" stop-color="${p.body}"/>
        <stop offset="1" stop-color="${p.shade}"/>
      </radialGradient>
      <linearGradient id="${U}Base" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0" stop-color="${p.baseHi}"/>
        <stop offset=".42" stop-color="${p.baseTop}"/>
        <stop offset="1" stop-color="${p.baseSide}"/>
      </linearGradient>
      <linearGradient id="${U}Rod" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0" stop-color="${p.metal}"/>
        <stop offset=".32" stop-color="${p.metalHi}"/>
        <stop offset=".62" stop-color="${p.metal}"/>
        <stop offset="1" stop-color="${p.shade}"/>
      </linearGradient>
    </defs>
    <ellipse cx="180" cy="487" rx="90" ry="13" fill="#000" opacity=".09"/>
    <ellipse cx="180" cy="472" rx="76" ry="16" fill="${p.baseSide}"/>
    <ellipse cx="180" cy="463" rx="76" ry="16" fill="${u('Base')}"/>
    <ellipse cx="180" cy="463" rx="76" ry="16" fill="none" stroke="${p.baseHi}" stroke-width="1.3" opacity=".55"/>
    <ellipse cx="180" cy="460" rx="48" ry="8" fill="${p.baseHi}" opacity=".28"/>
    <rect x="176.5" y="310" width="7" height="156" rx="3.5" fill="${u('Rod')}"/>
  `;

  // 身体：腿部略收、手臂略细，全部用渐变描边做出圆柱感
  $('layer-body').innerHTML = `
    <path d="M163,300 Q157,364 163,422" fill="none" stroke="${u('Limb')}" stroke-width="25" stroke-linecap="round"/>
    <path d="M197,300 Q203,364 197,422" fill="none" stroke="${u('Limb')}" stroke-width="25" stroke-linecap="round"/>
    <ellipse cx="161" cy="368" rx="9" ry="6" fill="${p.deep}" opacity=".1"/>
    <ellipse cx="199" cy="368" rx="9" ry="6" fill="${p.deep}" opacity=".1"/>
    <ellipse cx="161" cy="441" rx="18" ry="11" fill="${u('Limb')}"/>
    <ellipse cx="199" cy="441" rx="18" ry="11" fill="${u('Limb')}"/>
    <ellipse cx="161" cy="437" rx="11" ry="4.5" fill="${p.hi}" opacity=".28"/>
    <ellipse cx="199" cy="437" rx="11" ry="4.5" fill="${p.hi}" opacity=".28"/>
    <path d="M138,208 Q116,252 115,294" fill="none" stroke="${u('Limb')}" stroke-width="21" stroke-linecap="round"/>
    <path d="M222,208 Q244,252 245,294" fill="none" stroke="${u('Limb')}" stroke-width="21" stroke-linecap="round"/>
    <ellipse cx="115" cy="303" rx="11.5" ry="14" fill="${u('Limb')}"/>
    <ellipse cx="245" cy="303" rx="11.5" ry="14" fill="${u('Limb')}"/>

    <!-- 躯干：真实人台的三个关键特征是「斜肩 / 收腰 / 胯部外扩」。
         视觉复检指出「肩部偏方、收腰不明显」，这一版：
           · 肩顶改为过 180,188 的连续弧，两侧肩点下落到 y206 → 斜肩
           · 最窄腰收到 x155..205 @y272（肩宽 92 → 腰宽 50，收腰比 0.54）
           · 胯在 y304 外扩回 x146..214
         包围盒仍是 x134..226 / y188..314，与旧版一致 → 20 件衣服 path 不会错位。 -->
    <path d="M134,206 C134,194 154,188 180,188 C206,188 226,194 226,206
             C226,232 210,256 205,272 C203,288 213,298 214,304
             C210,314 150,314 146,304 C147,298 157,288 155,272
             C150,256 134,232 134,206 Z" fill="${u('Body')}"/>

    <!-- 颈部与躯干的接缝：人台是分体浇注的，这圈接缝是最有说服力的细节 -->
    <ellipse cx="180" cy="196" rx="22" ry="6" fill="${p.deep}" opacity=".16"/>
    <ellipse cx="180" cy="194" rx="22" ry="6" fill="${u('Neck')}" opacity=".55"/>

    <!-- 胸部体块：下缘一道暗、上缘一道亮，才有球面感 -->
    <ellipse cx="161" cy="243" rx="18" ry="13" fill="${p.deep}" opacity=".1"/>
    <ellipse cx="199" cy="243" rx="18" ry="13" fill="${p.deep}" opacity=".1"/>
    <ellipse cx="159" cy="236" rx="12" ry="9" fill="${p.hi}" opacity=".28"/>
    <ellipse cx="201" cy="236" rx="12" ry="9" fill="${p.hi}" opacity=".28"/>
    <path d="M180,228 Q180,252 180,260" stroke="${p.deep}" stroke-width="1.6" opacity=".14" fill="none"/>

    <!-- 收腰核心阴影：贴着新的腰线放，强化"掐进去"的感觉 -->
    <ellipse cx="180" cy="274" rx="26" ry="13" fill="${p.deep}" opacity=".1"/>
    <!-- 胯部高光：与外扩的轮廓配合，把直筒打断成人体 -->
    <ellipse cx="180" cy="303" rx="27" ry="9" fill="${p.hi}" opacity=".18"/>

    <!-- 左右轮廓内阴影：跟随收腰曲线，让边缘沉下去 -->
    <path d="M215,210 C213,244 207,262 206,292" fill="none" stroke="${p.deep}" stroke-width="9" opacity=".15"/>
    <path d="M145,210 C147,244 153,262 154,292" fill="none" stroke="${p.deep}" stroke-width="9" opacity=".15"/>

    <!-- 人台的帆布中缝 + 腰线 / 胯线接缝 -->
    <path d="M180,200 L180,308" stroke="${p.deep}" stroke-width="1" opacity=".18"/>
    <path d="M152,300 Q180,309 208,300" fill="none" stroke="${p.deep}" stroke-width="1.2" opacity=".2"/>
    <path d="M156,273 Q180,280 204,273" fill="none" stroke="${p.deep}" stroke-width="1" opacity=".15"/>
  `;

  /* 头：无声五官的抽象形体（玻璃钢模特那种）。
     ★ 必须保留头部体块 —— 帽子画在 y=26..130、眼镜在眼部高度，
       砍掉头它们就全悬空了。所以这里只去掉五官和耳朵，不改轮廓尺寸。
     ★ 但「正圆球」是廉价感的主要来源：真人台的头是前额饱满、下颌收窄的蛋形，
       且有明确的颈部接口环。这里在 rx48/ry54 的原包围盒内改成蛋形。 */
  $('layer-head').innerHTML = `
    <path d="M180,62 C206,62 226,84 228,110 C230,134 210,156 180,158
             C150,156 130,134 132,110 C134,84 154,62 180,62 Z" fill="${u('Head')}"/>
    <ellipse cx="180" cy="120" rx="30" ry="40" fill="${p.hi}" opacity=".13"/>
    <path d="M214,90 Q222,116 214,144" fill="none" stroke="${p.deep}" stroke-width="8" opacity=".13"/>
    <path d="M146,90 Q138,116 146,144" fill="none" stroke="${p.deep}" stroke-width="8" opacity=".13"/>
    <ellipse cx="180" cy="154" rx="17" ry="5" fill="${p.deep}" opacity=".16"/>
  `;

  // 刘海层留空：人台没有头发（帽子/围巾/眼镜各在各的图层，不受影响）
  $('layer-hairFront').innerHTML = '';

  // 顶部人物条高亮
  document.querySelectorAll('.char-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.char === char.id);
  });
}

/* ============================================================
 * 服装渲染（链路②）
 * ============================================================ */

/** 全量重绘衣物层：先清空所有层（含换色变量），再把 wearing 逐项画回各自图层 */
function renderClothes() {
  CLOTH_LAYERS.forEach((name) => {
    const el = $(`layer-${name}`);
    if (!el) return;
    el.innerHTML = '';
    el.removeAttribute('style'); // 换色变量必须一起清掉，否则会串色到下一件
  });

  for (const [key, entry] of Object.entries(state.wearing)) {
    const item = ITEMS.find((i) => i.id === entry.id);
    if (!item) continue;
    const layerEl = $(`layer-${item.layer}`);
    if (!layerEl) continue;

    // ★ 换色只改图层上的 CSS 变量，元素统一用 class="m/s/a" 引用
    layerEl.style.setProperty('--main', entry.main);
    layerEl.style.setProperty('--sub', entry.sub);
    layerEl.style.setProperty('--accent', entry.accent);
    layerEl.innerHTML =
      `<g class="garment${state.selectedKey === key ? ' selected' : ''}" ` +
      `data-key="${key}" data-id="${item.id}" data-slot="${item.slot}">${item.render()}</g>`;
  }

  renderSwatchPanel();
}

/** 穿上 / 脱下切换；同部位替换、配饰可叠加，规则集中在这里 */
function wear(itemId) {
  const item = ITEMS.find((i) => i.id === itemId);
  if (!item) return;

  pushHistory();

  const key = item.slot === 'acc' ? `acc:${item.id}` : item.slot;

  // 再点一次同一件 = 脱下
  if (state.wearing[key]) {
    delete state.wearing[key];
    if (state.selectedKey === key) state.selectedKey = null;
    renderClothes();
    renderCloset();
    toast(`${item.name} 已脱下`);
    return;
  }

  // 连衣裙与上衣/下装互斥，否则裙摆会被上衣盖住、视觉很乱
  if (item.slot === 'dress') {
    delete state.wearing.top;
    delete state.wearing.bottom;
  }
  if (item.slot === 'top' || item.slot === 'bottom') {
    delete state.wearing.dress;
  }

  state.wearing[key] = {
    slot: item.slot,
    id: item.id,
    main: item.main,
    sub: item.sub,
    accent: item.accent,
  };
  state.selectedKey = key;
  renderClothes();
  renderCloset();
  toast(`穿上 ${item.name}`);
}

function unwear(key) {
  if (!state.wearing[key]) return;
  pushHistory();
  delete state.wearing[key];
  if (state.selectedKey === key) state.selectedKey = null;
  renderClothes();
  renderCloset();
}
/* ============================================================
 * 色板（链路②的辅助：改的是图层 CSS 变量，不是元素 fill）
 * ============================================================ */

function renderSwatchPanel() {
  const key = state.selectedKey;
  const entry = key ? state.wearing[key] : null;
  const panel = $('swatchPanel');

  if (!entry) {
    panel.hidden = true;
    return;
  }

  const item = ITEMS.find((i) => i.id === entry.id);
  if (!item) {
    panel.hidden = true;
    return;
  }

  panel.hidden = false;
  $('swatchTitle').textContent = item.name;

  const palette = item.palette && item.palette.length ? item.palette : [item.main];
  $('swatchList').innerHTML = palette
    .map(
      (color) =>
        `<button class="swatch${color.toLowerCase() === entry.main.toLowerCase() ? ' active' : ''}" ` +
        `data-color="${color}" style="background:${color}" title="${color}"></button>`
    )
    .join('');

  $('swatchList').querySelectorAll('.swatch').forEach((btn) => {
    btn.addEventListener('click', () => {
      pushHistory();
      const main = btn.dataset.color;
      state.wearing[key].main = main;
      // 辅色由主色自动推导，避免用户选出主辅撞色（深主色配浅辅色才协调）
      state.wearing[key].sub = shade(main, isDark(main) ? 40 : -18);
      renderClothes();
    });
  });
}

/** 颜色明暗调整：percent > 0 变亮，< 0 变暗 */
function shade(hex, percent) {
  const num = parseInt(hex.replace('#', ''), 16);
  const clamp = (v) => Math.max(0, Math.min(255, v));
  const r = clamp(((num >> 16) & 255) + Math.round((255 * percent) / 100));
  const g = clamp(((num >> 8) & 255) + Math.round((255 * percent) / 100));
  const b = clamp((num & 255) + Math.round((255 * percent) / 100));
  return `#${((r << 16) | (g << 8) | b).toString(16).padStart(6, '0')}`;
}

/** 亮度加权判断深色（避免深色主色再叠深黑辅色，糊成一团） */
function isDark(hex) {
  const num = parseInt(hex.replace('#', ''), 16);
  const r = (num >> 16) & 255;
  const g = (num >> 8) & 255;
  const b = num & 255;
  return r * 0.299 + g * 0.587 + b * 0.114 < 140;
}

/* ============================================================
 * 衣橱
 * ============================================================ */

function renderTabs() {
  $('tabs').innerHTML = CATEGORIES.map(
    (c) =>
      `<button class="tab${state.activeTab === c.id ? ' active' : ''}" data-tab="${c.id}">${c.name}</button>`
  ).join('');

  $('tabs').querySelectorAll('.tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.activeTab = btn.dataset.tab;
      renderTabs();
      renderCloset();
    });
  });
}

function renderCloset() {
  const list = ITEMS.filter((i) => i.slot === state.activeTab);

  $('closet').innerHTML = list
    .map((item) => {
      // acc 允许叠加，所以「已穿」判定要按 acc:<id> 精确比对，不能只看 slot
      const key = item.slot === 'acc' ? `acc:${item.id}` : item.slot;
      const worn = Boolean(state.wearing[key]) && state.wearing[key].id === item.id;
      // 缩略图复用同一份 render，用 thumbView 把画面裁到衣物所在区域
      return `
        <div class="card${worn ? ' worn' : ''}" draggable="true" data-id="${item.id}" title="拖到人物身上，或点一下直接穿">
          <svg class="card-art" viewBox="${item.thumbView}" preserveAspectRatio="xMidYMid meet"
               style="--main:${item.main};--sub:${item.sub};--accent:${item.accent}">
            ${item.render()}
          </svg>
          <span class="card-name">${item.name}</span>
          ${worn ? '<span class="card-badge">已穿</span>' : ''}
        </div>`;
    })
    .join('');

  $('closet').querySelectorAll('.card').forEach((card) => {
    const itemId = card.dataset.id;

    // 主交互：拖拽到人物身上
    card.addEventListener('dragstart', (e) => {
      e.dataTransfer.setData('text/plain', itemId);
      e.dataTransfer.effectAllowed = 'copy';
      card.classList.add('dragging');
    });
    card.addEventListener('dragend', () => card.classList.remove('dragging'));

    // 便捷交互：单击直接穿/脱（触屏没有拖拽，靠这个兜底）
    card.addEventListener('click', () => wear(itemId));
  });
}

/* ============================================================
 * 拖放目标
 * ============================================================ */

function bindDropZone() {
  const zone = $('dropZone');
  const hint = $('dropHint');
  let depth = 0; // dragenter/leave 在子元素间反复触发，用计数避免高亮闪烁

  zone.addEventListener('dragenter', (e) => {
    e.preventDefault();
    depth += 1;
    zone.classList.add('drag-over');
    hint.classList.add('show');
  });

  zone.addEventListener('dragover', (e) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  });

  zone.addEventListener('dragleave', () => {
    depth = Math.max(0, depth - 1);
    if (depth === 0) {
      zone.classList.remove('drag-over');
      hint.classList.remove('show');
    }
  });

  zone.addEventListener('drop', (e) => {
    e.preventDefault();
    depth = 0;
    zone.classList.remove('drag-over');
    hint.classList.remove('show');
    const itemId = e.dataTransfer.getData('text/plain');
    if (itemId) wear(itemId);
  });

  // 画布上的已穿衣物：单击选中改色，双击脱下
  $('doll').addEventListener('click', (e) => {
    const garment = e.target.closest('.garment');
    if (!garment) {
      state.selectedKey = null;
      renderClothes();
      return;
    }
    state.selectedKey = garment.dataset.key;
    renderClothes();
  });

  $('doll').addEventListener('dblclick', (e) => {
    const garment = e.target.closest('.garment');
    if (garment) unwear(garment.dataset.key);
  });
}
/* ============================================================
 * 动作按钮：撤销 / 随机 / 清空
 * ============================================================ */

/** 撤销栈只存 wearing + 人物快照：体积小、恢复够用，不需要存整棵 DOM */
function pushHistory() {
  history.push(JSON.parse(JSON.stringify({ wearing: state.wearing, characterId: state.characterId })));
  if (history.length > 40) history.shift();
}

function undo() {
  const prev = history.pop();
  if (!prev) {
    toast('没有可撤销的操作');
    return;
  }
  state.wearing = prev.wearing;
  state.characterId = prev.characterId;
  state.selectedKey = null;
  renderCharacter();
  renderClothes();
  renderCloset();
}

function randomLook() {
  pushHistory();
  const next = {};

  // 连衣裙和上下装是两条互斥路线，先掷骰子决定走哪条，避免生成出「裙子+裤子」的怪搭配
  if (Math.random() < 0.3) {
    pickRandom('dress', next);
  } else {
    pickRandom('top', next);
    pickRandom('bottom', next);
  }
  if (Math.random() < 0.45) pickRandom('outer', next);
  if (Math.random() < 0.5) pickRandom('hat', next);
  pickRandom('shoes', next);

  // 配饰允许叠穿，第二轮要排除已选中的那件，避免同一件配饰占两次
  if (Math.random() < 0.4) {
    pickRandom('acc', next);
    if (Math.random() < 0.45) {
      const taken = Object.keys(next).filter((k) => k.startsWith('acc:'));
      pickRandom('acc', next, taken);
    }
  }

  state.wearing = next;
  state.selectedKey = null;
  renderClothes();
  renderCloset();
  toast('随机搭配完成');
}

/**
 * 随机挑一件某部位的衣物并带上随机主色。
 * excludeKeys：已占用的配饰 key 列表，用于配饰叠加时不重复。
 */
function pickRandom(slot, bucket, excludeKeys = []) {
  const chosenIds = excludeKeys.map((k) => bucket[k]?.id).filter(Boolean);
  const pool = ITEMS.filter((i) => i.slot === slot && !chosenIds.includes(i.id));
  if (!pool.length) return;

  const item = pool[Math.floor(Math.random() * pool.length)];
  const main = item.palette[Math.floor(Math.random() * item.palette.length)];
  const key = slot === 'acc' ? `acc:${item.id}` : slot;
  bucket[key] = {
    slot,
    id: item.id,
    main,
    // 辅色按主色明暗自动推导：深色提亮、浅色压暗，避免主辅撞色成一片
    sub: shade(main, isDark(main) ? 40 : -18),
    accent: item.accent,
  };
}

function clearAll() {
  if (!Object.keys(state.wearing).length) return;
  pushHistory();
  state.wearing = {};
  state.selectedKey = null;
  renderClothes();
  renderCloset();
  toast('已全部脱下');
}
/* ============================================================
 * 保存与画廊（链路③）
 * ★ 字段名必须与 ui/server.mjs 的 handleSaveLook 对齐：
 *   前端发 { png, name, state }，服务端索引存 { id, name, createdAt, state, url }
 *   曾经前端发 meta、后端读 state，导致存下来的 state 为 null、画廊无法还原 —— 别再改回去。
 * ============================================================ */

/** 导出用 SVG：内联样式 + 底色 + 地面投影，脱离页面也能正确显示 */
function buildExportSvg() {
  const css =
    '.m{fill:var(--main)}.s{fill:var(--sub)}.a{fill:var(--accent)}' +
    '.lm{stroke:var(--main);fill:none}.ls{stroke:var(--sub);fill:none}.la{stroke:var(--accent);fill:none}';

  const clone = $('doll').cloneNode(true);
  // 选中态只是编辑提示，不该出现在成品图里
  clone.querySelectorAll('.selected').forEach((n) => n.classList.remove('selected'));

  return (
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 360 620" width="720" height="1240">' +
    `<style>${css}</style>` +
    '<rect x="0" y="0" width="360" height="620" fill="#f8f4ee"/>' +
    '<ellipse cx="180" cy="492" rx="94" ry="15" fill="#e7ded3"/>' +
    clone.innerHTML +
    '</svg>'
  );
}

/** SVG 字符串 → PNG dataURL。canvas 是唯一能在浏览器里栅格化的路径 */
function svgToPng(svgString) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = 720;
      canvas.height = 1240;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#f8f4ee';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      resolve(canvas.toDataURL('image/png'));
    };
    // dataURL 方式加载 SVG 时，只要字符串里有未转义的 # 或引号就会触发这里
    img.onerror = () => reject(new Error('SVG 转 PNG 失败'));
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svgString);
  });
}

async function saveLook() {
  const btn = $('btnSave');
  if (!Object.keys(state.wearing).length) {
    toast('先给 TA 穿几件衣服吧');
    return;
  }

  btn.disabled = true;
  btn.textContent = '保存中…';
  try {
    const png = await svgToPng(buildExportSvg());
    const char = currentCharacter();
    const res = await fetch('/api/looks', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        png,
        name: `${char.name} · ${new Date().toLocaleString('zh-CN', { hour12: false })}`,
        state: { characterId: state.characterId, wearing: state.wearing },
      }),
    });
    if (!res.ok) throw new Error(await res.text());
    const saved = await res.json();
    toast(`已保存：${saved.id}`);
    await loadLooks();
  } catch (err) {
    console.error(err);
    toast('保存失败：' + err.message);
  } finally {
    btn.disabled = false;
    btn.textContent = '💾 保存搭配';
  }
}
/** 画廊回读：索引里每项都有 url 与 state，所以能「看缩略图 → 还原整套」 */
async function loadLooks() {
  try {
    const res = await fetch('/api/looks');
    const data = await res.json();
    const looks = data.looks || [];
    $('looksCount').textContent = looks.length ? `共 ${looks.length} 套` : '';

    // 「清空」按钮：只在有内容时显示（空画廊放个清空按钮是噪音）
    const clearBtn = $('btnClearLooks');
    if (clearBtn) clearBtn.style.display = looks.length ? '' : 'none';

    if (!looks.length) {
      $('looksStrip').innerHTML = '<p class="empty">还没有保存的搭配，搭一套点「保存搭配」吧</p>';
      return;
    }

    $('looksStrip').innerHTML = looks
      .map(
        (look) => `
        <figure class="look" data-id="${look.id}" title="${look.name}（点一下还原这套）">
          <img src="${look.url}" alt="${look.name}" loading="lazy" />
          <figcaption>${look.name}</figcaption>
          <button class="look-del" data-del="${look.id}" title="删除这套">×</button>
        </figure>`
      )
      .join('');

    $('looksStrip').querySelectorAll('.look').forEach((fig) => {
      fig.addEventListener('click', (e) => {
        // 点删除按钮时不触发「还原这套」
        if (e.target.dataset.del) return;
        const look = looks.find((l) => l.id === fig.dataset.id);
        if (look?.state) loadLook(look.state);
        else toast('这套搭配缺少存档数据');
      });
    });

    // 删除单套：确认后调 DELETE /api/looks/<id>，成功后重新拉列表
    $('looksStrip').querySelectorAll('[data-del]').forEach((btn) => {
      btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        const id = btn.dataset.del;
        const look = looks.find((l) => l.id === id);
        if (!confirm(`删除这套搭配「${look?.name || id}」？\n图片会一并删除，不可恢复。`)) return;
        btn.disabled = true;
        try {
          const res = await fetch(`/api/looks/${encodeURIComponent(id)}`, { method: 'DELETE' });
          const json = await res.json();
          if (!res.ok || json.ok === false) throw new Error(json.error || `HTTP ${res.status}`);
          toast('已删除', { ms: 1500 });
          await loadLooks();
        } catch (err) {
          btn.disabled = false;
          toast('删除失败：' + err.message, { err: true });
        }
      });
    });
  } catch (err) {
    console.error(err);
  }
}

/**
 * 清空整个搭配画廊。
 * ★ 用 POST /api/looks/clear 一条请求，而不是前端循环单删：
 *   15 张就是 15 个请求 + 15 次列表刷新，又慢又容易中间失败留一半。
 *   后端一次性删索引 + 删文件，要么全清要么报错。
 */
async function clearLooks() {
  const btn = $('btnClearLooks');
  if (!confirm('清空所有搭配？\n图片会一并删除，不可恢复。')) return;
  if (btn) btn.disabled = true;
  try {
    const res = await fetch('/api/looks/clear', { method: 'POST' });
    const json = await res.json();
    if (!res.ok || json.ok === false) throw new Error(json.error || `HTTP ${res.status}`);
    toast(`已清空 ${json.removed?.length || 0} 套`);
    await loadLooks();
  } catch (err) {
    toast('清空失败：' + err.message, { err: true });
  } finally {
    if (btn) btn.disabled = false;
  }
}

/** 载入一套历史搭配：人物 + 衣物 + 配色一起还原 */
function loadLook(saved) {
  // ★ 参数名不能叫 state：会遮蔽模块级 state，写成 state.characterId = state.characterId 的无效自赋值
  pushHistory();
  if (saved.characterId && CHARACTERS.some((c) => c.id === saved.characterId)) {
    state.characterId = saved.characterId;
  }
  state.wearing = JSON.parse(JSON.stringify(saved.wearing || {}));
  state.selectedKey = null;
  renderCharacter();
  renderClothes();
  renderCloset();
  toast('已载入搭配');
}

/* ============================================================
 * 杂项与初始化
 * ============================================================ */

let toastTimer = null;
/**
 * 轻提示（与 photo.js 的同名函数共用同一个 #toast 元素）。
 * @param {string} message
 * @param {{err?: boolean, ms?: number}} [opts]
 */
function toast(message, opts = {}) {
  const el = $('toast');
  // ★ 原来没有这层保护：元素一旦缺失（DOM 还没就绪/被替换）这里会直接抛 TypeError，
  //   把调用它的业务逻辑一起带崩，表现为「点了一下什么都没发生」。
  if (!el) return;
  const err = opts.err === true;
  el.textContent = message;
  el.classList.toggle('err', err);
  // 直接 add：元素隐藏时 opacity 0→1 自然淡入；已显示时只换文字，不重播动画（不闪烁）
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), opts.ms || (err ? 3600 : 1800));
}

function renderChars() {
  // ★ 真人模式下 #charList 归 photo.js 管（展示用户上传的人物），虚拟模式才写内置 4 人，
  //   两边都往同一个容器里写会互相覆盖——曾经因此出现"切到真人模式人物条显示的是纸娃娃"
  const app = document.querySelector('.app');
  if (app && app.dataset.mode !== 'avatar') return;

  $('charList').innerHTML = CHARACTERS.map(
    (c) =>
      `<button class="char-btn${c.id === state.characterId ? ' active' : ''}" data-char="${c.id}" title="${c.tag}">
         <span class="char-dot" style="background:${c.palette.skin};border-color:${c.palette.hair}"></span>
         <span class="char-name">${c.name}</span>
       </button>`
  ).join('');

  $('charList').querySelectorAll('.char-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (btn.dataset.char === state.characterId) return;
      pushHistory();
      state.characterId = btn.dataset.char;
      renderCharacter();
      renderClothes();
    });
  });
}

/** 事件只绑一次，否则来回切模式会叠加监听器（点一下等于穿两次，等于没穿） */
let avatarBound = false;

/** 虚拟模式初始化（首进入或切回时调用，幂等） */
export function initAvatar() {
  if (!avatarBound) {
    avatarBound = true;
    bindDropZone();
    $('btnUndo').addEventListener('click', undo);
    $('btnRandom').addEventListener('click', randomLook);
    $('btnClear').addEventListener('click', clearAll);
    $('btnSave').addEventListener('click', saveLook);
    // 清空画廊（虚拟模式专用按钮；真人模式会隐藏它，见 loadLooks / repaintAvatar）
    $('btnClearLooks')?.addEventListener('click', clearLooks);
    $('btnRemove').addEventListener('click', () => {
      if (state.selectedKey) unwear(state.selectedKey);
    });
  }
  repaintAvatar();
}

/** 虚拟模式重绘（切回该模式时恢复画面） */
export function repaintAvatar() {
  renderChars();
  renderCharacter();
  renderTabs();
  renderCloset();
  renderClothes();
  loadLooks();
}

/* ============================================================
 * 模式编排：真人（默认） / 虚拟形象
 * ★ 两个模式共用 #tabs 与 #closet，谁激活谁写入，绝不能同时渲染，
 *   否则后渲染的会把先渲染的清掉（表现为"切回来衣橱空了"）。
 * ★ 真人模式是主路径（换真人照片），虚拟纸娃娃作为备用玩法保留。
 * ============================================================ */

const appEl = document.querySelector('.app');
let currentMode = appEl?.dataset.mode || 'photo';

/** 随模式变化的静态文案（只改文字，不碰结构） */
function applyStaticCopy(mode) {
  const looksTitle = document.getElementById('looksTitle');
  const footHint = document.getElementById('footHint');
  if (mode === 'photo') {
    if (looksTitle) looksTitle.textContent = '效果画廊';
    if (footHint) footHint.textContent = '点卡片 = 给人物换上（每次约 20–30 秒，同一套再点会秒出）';
  } else {
    if (looksTitle) looksTitle.textContent = '我的搭配';
    if (footHint) footHint.textContent = '从上面挑衣服，拖到左边人物身上';
  }
}

function setMode(mode) {
  if (mode === currentMode) return;
  currentMode = mode;
  if (appEl) appEl.dataset.mode = mode;
  document.querySelectorAll('.mode-btn').forEach((b) => b.classList.toggle('active', b.dataset.mode === mode));
  applyStaticCopy(mode);
  // 切过去再渲染：此时 CSS 已通过 data-mode 切好显隐，不会画到隐藏容器里
  if (mode === 'photo') void enterPhotoMode();
  else initAvatar();
}

document.querySelectorAll('.mode-btn').forEach((btn) => {
  btn.addEventListener('click', () => setMode(btn.dataset.mode));
});

/* ============================================================
 * 部位标签横向滚动（7 个部位在 356px 面板里必然溢出）
 *
 * ★ 为什么必须自己接管，光靠 CSS 不够：
 *   样式里已经 overflow-x:auto，但滚动条被 scrollbar-width:none 隐藏了。
 *   鼠标用户唯一能横向滚的方式是 Shift+滚轮 —— 没人会去试，
 *   于是表现成「鞋子和配饰被挡住，滑不过来」。
 *   这里补三件事：滚轮映射横向 / 按住可拖 / 两端渐隐提示。
 *
 * ★ 只绑一次：容器 #tabs 常驻不重建（每次只换 innerHTML），
 *   事件挂在容器上，所以切模式重渲染不会重复绑定、也不会失效。
 * ============================================================ */
function bindTabsScroll() {
  const el = $('tabs');
  if (!el || el.dataset.hscroll === '1') return;
  el.dataset.hscroll = '1';

  const overflowing = () => el.scrollWidth > el.clientWidth + 1;

  /** 按当前位置切换两端渐隐：只在「那边还有内容」时显示 */
  const syncEdge = () => {
    const max = el.scrollWidth - el.clientWidth;
    el.classList.toggle('can-left', el.scrollLeft > 2);
    el.classList.toggle('can-right', max > 2 && el.scrollLeft < max - 2);
  };

  el.addEventListener('scroll', syncEdge, { passive: true });
  // 徽标数字增减会改变 scrollWidth，用观察器跟着重算
  new MutationObserver(syncEdge).observe(el, {
    childList: true,
    subtree: true,
    characterData: true,
  });

  // ① 滚轮 → 横向。没溢出、或本来就是横向手势时不拦截
  el.addEventListener(
    'wheel',
    (e) => {
      if (!overflowing()) return;
      if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
      e.preventDefault();
      el.scrollLeft += e.deltaY;
    },
    { passive: false }
  );

  // ② 按住拖动。
  // ★ 关键：pointerdown 时【绝对不能】setPointerCapture。
  //   按 Pointer Events 规范，一旦在 pointerdown 捕获，后面 click 的 target
  //   会变成 #tabs 自己而不是被点的 .tab —— 而 renderTabs() 是把切换监听
  //   绑在每个 .tab 元素上的，于是「能滑但永远切不了部位」。
  //   所以只在位移确实超过阈值（确认是拖、不是点）那一刻才捕获。
  let down = false;
  let dragged = false;
  let startX = 0;
  let startLeft = 0;
  let activePointer = -1;
  /** 拖动结束后要吃掉紧随的那个 click（否则松手会误切部位） */
  let suppressClick = false;

  const DRAG_THRESHOLD = 8;   // px；3px 太小，正常点击的手抖都会被判成拖动

  el.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || !overflowing()) return;
    down = true;
    dragged = false;
    startX = e.clientX;
    startLeft = el.scrollLeft;
    activePointer = e.pointerId;
    // 这里只记起点，不加 .dragging、不捕获
  });

  el.addEventListener('pointermove', (e) => {
    if (!down || e.pointerId !== activePointer) return;
    const dx = e.clientX - startX;

    if (!dragged) {
      if (Math.abs(dx) <= DRAG_THRESHOLD) return;   // 阈值内当点击，完全放行
      dragged = true;
      el.classList.add('dragging');
      // 确认是拖动后才捕获：拖出容器（比如拖到人偶上）也不会丢事件
      try { el.setPointerCapture(activePointer); } catch { /* 老内核忽略 */ }
    }
    el.scrollLeft = startLeft - dx;
  });

  const endDrag = () => {
    if (!down) return;
    down = false;
    el.classList.remove('dragging');
    try { el.releasePointerCapture(activePointer); } catch { /* */ }
    if (dragged) {
      // 松手后浏览器会补一个 click；只拦这一次，且必须兜底清掉标志 ——
      // 否则「拖完刚好没触发 click」会让标志残留，下一次正常点击被误杀。
      suppressClick = true;
      setTimeout(() => { suppressClick = false; }, 0);
    }
    dragged = false;
    activePointer = -1;
  };
  el.addEventListener('pointerup', endDrag);
  el.addEventListener('pointercancel', endDrag);

  // ③ 只在「刚拖完」这一次吃掉 click；普通点击原样放行，交给 .tab 自己的监听
  el.addEventListener(
    'click',
    (e) => {
      if (!suppressClick) return;
      suppressClick = false;
      e.stopPropagation();
      e.preventDefault();
    },
    true
  );

  syncEdge();
  requestAnimationFrame(syncEdge);
}

// 启动首屏：按 HTML 的 data-mode（默认 photo = 真人）
bindTabsScroll();
applyStaticCopy(currentMode);
if (currentMode === 'photo') {
  initPhotoMode();
} else {
  initAvatar();
}

/* ★ 宿主刷新钩子（2026-11-28）
 *   PluginViewport 在每次 MCP 工具调用成功后会执行 window.__pluginRefresh?.()。
 *   插件不实现它 → 钩子空转 → AI 改完数据左侧毫无变化（用户报的「不刷新」）。
 *
 *   ★ 只重拉「我的搭配」列表，不 location.reload()：
 *     整页重载会把用户当前正在拼的搭配（角色/衣服/颜色）全部清空，
 *     而 AI 一次对话里可能连调 20 多次工具 —— 那样面板根本没法用。
 *   ★ 必须写在 module 内：loadLooks 是模块作用域，外部拿不到。 */
window.__pluginRefresh = () => loadLooks();
