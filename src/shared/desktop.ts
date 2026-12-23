import type { AuthAPI, AuthMode } from './auth'

/** 桌面基础功能的 IPC 通道；登录相关通道另在 auth.ts。 */
export const desktopChannels = {
  getStatus: 'desktop:get-status' // 读取程序版本、运行平台和认证配置状态。
} as const

/** 由 Main 提供的桌面状态，仅供界面显示和诊断。 */
export interface DesktopStatus {
  /** Electron 应用版本，不是 LIMS 后端版本。 */
  version: string
  /** Electron 所在平台，例如 linux 或 win32。 */
  platform: string
  /** 当前选择的认证模式，不是网络探活结果。 */
  environment: AuthMode
}

/** Preload 挂到 window.eclient 上的完整对象。只列允许界面调用的方法。 */
export interface DesktopAPI {
  /** 异步读取桌面状态，不发后端请求。 */
  getStatus(): Promise<DesktopStatus>
  /** 认证功能组，包含读会话、登录和退出三个方法。 */
  auth: AuthAPI
}
