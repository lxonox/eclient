import type { AuthErrorCode, Credentials, SessionUser } from '../../shared/auth.ts'

/** 仅在主进程使用的认证结果。真实认证成功带 token，演示成功的 token 为 null。 */
export type Verification = { ok: true; user: SessionUser; token: string | null } |
  { ok: false; code: AuthErrorCode }

/** 真实和演示认证使用同一签名；signal 允许会话服务取消正在进行的请求。 */
export type VerifyCredentials = (credentials: Credentials, signal: AbortSignal) => Promise<Verification>

// 限制实际读入的回包大小（1 MiB），不依赖可能缺失或不准确的 Content-Length。
const maxReplyBytes = 1024 * 1024
// 数字型 ID 只接受非负整数的十进制文本；服务端本来传字符串时不走数字转换。
const idPattern = /^\d+$/

/** 将未知值缩小到普通 JSON 对象的形状，以便逐层读取字段。null 和数组不算。 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** 保留数字型 id 的原始文本，避免长整型 ID 一旦转成 Number 就被舍入。 */
function parseJson(text: string): unknown {
  const revive = (key: string, value: unknown, context?: { source?: string }): unknown => {
    if (key !== 'id' || typeof value !== 'number') return value
    // 运行时能提供原始数字时优先使用；不能提供时只接受可安全表示的整数。
    return context?.source && idPattern.test(context.source) ? context.source :
      (!context && Number.isSafeInteger(value) && value >= 0 ? String(value) : null)
  }
  return JSON.parse(text, revive) as unknown
}

/** 按块读取 UTF-8 文本并统计大小，再交给 parseJson；不用会直接解析数字的 response.json()。 */
async function readResponse(response: Response): Promise<unknown> {
  const reader = response.body?.getReader()
  if (!reader) return undefined
  // fatal: true 遇到无效编码时报错；stream: true 允许一个汉字跨两个数据块。
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let bytes = 0
  let body = ''
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      bytes += value.byteLength
      if (bytes > maxReplyBytes) throw new Error('Response too large')
      body += decoder.decode(value, { stream: true })
    }
    // 结束流式解码后，再解析完整 JSON；回包不是 JSON 时由外层识别为异常。
    return parseJson(body + decoder.decode())
  } catch (error) {
    void reader.cancel().catch(() => {})
    throw error
  } finally {
    reader.releaseLock()
  }
}

/** 不需要失败回包中的正文，取消读取；取消本身的失败不覆盖已知的 HTTP 状态。 */
function discardBody(response: Response): void {
  void response.body?.cancel().catch(() => {})
}

/**
 * 创建真实认证函数。创建时不发请求，调用后才 POST /auth/clientLogin。
 * loginUrl 是完整登录 URL；request 默认为 fetch，测试可替换；timeoutMs 默认 10 秒。
 * HTTP 适配器只返回认证结果，不创建会话；是否保存由 SessionService 决定。
 */
export function createLimsVerifier(loginUrl: string, request: typeof fetch = fetch, timeoutMs = 10_000): VerifyCredentials {
  return async ({ username, password }, signal) => {
    // 退出/关窗的取消信号与超时信号合并，时限也覆盖读取响应正文的阶段。
    const timeout = AbortSignal.timeout(timeoutMs)
    const requestSignal = AbortSignal.any([signal, timeout])
    try {
      // 按旧端契约只发送用户名和密码；这里是代码里真正调用后端的地方。
      const response = await request(loginUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ username, password }),
        // 不跟随重定向，避免携带凭据的请求被转发到别的地址。
        redirect: 'manual',
        signal: requestSignal
      })
      // 第一层只看 HTTP 状态：401 是认证拒绝，403 是无权限，429 和 5xx 是服务暂不可用。
      if (!response.ok) {
        discardBody(response)
        if (response.status === 401) return { ok: false, code: 'REJECTED' }
        if (response.status === 403) return { ok: false, code: 'FORBIDDEN' }
        if (response.status >= 500 || response.status === 429) return { ok: false, code: 'SERVICE_UNAVAILABLE' }
        return { ok: false, code: 'BAD_RESPONSE' }
      }

      // HTTP 2xx 还要读正文。请求中止或带底层原因的读取错误交给外层归类；其他解析错误是回包异常。
      let body: unknown
      try {
        body = await readResponse(response)
      } catch (error) {
        if (requestSignal.aborted || error instanceof TypeError && error.cause) throw error
        return { ok: false, code: 'BAD_RESPONSE' }
      }
      // 第二层看业务结果：不是对象属于异常回包；对象缺 token 按旧接口约定视为登录未通过。
      if (!isRecord(body)) return { ok: false, code: 'BAD_RESPONSE' }
      if (!Object.hasOwn(body, 'token')) return { ok: false, code: 'REJECTED' }

      // 旧回包的用户在 user.user 下，科室在该用户的 dept 下；逐层检查后再取字段。
      const { token, user: envelope } = body
      const profile = isRecord(envelope) ? envelope.user : null
      const dept = isRecord(profile) ? profile.dept : null
      if (typeof token !== 'string' || !token.trim() || /[\r\n]/.test(token) ||
          !isRecord(profile) || typeof profile.id !== 'string' || !profile.id.trim() ||
          !isRecord(dept) || typeof dept.id !== 'string' || !dept.id.trim() ||
          typeof dept.name !== 'string' || !dept.name.trim()) {
        return { ok: false, code: 'BAD_RESPONSE' }
      }
      // 工号与签名名是不同概念；有 signatureName 就展示它，否则用本次输入的账号兜底。
      const displayName = typeof profile.signatureName === 'string' && profile.signatureName.trim()
        ? profile.signatureName : username
      return { ok: true, token, user: { userId: profile.id, deptId: dept.id, deptName: dept.name, displayName } }
    } catch {
      // 先识别主动取消，其次是超时；其余请求层异常归为不能连接，不暴露异常原文。
      if (signal.aborted) return { ok: false, code: 'CANCELLED' }
      return { ok: false, code: timeout.aborted ? 'TIMEOUT' : 'NETWORK' }
    }
  }
}

/** 离线演示只校验固定演示账号，不发 HTTP、不生成用于真实业务的令牌。 */
export const verifyMock: VerifyCredentials = async ({ username, password }) => {
  if (username !== 'demo' || password !== 'demo') return { ok: false, code: 'REJECTED' }
  return { ok: true, token: null, user: { userId: 'demo', deptId: 'demo-dept', displayName: '演示用户', deptName: '演示检测科' } }
}
