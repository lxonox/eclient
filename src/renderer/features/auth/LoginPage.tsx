import { useRef, useState, type FormEvent } from 'react'
import type { AuthAPI, AuthErrorCode, AuthMode, ConfigIssue, ConfigStatus, SessionUser } from '../../../shared/auth'

const configIssues: Record<ConfigIssue, string> = {
  unreadable: '无法读取 config.json，请检查文件权限，以及它是否为普通文件。',
  'invalid-json': 'config.json 不是有效的 JSON，请检查双引号、逗号和括号。',
  'invalid-fields': 'config.json 仅支持 baseUrl、username（字符串）和 allowInsecureHttp（布尔值）。',
  'invalid-base': 'LIMS 地址格式无效，请填写完整服务基址，不带账号、密码、查询参数或片段。',
  'https-required': '安装版仅支持 HTTPS。',
  'http-disabled': '开发环境的 HTTP 未启用；如确有需要，请在 config.json 设置 allowInsecureHttp 为 true。'
}

/** 将 Main 的内部错误码转换为界面提示，不直接展示后端原始回包和异常文本。 */
const errorText: Record<AuthErrorCode, string> = {
  INVALID_INPUT: '请输入用户名和密码。',
  REJECTED: '登录未通过，请检查用户名和密码。',
  FORBIDDEN: '当前账号无权登录，请联系管理员。',
  NOT_CONFIGURED: 'LIMS 服务配置无效，请检查后重启应用。',
  NETWORK: '无法连接 LIMS 服务，请检查网络后重试。',
  TIMEOUT: '登录请求超时，请稍后重试。',
  BAD_RESPONSE: 'LIMS 服务响应不符合登录约定，请联系管理员。',
  SERVICE_UNAVAILABLE: 'LIMS 服务暂不可用，请稍后重试。',
  BUSY: '已有进行中的登录或有效会话，请勿重复提交。',
  CANCELLED: '此次登录已取消。'
}

/**
 * 登录表单。auth 是 Main 的桥接接口，mode 描述认证配置，onSignedIn 由 AuthGate 提供，负责成功后切页。
 * 本组件只负责输入、按钮和提示，不配置地址、不直接发 HTTP，也不收到令牌。
 */
export function LoginPage({ auth, mode, suggestedUsername, configStatus, onSignedIn }: {
  auth: AuthAPI; mode: AuthMode; suggestedUsername?: string; configStatus?: ConfigStatus; onSignedIn: (user: SessionUser) => void
}) {
  // busy 控制「登录中」和禁用状态；error 是本次错误提示，空串时不显示。
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  // React 状态更新通常要等下一次渲染，pending 可在点击当下拦住重复提交。Main 仍独立防重。
  const pending = useRef(false)
  // 用 DOM 引用在提交结束后直接清空密码，不把表单密码保存到 React 状态。
  const passwordInput = useRef<HTMLInputElement>(null)
  const blocked = busy || mode === 'unavailable'

  /** 点击按钮或回车都走同一提交入口：校验、等待 IPC 结果、切页或提示。 */
  async function submit(event: FormEvent<HTMLFormElement>) {
    // 阻止浏览器默认表单提交和页面跳转；唯一提交路径是下方 IPC。
    event.preventDefault()
    if (pending.current || blocked) return

    // 从本次表单读值。只修剪用户名的空白，密码中的空格保留原样。
    const fields = new FormData(event.currentTarget)
    const username = String(fields.get('username') ?? '').trim()
    const password = String(fields.get('password') ?? '')
    if (!username || !password) {
      setError(errorText.INVALID_INPUT)
      return
    }

    // 发出请求前锁住提交，并清除上一次失败的提示。
    pending.current = true
    setBusy(true)
    setError('')
    try {
      // auth 来自 Preload；正常业务拒绝返回 ok:false，不会走 catch。
      const result = await auth.signIn({ username, password })
      if (result.ok) onSignedIn(result.user)
      else setError(errorText[result.code])
    } catch {
      // IPC 没有得到正常返回时才显示桌面桥接类错误，不把它说成密码错误。
      setError('桌面登录暂不可用，请重试或重启应用。')
    } finally {
      // 已提交的尝试结束时清空密码，失败时保留用户名，方便重输密码并重试。
      if (passwordInput.current) passwordInput.current.value = ''
      pending.current = false
      setBusy(false)
    }
  }

  // 模式提示描述配置来源，而非探活结果；表单和错误提示按当前提交状态渲染。
  return (
    <section className="card auth-card" aria-labelledby="login-title">
      <p className="eyebrow">M01 · 登录与会话</p>
      <h1 id="login-title">登录 LIMS8000</h1>
      <p className="lead">{mode === 'mock' ? '未配置服务器，当前为离线演示。使用 demo / demo，不会连接后端。'
        : mode === 'integration' ? '已从 config.json 读取服务器地址。提交后进行在线验证，不使用演示账号。' : errorText.NOT_CONFIGURED}</p>
      {configStatus && 'issue' in configStatus && (
        <p className="error" role="alert">{configIssues[configStatus.issue]} 修改后请重启应用。</p>
      )}
      <form className="login-form" aria-busy={busy} onSubmit={submit}>
        <label>用户名<input name="username" defaultValue={suggestedUsername} required maxLength={128} autoComplete="username" disabled={blocked} /></label>
        <label>密码<input ref={passwordInput} name="password" type="password" required maxLength={512} autoComplete="current-password" disabled={blocked} /></label>
        {error && <p className="error" role="alert">{error}</p>}
        <button type="submit" disabled={blocked}>{busy ? '登录中…' : '登录'}</button>
      </form>
    </section>
  )
}
