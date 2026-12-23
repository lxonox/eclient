# Eclient · LIMS8000

新版桌面客户端，采用 **Electron + React + TypeScript**，使用 `electron-vite` 构建。已实现 **M00 工程底座**与 **M01 登录、当前科室展示和退出**。默认离线演示，不连接 LIMS，不要求 Office 或 SQLite；配置后可使用原 LIMS 登录接口。

## 开发与运行

要求 Node.js **22.12 或更高**、npm；运行桌面窗口需要有可用的图形会话。在工程目录执行：

```bash
npm ci
npm run dev
```

| 命令 | 用途 |
| --- | --- |
| `npm run typecheck` | TypeScript 类型检查 |
| `npm test` | 测试登录 HTTP 契约、会话、常见失败与渲染入口白名单 |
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
- **配置错误：** 文件不可读、JSON 不合法、字段类型不正确或非空地址无效时，显示配置错误并禁用登录。
- 密码不写入磁盘或日志；令牌仅保存在 Main 内存，会话在退出登录或关闭窗口时清除。本版退出只清理本地，不承诺撤销服务器令牌。

**登录接口调用链：** [React 登录表单](./src/renderer/features/auth/LoginPage.tsx) → [Preload 白名单](./src/preload/index.ts) → [Main 的 IPC 路由](./src/main/ipc/register-ipc.ts) → [会话服务](./src/main/auth/session.ts) → [LIMS HTTP 适配器](./src/main/auth/lims-auth.ts)。[公共 LIMS 配置](./src/main/config/lims-config.ts) 负责加载、校验和选择登录模式；主进程启动时只读一次。业务模块复用同一个 `baseUrl`，通过 `resolveLimsUrl(baseUrl, '/auth/clientLogin')` 一类调用构造固定接口地址，保留反向代理前缀；查询参数单独传 `URLSearchParams`。HTTP 请求体是 `{username,password}`，适配器解析 `token` 和 `user.user`，再将用户与科室信息交给界面。`auth:sign-in` 是应用内部 IPC 通道，不是后端 API 地址。

## 目录结构

- `src/main/auth/`：旧登录接口适配、演示校验和主进程内存会话。
- `src/main/config/`：环境配置和服务基址校验；`src/main/ipc/`：白名单通道与来源检查。
- `src/preload/`：只暴露桌面状态及 `window.eclient.auth` 的三个登录相关方法，不暴露通用 IPC 或 Node API。
- `src/renderer/features/auth/`：登录表单、会话切换和登录后的科室展示。
- `src/shared/`：类型及通道常量；`tests/`：会话、HTTP 及渲染入口测试。

React 页面启用上下文隔离与沙箱，关闭 Node 集成。开发服务器只绑定本机回环地址。后续真实接口联调应使用授权测试环境，密码、令牌与实际地址不得写入源码或日志。

## 与文档和旧项目的关系

工程与开发文档统一在小写 `www/eclient`，设计资料和归档保存在 `docs/`。见[文档总入口](./docs/00-阅读入口.md)、[模块计划](./docs/03-功能清单与开发计划.md)和[旧接口说明](./docs/01-接口文档.md)。同级 `www/client-main` 只用于对照旧端业务和查看源码引用，不是新版的构建或运行依赖。

当前已用本地测试服务验证登录契约，并在 Linux 桌面窗口验证离线登录和退出；曾有真实登录成功记录，切换到 `config.json` 后的现场复验及目标 Windows 验收仍待进行。

**下一项：M02-A 登录后直达任务工作台，首个版本默认加载待接取列表。** 当前科室来自登录会话，任务查询不依赖人员或部门目录。新版按旧主客户端的业务入口设计，不提供独立人员或部门页面；任务工作台目前尚未接入。实现契约见[开发详细设计](./docs/06A-开发详细设计.md#21-m02-任务与项目实现契约)。
