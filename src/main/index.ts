import { app, BrowserWindow, Menu } from 'electron'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { authChannels } from '../shared/auth'
import { createLimsVerifier, verifyMock } from './auth/lims-auth'
import { createLimsTaskSource, mockTaskSource } from './task/lims-task'
import { TaskService } from './task/task-service'
import { createLimsCheckItemSource, mockCheckItemSource } from './check-item/lims-check-item'
import { CheckItemService } from './check-item/check-item-service'
import { SessionService } from './auth/session'
import { loadLimsConfig, resolveLimsUrl } from './config/lims-config'
import { registerIpc } from './ipc/register-ipc'
import { isTrustedRendererUrl } from './security/renderer-origin'

// 页面入口：开发时可加载本机 Vite URL，打包后只用本地 React 产物。IPC 校验复用实际加载的地址。
const rendererFile = join(__dirname, '../renderer/index.html')
const devUrl = app.isPackaged ? undefined : process.env.ELECTRON_RENDERER_URL
const rendererUrl = devUrl ?? pathToFileURL(rendererFile).href

// 保存当前窗口引用，供 IPC 来源校验和窗口关闭时的会话清理使用。
let mainWindow: BrowserWindow | null = null

// 登录按内容区尺寸排版。两个页面都保留原生窗口边框，可拖动边缘和四角调整大小。
const loginSize = { width: 420, height: 390, minWidth: 340, minHeight: 340 }
const workbenchSize = { width: 1120, height: 760, minWidth: 720, minHeight: 520 }

/**
 * 只根据 Main 的实际会话切换同一个窗口，不让页面传入目标尺寸或假装登录成功。
 * 两种状态都不显示应用菜单，也都可拖动边缘。登录保持小窗口初始尺寸，工作台额外允许最大化和全屏。
 */
function syncSessionWindow(): void {
  const window = mainWindow
  if (!window || window.isDestroyed()) return
  const signedIn = session.getState().user !== null

  // macOS 等平台的全屏退出是异步的，等 leave-full-screen 再恢复登录尺寸。
  if (!signedIn && window.isFullScreen()) {
    window.setFullScreen(false)
    return
  }
  if (!signedIn && window.isMaximized()) window.unmaximize()

  window.setTitle(signedIn ? 'Eclient · LIMS8000' : 'Eclient')
  if (signedIn) {
    window.setMinimumSize(workbenchSize.minWidth, workbenchSize.minHeight)
    window.setSize(workbenchSize.width, workbenchSize.height)
  } else {
    // 先降低工作台的最小尺寸，否则系统可能阻止缩回登录小窗。
    window.setMinimumSize(loginSize.minWidth, loginSize.minHeight)
    window.setContentSize(loginSize.width, loginSize.height)
  }
  window.setMaximizable(signedIn)
  window.setFullScreenable(signedIn)
  window.center()
}

// 开发和构建预览从项目根目录读 config.json；安装版从当前用户的应用数据目录读，不读安装目录。
const configDir = app.isPackaged ? app.getPath('userData') : app.getAppPath()
const limsConfig = loadLimsConfig(configDir, { packaged: app.isPackaged })

// 启动时只选择认证方式，不连接服务器。只有演示模式会实际调用 verifyMock；配置错误由会话服务拦截。
const session = limsConfig.mode === 'integration'
  ? new SessionService('integration', createLimsVerifier(resolveLimsUrl(limsConfig.baseUrl, '/auth/clientLogin')),
    limsConfig.suggestedUsername, { source: limsConfig.source })
  : new SessionService(limsConfig.mode, verifyMock, undefined,
    limsConfig.mode === 'unavailable' ? { issue: limsConfig.issue } : undefined)

// 任务与检测项查询和认证共用同一个 SessionService，两个服务只在有效会话中读取数据。
// 安装或开发配置决定在线/演示数据源；Mock 不读服务器地址，配置异常也不能绕过登录。
const onExpired = () => {
  // Main 已完成会话清理；先还原窗口，再通知仍打开的可信页面卸载工作台。
  syncSessionWindow()
  const contents = mainWindow?.webContents
  if (contents && !contents.isDestroyed() && isTrustedRendererUrl(contents.getURL(), rendererUrl)) {
    contents.send(authChannels.expired)
  }
}
const online = limsConfig.mode === 'integration'
const tasks = new TaskService(session, online ? createLimsTaskSource(limsConfig.baseUrl) : mockTaskSource, onExpired)
const checkItems = new CheckItemService(session, online ? createLimsCheckItemSource(limsConfig.baseUrl) : mockCheckItemSource, onExpired)

/** 创建桌面窗口、绑定权限和生命周期，再加载 React 页面。 */
function createWindow(): void {
  const window = new BrowserWindow({
    title: 'Eclient',
    width: loginSize.width,
    height: loginSize.height,
    useContentSize: true,
    resizable: true, // 不去掉原生边框，缩放与关闭由系统处理，不用网页手写拖动逻辑。
    show: false, // 等页面就绪再显示，启动时不会先闪出任务窗口或空白页面。
    backgroundColor: '#f4f7f9',
    // 加载打包的 Preload；React 与它隔离。React 沙箱开启，并且没有 Node.js 集成。
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false
    }
  })

  mainWindow = window
  // Windows/Linux 额外移除这个窗口的菜单，Alt 也不会调出 File / Edit / View / Window 栏。
  if (process.platform !== 'darwin') window.removeMenu()
  // 原生标题随会话切换，不被同一份 HTML 的静态 title 覆盖。
  window.on('page-title-updated', event => event.preventDefault())
  syncSessionWindow()
  window.once('ready-to-show', () => window.show())
  window.on('leave-full-screen', () => {
    if (mainWindow === window && !session.getState().user) syncSessionWindow()
  })
  // 不允许页面开新窗口；现有窗口只允许导航到已校验的入口。
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('will-navigate', (event, url) => {
    if (!isTrustedRendererUrl(url, rendererUrl)) event.preventDefault()
  })
  // 当前桌面功能不依赖网页权限，统一拒绝网页权限检查与申请。
  window.webContents.session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
  window.webContents.session.setPermissionCheckHandler(() => false)
  // 开发服务器的重定向也单独检查，不能因已允许初始 URL 就放行跳转目标。
  window.webContents.on('will-redirect', (event, url) => {
    if (!isTrustedRendererUrl(url, rendererUrl)) event.preventDefault()
  })

  // 当前窗口关闭或渲染进程退出时清除会话；旧窗口的事件不能清除新窗口的会话。
  const resetSession = () => {
    if (mainWindow === window) session.signOut()
  }
  window.webContents.on('render-process-gone', () => {
    resetSession()
    if (mainWindow === window) syncSessionWindow()
  })
  window.on('closed', () => {
    resetSession()
    if (mainWindow === window) mainWindow = null
  })

  // 以统一的失败路径结束启动，避免留下已开窗却无法显示界面的进程。
  const loading = devUrl ? window.loadURL(devUrl) : window.loadFile(rendererFile)
  void loading.catch(() => {
    console.error('Eclient renderer failed to load.')
    app.exit(1)
  })
}

// Electron 就绪后先检查入口和注册 IPC，再打开窗口，保证 React 启动时已有人接收消息。
void app.whenReady().then(() => {
  if (!isTrustedRendererUrl(rendererUrl, rendererUrl)) {
    throw new Error('Invalid renderer entry.')
  }

  // 创建窗口前移除应用菜单，同时覆盖 macOS 的全局菜单与 Windows/Linux 的默认菜单。
  Menu.setApplicationMenu(null)
  registerIpc(() => mainWindow, rendererUrl, session, tasks, checkItems, syncSessionWindow)

  createWindow()
  // 系统重新激活应用时可重开窗口；IPC 处理器已注册，无需再注册一遍。
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
}).catch(() => {
  console.error('Eclient initialization failed.')
  app.exit(1)
})

// Windows/Linux 关闭最后一扇窗口就退出；macOS 保留应用，以便重新激活。
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
