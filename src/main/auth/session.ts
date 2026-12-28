import type { AuthMode, ConfigStatus, Credentials, SessionState, SessionUser, SignInResult } from '../../shared/auth.ts'
import type { VerifyCredentials } from './lims-auth.ts'

/** 校验来自另一个进程的实际数据。TypeScript 的 Credentials 类型不能代替运行时验证。 */
function readCredentials(input: unknown): Credentials | null {
  // 先排除 null、数组等非凭据对象，再逐个检查字段类型。
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return null
  const { username, password } = input as Partial<Credentials>
  if (typeof username !== 'string' || typeof password !== 'string') return null

  // 用户名去掉首尾空格；密码保留原样，并检查两项是否为空或超过长度上限。
  const normalized = username.trim()
  if (!normalized || normalized.length > 128 || !password.length || password.length > 512) return null
  return { username: normalized, password }
}

/**
 * Main 内存中的会话管理器：校验输入 → 调用认证函数 → 成功后保存用户与令牌。
 * 真实 HTTP 或离线演示由启动入口选定；这里不关心后端地址，也不会把内部会话直接返回给页面。
 */
export class SessionService {
  /** 已建立的会话；null 表示未登录。令牌只留在这份主进程状态中，密码不保存。 */
  #session: { user: SessionUser; scope: Readonly<{ token: string | null; signal: AbortSignal }>; abort: AbortController } | null = null
  /** 当前在途登录；对象本身标识本次尝试，signal 可通知认证函数取消。 */
  #pending: AbortController | null = null

  /** 应用启动时确定的认证模式，单次登录不会改变它。 */
  readonly #mode: AuthMode
  /** 注入的认证函数：负责判断凭据是否有效，不直接修改这里的会话。 */
  readonly #verify: VerifyCredentials

  /** 绑定启动模式和对应的认证函数；构造本服务不会发送请求。 */
  constructor(mode: AuthMode, verify: VerifyCredentials, suggestedUsername?: string, configStatus?: ConfigStatus) {
    this.#configStatus = configStatus
    this.#mode = mode
    this.#verify = verify
    this.#suggestedUsername = mode === 'integration' ? suggestedUsername : undefined
  }

  readonly #suggestedUsername?: string
  readonly #configStatus?: ConfigStatus

  /** 给界面读取当前会话的快照。复制用户信息，不返回令牌或内部状态对象。 */
  getState(): SessionState {
    return {
      mode: this.#mode,
      user: this.#session ? { ...this.#session.user } : null,
      ...(this.#suggestedUsername ? { suggestedUsername: this.#suggestedUsername } : {}),
      ...(this.#configStatus ? { configStatus: { ...this.#configStatus } } : {})
    }
  }

  /** 完成一次登录尝试；失败不写入会话，成功仅返回界面需要的用户信息。 */
  async signIn(input: unknown): Promise<SignInResult> {
    // 配置错误、已有登录在途或已有会话时都不再发请求。
    if (this.#mode === 'unavailable') return { ok: false, code: 'NOT_CONFIGURED' }
    if (this.#pending || this.#session) return { ok: false, code: 'BUSY' }
    const credentials = readCredentials(input)
    if (!credentials) return { ok: false, code: 'INVALID_INPUT' }

    // 先标记请求在途，再异步认证，防止用户快速点击产生重叠请求。
    const attempt = new AbortController()
    this.#pending = attempt
    try {
      const result = await this.#verify(credentials, attempt.signal)
      // 若退出或关窗已使本次尝试失效，即使后端迟到返回成功也不能恢复会话。
      if (this.#pending !== attempt) return { ok: false, code: 'CANCELLED' }
      if (!result.ok) return result

      // Main 持有完整认证状态；发送给页面的结果只包含公开用户字段。
      const abort = new AbortController()
      this.#session = { user: { ...result.user }, scope: { token: result.token, signal: abort.signal }, abort }
      return { ok: true, user: { ...result.user } }
    } catch {
      // 对认证函数意外抛出的异常兜底，不把异常原文跨 IPC 返回。
      return { ok: false, code: attempt.signal.aborted ? 'CANCELLED' : 'SERVICE_UNAVAILABLE' }
    } finally {
      // 旧请求收尾时，新请求可能已开始；只清理属于本次尝试的占用标记。
      if (this.#pending === attempt) this.#pending = null
    }
  }

  /**
   * 返回当前登录实例的私有读取上下文，只有 Main 的业务服务可用。
   * 无会话返回 null；演示会话仍有上下文，但 token 为 null。对象身份区分每次登录，同一账号也不会复用。
   */
  readScope(): Readonly<{ token: string | null; signal: AbortSignal }> | null {
    return this.#session?.scope ?? null
  }

  /** 只有仍属于当前会话的业务 401 才能使其失效，旧请求不能退出新登录。 */
  expireIfCurrent(scope: NonNullable<ReturnType<SessionService['readScope']>>): boolean {
    if (this.readScope() !== scope) return false
    this.signOut()
    return true
  }

  /** 本地退出，不调用 LIMS 注销接口。先让旧请求失效，再发出取消信号。 */
  signOut(): void {
    const active = this.#session
    this.#session = null
    const pending = this.#pending
    this.#pending = null
    active?.abort.abort()
    pending?.abort()
  }
}
