import { contextBridge, ipcRenderer } from 'electron'
import { desktopChannels, type DesktopAPI } from '../shared/desktop'
import { authChannels } from '../shared/auth'
import { taskChannels } from '../shared/task'
import { checkItemChannels } from '../shared/check-item'

/**
 * Preload 是 React 与 Main 之间的桥。每个公开方法都绑定一个固定的 IPC 通道，
 * invoke 返回 Main 处理结果的 Promise。这里不暴露 ipcRenderer，不发 HTTP，也不读取令牌。
 * 两个只读业务桥按后端接口域分开：task 走任务分派，checkItem 走检测项与来源。
 */
const api: DesktopAPI = {
  // 桌面自检：没有业务入参，也不会访问 LIMS。
  getStatus: () => ipcRenderer.invoke(desktopChannels.getStatus),
  auth: {
    // 只问 Main 当前是否已有本地会话，不需要再次提交凭据。
    getSession: () => ipcRenderer.invoke(authChannels.getSession),
    // React 的 credentials 随消息交给 Main；主进程负责校验后再认证。
    signIn: (credentials) => ipcRenderer.invoke(authChannels.signIn, credentials),
    // 等 Main 完成清理，页面才应把本地显示切回登录表单。
    signOut: () => ipcRenderer.invoke(authChannels.signOut),
    onExpired: (listener) => {
      // 不向页面转交 Electron 的事件对象，卸载时按同一包装函数解除订阅。
      const wrapped = () => listener()
      ipcRenderer.on(authChannels.expired, wrapped)
      return () => { ipcRenderer.removeListener(authChannels.expired, wrapped) }
    }
  },
  // 任务列表：页面只传视图、页码和受控页大小，业务类型与会话由 Main 处理。
  task: {
    list: (query) => ipcRenderer.invoke(taskChannels.list, query)
  },
  // 检测项与来源：页面只传公开 ID，归属核对、会话和 HTTP 都由 Main 处理。
  checkItem: {
    listProjects: (query) => ipcRenderer.invoke(checkItemChannels.projects, query),
    readSources: (query) => ipcRenderer.invoke(checkItemChannels.sources, query)
  }
}

// 通过隔离桥公开此白名单对象，React 侧以 window.eclient 访问。
contextBridge.exposeInMainWorld('eclient', api)
