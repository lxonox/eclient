import { app, BrowserWindow } from 'electron'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createLimsVerifier, verifyMock } from './auth/lims-auth'
import { SessionService } from './auth/session'
import { loadLimsConfig, resolveLimsUrl } from './config/lims-config'
import { registerIpc } from './ipc/register-ipc'
import { isTrustedRendererUrl } from './renderer-origin'

// 页面入口：开发时可加载本机 Vite URL，打包后只用本地 React 产物。IPC 校验复用实际加载的地址。
const rendererFile = join(__dirname, '../renderer/index.html')
const devUrl = app.isPackaged ? undefined : process.env.ELECTRON_RENDERER_URL
const rendererUrl = devUrl ?? pathToFileURL(rendererFile).href

// 保存当前窗口引用，供 IPC 来源校验和窗口关闭时的会话清理使用。
let mainWindow: BrowserWindow | null = null

// 开发和构建预览从项目根目录读 config.json；安装版从当前用户的应用数据目录读，不读安装目录。
const configDir = app.isPackaged ? app.getPath('userData') : app.getAppPath()
const limsConfig = loadLimsConfig(configDir, { packaged: app.isPackaged })

// 启动时只选择认证方式，不连接服务器。只有演示模式会实际调用 verifyMock；配置错误由会话服务拦截。
const session = limsConfig.mode === 'integration'
  ? new SessionService('integration', createLimsVerifier(resolveLimsUrl(limsConfig.baseUrl, '/auth/clientLogin')),
    limsConfig.suggestedUsername, { source: limsConfig.source })
  : new SessionService(limsConfig.mode, verifyMock, undefined,
    limsConfig.mode === 'unavailable' ? { issue: limsConfig.issue } : undefined)

/** 创建桌面窗口、绑定权限和生命周期，再加载 React 页面。 */
function createWindow(): void {
  const window = new BrowserWindow({
    title: 'Eclient · LIMS8000',
    width: 1120,
    height: 760,
    minWidth: 720,
    minHeight: 520,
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
  window.webContents.on('render-process-gone', resetSession)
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

  registerIpc(() => mainWindow, rendererUrl, session)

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
