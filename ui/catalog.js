/**
 * 换装小屋 · 衣橱目录（人物 + 服装）
 *
 * ★ 核心设计：所有人物与服装都画在同一套「人体锚点坐标系」里（viewBox 0 0 360 620）。
 *   这样任何一件衣服套到任何一个人物身上都天然对齐，不需要为每个体型单独适配。
 *   代价是改人体锚点会牵动全部服装 path —— 动下面 ANCHORS 之前请先想清楚。
 *
 * 换色机制：服装里的填充元素用 class 引用 CSS 变量（.m=主色 .s=辅色 .a=点缀色），
 *   所以换色只要改所在图层 <g> 上的 --main / --sub / --accent，不需要重绘 SVG。
 *   注意：SVG 的 fill="var(--x)" 属性写法不生效，必须走 class + CSS，别改回去。
 *
 * 图层（由下到上，DOM 里写死）：backpack → hairBack → body → bottom → shoes
 *   → top → outer → accTop → scarf → head → hairFront → hat → glasses
 */

/** 人体关键锚点。服装 path 直接引用这些数值对应位置的硬编码坐标 */
export const ANCHORS = {
  headCx: 180, headCy: 116, headRx: 48, headRy: 54,
  neckTop: 150, neckBottom: 196,
  shoulderY: 190, shoulderHalf: 46,      // 肩线 y 与半肩宽 → 躯干 x 134..226
  waistY: 310, waistHalf: 34,            // 腰 → x 146..214
  armTopY: 208, handY: 304, handR: 13,   // 手臂起点 / 手部圆心
  legTopY: 296, ankleY: 428, legStroke: 26,
  footY: 444,
};

/* ============================================================
 * 人物：只换肤色 / 发色 / 发型，体型完全一致（衣服才能通用）
 * ============================================================ */

export const CHARACTERS = [
  {
    id: 'you',
    name: '亚麻',
    tag: '米白亚麻 · 木底座',
    /* ★ 已从「人物」改为「店铺模特（人台）」：palette 现在描述材质而不是肤色。
       body 主体 / shade 暗面 / hi 亮面 / deep 内阴影
       baseTop·baseSide·baseHi 底座（木质）/ metal·metalHi 支撑杆（金属）
       末尾四个 skin/skinShade/hair/blush 是兼容键：顶部模特条的小圆点取 skin+hair，
       另有 catalog.js 里无人引用的 buildBody/buildHead 也读它们，留着免得哪天启用就崩。 */
    palette: {
      body: '#e7e0d3', shade: '#cbc1ae', hi: '#f8f3e8', deep: '#b0a591',
      baseTop: '#bb8c60', baseSide: '#9d7149', baseHi: '#d6ac7e',
      metal: '#b8b2a8', metalHi: '#e8e4dc',
      skin: '#e7e0d3', skinShade: '#cbc1ae', hair: '#b0a591', blush: '#f8f3e8',
    },
    hairBack: (c) => `
      <!-- 双马尾：后发包 + 左右两束 -->
      <path d="M180,38 C124,38 116,112 118,152 C120,176 114,208 118,232 L242,232 C246,208 240,176 242,152 C244,112 236,38 180,38 Z" fill="${c.hair}"/>
      <ellipse cx="108" cy="196" rx="19" ry="52" fill="${c.hair}" transform="rotate(9 108 196)"/>
      <ellipse cx="252" cy="196" rx="19" ry="52" fill="${c.hair}" transform="rotate(-9 252 196)"/>
      <ellipse cx="106" cy="238" rx="12" ry="14" fill="${c.hair}" transform="rotate(9 106 238)"/>
      <ellipse cx="254" cy="238" rx="12" ry="14" fill="${c.hair}" transform="rotate(-9 254 238)"/>
    `,
    hairFront: (c) => `
      <!-- 齐刘海 + 两侧鬓角 -->
      <path d="M131,120 Q126,44 180,42 Q234,44 229,120 Q220,76 180,82 Q160,100 142,86 Q134,96 131,120 Z" fill="${c.hair}"/>
      <path d="M131,116 Q128,146 134,164 Q124,160 122,140 Z" fill="${c.hair}"/>
      <path d="M229,116 Q232,146 226,164 Q236,160 238,140 Z" fill="${c.hair}"/>
      <circle cx="212" cy="60" r="9" fill="#f5b6c0"/>
    `,
  },
  {
    id: 'lan',
    name: '哑光',
    tag: '哑光黑 · 石墨底座',
    palette: {
      body: '#3d3d44', shade: '#2a2a30', hi: '#585863', deep: '#1d1d21',
      baseTop: '#33333a', baseSide: '#232328', baseHi: '#52525c',
      metal: '#8b8b94', metalHi: '#cfcfd6',
      skin: '#3d3d44', skinShade: '#2a2a30', hair: '#1d1d21', blush: '#585863',
    },
    hairBack: (c) => `
      <path d="M180,38 C124,38 116,112 118,152 C119,166 116,180 118,190 L242,190 C244,180 241,166 242,152 C244,112 236,38 180,38 Z" fill="${c.hair}"/>
    `,
    hairFront: (c) => `
      <!-- 斜刘海 + 翘起的碎发 -->
      <path d="M130,118 Q128,46 180,42 Q232,46 230,118 Q222,84 196,74 Q186,96 156,90 Q140,96 130,118 Z" fill="${c.hair}"/>
      <path d="M206,58 Q226,44 238,56 Q226,52 210,68 Z" fill="${c.hair}"/>
      <path d="M152,54 Q134,46 124,60 Q136,54 150,66 Z" fill="${c.hair}"/>
    `,
  },
  {
    id: 'mia',
    name: '石膏',
    tag: '雕塑石膏 · 石质底座',
    palette: {
      body: '#eae7e1', shade: '#cfcbc2', hi: '#fdfbf7', deep: '#b2ada3',
      baseTop: '#cdc7bd', baseSide: '#b4aea3', baseHi: '#e8e3da',
      metal: '#aba59b', metalHi: '#e0dbd2',
      skin: '#eae7e1', skinShade: '#cfcbc2', hair: '#b2ada3', blush: '#fdfbf7',
    },
    hairBack: (c) => `
      <!-- 长卷发：后发大包 + 两侧波浪 -->
      <path d="M180,36 C122,36 112,112 116,154 C119,180 108,206 114,238 C118,258 134,262 140,250 C128,224 130,196 128,172 C126,140 132,120 140,110 L220,110 C228,120 234,140 232,172 C230,196 232,224 220,250 C226,262 242,258 246,238 C252,206 241,180 244,154 C248,112 238,36 180,36 Z" fill="${c.hair}"/>
      <ellipse cx="118" cy="248" rx="17" ry="24" fill="${c.hair}"/>
      <ellipse cx="242" cy="248" rx="17" ry="24" fill="${c.hair}"/>
    `,
    hairFront: (c) => `
      <!-- 中分长刘海 -->
      <path d="M130,124 Q124,44 180,42 Q236,44 230,124 Q226,80 198,78 Q188,104 180,86 Q172,104 162,78 Q134,80 130,124 Z" fill="${c.hair}"/>
      <path d="M180,44 Q176,80 180,96 Q184,80 180,44 Z" fill="${c.skinShade}" opacity=".25"/>
    `,
  },
  {
    id: 'hui',
    name: '陶土',
    tag: '哑光陶土 · 深胡桃底座',
    palette: {
      body: '#d7b1a9', shade: '#bc8f88', hi: '#efd1ca', deep: '#a37871',
      baseTop: '#8c5f45', baseSide: '#74503a', baseHi: '#a8785c',
      metal: '#ae9d94', metalHi: '#ddd2c9',
      skin: '#d7b1a9', skinShade: '#bc8f88', hair: '#a37871', blush: '#efd1ca',
    },
    hairBack: (c) => `
      <path d="M180,36 C126,36 116,110 118,152 C119,168 114,182 116,194 L244,194 C246,182 241,168 242,152 C244,110 234,36 180,36 Z" fill="${c.hair}"/>
      <!-- 两侧辫子短簇 -->
      <ellipse cx="112" cy="150" rx="10" ry="22" fill="${c.hair}"/>
      <ellipse cx="248" cy="150" rx="10" ry="22" fill="${c.hair}"/>
    `,
    hairFront: (c) => `
      <path d="M130,120 Q128,46 180,42 Q232,46 230,120 Q222,88 200,80 Q178,92 156,82 Q136,90 130,120 Z" fill="${c.hair}"/>
      <!-- 卷发球点 -->
      <circle cx="146" cy="62" r="12" fill="${c.hair}"/>
      <circle cx="172" cy="52" r="13" fill="${c.hair}"/>
      <circle cx="200" cy="56" r="12" fill="${c.hair}"/>
      <circle cx="222" cy="74" r="11" fill="${c.hair}"/>
      <circle cx="134" cy="92" r="11" fill="${c.hair}"/>
    `,
  },
];

/** 身体（肤色部分）：腿、脚、手臂、手、躯干、脖子 */
export function buildBody(palette) {
  const { skin, skinShade } = palette;
  return `
    <rect x="167" y="150" width="26" height="46" rx="11" fill="${skinShade}"/>
    <path d="M163,296 Q158,366 164,428" fill="none" stroke="${skin}" stroke-width="26" stroke-linecap="round"/>
    <path d="M197,296 Q202,366 196,428" fill="none" stroke="${skin}" stroke-width="26" stroke-linecap="round"/>
    <ellipse cx="161" cy="444" rx="19" ry="11" fill="${skin}"/>
    <ellipse cx="199" cy="444" rx="19" ry="11" fill="${skin}"/>
    <path d="M138,208 Q116,252 115,296" fill="none" stroke="${skin}" stroke-width="22" stroke-linecap="round"/>
    <path d="M222,208 Q244,252 245,296" fill="none" stroke="${skin}" stroke-width="22" stroke-linecap="round"/>
    <circle cx="115" cy="304" r="13" fill="${skin}"/>
    <circle cx="245" cy="304" r="13" fill="${skin}"/>
    <path d="M134,200 Q134,188 180,188 Q226,188 226,200 L214,304 Q210,314 180,314 Q150,314 146,304 Z" fill="${skin}"/>
  `;
}

/** 头部（脸 + 五官），绘制在后发之上、刘海之下 */
export function buildHead(palette) {
  const { skin, blush } = palette;
  return `
    <ellipse cx="132" cy="122" rx="8" ry="12" fill="${skin}"/>
    <ellipse cx="228" cy="122" rx="8" ry="12" fill="${skin}"/>
    <ellipse cx="180" cy="116" rx="48" ry="54" fill="${skin}"/>
    <ellipse cx="150" cy="142" rx="11" ry="7" fill="${blush}" opacity=".5"/>
    <ellipse cx="210" cy="142" rx="11" ry="7" fill="${blush}" opacity=".5"/>
    <ellipse cx="161" cy="120" rx="6.5" ry="8" fill="#2b2b33"/>
    <ellipse cx="199" cy="120" rx="6.5" ry="8" fill="#2b2b33"/>
    <circle cx="163" cy="117" r="2.3" fill="#fff"/>
    <circle cx="201" cy="117" r="2.3" fill="#fff"/>
    <path d="M171,142 Q180,151 189,142" fill="none" stroke="#b9564f" stroke-width="3" stroke-linecap="round"/>
  `;
}

/* ============================================================
 * 服装
 * slot:  top | bottom | outer | dress | hat | shoes | acc
 * layer: 实际绘制到的图层（配饰要细分：眼镜最上、围巾在头下、背包在最后）
 * ============================================================ */

const SKIN_CVS = `
  .m{fill:var(--main)} .s{fill:var(--sub)} .a{fill:var(--accent)}
`;

export const ITEMS = [
  /* ---------------- 上衣 top ---------------- */
  {
    id: 'tee',
    name: '白T恤',
    slot: 'top',
    layer: 'top',
    thumbView: '95 165 170 165',
    main: '#ffffff', sub: '#dfe4ec', accent: '#8ab4f8',
    palette: ['#ffffff', '#ffe9a8', '#cfe3ff', '#ffc9d4', '#2f3440'],
    render: () => `
      <path class="m" d="M130,198 Q180,182 230,198 L216,310 Q180,322 144,310 Z"/>
      <path class="lm" d="M136,204 Q118,232 121,256" stroke-width="34" stroke-linecap="round"/>
      <path class="lm" d="M224,204 Q242,232 241,256" stroke-width="34" stroke-linecap="round"/>
      <ellipse class="s" cx="180" cy="194" rx="20" ry="9"/>
      <path class="a" d="M164,222 l16,10 16,-10 v10 l-16,10 -16,-10 z" opacity=".85"/>
    `,
  },
  {
    id: 'stripe',
    name: '条纹长袖',
    slot: 'top',
    layer: 'top',
    thumbView: '95 165 170 175',
    main: '#ffffff', sub: '#3b6ea8', accent: '#ffffff',
    palette: ['#ffffff', '#f6e3c5', '#dfe9f5', '#c9d8c8'],
    render: () => `
      <path class="m" d="M130,198 Q180,182 230,198 L216,310 Q180,322 144,310 Z"/>
      <path class="lm" d="M136,204 Q114,252 115,296" stroke-width="32" stroke-linecap="round"/>
      <path class="lm" d="M224,204 Q246,252 245,296" stroke-width="32" stroke-linecap="round"/>
      <ellipse class="s" cx="180" cy="194" rx="19" ry="9"/>
      <path class="ls" d="M146,214 L214,214" stroke-width="7"/>
      <path class="ls" d="M143,234 L216,234" stroke-width="7"/>
      <path class="ls" d="M142,254 L216,254" stroke-width="7"/>
      <path class="ls" d="M142,274 L215,274" stroke-width="7"/>
      <path class="ls" d="M143,294 L214,294" stroke-width="7"/>
      <path class="ls" d="M120,236 L110,246" stroke-width="6"/>
      <path class="ls" d="M240,236 L250,246" stroke-width="6"/>
    `,
  },
  {
    id: 'hoodie',
    name: '连帽卫衣',
    slot: 'top',
    layer: 'top',
    thumbView: '90 145 180 185',
    main: '#7fa8d4', sub: '#6b93bd', accent: '#f5f7fa',
    palette: ['#7fa8d4', '#f0a3a3', '#9bd0a8', '#c9b8e0', '#4b5261'],
    render: () => `
      <path class="s" d="M140,192 Q180,200 220,192 Q226,150 180,146 Q134,150 140,192 Z"/>
      <path class="m" d="M128,198 Q180,180 232,198 L218,314 Q180,328 142,314 Z"/>
      <path class="lm" d="M134,204 Q112,254 114,298" stroke-width="36" stroke-linecap="round"/>
      <path class="lm" d="M226,204 Q248,254 246,298" stroke-width="36" stroke-linecap="round"/>
      <path class="ls" d="M132,318 Q180,334 228,318" stroke-width="10"/>
      <ellipse class="s" cx="180" cy="196" rx="24" ry="11"/>
      <path class="la" d="M172,204 L170,238" stroke-width="4"/>
      <path class="la" d="M188,204 L190,238" stroke-width="4"/>
      <circle class="a" cx="170" cy="242" r="4"/>
      <circle class="a" cx="190" cy="242" r="4"/>
      <path class="s" d="M152,272 h26 v18 h-26 z" opacity=".55" rx="6"/>
      <path class="s" d="M182,272 h26 v18 h-26 z" opacity=".55"/>
    `,
  },
  {
    id: 'shirt',
    name: '商务衬衫',
    slot: 'top',
    layer: 'top',
    thumbView: '95 165 170 175',
    main: '#eef3fb', sub: '#c9d6e8', accent: '#5b7fae',
    palette: ['#eef3fb', '#ffffff', '#dbe9ff', '#f7dfe0'],
    render: () => `
      <path class="m" d="M130,198 Q180,184 230,198 L216,310 Q180,322 144,310 Z"/>
      <path class="lm" d="M136,204 Q114,252 115,296" stroke-width="31" stroke-linecap="round"/>
      <path class="lm" d="M224,204 Q246,252 245,296" stroke-width="31" stroke-linecap="round"/>
      <path class="s" d="M160,192 L180,214 L168,222 L152,198 Z"/>
      <path class="s" d="M200,192 L180,214 L192,222 L208,198 Z"/>
      <path class="ls" d="M180,214 L180,312" stroke-width="2.5" opacity=".7"/>
      <circle class="a" cx="180" cy="232" r="3"/>
      <circle class="a" cx="180" cy="256" r="3"/>
      <circle class="a" cx="180" cy="280" r="3"/>
      <path class="s" d="M152,296 h24 v14 h-24 z" opacity=".8"/>
    `,
  },
  {
    id: 'sweater',
    name: '针织毛衣',
    slot: 'top',
    layer: 'top',
    thumbView: '95 165 170 175',
    main: '#e8a86b', sub: '#d4914f', accent: '#fdf3e3',
    palette: ['#e8a86b', '#c7d6c6', '#e2c8d8', '#8fa8c8'],
    render: () => `
      <path class="m" d="M128,198 Q180,182 232,198 L218,314 Q180,326 142,314 Z"/>
      <path class="lm" d="M134,204 Q112,252 113,298" stroke-width="34" stroke-linecap="round"/>
      <path class="lm" d="M226,204 Q248,252 247,298" stroke-width="34" stroke-linecap="round"/>
      <ellipse class="s" cx="180" cy="194" rx="22" ry="10"/>
      <path class="ls" d="M136,318 Q180,332 224,318" stroke-width="9"/>
      <path class="la" d="M148,222 L148,300" stroke-width="2" opacity=".5"/>
      <path class="la" d="M164,214 L164,304" stroke-width="2" opacity=".5"/>
      <path class="la" d="M182,212 L182,306" stroke-width="2" opacity=".5"/>
      <path class="la" d="M200,214 L200,304" stroke-width="2" opacity=".5"/>
      <path class="la" d="M214,222 L214,300" stroke-width="2" opacity=".5"/>
    `,
  },

  /* ---------------- 下装 bottom ---------------- */
  {
    id: 'jeans',
    name: '直筒牛仔裤',
    slot: 'bottom',
    layer: 'bottom',
    thumbView: '120 275 120 175',
    main: '#4a6ea8', sub: '#3a5a8c', accent: '#e4c07a',
    palette: ['#4a6ea8', '#2f3d52', '#7d93b0', '#c7b6a0'],
    render: () => `
      <path class="m" d="M142,290 Q180,280 218,290 L218,334 Q180,344 142,334 Z"/>
      <path class="lm" d="M164,318 L166,432" stroke-width="34" stroke-linecap="round"/>
      <path class="lm" d="M196,318 L194,432" stroke-width="34" stroke-linecap="round"/>
      <path class="ls" d="M144,300 Q180,290 216,300" stroke-width="7"/>
      <path class="la" d="M180,296 L180,330" stroke-width="2.5"/>
      <circle class="a" cx="180" cy="300" r="3"/>
      <path class="s" d="M150,312 h18 v16 h-18 z" opacity=".55"/>
      <path class="s" d="M192,312 h18 v16 h-18 z" opacity=".55"/>
    `,
  },
  {
    id: 'shorts',
    name: '运动短裤',
    slot: 'bottom',
    layer: 'bottom',
    thumbView: '120 275 120 130',
    main: '#3f4a5a', sub: '#2f3846', accent: '#f2f4f8',
    palette: ['#3f4a5a', '#7a5236', '#5c7f68', '#a8455a'],
    render: () => `
      <path class="m" d="M142,288 Q180,278 218,288 L220,352 Q180,364 140,352 Z"/>
      <path class="ls" d="M144,298 Q180,288 216,298" stroke-width="8"/>
      <path class="la" d="M162,300 L158,346" stroke-width="4"/>
      <path class="la" d="M198,300 L202,346" stroke-width="4"/>
      <path class="a" d="M180,332 l10,6 -10,6 -10,-6 z" opacity=".8"/>
    `,
  },
  {
    id: 'skirt',
    name: '百褶短裙',
    slot: 'bottom',
    layer: 'bottom',
    thumbView: '105 275 150 140',
    main: '#8f5f9e', sub: '#754d84', accent: '#f0e4f5',
    palette: ['#8f5f9e', '#c9657a', '#3f5f8c', '#5f8f7a', '#3a3a44'],
    render: () => `
      <path class="m" d="M146,292 Q180,282 214,292 L250,392 Q180,414 110,392 Z"/>
      <path class="ls" d="M146,296 Q180,286 214,296" stroke-width="8"/>
      <path class="ls" d="M166,300 L138,396" stroke-width="2.5" opacity=".65"/>
      <path class="ls" d="M180,298 L180,404" stroke-width="2.5" opacity=".65"/>
      <path class="ls" d="M194,300 L222,396" stroke-width="2.5" opacity=".65"/>
      <path class="ls" d="M152,296 L118,392" stroke-width="2.5" opacity=".4"/>
      <path class="ls" d="M208,296 L242,392" stroke-width="2.5" opacity=".4"/>
    `,
  },
  {
    id: 'cargo',
    name: '工装长裤',
    slot: 'bottom',
    layer: 'bottom',
    thumbView: '115 275 130 180',
    main: '#8a7b5f', sub: '#6f6149', accent: '#3f3b32',
    palette: ['#8a7b5f', '#5d6b53', '#4a5464', '#2f2f35'],
    render: () => `
      <path class="m" d="M140,288 Q180,278 220,288 L222,336 Q180,348 138,336 Z"/>
      <path class="lm" d="M162,316 L164,434" stroke-width="38" stroke-linecap="round"/>
      <path class="lm" d="M198,316 L196,434" stroke-width="38" stroke-linecap="round"/>
      <path class="ls" d="M142,298 Q180,286 218,298" stroke-width="8"/>
      <path class="s" d="M146,330 h20 v20 h-20 z"/>
      <path class="s" d="M194,330 h20 v20 h-20 z"/>
      <path class="la" d="M146,336 h20" stroke-width="2"/>
      <path class="la" d="M194,336 h20" stroke-width="2"/>
      <path class="s" d="M150,404 h22 v14 h-22 z" opacity=".7"/>
      <path class="s" d="M188,404 h22 v14 h-22 z" opacity=".7"/>
    `,
  },

  /* ---------------- 外套 outer ---------------- */
  {
    id: 'varsity',
    name: '棒球夹克',
    slot: 'outer',
    layer: 'outer',
    thumbView: '95 165 175 185',
    main: '#3c4a66', sub: '#f0efe9', accent: '#d95f6a',
    palette: ['#3c4a66', '#5a3f3f', '#2f4a3f', '#4a3a5a'],
    render: () => `
      <path class="m" d="M126,198 Q180,180 234,198 L222,318 Q180,332 138,318 Z"/>
      <path class="lm" d="M132,204 Q108,254 110,300" stroke-width="34" stroke-linecap="round"/>
      <path class="lm" d="M228,204 Q252,254 250,300" stroke-width="34" stroke-linecap="round"/>
      <path class="ls" d="M132,204 Q108,254 110,300" stroke-width="34" stroke-linecap="round" opacity=".35"/>
      <path class="s" d="M134,320 Q180,334 226,320" stroke-width="12" fill="none"/>
      <path class="s" d="M110,296 h16 v10 h-16 z" opacity=".9"/>
      <path class="s" d="M234,296 h16 v10 h-16 z" opacity=".9"/>
      <path class="a" d="M160,190 L180,212 L200,190 L192,186 L180,198 L168,186 Z"/>
      <path class="la" d="M180,214 L180,320" stroke-width="3"/>
      <circle class="a" cx="168" cy="240" r="4"/>
      <circle class="a" cx="192" cy="240" r="4"/>
    `,
  },
  {
    id: 'trench',
    name: '长风衣',
    slot: 'outer',
    layer: 'outer',
    thumbView: '95 165 180 250',
    main: '#c9b696', sub: '#a9946f', accent: '#6b5a3f',
    palette: ['#c9b696', '#8f9aa8', '#3f4450', '#8f6a5a'],
    render: () => `
      <path class="m" d="M124,196 Q180,178 236,196 L246,398 Q180,414 114,398 Z"/>
      <path class="lm" d="M130,204 Q106,254 108,302" stroke-width="33" stroke-linecap="round"/>
      <path class="lm" d="M230,204 Q254,254 252,302" stroke-width="33" stroke-linecap="round"/>
      <path class="ls" d="M180,206 L180,404" stroke-width="3" opacity=".8"/>
      <path class="s" d="M156,190 L180,224 L204,190 L194,184 L180,204 L166,184 Z"/>
      <path class="ls" d="M138,300 Q180,290 222,300" stroke-width="10"/>
      <circle class="a" cx="166" cy="246" r="4"/>
      <circle class="a" cx="194" cy="246" r="4"/>
      <circle class="a" cx="166" cy="276" r="4"/>
      <circle class="a" cx="194" cy="276" r="4"/>
      <path class="s" d="M120,340 h18 v18 h-18 z" opacity=".8"/>
      <path class="s" d="M222,340 h18 v18 h-18 z" opacity=".8"/>
    `,
  },
  {
    id: 'vest',
    name: '羽绒马甲',
    slot: 'outer',
    layer: 'outer',
    thumbView: '100 165 160 180',
    main: '#d96f5f', sub: '#bd5747', accent: '#f7e3d8',
    palette: ['#d96f5f', '#5f7fa8', '#4f7a63', '#3f3f48'],
    render: () => `
      <path class="m" d="M132,196 Q180,182 228,196 L218,318 Q180,330 142,318 Z"/>
      <path class="ls" d="M138,232 Q180,222 222,232" stroke-width="6" opacity=".8"/>
      <path class="ls" d="M140,262 Q180,252 220,262" stroke-width="6" opacity=".8"/>
      <path class="ls" d="M142,292 Q180,282 218,292" stroke-width="6" opacity=".8"/>
      <path class="s" d="M132,196 Q150,208 154,206 Q160,190 172,186 L160,182 Q140,186 132,196 Z"/>
      <path class="s" d="M228,196 Q210,208 206,206 Q200,190 188,186 L200,182 Q220,186 228,196 Z"/>
      <path class="la" d="M180,214 L180,320" stroke-width="3"/>
      <circle class="a" cx="164" cy="250" r="3.5"/>
      <circle class="a" cx="196" cy="250" r="3.5"/>
      <circle class="a" cx="164" cy="282" r="3.5"/>
      <circle class="a" cx="196" cy="282" r="3.5"/>
    `,
  },

  /* ---------------- 连衣裙 dress ---------------- */
  {
    id: 'dress',
    name: 'A字连衣裙',
    slot: 'dress',
    layer: 'bottom',
    thumbView: '95 170 180 270',
    main: '#e2788c', sub: '#c85f74', accent: '#fdf0f3',
    palette: ['#e2788c', '#6b8fd4', '#8fc7a8', '#3f3f48', '#e8c07a'],
    render: () => `
      <!-- 上身（绘制在 bottom 层 = 身体之上、上衣之下；穿裙时会自动清空上衣/下装） -->
      <path class="m" d="M130,198 Q180,182 230,198 L216,300 L252,412 Q180,440 108,412 L144,300 Z"/>
      <path class="lm" d="M136,204 Q120,232 122,254" stroke-width="32" stroke-linecap="round"/>
      <path class="lm" d="M224,204 Q240,232 238,254" stroke-width="32" stroke-linecap="round"/>
      <ellipse class="s" cx="180" cy="194" rx="19" ry="9"/>
      <path class="s" d="M144,300 Q180,290 216,300 L214,310 Q180,300 146,310 Z" opacity=".85"/>
      <path class="ls" d="M180,306 L180,432" stroke-width="2" opacity=".35"/>
      <path class="ls" d="M150,306 L128,414" stroke-width="2" opacity=".35"/>
      <path class="ls" d="M210,306 L232,414" stroke-width="2" opacity=".35"/>
      <path class="s" d="M132,370 Q180,382 228,370" stroke-width="6" fill="none" opacity=".9"/>
    `,
  },
  {
    id: 'suspender',
    name: '背带裙',
    slot: 'dress',
    layer: 'bottom',
    thumbView: '95 170 180 270',
    main: '#4f6f9e', sub: '#3c5880', accent: '#f0d98a',
    palette: ['#4f6f9e', '#8a5f4f', '#5f7a5f', '#d9a0b0'],
    render: () => `
      <path class="m" d="M148,242 L212,242 L226,300 L250,404 Q180,430 110,404 L134,300 Z"/>
      <path class="lm" d="M152,244 Q150,212 160,196" stroke-width="9"/>
      <path class="lm" d="M208,244 Q210,212 200,196" stroke-width="9"/>
      <circle class="a" cx="152" cy="246" r="4.5"/>
      <circle class="a" cx="208" cy="246" r="4.5"/>
      <path class="s" d="M152,270 h42 v22 h-42 z" opacity=".85"/>
      <path class="ls" d="M180,300 L180,420" stroke-width="2" opacity=".35"/>
      <path class="ls" d="M140,320 L124,406" stroke-width="2" opacity=".3"/>
      <path class="ls" d="M220,320 L236,406" stroke-width="2" opacity=".3"/>
    `,
  },

  /* ---------------- 帽子 hat ---------------- */
  {
    id: 'cap',
    name: '棒球帽',
    slot: 'hat',
    layer: 'hat',
    thumbView: '100 25 170 130',
    main: '#d9564f', sub: '#b8403a', accent: '#ffffff',
    palette: ['#d9564f', '#3f4a66', '#2f3f33', '#e8d5a0', '#2f2f35'],
    render: () => `
      <path class="m" d="M131,98 Q131,36 180,36 Q229,36 229,98 Q180,88 131,98 Z"/>
      <path class="s" d="M131,96 Q180,86 229,96 Q232,104 226,106 L134,106 Q128,104 131,96 Z"/>
      <path class="m" d="M126,98 Q180,90 234,98 L246,110 Q180,104 118,110 Z"/>
      <circle class="a" cx="180" cy="42" r="5"/>
      <path class="a" d="M131,74 Q180,64 229,74" stroke-width="2.5" fill="none" opacity=".7"/>
    `,
  },
  {
    id: 'beret',
    name: '贝雷帽',
    slot: 'hat',
    layer: 'hat',
    thumbView: '100 25 170 130',
    main: '#a04f6e', sub: '#86405c', accent: '#2f2f35',
    palette: ['#a04f6e', '#3f4a66', '#c9a86b', '#5f7a5f'],
    render: () => `
      <ellipse class="m" cx="176" cy="76" rx="62" ry="34" transform="rotate(-8 176 76)"/>
      <ellipse class="s" cx="180" cy="104" rx="42" ry="9"/>
      <circle class="a" cx="184" cy="40" r="6"/>
      <path class="s" d="M126,84 Q180,72 226,80" stroke-width="3" fill="none" opacity=".5"/>
    `,
  },
  {
    id: 'beanie',
    name: '毛线帽',
    slot: 'hat',
    layer: 'hat',
    thumbView: '100 10 170 140',
    main: '#e8c07a', sub: '#d3a860', accent: '#f7f2e8',
    palette: ['#e8c07a', '#8fa8c8', '#c98a8a', '#6f8f7a'],
    render: () => `
      <path class="m" d="M129,102 Q129,26 180,26 Q231,26 231,102 Q180,92 129,102 Z"/>
      <path class="s" d="M127,92 Q180,82 233,92 L233,110 Q180,100 127,110 Z"/>
      <path class="ls" d="M138,98 L138,108" stroke-width="3"/>
      <path class="ls" d="M150,96 L150,106" stroke-width="3"/>
      <path class="ls" d="M162,94 L162,104" stroke-width="3"/>
      <path class="ls" d="M174,93 L174,103" stroke-width="3"/>
      <path class="ls" d="M186,93 L186,103" stroke-width="3"/>
      <path class="ls" d="M198,94 L198,104" stroke-width="3"/>
      <path class="ls" d="M210,96 L210,106" stroke-width="3"/>
      <path class="ls" d="M222,98 L222,108" stroke-width="3"/>
      <circle class="a" cx="180" cy="24" r="11"/>
    `,
  },

  /* ---------------- 鞋 shoes ---------------- */
  {
    id: 'sneakers',
    name: '运动鞋',
    slot: 'shoes',
    layer: 'shoes',
    thumbView: '125 415 115 60',
    main: '#f5f6f8', sub: '#3f4a66', accent: '#d95f6a',
    palette: ['#f5f6f8', '#3f4a66', '#d95f6a', '#2f2f35', '#8fc7a8'],
    render: () => `
      <path class="m" d="M141,428 h40 q10,0 10,10 v10 q0,8 -12,8 h-34 q-8,0 -8,-8 v-12 q0,-8 4,-8 z"/>
      <path class="m" d="M179,428 h40 q4,0 4,8 v12 q0,8 -8,8 h-34 q-12,0 -12,-8 v-10 q0,-10 10,-10 z"/>
      <path class="s" d="M138,446 h56 q6,0 6,5 q0,5 -6,5 h-56 q-6,0 -6,-5 q0,-5 6,-5 z"/>
      <path class="s" d="M166,446 h56 q6,0 6,5 q0,5 -6,5 h-56 q-6,0 -6,-5 q0,-5 6,-5 z"/>
      <path class="a" d="M150,434 h16" stroke-width="3" stroke-linecap="round"/>
      <path class="a" d="M194,434 h16" stroke-width="3" stroke-linecap="round"/>
    `,
  },
  {
    id: 'boots',
    name: '马丁靴',
    slot: 'shoes',
    layer: 'shoes',
    thumbView: '125 390 115 85',
    main: '#4a3a30', sub: '#332720', accent: '#c9a86b',
    palette: ['#4a3a30', '#2f2f35', '#7a5236', '#5f4a4a'],
    render: () => `
      <path class="m" d="M146,396 h30 q6,0 6,8 v46 q0,8 -8,8 h-22 q-8,0 -8,-8 v-46 q0,-8 2,-8 z"/>
      <path class="m" d="M184,396 h30 q2,0 2,8 v46 q0,8 -8,8 h-22 q-8,0 -8,-8 v-46 q0,-8 6,-8 z"/>
      <path class="s" d="M138,452 h56 q5,0 5,6 q0,6 -5,6 h-56 q-5,0 -5,-6 q0,-6 5,-6 z"/>
      <path class="s" d="M166,452 h56 q5,0 5,6 q0,6 -5,6 h-56 q-5,0 -5,-6 q0,-6 5,-6 z"/>
      <path class="a" d="M150,410 h22" stroke-width="3"/>
      <path class="a" d="M150,424 h22" stroke-width="3"/>
      <path class="a" d="M188,410 h22" stroke-width="3"/>
      <path class="a" d="M188,424 h22" stroke-width="3"/>
    `,
  },
  {
    id: 'flats',
    name: '帆布单鞋',
    slot: 'shoes',
    layer: 'shoes',
    thumbView: '125 420 115 55',
    main: '#e8dcc8', sub: '#c9b89c', accent: '#6b8f6b',
    palette: ['#e8dcc8', '#3f4a66', '#c9657a', '#2f2f35'],
    render: () => `
      <path class="m" d="M145,434 h34 q8,0 8,7 v6 q0,7 -10,7 h-30 q-8,0 -8,-7 v-6 q0,-7 6,-7 z"/>
      <path class="m" d="M181,434 h34 q6,0 6,7 v6 q0,7 -8,7 h-30 q-10,0 -10,-7 v-6 q0,-7 8,-7 z"/>
      <path class="s" d="M140,450 h54 q5,0 5,4 q0,4 -5,4 h-54 q-5,0 -5,-4 q0,-4 5,-4 z"/>
      <path class="s" d="M166,450 h54 q5,0 5,4 q0,4 -5,4 h-54 q-5,0 -5,-4 q0,-4 5,-4 z"/>
      <path class="a" d="M152,438 h14" stroke-width="2.5"/>
      <path class="a" d="M194,438 h14" stroke-width="2.5"/>
    `,
  },

  /* ---------------- 配饰 acc（layer 决定画到哪一层） ---------------- */
  {
    id: 'glasses',
    name: '细框眼镜',
    slot: 'acc',
    layer: 'glasses',
    thumbView: '130 95 100 55',
    main: '#3f4a66', sub: '#c9d6e8', accent: '#8ab4f8',
    palette: ['#3f4a66', '#8a5f3f', '#c9d6e8', '#2f2f35'],
    render: () => `
      <circle class="ls" cx="161" cy="120" r="15" stroke-width="3"/>
      <circle class="ls" cx="199" cy="120" r="15" stroke-width="3"/>
      <path class="ls" d="M176,120 h8" stroke-width="3"/>
      <path class="ls" d="M146,118 L134,114" stroke-width="3"/>
      <path class="ls" d="M214,118 L226,114" stroke-width="3"/>
      <circle class="s" cx="161" cy="120" r="12" opacity=".22"/>
      <circle class="s" cx="199" cy="120" r="12" opacity=".22"/>
    `,
  },
  {
    id: 'scarf',
    name: '针织围巾',
    slot: 'acc',
    layer: 'scarf',
    thumbView: '125 155 110 120',
    main: '#c9657a', sub: '#a84e62', accent: '#f7eef0',
    palette: ['#c9657a', '#e8c07a', '#6b8fd4', '#6f8f7a'],
    render: () => `
      <path class="m" d="M148,172 Q180,192 212,172 Q216,196 206,206 Q180,220 154,206 Q144,196 148,172 Z"/>
      <path class="m" d="M186,200 q14,4 12,22 l-4,46 q-2,10 -12,8 q-8,-2 -6,-12 l10,-60 z"/>
      <path class="ls" d="M152,186 Q180,202 208,186" stroke-width="2.5" opacity=".45"/>
      <path class="ls" d="M154,196 Q180,210 206,196" stroke-width="2.5" opacity=".45"/>
      <path class="la" d="M174,262 h14" stroke-width="3" opacity=".8"/>
      <path class="la" d="M174,270 h14" stroke-width="3" opacity=".8"/>
    `,
  },
  {
    id: 'backpack',
    name: '双肩背包',
    slot: 'acc',
    layer: 'backpack',
    thumbView: '110 180 145 145',
    main: '#6b8f6b', sub: '#54724f', accent: '#e8dcc8',
    palette: ['#6b8f6b', '#4a5f8a', '#8a5f4f', '#3f3f48'],
    render: () => `
      <path class="m" d="M126,208 Q180,192 234,208 L238,304 Q180,318 122,304 Z"/>
      <path class="s" d="M132,300 Q180,312 228,300 L228,312 Q180,326 132,312 Z"/>
      <path class="s" d="M160,230 h40 v34 h-40 z" opacity=".9"/>
      <path class="la" d="M160,244 h40" stroke-width="2.5" opacity=".7"/>
      <circle class="a" cx="180" cy="216" r="5"/>
      <path class="lm" d="M148,196 Q140,240 146,270" stroke-width="7" opacity=".9"/>
      <path class="lm" d="M212,196 Q220,240 214,270" stroke-width="7" opacity=".9"/>
    `,
  },
];

/* ---------------- 分类与文案（界面 tab 直接用） ---------------- */

export const SLOT_TABS = [
  { slot: 'top', name: '上衣' },
  { slot: 'bottom', name: '下装' },
  { slot: 'outer', name: '外套' },
  { slot: 'dress', name: '连衣裙' },
  { slot: 'shoes', name: '鞋' },
  { slot: 'hat', name: '帽子' },
  { slot: 'acc', name: '配饰' },
];

/** 单槽位互斥：穿连衣裙时要清掉上衣/下装，反之亦然 */
export const CONFLICTS = {
  dress: ['top', 'bottom'],
  top: ['dress'],
  bottom: ['dress'],
};

export { SKIN_CVS };
