import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ConfigIssue, ConfigSource } from '../../shared/auth.ts'

/** 主进程启动配置：登录和后续业务共用同一个基址。 */
export type LimsConfig = { mode: 'mock' } | { mode: 'unavailable'; issue: ConfigIssue } |
  { mode: 'integration'; baseUrl: string; source: ConfigSource; suggestedUsername?: string }

export const LIMS_CONFIG_FILENAME = 'config.json'

interface ConfigOptions {
  /** 安装版始终要求 HTTPS，不受开发环境的 HTTP 开关影响。 */
  packaged?: boolean
}

/** config.json 只包含连接设置和可选的用户名提示，不存密码或令牌。 */
interface LocalConfig {
  /** LIMS 的服务基址，可包含反向代理前缀，但不包含具体接口路径。 */
  baseUrl?: string
  /** 仅用于登录页预填，不会触发自动登录。 */
  username?: string
  /** 只允许受控开发环境连接明文 HTTP。 */
  allowInsecureHttp?: boolean
}

/** JSON 解析结果不可信；逐项检查允许的字段及类型，拒绝密码等额外字段。 */
function isLocalConfig(value: unknown): value is LocalConfig {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  return Object.entries(value).every(([key, entry]) => {
    if (key === 'baseUrl') return typeof entry === 'string'
    if (key === 'username') return typeof entry === 'string' && entry.trim().length <= 128 && !/[\r\n]/.test(entry)
    return key === 'allowInsecureHttp' && typeof entry === 'boolean'
  })
}

/**
 * 主进程启动时从 configDir 读取 config.json，决定本次运行使用哪种登录方式。
 * 无地址进入离线演示；有效地址选择在线登录；坏配置单独报错，不从其他来源找地址。
 * 此函数只读文件和校验配置，不验证服务器是否可达；修改配置后需重启应用。
 */
export function loadLimsConfig(configDir: string, options: ConfigOptions = {}): LimsConfig {
  let text: string
  try {
    text = readFileSync(join(configDir, LIMS_CONFIG_FILENAME), 'utf8')
  } catch (error) {
    // 文件不存在视为用户未配置；权限错误或同名路径是目录等情况不能当成离线演示。
    return (error as NodeJS.ErrnoException).code === 'ENOENT'
      ? { mode: 'mock' } : { mode: 'unavailable', issue: 'unreadable' }
  }

  let parsed: unknown
  try {
    // 有些编辑器会在 UTF-8 文件开头写入 BOM；解析前只去掉开头的这个标记。
    parsed = JSON.parse(text.replace(/^\uFEFF/, ''))
  } catch {
    return { mode: 'unavailable', issue: 'invalid-json' }
  }
  if (!isLocalConfig(parsed)) return { mode: 'unavailable', issue: 'invalid-fields' }

  // 地址未填写或只有空格也视为未配置；非空但格式错误则提示修改，不静默降级。
  const base = parsed.baseUrl?.trim()
  if (!base) return { mode: 'mock' }
  try {
    // 基址必须是完整的 HTTP(S) 地址，不允许带用户名、密码、查询参数或片段。
    if (!/^https?:\/\/[^/]/i.test(base) || /[\s\\?#]/.test(base)) return { mode: 'unavailable', issue: 'invalid-base' }
    const url = new URL(base)
    if (url.username || url.password) return { mode: 'unavailable', issue: 'invalid-base' }
    if (url.protocol === 'http:') {
      if (options.packaged) return { mode: 'unavailable', issue: 'https-required' }
      if (parsed.allowInsecureHttp !== true) return { mode: 'unavailable', issue: 'http-disabled' }
    }
    // 规范化末尾斜杠，但保留反向代理前缀；后续由 resolveLimsUrl 追加具体接口路径。
    const suggestedUsername = parsed.username?.trim()
    return {
      mode: 'integration', source: 'local',
      baseUrl: `${url.origin}${url.pathname.replace(/\/+$/, '')}`,
      ...(suggestedUsername ? { suggestedUsername } : {})
    }
  } catch {
    return { mode: 'unavailable', issue: 'invalid-base' }
  }
}

/** 接收模块定义的接口路径；查询参数单独编码，不允许覆盖服务器或代理前缀。 */
export function resolveLimsUrl(baseUrl: string, route: string, query?: URLSearchParams): string {
  if (!/^\/(?!\/)/.test(route) || /[\s\\?#]|%(?:2f|5c)/i.test(route) ||
      route.split('/').some((segment) => /^(?:\.|%2e){1,2}$/i.test(segment))) {
    throw new TypeError('Invalid LIMS endpoint path')
  }
  const base = new URL(baseUrl)
  const prefix = base.pathname.replace(/\/+$/, '')
  base.pathname = `${prefix}${route}`
  if (query) base.search = query.toString()
  return base.href
}
