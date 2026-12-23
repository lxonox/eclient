import { app, ipcMain, type BrowserWindow, type IpcMainInvokeEvent } from 'electron'
import { desktopChannels, type DesktopStatus } from '../../shared/desktop'
import { authChannels } from '../../shared/auth'
import type { SessionService } from '../auth/session'
import { isTrustedRendererUrl } from '../renderer-origin'

/**
 * 注册 Electron 内部消息的接收端，与 Preload 的 invoke 一一对应，不是 HTTP 路由。
 * getWindow 在收到消息时才读取窗口，因为启动注册时窗口尚未创建，关闭后也可能重开。
 */
export function registerIpc(getWindow: () => BrowserWindow | null, rendererUrl: string, session: SessionService): void {
  // route 统一处理通道的入口检查；handler 只在检查通过后执行。
  function route(channel: string, argumentCount: number, handler: (...args: unknown[]) => unknown): void {
    ipcMain.handle(channel, (event: IpcMainInvokeEvent, ...args: unknown[]): unknown => {
      // 检查当前窗口、主框架、参数个数及页面地址。凭据字段类型由 SessionService 再检查。
      const frame = event.senderFrame
      if (event.sender !== getWindow()?.webContents || !frame || frame.parent !== null ||
          args.length !== argumentCount || !isTrustedRendererUrl(frame.url, rendererUrl)) {
        throw new Error('Desktop request rejected.')
      }
      return handler(...args)
    })
  }

  // 桌面状态读取：返回应用、平台和认证模式，不查询服务器。
  route(desktopChannels.getStatus, 0, (): DesktopStatus => ({
    version: app.getVersion(), platform: process.platform, environment: session.getState().mode
  }))
  // 会话读取：把 Main 的可公开快照交给 AuthGate。
  route(authChannels.getSession, 0, () => session.getState())
  // 登录：接收一个凭据对象；真正的认证由会话服务发起。
  route(authChannels.signIn, 1, (credentials) => session.signIn(credentials))
  // 退出：只清本地会话，不能理解成后端令牌撤销。
  route(authChannels.signOut, 0, () => session.signOut())
}
