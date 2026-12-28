import type { ReadErrorCode, ReadResult } from '../../shared/result.ts'
import { resolveLimsUrl } from '../config/lims-config.ts'
import type { SessionService } from '../auth/session.ts'
import { discardLimsBody, isRecord, readLimsJson } from './response.ts'

/** 检测分派的服务端业务值，和任务状态或历史接口的 type 字段是不同概念。 */
export const detectionBizType = '2'
/** 分派接口既提供分页，也支持按 taskDetailId 精确定位内部任务。 */
export const assignmentPath = '/api/taskReportAssign'
/** 显式列出需要按 JSON 原始文本读取的长 ID；分页数、状态码等普通数字不转换。 */
const idFields = new Set(['id', 'taskDetailId', 'taskId', 'checkItemId', 'parentCheckItemId', 'coverId', 'recordStorageId', 'reportStorageId'])
/** 只把暂时性错误归为可重试，权限不足或异常回包不能继续显示之前的数据。 */
const retryable = new Set<ReadErrorCode>(['NETWORK', 'TIMEOUT', 'SERVICE_UNAVAILABLE', 'LIST_CHANGED'])
const success = <T>(data: T): ReadResult<T> => ({ ok: true, data })
export const failure = <T>(code: ReadErrorCode): ReadResult<T> => ({ ok: false, error: { code, retryable: retryable.has(code) } })

/** Main 内部用异常中止嵌套读取，各服务在桌面桥边界把它变成结构化错误。 */
export class ReadError extends Error {
  readonly code: ReadErrorCode
  constructor(code: ReadErrorCode) { super(code); this.code = code }
}
export const badResponse = (): never => { throw new ReadError('BAD_RESPONSE') }

// 路径里的内部任务 ID 和 IPC 业务 ID 均使用受限文本；绝不能用数字或可改写 URL 的值替代。
export const validId = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value)
// 可选显示字段去掉首尾空白后统一用 null 表示缺值；状态码可从安全整数转换成文本。
export const text = (value: unknown): string | null => typeof value === 'string' && value.trim() ? value.trim() : null
export const codeText = (value: unknown): string | null => typeof value === 'number' && Number.isSafeInteger(value) ? String(value) : text(value)
// 必需字段和容器的形状不对就是异常回包，不能当成合法空列表，也不能拼出假 ID。
export const requiredText = (value: unknown): string => text(value) ?? badResponse()
export const requiredId = (value: unknown): string => validId(value) ? value : badResponse()
export const record = (value: unknown): Record<string, unknown> => isRecord(value) ? value : badResponse()
export const rows = (value: unknown): unknown[] => Array.isArray(value) ? value : badResponse()

/**
 * 创建带会话的只读 HTTP 读取器；baseUrl 来自本机配置，构造时不访问网络。
 * 每个 HTTP 请求默认有 60 秒时限，包含等待响应头和读取正文；测试可注入请求函数及更短的时限。
 */
export function createLimsReader(baseUrl: string, request: typeof fetch = fetch, timeoutMs = 60_000) {
  /** 统一发送带会话的只读请求；path 是适配器定义的相对路径，不接收页面 URL。 */
  return async function get(path: string, query: URLSearchParams | undefined, token: string | null, signal: AbortSignal): Promise<unknown> {
    if (signal.aborted) throw new ReadError('CANCELLED')
    if (!token) throw new ReadError('AUTH_REQUIRED')
    // 登录生命周期与请求时限都能取消下载正文；退出和网络超时使用不同错误码。
    const timeout = AbortSignal.timeout(timeoutMs)
    const combined = AbortSignal.any([signal, timeout])
    try {
      const response = await request(resolveLimsUrl(baseUrl, path, query), {
        method: 'GET', redirect: 'manual', signal: combined, headers: { Accept: 'application/json', Authorization: token }
      })
      if (response.status !== 200) {
        discardLimsBody(response)
        if (response.status === 401) throw new ReadError('AUTH_REQUIRED')
        if (response.status === 403) throw new ReadError('FORBIDDEN')
        if (response.status === 429 || response.status >= 500) throw new ReadError('SERVICE_UNAVAILABLE')
        return badResponse()
      }
      try {
        return await readLimsJson(response, idFields)
      } catch (error) {
        if (combined.aborted || error instanceof TypeError && error.cause) throw error
        return badResponse()
      }
    } catch (error) {
      if (signal.aborted) throw new ReadError('CANCELLED')
      if (error instanceof ReadError) throw error
      throw new ReadError(timeout.aborted ? 'TIMEOUT' : 'NETWORK')
    }
  }
}

/**
 * 用统一的会话边界执行只读操作，阻止未登录请求和旧会话的数据回流。
 * 读取前锁定登录实例，读取后再核对；退出、重新登录后，旧响应一律不得进入界面。
 * 任务与检测项两个服务共用这条边界，确保 401 失效只通知一次且不跨会话。
 */
export async function runWithSession<T>(session: SessionService, onExpired: () => void,
  read: (token: string | null, signal: AbortSignal) => Promise<T>): Promise<ReadResult<T>> {
  const scope = session.readScope()
  if (!scope) return failure('AUTH_REQUIRED')
  try {
    const data = await read(scope.token, scope.signal)
    return session.readScope() === scope ? success(data) : failure('CANCELLED')
  } catch (error) {
    if (session.readScope() !== scope) return failure('CANCELLED')
    const code = error instanceof ReadError ? error.code : 'SERVICE_UNAVAILABLE'
    // 必须先使 Main 会话失效，再通知 AuthGate；403 不影响登录状态。
    if (code === 'AUTH_REQUIRED' && session.expireIfCurrent(scope)) onExpired()
    return failure(code)
  }
}
