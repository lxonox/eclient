# Eclient · LIMS8000

新版桌面客户端，采用 **Electron + React + TypeScript + Ant Design**，使用 `electron-vite` 构建。已实现 **M00 工程底座、M01 登录与会话、M02 已确认契约的任务和项目只读工作台**。默认离线演示，不连接 LIMS，不要求 Office 或 SQLite；配置后可联调旧 LIMS 接口。

## 开发与运行

要求 Node.js **22.12 或更高**、npm；运行桌面窗口需要有可用的图形会话。在工程目录执行：

```bash
npm ci
npm run dev
```

| 命令 | 用途 |
| --- | --- |
| `npm run typecheck` | TypeScript 类型检查 |
| `npm test` | 测试登录、任务与项目 HTTP 契约、会话、常见失败与渲染入口白名单 |
| `npm run build` | 类型检查并构建到 `out/`（不是安装包） |
| `npm start` | 构建完成后启动本机预览 |

首次启动还需要 Electron 平台运行时。若提示 `Downloading Electron binary` 后失败，请确认网络能访问 Electron 下载源，且运行环境允许写入 Electron 下载缓存；可按组织要求配置镜像。依赖能够安装、页面能够编译，不代表桌面窗口已通过验证。

## 登录与联调

**本地配置统一使用 `config.json`（不再读取 `.env.local`）。** 开发及构建预览从项目根目录读取；安装版从 Electron `userData` 读取，不从 EXE 同级读取。Windows 通常是 `%APPDATA%\Eclient\config.json`，Linux 通常是 `~/.config/Eclient/config.json`，以 `app.getPath('userData')` 为准。此文件不提交 Git，制作安装包时也不要把项目根目录的本地配置纳入打包文件。

```json
{
  "baseUrl": "https://lims-test.example.test:8443/lims",
  "username": "your-account"
}
```

示例地址不是实际测试服务器。在线联调时将 `baseUrl` 换成维护方提供的真实基址，不带 `/auth/clientLogin`。`username` 可省略，只用于登录页预填；不要保存密码。配置只在启动时读取，修改后需完全退出并重新打开应用。

- **在线登录：** `config.json` 有有效的 `baseUrl` 时，主进程提交 `POST /auth/clientLogin`，不会把令牌返回给 React。服务不可达或认证失败会提示错误，不转为演示。安装版仅允许 HTTPS；受控开发环境如需 HTTP，必须在文件中设 `"allowInsecureHttp": true`。
- **离线演示：** 没有 `config.json`，或 `baseUrl` 未填写（省略、空字符串或仅空格），开发版和安装版都离线使用 `demo` / `demo`。可将配置写成 `{}` 切回演示，不需要删除文件。不会读取地址环境变量或构建内置地址。
- **登录窗口：** 启动时只显示 Eclient、账号、密码和登录按钮，不显示已加载的配置。登录成功后原窗口放大为工作台；退出或会话失效则恢复小窗。配置错误时登录按钮禁用，只显示简短提示。
- 密码不写入磁盘或日志；令牌仅保存在 Main 内存，会话在退出登录或关闭窗口时清除。本版退出只清理本地，不承诺撤销服务器令牌。

**登录接口调用链：** [React 登录表单](./src/renderer/features/auth/LoginPage.tsx) → [Preload 白名单](./src/preload/index.ts) → [Main 的 IPC 路由](./src/main/ipc/register-ipc.ts) → [会话服务](./src/main/auth/session.ts) → [LIMS HTTP 适配器](./src/main/auth/lims-auth.ts)。[公共 LIMS 配置](./src/main/config/lims-config.ts) 负责加载、校验和选择登录模式；主进程启动时只读一次。业务模块复用同一个 `baseUrl`，通过 `resolveLimsUrl(baseUrl, '/auth/clientLogin')` 一类调用构造固定接口地址，保留反向代理前缀；查询参数单独传 `URLSearchParams`。HTTP 请求体是 `{username,password}`，适配器解析 `token` 和 `user.user`，再将用户与科室信息交给界面。`auth:sign-in` 是应用内部 IPC 通道，不是后端 API 地址。

## 目录结构

- `src/main/index.ts`：主进程入口，装配窗口与业务服务。
- `src/main/ipc/`：白名单 IPC 通道与来源检查（`register-ipc.ts`）。
- `src/main/auth/`：旧登录接口适配、演示校验和主进程内存会话（`lims-auth.ts`、`session.ts`）。
- `src/main/config/`：环境配置和服务基址校验（`lims-config.ts`）。
- `src/main/task/`：任务桥（`task-service.ts` 校验与会话边界、`lims-task.ts` 分页 HTTP 适配及离线数据）。
- `src/main/check-item/`：检测项桥（`check-item-service.ts` 校验与会话边界、`lims-check-item.ts` 项目/历史/封面 HTTP 适配及离线数据）。
- `src/main/lims/`：两桥共用的只读底座（`client.ts` 会话边界、HTTP 读取、校验与错误；`response.ts` 回包解析）。
- `src/main/security/`：渲染入口 URL 可信校验（`renderer-origin.ts`）。
- `src/preload/`：按后端接口域暴露 `task` 与 `checkItem` 两条白名单桥及认证、桌面状态，不暴露通用 IPC 或 Node API。
- `src/renderer/`：渲染层，按业务模块就近组织组件与样式（`main.tsx` 挂载 ConfigProvider 与全局样式，`bridge.d.ts` 声明 `window.eclient`）。
  - `global.css`：全局基线（reset、字体、按钮交互、`.error`、`.sr-only`）。
  - `features/auth/`：登录门控与登录页（`AuthGate.tsx`、`LoginPage.tsx` + `LoginPage.css`）。
  - `features/home/`：登录后首页外壳（`HomePage.tsx` + `HomePage.css`：侧栏视图导航与用户信息、顶栏标题/同步/退出）。
  - `features/task/`：任务列表（`Task.tsx` + `Task.css`：可伸缩列、固定操作列、自带分页）。
  - `features/checkitem/`：检测项分组（`CheckItem.tsx` + `CheckItem.css`：大项折叠、小项缩进、点击高亮；`project-tree.ts`：平铺检测项还原分组行的纯数据转换）。来源接口 `/api/toolLocalStorageHis` 与 `/api/taskItems/queryCoverBindCheckItem` 保留在 Main 与 Preload 中，页面暂不展示。
  - `features/share/`：任务与检测项两页共用的读状态、可伸缩列与表体自适应高度（`table.tsx` + `table.css`）。
- `src/shared/`：跨进程共享的类型及 IPC 通道常量（`auth.ts`、`desktop.ts`、`task.ts`、`check-item.ts`、`result.ts` 公共结果/错误码）；`test/`：会话、HTTP 及渲染入口测试。

React 页面启用上下文隔离与沙箱，关闭 Node 集成。开发服务器只绑定本机回环地址。后续真实接口联调应使用授权测试环境，密码、令牌与实际地址不得写入源码或日志。

## 与文档和旧项目的关系

工程与开发文档统一在小写 `www/eclient`，设计资料和归档保存在 `doc/`。见[文档总入口](./doc/00-阅读入口.md)、[模块计划](./doc/03-功能清单与开发计划.md)和[旧接口说明](./doc/01-接口文档.md)。同级 `www/client-main` 只用于对照旧端业务和查看源码引用，不是新版的构建或运行依赖。

当前已用本地测试服务验证登录契约，并在 Linux 桌面窗口验证离线登录和退出；曾有真实登录成功记录，切换到 `config.json` 后的现场复验及目标 Windows 验收仍待进行。

**M02 已接入任务工作台。** 登录后默认加载「进行中」，也可切换「待接取 / 已完成 / 全部任务」。点任务行后，中间区域整体切换为该任务的检测项视图，同样逐行显示：先一行检测大项，下面紧跟它的小项；按 `parent_id` 还原成树，更深的分组按层级缩进；点「返回任务列表」回到原页码和选中位置。任务一行一条，列为任务、状态、计划开始、交付日期和操作；操作列有封面、报告、记录、附件四个文字入口（暂未接入业务，点击只提示暂未开放）。顶部栏横贯整页最上方（左系统标识、右用户名与部门），其下同一容器内放左侧菜单、右侧展示区与底部栏（同步暂未开放、退出）；小项独立显示状态、责任人和记录时间。登录窗和工作台都隐藏应用菜单，保留窗口边缘和四角缩放。离线演示有 21 条待接取任务，足以体验分页，不访问服务器。「进行中」暂按旧端状态集合有界读取检测分页，不落盘；超过读取上限会提示。现场及 Windows 验收、原件下载和写入不在本次范围。实现契约见[开发详细设计](./doc/06A-开发详细设计.md#21-m02-任务与项目实现契约)。
