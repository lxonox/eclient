/** 把未知的 JSON 值缩小为对象；数组和 null 交由各端点单独处理。 */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * 按块读取回包并校验 UTF-8，实际读入上限为 1 MiB，不信任 Content-Length。
 * idFields 由调用方指定，用于恢复指定位的原始十进制数字文本；返回 unknown，业务结构另行校验。
 */
export async function readLimsJson(response: Response, idFields: ReadonlySet<string>): Promise<unknown> {
  const reader = response.body?.getReader()
  // 无正文仍交给端点检查；fatal 模式遇到坏编码时拒绝，不用替代字符掩盖数据损坏。
  if (!reader) return undefined
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let bytes = 0
  let body = ''
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      bytes += value.byteLength
      if (bytes > 1024 * 1024) throw new Error('Response too large')
      body += decoder.decode(value, { stream: true })
    }
    // 只处理端点声明的 ID；优先取 JSON 数字原文，不能把已舍入的 Number 转回字符串。
    return JSON.parse(body + decoder.decode(), (key: string, value: unknown, context?: { source?: string }) => {
      if (!idFields.has(key) || typeof value !== 'number') return value
      return context?.source && /^\d+$/.test(context.source) ? context.source :
        (!context && Number.isSafeInteger(value) && value >= 0 ? String(value) : null)
    }) as unknown
  } catch (error) {
    discardReader(reader)
    throw error
  } finally {
    reader.releaseLock()
  }
}

/** 读取或解析失败后尽力取消剩余数据；取消失败不能覆盖原始错误。 */
function discardReader(reader: ReadableStreamDefaultReader<Uint8Array>): void {
  void reader.cancel().catch(() => {})
}

/** 错误状态无需读取正文；取消失败不覆盖已知的 HTTP 状态。 */
export function discardLimsBody(response: Response): void {
  void response.body?.cancel().catch(() => {})
}
