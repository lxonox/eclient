/** 可跨进程的错误码；不携带服务端正文、异常栈或凭据。任务与检测项读取共用。 */
export type ReadErrorCode = 'INVALID_INPUT' | 'AUTH_REQUIRED' | 'FORBIDDEN' | 'NOT_FOUND' | 'AMBIGUOUS' |
  'NETWORK' | 'TIMEOUT' | 'SERVICE_UNAVAILABLE' | 'BAD_RESPONSE' | 'CANCELLED' | 'SCAN_LIMIT' | 'LIST_CHANGED'

/** 成功可为空列表；仅可重试的失败允许页面保留同条件的旧快照。 */
export type ReadResult<T> = { ok: true; data: T } | { ok: false; error: { code: ReadErrorCode; retryable: boolean } }
