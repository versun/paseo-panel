# 组件面板

组件面板为 Paseo 提供仿 macOS / iOS 风格的桌面小组件仪表盘，支持让任意编程 Agent 使用统一的 HeroUI v3 组件体系创建、更新、刷新与管理实时桌面小组件。

小组件支持四种 Bento 网格尺寸（`small`、`medium`、`large`、`wide`）、拖拽排序与拖拽缩放、多看板分页、独立组件设置页、持久化交互状态、后台阈值告警通知，以及随 Paseo 自动切换的亮色/暗色主题。

## 工作原理

每个小组件都是使用 `@heroui/react`、`@paseo-panel/ui`、`lucide-react` 与 Tailwind CSS v4 编写的 React TSX 模块。当 Agent 创建或更新小组件时，Paseo daemon 会在本地通过 TypeScript 转译 TSX、按需编译所需的 Tailwind v4 与 `@heroui/styles` 样式、持久化组件记录，并在桌面端、网页端、iOS 与 Android 的 Paseo 隔离 `HtmlFrame` 中渲染整个面板。

安装插件时，清单声明的构建步骤会根据锁定的 `package-lock.json` 安装生产依赖（`npm ci --omit=dev --ignore-scripts`），并使用 esbuild 将本地浏览器运行时（`runtime/`）打包为 `server/assets/runtime-bundle.json`。组件界面运行时不依赖任何外部 CDN。

所有小组件定义、编译产物、数据缓存快照、告警状态与交互状态均以原子写入方式保存在 daemon 主机的 `$PASEO_HOME/plugin-data/paseo-panel/widgets.json` 中。

## 配置前提

- **运行环境：** 需要 Paseo `>= 0.22.4`（已启用 daemon 插件）、Node.js `>= 22.18.0`，且 daemon 主机 PATH 中具备 `npm` 以执行首次构建。支持 Paseo 桌面端、网页端、iOS 与 Android 客户端。
- **无需核心 API 密钥：** 面板运行时与内置示例组件无需任何 API 密钥；自定义 HTTP 组件可按需配置请求头或接口地址。
- **示例组件（可选）：** 可在空白面板或示例组件选择器中一键添加天气、加密货币行情（Market Pulse）、专注计时器与主机状态（Host Vitals）四个示例组件。

## 能力、设置与数据说明

- **入口与快捷方式：** 提供独立的组件面板全屏页、侧边栏入口、工作区与资源管理器标签页、命令中心快捷项、顶栏设置弹窗以及 `/panel` 斜杠命令。
- **Agent 集成：** 向交互式 Agent 会话注入 `panel_*` 工具（`panel_list_widgets`、`panel_get_widget`、`panel_create_widget`、`panel_update_widget`、`panel_update_widget_data`、`panel_refresh_widget`、`panel_delete_widget`、`panel_get_ui_guide`）、精简系统指引以及可选的主动监控组件建议。插件内置单一事实来源的 Agent Skill（`skills/paseo-panel/SKILL.md`），并与本地 HeroUI v3 组件文档共同服务于 `panel_get_ui_guide`。
- **数据源与后台告警：** 支持 `static`、`http`、`multi_http` 与 `command` 四种 daemon 端数据源，支持可配置轮询间隔、`{{state.*}}` 模板插值，以及边缘触发的后台阈值告警规则；告警通过 Paseo 原生通知推送，点击通知可跳转并高亮目标组件。
- **插件设置：** 在 **设置 > 插件 > 组件面板**（或面板顶栏设置按钮）中，可独立控制 Paseo 通知开关（含测试通知）、Agent 工具、系统指引提示词、主动监控建议、本地命令数据源开关以及默认自动刷新周期。
- **数据流向说明：**
  - **AI 服务商：** 开启 Agent 工具或指引提示词后，注入的面板说明以及 `panel_*` 工具的输入与返回结果（包含组件 TSX 代码、状态与缓存数据快照）会像其他 Paseo Agent 工具一样发送给当前会话所使用的 AI 服务商。
  - **网络请求：** Daemon 端 `http` 与 `multi_http` 组件会向组件配置的 HTTP/HTTPS 地址发起请求。可选的天气示例组件与城市搜索会请求 Open-Meteo（`api.open-meteo.com` 与 `geocoding-api.open-meteo.com`，离线时自动回退至内置城市列表），可选的 Market Pulse 示例组件会请求 CoinGecko（`api.coingecko.com`）。
  - **本地命令执行：** `command` 数据源（如可选的 Host Vitals 示例组件）会在 daemon 主机上通过 `/bin/sh -c`（macOS/Linux）或 `cmd.exe /c`（Windows），以 daemon 用户的操作系统权限执行命令，带可配置超时（默认 10 秒，上限 30 秒）与 2 MB 输出上限。在设置中关闭**允许本地命令数据源**即可全局禁用所有命令类组件。
- **权限与限制：**
  - 面板 RPC、实时订阅与宿主级设置使用 Paseo 默认的所有者权限（`daemon.manage`）。
  - 后台定时轮询与阈值告警仅在 Paseo daemon 在线运行期间执行。
  - 小组件 TSX 仅允许导入 `react`、`@heroui/react`、`@paseo-panel/ui` 与 `lucide-react`；组件在 Paseo 隔离的 `HtmlFrame` 中渲染，实时数据统一由 daemon 数据源获取而非在前端直接发起 `fetch()`。
