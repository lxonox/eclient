/** 判断消息或导航是否来自配置的 React 入口。source 是实际地址，expected 是 Main 选定的入口。 */
export function isTrustedRendererUrl(source: string, expected: string): boolean {
  try {
    const actual = new URL(source)
    const entry = new URL(expected)

    // 生产入口是本地文件。允许页内锚点变化，但完整文件位置和查询参数仍须一致。
    if (entry.protocol === 'file:') {
      actual.hash = ''
      entry.hash = ''
      return actual.href === entry.href
    }

    // 开发入口仅允许 HTTP 回环地址，且协议、主机、端口和路径必须与预期一致。
    // 此分支不比较 query 和 hash；它们不是另一张页面的来源或路径。
    const isLoopbackDev = entry.protocol === 'http:' && entry.hostname === '127.0.0.1'
    return isLoopbackDev && actual.origin === entry.origin && actual.pathname === entry.pathname
  } catch {
    // 地址解析失败时视为不可信，而不是跳过校验。
    return false
  }
}
