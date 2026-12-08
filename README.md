<div align="center">

# 👗 换装小屋 · DressUp Studio

**一个跑在泰智 Agent 里的 AI 换装插件 —— 上传一张人像，拖一件衣服上去，30 秒出成品图**

[![License](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Platform](https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-lightgrey.svg)](#-环境要求)
[![官网](https://img.shields.io/badge/官网-taleagentai.com-7c3aed.svg)](https://www.taleagentai.com/)

[官网](https://www.taleagentai.com/) · [快速开始](#-快速开始) · [技术架构](#-技术架构) · [二次开发](#-二次开发)

</div>

---

## 📸 界面预览

> 下面三张图，是**同一个插件在三种使用场景下的样子**。
> 它们不只是截图 —— 是「泰智 Agent 的插件系统能做到什么程度」的答案。

### 场景一 · 对话内嵌（三栏协同）

![对话内嵌：左 AI 助手 + 中画布 + 右衣橱](docs/images/ai-assistant.jpg)

**插件不是「打开一个新页面」，而是长在对话旁边。**

左栏跟 AI 说「换件米色卫衣」，中间立刻出图，右栏点一下就换。三栏各司其职：
AI 负责「造」、画布负责「看」、衣橱负责「选」。

> 注意左下角「**换装小屋 插件模式已激活**」—— 它跑在泰智 Agent 的对话流里，
> 不是独立应用。这是插件的默认形态：**和 AI 共享同一个上下文**。

### 场景二 · 真人试穿（效果画廊）

![真人试穿：27 套历史成品，同一套再点秒出](docs/images/panel-photo.jpg)

**上传一张人像，衣橱里所有衣服都能往上套。**

每次换装约 20~30 秒，成品自动进画廊。**同一套衣服再点会命中缓存秒出** ——
换色、换搭配时不用重复等。

> 支持任意人物：成人、童装、男装、女装。衣橱按部位分类（上衣 / 下装 / 连衣裙 /
> 外套 / 帽子 / 配饰），点卡片即换。

<!--
  ★ 童装场景截图待补（2026-12-08）
  图片文件 docs/images/panel-kids.jpg 尚未到位，先注释掉避免 Gitee 上破图。
  图片存好之后，把本段首尾的注释标记去掉即可。

### 场景三 · 童装场景（全年龄段）

![童装场景：男童模特 + 衣橱 10 件上衣 + 效果画廊 27 张](docs/images/panel-kids.jpg)

**不只是成人装。** 同一套逻辑，换个模特就是童装试衣间。

> 上传一张儿童照片 → 衣橱里的童装都能试 → 出图。
> 对做童装电商、亲子装设计的团队，这是「不用约模特、不用搭影棚」的试衣方案。
-->

### 关于泰极 AI

![泰极 AI 官网](docs/images/website.jpg)

换装小屋是 [泰极 AI](https://www.taleagentai.com/) 生态的一部分。

> 官网可下载泰智 Agent（Windows / macOS），装好后从左侧菜单进入「换装小屋」。
> 我们把这个插件开源，是想说清楚一件事：**泰智 Agent 的插件系统长什么样、
> 能做到什么程度、怎么写。**

---

## 🤔 这是什么

**换装小屋**是一个开源的 AI 换装插件，运行在 [泰智 Agent](https://www.taleagentai.com/) 里。

它解决一件很具体的事：**你想看看某件衣服穿在某人身上是什么效果，但不想真的去买、去拍、去 P 图。**

传统做法要开 PS 抠图、调色、对光照，一件衣服半小时。换装小屋把这件事压到 **30 秒、一次拖拽**。

### 两种模式，覆盖两类需求

| | 虚拟模式 | 真人模式 |
|---|---|---|
| **人物** | 内置 23 件 SVG 卡通人物 | 你上传的真实人像 |
| **衣服** | 内置衣橱 + AI 生成 | 你上传的服装实拍图（自动抠成白底单品） |
| **用途** | 快速试色、搭配灵感、内容创作 | 电商主图、试穿效果、客户预览 |
| **出图** | 即时（本地渲染） | 约 20–30 秒（AI 合成） |
| **依赖** | 无 | 需配置图片模型 |

两种模式共用同一个面板，左上角切换。

---

## ✨ 核心能力

### 🎨 虚拟模式：拖一下就穿上

- **23 件内置人物**：不同年龄、性别、体型
- **拖拽换装**：从右侧衣橱把衣服拖到人身上，松手即穿
- **实时改色**：每件衣服可独立调色，不用重新生成
- **随机搭配**：一键生成一套完整造型
- **搭配画廊**：保存喜欢的组合，随时回看

### 📷 真人模式：AI 试穿

- **上传人像** → 自动识别并抠出人物
- **上传服装** → 自动抠成白底单品，归入对应分类（上衣 / 下装 / 连衣裙 / 外套 / 鞋 / 帽 / 配饰）
- **点一下穿上** → AI 合成，保留人物身份、姿态、光照
- **成品画廊** → 所有试穿结果自动存档

### 🤖 AI 助手：一句话造衣服

面板右侧常驻 AI 对话栏。你可以直接说：

> 「生成一件红色麻花针织开衫」

AI 会调用 `generate_image` 生成单品图，自动抠白底、自动归入「上衣」分类、自动插入衣橱 —— **全程不用离开面板**。

也有快捷按钮：

| 按钮 | 作用 |
|---|---|
| 👕 生成上衣 | 描述款式 → 自动插入「上衣」分类 |
| 👖 生成下装 | 描述款式 → 自动插入「下装」分类 |
| 👗 生成连衣裙 | 描述款式 → 自动插入「连衣裙」分类 |

---

## 🚀 快速开始

### 环境要求

| 项 | 要求 |
|---|---|
| **宿主** | [泰智 Agent](https://www.taleagentai.com/) v1.2.0+ |
| **Node.js** | 18+（宿主已内置，通常无需单独安装） |
| **图片模型** | 真人模式需要。在「设置 → 模型管理」配置一个 `kind=image` 的图片模型 |

> ⚠️ **这不是一个独立应用。** 换装小屋是泰智 Agent 的插件，必须装在宿主里才能运行 —— 它依赖宿主提供的能力网关（出图、抠图、图像理解）和 UI 容器。

### 安装（三步）

**1. 下载泰智 Agent**

前往 [taleagentai.com](https://www.taleagentai.com/) 下载对应平台安装包，注册并登录。

**2. 安装插件**

把本仓库整个目录复制到：

```
Windows:  %USERPROFILE%\.lingxi-ai\plugins\dress-up-plugin
macOS:    ~/.lingxi-ai/plugins/dress-up-plugin
Linux:    ~/.lingxi-ai/plugins/dress-up-plugin
```

**3. 启用**

打开泰智 Agent → 左侧菜单「插件管理」→ 找到「换装小屋」→ 点「启用」。

完成。左侧菜单会出现「换装小屋」入口。

### 或者：让 AI 帮你装

在泰智 Agent 对话框里直接说：

```
把这个插件装上：<本仓库的绝对路径>
```

AI 会自动完成复制、注册、启用的全套流程。

---

## 🏗️ 技术架构

```
dress-up-plugin/
├── plugin.json                 # 插件清单（能力声明 / MCP / UI / 生命周期）
├── mcp/
│   └── server.mjs              # MCP Server：6 个工具，HTTP 桥接到面板
├── skills/
│   ├── dressup-usage/          # 技能：教 AI 怎么用这个插件
│   └── generate-garment/       # 技能：一句话生成服装单品
├── ui/
│   ├── index.html              # 双模式共用外壳（data-mode 控制显隐）
│   ├── app.js                  # 入口 + 模式编排 + 虚拟模式
│   ├── photo.js                # 真人模式（上传 / 换装 / 画廊）
│   ├── catalog.js              # 虚拟模式的人物与衣物 SVG
│   ├── style.css               # 样式
│   ├── icon.svg                # 菜单图标
│   └── server.mjs              # 静态服务 + 资产 / 换装 API
├── scripts/
│   ├── start.bat / start.sh    # 启动面板
│   └── stop.bat  / stop.sh     # 停止面板
└── data/                       # 用户资产（运行时生成，不进版本库）
    ├── assets.json             # 索引：人物 / 衣物 / 成品
    ├── persons/                # 真人底图 + 原始上传照
    ├── garments/               # 服装单品（白底）
    ├── tryon/                  # 换装成品
    └── looks/                  # 虚拟模式存档
```

### 三条设计原则

**① 插件不碰模型，只调宿主**

出图、抠图、图像理解全部走宿主的**能力网关**（`LINGXI_CAPABILITY_URL` + `LINGXI_CAPABILITY_TOKEN` 环境变量注入）。

这样做的三个理由：

- API Key 只存在宿主内存里，插件拿不到，泄露风险为零
- 用户换图片模型时插件自动跟随，不用改两处配置
- 插件的模型调用进宿主统一日志 / 额度 / 错误兜底

**② 端口由宿主分配**

```js
const PORT = Number(process.env.LINGXI_PLUGIN_PORT || process.env.PANEL_PORT || 43995);
```

优先读宿主动态分配的 `LINGXI_PLUGIN_PORT`，`43995` 只是兜底。不写死端口，避免多插件抢端口。

**③ 换装结果按内容寻址**

缓存键 = `personId + 排序后的 garmentIds`。同一组合第二次点击直接返回，省一次 30 秒。

---

## 🔧 AI 可调用的工具

插件通过 MCP 向宿主暴露 6 个工具：

| 工具 | 用途 |
|---|---|
| `dressup_panel` | 确认面板在跑，返回地址 |
| `dressup_photo_assets` | 列我上传的真人 / 衣物 / 成品数 |
| `dressup_tryon` | 给指定人物穿指定衣物，返回成品图路径 |
| `dressup_wardrobe` | 列内置人物衣物 + 真人衣物 |
| `dressup_looks` | 列虚拟模式的搭配存档 |
| `dressup_delete_look` | 删一套虚拟搭配 |

这意味着你可以在对话框里说：

> 「把昨天上传的那件蓝色衬衫，穿在我上传的第一张人像上，出三张不同角度的」

AI 会自动串起 `dressup_photo_assets` → `dressup_tryon` 完成。

---

## 🛠️ 二次开发

### 本地调试

```bash
# 直接起面板（不经过宿主）
cd dress-up-plugin
node ui/server.mjs
# → http://127.0.0.1:43995
```

> ⚠️ 这样起只能看界面，**AI 出图会报错** —— 因为拿不到宿主注入的 `LINGXI_CAPABILITY_URL`。完整调试请走宿主。

### 改端口

三处必须同步（否则面板起不来或 AI 连不上）：

1. `plugin.json` 的 `ui.entry`
2. `ui/server.mjs` 的 `PORT` 兜底值
3. `scripts/start.bat` / `start.sh`

### 加新的人物 / 衣服

- **虚拟模式**：改 `ui/catalog.js` 里的 SVG 数据
- **真人模式**：往 `data/garments/` 放白底图，然后在 `data/assets.json` 里登记

### 样式约定

`style.css` 的类名必须与 `app.js` / `photo.js` 动态生成的 DOM 一致。改样式时建议先在浏览器 DevTools 里找到实际类名，别凭印象改。

---

## ❓ 常见问题

<details>
<summary><b>面板白屏怎么办？</b></summary>

端口被占。跑一下 `scripts/stop.bat`（macOS/Linux 用 `stop.sh`），再重新打开插件。

</details>

<details>
<summary><b>界面没样式 / 布局错乱？</b></summary>

`style.css` 的类名与 `app.js` / `photo.js` 生成的 DOM 不一致。通常是升级时只更新了其中一个文件。

</details>

<details>
<summary><b>AI 出图报「宿主出图失败」？</b></summary>

按错误提示排查：

- `插件未获授权使用图片能力` → 插件管理里重新授权
- `换装小屋未安装或已禁用` → 检查插件是否启用
- `网关 token 失效` → 重启泰智 Agent

</details>

<details>
<summary><b>真人模式出图很慢？</b></summary>

正常。一次 AI 合成约 20–30 秒，取决于所用图片模型。同一套搭配第二次点击会命中缓存，秒出。

</details>

<details>
<summary><b>能脱离泰智 Agent 单独用吗？</b></summary>

不能。换装小屋依赖宿主的能力网关和 UI 容器，是**插件**不是独立应用。

如果你只想要一个纯本地的换装工具，可以自己改 `ui/server.mjs` 接别的出图服务 —— 但那就不是这个项目了。

</details>

---

## 🌐 关于泰极 AI

<div align="center">

### [泰极 AI 智能平台](https://www.taleagentai.com/)

**短剧 · 短视频 · 智能体 —— 让 AI 成为内容超级工厂**

</div>

换装小屋是泰极 AI 生态里的一个小工具。我们真正在做的是：

| 产品 | 做什么 |
|---|---|
| **泰影** | 短剧创作平台 —— 从剧本到成片的全流程 AI 辅助 |
| **泰闪** | 短视频生成 —— 一句话出片 |
| **泰智 Agent** | 智能体平台 —— 能操作你电脑的 AI 助手 |

**为什么我们要把插件开源？**

因为一个好的插件生态，不该只有官方在做。我们把自己的插件开源出来，是想说清楚一件事：

> **泰智 Agent 的插件系统长什么样、能做到什么程度、怎么写。**

如果你也想做一个 —— 欢迎。这个仓库就是最好的起点。

<div align="center">

**[⬇️ 下载泰智 Agent](https://www.taleagentai.com/)** · **[📖 插件开发文档](https://www.taleagentai.com/)** · **[💬 加入社区](https://www.taleagentai.com/)**

</div>

---

## 📄 License

[MIT](LICENSE) © 泰极 AI

你可以自由使用、修改、分发本插件，包括商业用途。唯一要求是保留版权声明。

---

<div align="center">
<sub>用 ❤️ 和大量咖啡因制作 · <a href="https://www.taleagentai.com/">taleagentai.com</a></sub>
</div>
