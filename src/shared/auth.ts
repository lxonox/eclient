// IPC 是桌面应用内部的进程间通信。这里定义 Preload 发送、Main 接收的通道名，不是后端 URL。
export const authChannels = {
  getSession: 'auth:get-session', // 读取 Main 中已有的本地会话，不重新登录。
  signIn: 'auth:sign-in', // 提交用户名和密码，由 Main 选择演示校验或真实认证。
  signOut: 'auth:sign-out', // 清除应用本地会话，不请求后端注销。
  expired: 'auth:expired' // Main 清理当前会话后，只通知界面返回登录。
} as const

// mock：未配地址，离线演示；integration：地址配置有效，登录时才发请求；unavailable：配置有误，阻止登录。
// integration 不表示服务器已连通，也不表示用户已经登录。
export type AuthMode = 'mock' | 'integration' | 'unavailable'
export type ConfigSource = 'local'
export type ConfigIssue = 'unreadable' | 'invalid-json' | 'invalid-fields' | 'invalid-base' | 'https-required' | 'http-disabled'
export type ConfigStatus = { source: ConfigSource } | { issue: ConfigIssue }

/** 登录请求的输入。React 从表单取值，经 Preload 传给 Main；不是登录成功后的会话数据。 */
export interface Credentials {
  /** 用户输入的账号；校验时去掉首尾空白，不能用界面展示姓名替代。 */
  username: string
  /** 用户本次提交的密码；保留原样，包括空格，不写入本地会话。 */
  password: string
}

/** 登录成功后允许跨 IPC 返回的用户及科室信息。不包含密码或令牌。 */
export interface SessionUser {
  /** LIMS 用户 ID（旧回包的 user.user.id）；用字符串保留长整型精度。 */
  userId: string
  /** 界面显示名；在线模式优先取回包的 signatureName，缺少时用登录账号。 */
  displayName: string
  /** 用户所在科室的 ID（dept.id）；同样用字符串，不能用科室名代替。 */
  deptId: string
  /** 用户所在科室的显示名称（dept.name），用于登录后页面展示。 */
  deptName: string
}

/** 界面启动时读取的本地会话快照；不会向 LIMS 验证令牌。 */
export interface SessionState {
  /** 决定显示演示提示、联调提示，还是配置错误提示。 */
  mode: AuthMode
  /** 可选的登录表单默认用户名；不包含任何凭据秘密。 */
  suggestedUsername?: string
  /** 仅公开来源或错误类别，不返回地址和配置内容。 */
  configStatus?: ConfigStatus
  /** null 表示当前没有本地会话，并不代表后端不可用。 */
  user: SessionUser | null
}

// 应用内部错误码，React 用它们选择提示，不依赖后端原始文案。
// INVALID_INPUT/NOT_CONFIGURED/BUSY 在发请求前拦截；REJECTED/FORBIDDEN 表示登录被拒或无权限。
// NETWORK/TIMEOUT/CANCELLED 区分连接失败、超时和主动取消；BAD_RESPONSE/SERVICE_UNAVAILABLE 区分回包异常和服务暂不可用。
export type AuthErrorCode = 'INVALID_INPUT' | 'REJECTED' | 'FORBIDDEN' | 'NOT_CONFIGURED' |
  'NETWORK' | 'TIMEOUT' | 'BAD_RESPONSE' | 'SERVICE_UNAVAILABLE' | 'BUSY' | 'CANCELLED'

/** 登录提交的结果。先判断 ok，再读取成功时的 user 或失败时的 code。 */
export type SignInResult = { ok: true; user: SessionUser } | { ok: false; code: AuthErrorCode }

/** Preload 暴露给 React 的认证接口，相当于 window.eclient.auth 的方法清单。 */
export interface AuthAPI {
  /** 读取 Main 中当前会话及模式，不发送登录 HTTP 请求。 */
  getSession(): Promise<SessionState>
  /** 请求 Main 认证；正常业务失败以 ok:false 返回，而桥接失败可能拒绝 Promise。 */
  signIn(credentials: Credentials): Promise<SignInResult>
  /** 请求 Main 完成本地退出；成功后没有需要返回的数据。 */
  signOut(): Promise<void>
  /** 订阅在线会话失效；返回取消订阅函数，不暴露 Electron 事件对象。 */
  onExpired(listener: () => void): () => void
}
