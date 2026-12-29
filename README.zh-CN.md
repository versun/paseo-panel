# paseo-panel

[English](README.md) | **中文**

适用于 [Paseo](https://paseo.sh) 的仿 macOS / iOS 风格桌面小组件面板插件，支持让任意编程 Agent 使用统一的 HeroUI v3 组件体系创建、更新与监控实时小组件。

<p align="center">
  <img src="assets/panel-dashboard-zh-CN.png" alt="Paseo 组件面板 Bento 网格界面，包含天气、行情监控、专注计时器与主机状态 HeroUI v3 小组件" width="49%" />
  <img src="assets/widget-settings-zh-CN.png" alt="小组件独立设置弹窗，支持城市搜索、快捷切换与外观刷新配置" width="49%" />
</p>

## 安装

需要 Paseo `>= 0.22.4`（已启用守护进程插件）、Node.js `>= 22.18.0`，且守护进程主机具备 `npm`：

```bash
paseo plugin add git:versun/paseo-panel
```

## 核心特性

| 模块 | 能力说明 |
| --- | --- |
| **Bento 网格面板** | 支持 `small`、`medium`、`large`、`wide` 四种卡片尺寸、多看板分组、拖拽排序与缩放，以及跟随 Paseo 自动切换亮暗主题。 |
| **HeroUI v3 本地运行时** | Daemon 端本地转译 TSX 并按需编译 Tailwind v4 + `@heroui/styles`，在桌面端、网页端、iOS 与 Android 的 Paseo 隔离 `HtmlFrame` 中离线渲染，不依赖外部 CDN。 |
| **Daemon 数据源** | 零 Token 后台轮询 `static`、`http`、`multi_http` 与 `command` 数据源，支持 `{{state.*}}` 插值、独立刷新周期及命令数据源全局开关。 |
| **独立组件设置页** | 支持自定义 `export function Settings()` 与声明式 `settingsSchema` 配置字段，并内置 daemon 端城市地理编码搜索。 |
| **后台阈值告警** | 支持标量与数组通配符告警规则（`gt`、`gte`、`lt`、`lte`、`eq`、`neq`、`abs_gt`、`abs_gte`、`contains`），边缘触发推送 Paseo 原生通知，点击通知跳转高亮目标组件。 |
| **Agent 工具与技能** | 注入 `panel_*` 工具、精简系统指引与可选主动监控建议，内置同源维护的 Agent Skill（`skills/paseo-panel/SKILL.md`）并通过 `panel_get_ui_guide` 按需查阅本地 HeroUI v3.2.x 文档。 |
| **内置示例组件** | 支持一键添加天气（Open-Meteo）、加密货币行情（CoinGecko + 24h 异动告警）、专注计时器与主机状态（本地系统指标 + 内存告警）。 |
| **本地持久化** | 原子写入保存至 `$PASEO_HOME/plugin-data/paseo-panel/widgets.json`。 |

完整配置、数据流向、权限与限制说明请参阅 [OVERVIEW.zh-CN.md](OVERVIEW.zh-CN.md)。

## 本地开发

```bash
npm install
npm run build:runtime
npm run check   # 类型检查 + 插件架构/清单校验 + vitest 单元测试
```

目录结构：
- `index.server.ts` / `server/` — 守护进程服务、TSX/Tailwind 编译器、数据源拉取器、告警引擎、通知与 `panel_*` Agent 工具
- `index.client.tsx` / `client/` — 跨平台 React Native 宿主界面、Web 专用适配（`client/web.ts`）与双语国际化（`en` / `zh-CN`）
- `runtime/` — 隔离的 HeroUI v3 浏览器面板运行时与 `@paseo-panel/ui` 组件 SDK
- `shared/` — Zod Schema、RPC/设置契约、布局算法、桥接协议与示例组件模板
- `skills/paseo-panel/SKILL.md` — 与 `panel_get_ui_guide` 同源的 Agent Skill
- `assets/` — 插件图标（`icon.png`）及中英文界面示例图

## 许可证

[MIT](LICENSE)
