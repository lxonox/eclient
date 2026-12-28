import { app, ipcMain, type BrowserWindow, type IpcMainInvokeEvent } from 'electron'
import { desktopChannels, type DesktopStatus } from '../../shared/desktop'
import { authChannels } from '../../shared/auth'
import { taskChannels } from '../../shared/task'
import { checkItemChannels } from '../../shared/check-item'
import type { TaskService } from '../task/task-service'
import type { CheckItemService } from '../check-item/check-item-service'
import type { SessionService } from '../auth/session'
import { isTrustedRendererUrl } from '../security/renderer-origin'

/**
 * 注册 Electron 内部消息的接收端，与 Preload 的 invoke 一一对应，不是 HTTP 路由。
 * getWindow 在收到消息时才读取窗口，因为启动注册时窗口尚未创建，关闭后也可能重开。
 */
export function registerIpc(getWindow: () => BrowserWindow | null, rendererUrl: string, session: SessionService,
  tasks: TaskService, checkItems: CheckItemService, syncSessionWindow: () => void): void {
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
  // 登录：认证成功后才切换窗口；失败或取消时保持登录尺寸、返回原来的结构化错误。
  route(authChannels.signIn, 1, async (credentials) => {
    const result = await session.signIn(credentials)
    if (result.ok) syncSessionWindow()
    return result
  })
  // 退出：先清本地会话并取消业务读取，再恢复登录窗口，不调用后端注销接口。
  route(authChannels.signOut, 0, () => {
    session.signOut()
    syncSessionWindow()
  })
  // 任务桥：检查消息来源与参数个数；任务服务继续校验条件、业务范围与登录实例。
  route(taskChannels.list, 1, query => tasks.list(query))
  // 检测项桥：同样由来源检查进入，检测项服务核对 ID 与归属后只读数据。
  route(checkItemChannels.projects, 1, query => checkItems.projects(query))
  route(checkItemChannels.sources, 1, query => checkItems.sources(query))
}
