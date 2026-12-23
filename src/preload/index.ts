import { contextBridge, ipcRenderer } from 'electron'
import { desktopChannels, type DesktopAPI } from '../shared/desktop'
import { authChannels } from '../shared/auth'

/**
 * Preload 是 React 与 Main 之间的桥。每个公开方法都绑定一个固定的 IPC 通道，
 * invoke 返回 Main 处理结果的 Promise。这里不暴露 ipcRenderer，不发 HTTP，也不读取令牌。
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
    signOut: () => ipcRenderer.invoke(authChannels.signOut)
  }
}

// 通过隔离桥公开此白名单对象，React 侧以 window.eclient 访问。
contextBridge.exposeInMainWorld('eclient', api)
