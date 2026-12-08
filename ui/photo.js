/**
 * 换装小屋 · 真人模式（photo.js）
 *
 * 与虚拟模式（app.js 的 SVG 纸娃娃）的根本区别，改代码前必须理解：
 *   虚拟模式 = 图层叠加，瞬时、免费、可叠加。
 *   真人模式 = AI 图生图重绘，每次改动是一次模型调用（实测 20–30 秒），有随机性。
 *
 * ★ 因此真人模式的核心状态不是「拿了哪些衣服」，而是「当前显示哪张成品图」：
 *   wearing 只记录用户意图（slot → garment），真实画面来自 /api/tryon 返回的图片。
 *   每次 wearing 变化都整体重算，绝不拿上次结果叠加 —— 见 server.mjs promptTryOn 的注释。
 * ★ 后端对「同一人物 + 同一组衣服」做了 cacheKey 缓存，反复切回某套是秒回（实测 5ms），
 *   所以前端不再自己缓存图片，避免两边状态打架。
 * ★ 两个模式共用 #tabs / #closet，谁激活谁写入。不要同时渲染，否则会互相清空。
 */

const API = '';

/** 部位 → 中文名。★ 必须与 server.mjs 的 SLOT_LABEL 逐字一致，改一处要改两处 */
const SLOTS = [
  { id: 'top', name: '上衣' },
  { id: 'bottom', name: '下装' },
  { id: 'dress', name: '连衣裙' },
  { id: 'outer', name: '外套' },
  { id: 'hat', name: '帽子' },
  { id: 'shoes', name: '鞋子' },
  { id: 'acc', name: '配饰' },
];

/** 连衣裙与上下装互斥：AI 一次只认一套完整穿搭，否则 prompt 会自相矛盾 */
const CONFLICT = { dress: ['top', 'bottom'], top: ['dress'], bottom: ['dress'] };

const S = {
  persons: [],
  garments: [],
  tryons: [],
  activePersonId: null,
  /** slot → garment（用户意图） */
  wearing: {},
  /** 舞台当前显示的成品图地址；null = 显示人物白底基础图 */
  shownUrl: null,
  busy: false,
  tab: 'top',
  /** 文件选择器的用途：{kind:'person'} | {kind:'garment', slot:'top'} */
  pending: null,
  ready: false,
};

const $ = (id) => document.getElementById(id);
const esc = (s) =>
  String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const slotName = (id) => SLOTS.find((s) => s.id === id)?.name || id;
const assetUrl = (kind, file) => (file ? `${API}/a/${kind}/${file}` : '');
const activePerson = () => S.persons.find((p) => p.id === S.activePersonId) || null;

let toastTimer = null;
/**
 * 轻提示。
 * @param {string} msg 提示文字
 * @param {{err?: boolean, ms?: number}} [opts] err=红色失败样式；ms=停留毫秒
 */
function toast(msg, opts = {}) {
  const el = $('toast');
  if (!el) return;
  const err = opts.err === true;
  el.textContent = msg;
  el.classList.toggle('err', err);
  /* ★ 不要用 remove('show') → offsetWidth → add('show') 那套「重播动画」技巧：
     连续两次提示时，remove 与 add 可能被浏览器合并到同一帧，css 认为没变化，
     opacity 就卡在 0（实测踩过：失败提示明明加了 show 类却完全透明）。
     直接 add 即可 —— 元素已显示时只更新文字不重播动画（不闪烁），
     隐藏时 opacity 0→1 自然淡入。 */
  el.classList.add('show');
  clearTimeout(toastTimer);
  // 失败信息更长更难读，停留久一点
  toastTimer = setTimeout(() => el.classList.remove('show'), opts.ms || (err ? 3600 : 2400));
}

/* ============================================================
 * 接口
 * ============================================================ */

async function apiGet(path) {
  const res = await fetch(API + path);
  const json = await res.json();
  if (!res.ok || json.ok === false) throw new Error(json.error || `HTTP ${res.status}`);
  return json;
}

async function apiPost(path, body) {
  const res = await fetch(API + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const json = await res.json();
  if (!res.ok || json.ok === false) throw new Error(json.error || `HTTP ${res.status}`);
  return json;
}

/* 「右侧 AI 插入素材」的版本号基线。
   ★ 声明放在这里（而不是文件底部模块变量区）：
     refreshAssets 会写 lastRev，若声明位置在它后面，将来有人在模块顶层
     调用 refreshAssets 就会撞 TDZ（暂时性死区）直接抛 ReferenceError。
     提前声明可以彻底避免这类时序问题。 */
let lastRev = null;
let revTimer = null;

async function refreshAssets() {
  const data = await apiGet('/api/assets');
  const prevFirstId = S.persons[0]?.id || null;
  S.persons = data.persons || [];
  S.garments = data.garments || [];
  S.tryons = data.tryons || [];

  /* ★ 同步「外部插入」基线：只要本面板主动拉过一次全量数据，
     当前版本号就该被当成新的基线。
     不这么做的话，自己刚做完的写操作（删图、上传、生成换装、导入素材…）
     会改动 assets.json → 3 秒后轮询发现版本号变了 → 误弹
     「右侧 AI 已插入新素材」，把刚刚那句「已删除这张」顶掉。
     实测就是这个现象：删完图，提示却是「右侧 AI 已插入新素材」。 */
  try {
    const { rev } = await apiGet('/api/revision');
    lastRev = rev;
  } catch { /* 拿不到版本号不影响主流程，pollRevision 会自己纠正 */ }

  // 默认选中最新人物；已选人物被删除时也要纠正，否则后续换装会 404
  if (!S.activePersonId || !S.persons.some((p) => p.id === S.activePersonId)) {
    S.activePersonId = S.persons[0]?.id || null;
    S.wearing = {};
    S.shownUrl = null;
    return;
  }

  /* ★ 右侧 AI 新插入的人物要自动切过去。
   *
   *   原逻辑只在「当前选中的人物已不存在」时才改 activePersonId。
   *   于是已有人物 A 时插入新人 B（B 被 unshift 到数组最前）：
   *   人物条上多出 B 的缩略图，但 active 仍是 A，舞台继续显示 A ——
   *   用户看到「缩略图已经是我生成的人了，下面画面里却没有这个人」，
   *   会以为插入失败。
   *
   *   这里补上：首条变成「新的 AI 插入人物」时自动选中它，并清空旧的换装意图
   *   （旧衣服是给 A 穿的，套到 B 身上没意义；shownUrl 也必须清，
   *    否则舞台还挂着 A 的换装结果图）。
   *   手动上传的人物不走这条路 —— 上传处自己已经选中了，重复设无意义。
   */
  const newFirst = S.persons[0];
  if (newFirst && newFirst.importedFrom === 'ai' && newFirst.id !== prevFirstId) {
    S.activePersonId = newFirst.id;
    S.wearing = {};
    S.shownUrl = null;
  }
}

/* ============================================================
 * 上传前压缩
 *
 * ★ 必须压：手机原图 4–8MB，base64 后膨胀 33%，直接传会让 40MB 上限随时爆、上传卡几十秒。
 *   压到最长边 1600 + JPEG 0.9，肉眼无损，体积降到 200–400KB，模型识别精度几乎不掉
 *   （模型出图 1728×2304，参考图 1600 已经够）。
 * ★ 透明 PNG 压平时先铺白底，否则 canvas 会把透明区渲染成黑色，模型会当成黑背景。
 * ============================================================ */
function compressImage(file, maxSide = 1600, quality = 0.9) {
  return new Promise((resolve, reject) => {
    if (!/^image\/(png|jpeg|jpg|webp)$/i.test(file.type)) {
      reject(new Error('只支持 PNG / JPG / WebP 图片'));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.onerror = () => reject(new Error('图片解码失败，换个文件试试'));
      img.src = reader.result;
    };
    reader.onerror = () => reject(new Error('文件读取失败'));
    reader.readAsDataURL(file);
  });
}

/* ============================================================
 * 渲染：人物条（管理人物 = 上传 / 切换 / 删除）
 * ============================================================ */

function renderPersons() {
  const box = $('charList');
  if (!box) return;

  if (!S.persons.length) {
    box.innerHTML =
      '<button class="person-add-inline" id="personAddInline">＋ 上传第一张人物照片</button>';
    $('personAddInline')?.addEventListener('click', () => openPicker({ kind: 'person' }));
    return;
  }

  box.innerHTML =
    S.persons
      .map(
        (p) => `
      <div class="person-chip${p.id === S.activePersonId ? ' active' : ''}" data-id="${p.id}" title="${esc(p.name)}">
        <div class="chip-avatar">
          <img src="${assetUrl('person', p.file)}" alt="${esc(p.name)}" loading="lazy" />
        </div>
        <span class="chip-name">${esc(p.name)}</span>
        <button class="chip-del" data-del="${p.id}" title="删除这个人物">×</button>
      </div>`
      )
      .join('') +
    '<button class="person-add" id="personAdd" title="上传新的人物照片"><span>＋</span></button>';

  box.querySelectorAll('.person-chip').forEach((chip) => {
    chip.addEventListener('click', (e) => {
      if (e.target.closest('[data-del]')) return;
      if (S.busy || chip.dataset.id === S.activePersonId) return;
      S.activePersonId = chip.dataset.id;
      // 换人必须清空意图：否则会拿 A 的衣服去套 B
      S.wearing = {};
      S.shownUrl = null;
      renderAll();
      toast('已切换人物');
    });
  });

  box.querySelectorAll('[data-del]').forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      if (S.busy) return;
      const p = S.persons.find((x) => x.id === btn.dataset.del);
      if (!p) return;
      if (!confirm(`删除人物「${p.name}」？\n已生成的换装成品图会保留在画廊。`)) return;
      try {
        await apiDelete(`/api/asset/person/${p.id}`);
        await refreshAssets();
        renderAll();
        toast('已删除人物');
      } catch (err) {
        toast('删除失败：' + err.message);
      }
    });
  });

  $('personAdd')?.addEventListener('click', () => openPicker({ kind: 'person' }));
}

async function apiDelete(path) {
  const res = await fetch(API + path, { method: 'DELETE' });
  const json = await res.json();
  if (!res.ok || json.ok === false) throw new Error(json.error || `HTTP ${res.status}`);
  return json;
}

/* ============================================================
 * 渲染：舞台（空态 / 人物底图 / 换装成品）
 * ============================================================ */

function renderStage() {
  const person = activePerson();
  // ★ 必须显式控制 photoFrame 的 hidden：HTML 里它初始带 hidden，
  //   而 style.css 有 `[hidden]{display:none!important}`，强到 img 的 inline display 也无法覆盖。
  //   之前漏了这一步 → 图片 src 正常、naturalWidth 正常，但整个 figure 不可见，
  //   表现就是「上面缩略图对、中间舞台一片空白」。
  const frame = $('photoFrame');
  const img = $('photoImg');
  const empty = $('photoEmpty');
  const caption = $('photoCaption');
  const wornBar = $('wornBar');

  if (!person) {
    if (frame) frame.hidden = true;
    img.style.display = 'none';
    empty.style.display = 'flex';
    caption.textContent = '';
    if (wornBar) wornBar.hidden = true;
    return;
  }

  if (frame) frame.hidden = false;
  empty.style.display = 'none';
  img.style.display = 'block';

  // 没换衣服 → 人物白底基础图；换过 → 最近一次合成结果
  const url = S.shownUrl || assetUrl('person', person.file);
  img.src = url + (url.includes('?') ? '&' : '?') + 'v=' + (S.shownUrl ? 'tryon' : 'base');
  img.alt = `${person.name} 的换装效果`;

  const worn = Object.values(S.wearing);
  caption.textContent = worn.length
    ? `${person.name} · ${worn.map((g) => g.name).join(' + ')}`
    : `${person.name} · 基础装（从右侧点衣服开始换）`;
  caption.style.display = 'block';

  if (wornBar) wornBar.hidden = worn.length === 0;
  renderWornBar();
  renderCloset(); // 让衣橱上的「已穿」角标跟着刷新
}

/** 已穿清单：点 × 脱下并重算 */
function renderWornBar() {
  const box = $('wornChips');
  if (!box) return;
  box.innerHTML = Object.entries(S.wearing)
    .map(
      ([slot, g]) => `
      <span class="worn-chip">
        ${esc(g.name)}
        <button data-unwear="${slot}" title="脱下">×</button>
      </span>`
    )
    .join('');
  box.querySelectorAll('[data-unwear]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (S.busy) return;
      delete S.wearing[btn.dataset.unwear];
      renderWornBar();
      void applyTryOn();
    });
  });
}

/* ============================================================
 * 渲染：衣橱（真人模式）
 * ============================================================ */

function renderTabs() {
  const box = $('tabs');
  if (!box) return;

  box.innerHTML = SLOTS.map((s) => {
    const count = S.garments.filter((g) => g.slot === s.id).length;
    return `<button class="tab${s.id === S.tab ? ' active' : ''}" data-tab="${s.id}">
        ${s.name}${count ? `<i class="tab-count">${count}</i>` : ''}
      </button>`;
  }).join('');

  box.querySelectorAll('.tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (S.busy) return;
      S.tab = btn.dataset.tab;
      renderTabs();
      renderCloset();
    });
  });
}

function renderCloset() {
  const box = $('closet');
  if (!box) return;

  const list = S.garments.filter((g) => g.slot === S.tab);
  const wornId = S.wearing[S.tab]?.id;

  // 第一张永远是「上传该部位」的虚线卡：用户要加衣服时不用先找按钮，符合“在类型下面上传”的直觉
  const uploadCard = `
    <button class="card card-upload" data-upload="1" title="上传一件${slotName(S.tab)}">
      <span class="upload-plus">＋</span>
      <span class="card-name">上传${slotName(S.tab)}</span>
    </button>`;

  box.innerHTML =
    uploadCard +
    list
      .map(
        (g) => `
      <div class="card${g.id === wornId ? ' worn' : ''}" data-id="${g.id}" title="点一下就给人物换上">
        <img class="card-art" src="${assetUrl('garment', g.file)}" alt="${esc(g.name)}" loading="lazy" />
        <span class="card-name">${esc(g.name)}</span>
        ${g.id === wornId ? '<span class="card-badge">已穿</span>' : ''}
        <button class="card-del" data-del="${g.id}" title="删除这件">×</button>
      </div>`
      )
      .join('');

  box.querySelector('[data-upload]')?.addEventListener('click', () => openPicker({ kind: 'garment', slot: S.tab }));

  box.querySelectorAll('.card[data-id]').forEach((card) => {
    card.addEventListener('click', (e) => {
      if (e.target.dataset.del) return;
      if (S.busy) return;
      const g = S.garments.find((x) => x.id === card.dataset.id);
      if (!g) return;

      // 再点一次已穿的那件 = 脱下（和虚拟模式一致的手感）
      if (S.wearing[g.slot]?.id === g.id) {
        delete S.wearing[g.slot];
      } else {
        for (const s of CONFLICT[g.slot] || []) delete S.wearing[s];
        S.wearing[g.slot] = g;
      }
      renderStage();
      void applyTryOn();
    });
  });

  box.querySelectorAll('[data-del]').forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      if (S.busy) return;
      const g = S.garments.find((x) => x.id === btn.dataset.del);
      if (!g || !confirm(`删除「${g.name}」？`)) return;
      try {
        await apiDelete(`/asset/garment/${g.id}`);
        if (S.wearing[g.slot]?.id === g.id) delete S.wearing[g.slot];
        await refreshAssets();
        renderAll();
        toast('已删除');
      } catch (err) {
        toast('删除失败：' + err.message);
      }
    });
  });
}

/* ============================================================
 * 渲染：画廊（真人模式 = 换装成品图）
 * ============================================================ */

function renderGallery() {
  const strip = $('looksStrip');
  if (!strip) return;

  $('looksTitle').textContent = '效果画廊';
  $('looksCount').textContent = S.tryons.length ? `共 ${S.tryons.length} 张` : '';

  if (!S.tryons.length) {
    strip.innerHTML = '<p class="empty">换好一套会自动存进这里，点缩略图能随时调回来</p>';
    return;
  }

  strip.innerHTML = S.tryons
    .map((t) => {
      const person = S.persons.find((p) => p.id === t.personId);
      const names = t.garmentIds
        .map((id) => S.garments.find((g) => g.id === id)?.name)
        .filter(Boolean)
        .join('、');
      return `
      <figure class="look" data-id="${t.id}" title="${esc(names || '换装效果')}">
        <img src="${assetUrl('tryon', t.file)}" alt="换装效果" loading="lazy" />
        <figcaption>${esc(person?.name || '')} · ${t.garmentIds.length} 件</figcaption>
        <button class="look-del" data-del="${t.id}" title="删除这张">×</button>
      </figure>`;
    })
    .join('');

  strip.querySelectorAll('.look').forEach((fig) => {
    fig.addEventListener('click', (e) => {
      if (e.target.dataset.del) return;
      if (S.busy) return;
      const t = S.tryons.find((x) => x.id === fig.dataset.id);
      if (t) restoreTryon(t);
    });
  });

  strip.querySelectorAll('[data-del]').forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      /* ★ 原来这里是一句裸 `if (S.busy) return;` —— 生成中（20–30 秒）点删除
         完全没有任何反馈，用户只会觉得按钮坏了。现在明确告诉他为什么点了没用。 */
      if (S.busy) {
        toast('正在生成中，等这一轮完成后再删', { err: true });
        return;
      }
      const t = S.tryons.find((x) => x.id === btn.dataset.del);
      // 删除是不可恢复操作，加一次确认（以前没有，点错就没了）
      if (!confirm(`删除这张换装效果？\n${t ? `${t.garmentIds?.length || 0} 件衣服的合成图，` : ''}图片文件会一并删除，不可恢复。`)) return;
      btn.disabled = true;
      try {
        // ★ 必须带 /api 前缀：后端路由是 /api/asset/<kind>/<id>，
        //   少了 /api 会被当成静态文件请求（UI_DIR/asset/tryon/xxx）→ 404 → text/plain，
        //   前端 res.json() 解析失败，表现为「点了删除没反应/提示删除失败」。
        //   同文件里删人物写的就是 /api/asset/person/...，所以人物能删、换装图删不掉。
        await apiDelete(`/api/asset/tryon/${btn.dataset.del}`);
        await refreshAssets();
        renderGallery();
        toast('已删除这张', { ms: 1600 });
      } catch (err) {
        btn.disabled = false;
        toast('删除失败：' + err.message, { err: true });
      }
    });
  });
}

/** 点画廊缩略图 → 还原那一套（人物 + 衣物 + 成品图） */
function restoreTryon(t) {
  S.activePersonId = t.personId;
  S.wearing = {};
  for (const id of t.garmentIds || []) {
    const g = S.garments.find((x) => x.id === id);
    // 衣服可能已被删除，跳过即可，不要让整次还原失败
    if (g) S.wearing[g.slot] = g;
  }
  S.shownUrl = assetUrl('tryon', t.file);
  renderAll();
  toast('已调回这套效果');
}

/** 全量重绘：模式切换、换人、恢复存档后统一走这里，避免漏掉某块 UI */
function renderAll() {
  renderPersons();
  renderTabs();
  renderCloset();
  renderStage();
  renderWornBar();
  renderGallery();
}

/* ============================================================
 * 生成进度
 * ★ 真人换装一次 20–30 秒，不给进度用户会以为死了。
 *   这里用「已等待 N 秒 + 无限进度条」，并显示预计区间，不假装知道百分比。
 * ============================================================ */

let busyTimer = null;
let busyStart = 0;

function startBusy(title, hint) {
  S.busy = true;
  busyStart = Date.now();
  const mask = $('photoBusy');
  if (mask) {
    mask.hidden = false;
    $('busyTitle').textContent = title;
    $('busySub').textContent = hint || '首次生成约 20–30 秒，请稍候…';
  }
  clearInterval(busyTimer);
  busyTimer = setInterval(() => {
    const sec = Math.floor((Date.now() - busyStart) / 1000);
    const sub = $('busySub');
    if (sub) sub.textContent = `已等待 ${sec} 秒${sec > 20 ? ' · 快好了' : ''}`;
  }, 500);
  // 生成期间禁掉衣橱交互，避免连点叠加出多个请求
  document.body.classList.add('is-busy');
}

function stopBusy() {
  S.busy = false;
  clearInterval(busyTimer);
  const mask = $('photoBusy');
  if (mask) mask.hidden = true;
  document.body.classList.remove('is-busy');
}

/* ============================================================
 * 换装（核心动作）
 * ============================================================ */

/**
 * 按当前 S.wearing 重新合成一张。
 * ★ 每次都把「人物底图 + 全部单品」整体提交，不拿上次结果叠加：
 *   链式叠加每轮都会让脸漂移，穿到第三件就不像本人了。
 * ★ 没穿任何衣服时直接回到底图，不浪费一次模型调用。
 */
async function applyTryOn() {
  const person = activePerson();
  if (!person) {
    toast('先在顶部上传一个人物');
    return;
  }
  if (S.busy) return;

  const ids = Object.values(S.wearing).map((g) => g.id);
  if (!ids.length) {
    S.shownUrl = null;
    renderStage();
    renderWornBar();
    renderCloset();
    return;
  }

  startBusy('AI 正在给 TA 换装…');
  try {
    const data = await apiPost('/api/tryon', { personId: person.id, garmentIds: ids });
    S.shownUrl = assetUrl('tryon', data.tryon.file);
    await refreshAssets();
    renderAll();
    toast(data.cached ? '这套之前生成过，直接调出来了' : '换装完成');
  } catch (err) {
    toast('换装失败：' + err.message);
  } finally {
    stopBusy();
  }
}

/* ============================================================
 * 上传：人物照 / 服装照
 * 共用一个隐藏 input，靠 S.pending 区分用途，避免页面上堆两个 input。
 * ============================================================ */

function openPicker(pending) {
  if (S.busy) {
    toast('正在生成，等这一轮完成再上传');
    return;
  }
  S.pending = pending;
  const input = $('filePicker');
  input.value = ''; // 必须清空，否则连续选同一个文件不触发 change
  input.click();
}

/** 上传人物照 → AI 转成白底基础装全身像（这是后续所有换装的底板） */
async function uploadPerson() {
  openPicker({ kind: 'person' });
}

/** 上传服装照 → AI 抠成白底单品，存进当前分类 */
function uploadGarment() {
  if (!SLOTS.some((s) => s.id === S.tab)) {
    toast('先选一个分类');
    return;
  }
  openPicker({ kind: 'garment', slot: S.tab });
}

async function handleFile(file) {
  const pending = S.pending;
  S.pending = null;
  if (!file || !pending) return;
  if (!/^image\//.test(file.type)) {
    toast('请选择图片文件（PNG / JPG / WebP）');
    return;
  }

  try {
    // 压缩到长边 1600：手机原图 5MB 传上去既慢又可能超请求体上限，压缩后 300KB 左右
    const dataUrl = await compressImage(file);
    const baseName = file.name.replace(/\.[^.]+$/, '').slice(0, 20);

    if (pending.kind === 'person') {
      startBusy('AI 正在生成白底人物…', '正在去掉背景、换基础装，约 20–30 秒');
      const data = await apiPost('/api/person', { photo: dataUrl, name: baseName });
      stopBusy();
      await refreshAssets();
      // 新人物直接选中：用户上传完最想看到的就是他/她
      S.activePersonId = data.person.id;
      S.wearing = {};
      S.shownUrl = null;
      renderAll();
      toast('人物已生成，可以开始换装了');
    } else {
      startBusy(`AI 正在提取${slotName(pending.slot)}单品…`, '正在抠成白底单品图，约 20–30 秒');
      const data = await apiPost('/api/garment', {
        photo: dataUrl,
        slot: pending.slot,
        name: baseName || slotName(pending.slot),
      });
      stopBusy();
      await refreshAssets();
      renderTabs();
      renderCloset();
      toast(`${slotName(pending.slot)}已加入衣橱`);
    }
  } catch (err) {
    stopBusy();
    toast('上传失败：' + err.message);
  }
}

/** 下载当前效果图：真人模式的成品已经自动存在画廊里，这里给一个「存到本地」的出口 */
function downloadCurrent() {
  const person = activePerson();
  if (!person) {
    toast('还没有人物');
    return;
  }
  const url = S.shownUrl || assetUrl('person', person.file);
  const a = document.createElement('a');
  a.href = url;
  a.download = `换装_${person.name}_${Date.now()}.jpg`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  toast('已开始下载');
}

/* ============================================================
 * 初始化与对外接口
 * ============================================================ */

/* ============================================================
 * 外部插入感知（右侧 AI 生成 → 插入左侧素材库）
 *
 * ★ 为什么必须轮询：
 *   右侧 AI 对话调 MCP 工具把图写进 assets.json 后，面板是另一个进程，没有 WebSocket，
 *   它自己不会知道。不轮询的话，用户看不到新素材，会以为"AI 说插入了但其实没成功"。
 *   每 3 秒轮询一个极小的版本号（assets.json 的 mtime+size），变了才拉全量列表 ——
 *   比每 3 秒拉整个资产列表省很多，也不会打断正在进行的换装生成。
 *
 * ★ 两个必须的让步：
 *   1) S.busy 时跳过：正在生成换装时不能动素材列表，否则刚点的衣服可能被刷掉。
 *   2) 非真人模式时跳过：虚拟模式的衣橱走内置 catalog，刷了也没用，反而白消耗。
 * ============================================================ */

/* lastRev / revTimer 已提前到文件上方声明（refreshAssets 会写 lastRev，
   放在同一作用域后部会有 TDZ 风险，也避免重复 let 声明）。 */

function inPhotoMode() {
  return (document.querySelector('.app')?.dataset.mode || 'photo') === 'photo';
}

async function pollRevision() {
  if (document.hidden || S.busy || !inPhotoMode()) return;
  try {
    const { rev } = await apiGet('/api/revision');
    // 首次只记基线，不弹提示（否则每次切回面板都会误报"已插入新素材"）
    if (lastRev === null) {
      lastRev = rev;
      return;
    }
    if (rev === lastRev) return;
    lastRev = rev;
    await refreshAssets();
    renderAll();
    toast('右侧 AI 已插入新素材');
  } catch {
    // 面板重启中 / 网络抖动：下个周期再试，不打扰用户
  }
}

function startExternalWatch() {
  if (revTimer) return;
  revTimer = setInterval(() => { void pollRevision(); }, 3000);
  // 从别的窗口切回来时立刻对一次，避免等最多 3 秒
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) void pollRevision();
  });
}

/** 事件只绑一次：来回切模式若重复绑定，点一下会触发两次（等于刚穿上又脱下） */
let bound = false;

function bindOnce() {
  if (bound) return;
  bound = true;

  $('btnUploadPerson')?.addEventListener('click', uploadPerson);
  $('btnUploadPerson2')?.addEventListener('click', uploadPerson);
  $('btnClearPhoto')?.addEventListener('click', () => {
    if (S.busy) return;
    S.wearing = {};
    S.shownUrl = null;
    renderStage();
    renderWornBar();
    renderCloset();
    toast('已脱掉全部衣物');
  });
  $('btnDownloadPhoto')?.addEventListener('click', downloadCurrent);

  $('filePicker')?.addEventListener('change', (e) => {
    void handleFile(e.target.files?.[0]);
  });
}

/** 进入真人模式：拉资产 + 全量渲染（每次切回都要重绘，因为虚拟模式会改写 #tabs/#closet） */
export async function enterPhotoMode() {
  bindOnce();
  try {
    await refreshAssets();
  } catch (err) {
    toast('读取素材失败：' + err.message);
  }
  renderAll();
}

/** 面板启动时调用；默认真人模式 */
export function initPhotoMode() {
  bindOnce();
  startExternalWatch();
  void enterPhotoMode();
}
