import { useState } from 'react'
import { Alert, Button, Checkbox, ConfigProvider, Form, Input, Typography, message } from 'antd'
import { LockOutlined, UserOutlined } from '@ant-design/icons'
import type { AuthAPI, AuthErrorCode, SessionUser } from '../../../shared/auth'
import './LoginPage.css'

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

/** 「记住我」只保存用户名，不保存密码；存储不可用时不影响登录。 */
const rememberKey = 'eclient.rememberUser'
function readRemembered(): string {
  try { return localStorage.getItem(rememberKey) ?? '' } catch { return '' }
}
function writeRemembered(username: string) {
  try {
    if (username) localStorage.setItem(rememberKey, username)
    else localStorage.removeItem(rememberKey)
  } catch { /* 隐私模式下不可写时忽略 */ }
}

/**
 * 参照 Ant Design「普通登录框」示例：图标输入框、记住我与忘记密码一行、全宽主按钮。
 * 登录页单独用 antd 默认蓝主色，与工作台的白灰配色分开；忘记密码暂给管理员提示。
 * 页面不直接发 HTTP，也不收到令牌。成功后由 AuthGate 展开工作台，Main 同步调整原窗口大小。
 */
export function LoginPage({ auth, blockedByConfig, suggestedUsername, notice, onSignedIn }: {
  auth: AuthAPI
  blockedByConfig: boolean
  suggestedUsername?: string
  notice?: string
  onSignedIn: (user: SessionUser) => void
}) {
  // busy 控制「登录中」和禁用状态；error 是本次错误提示，空串时不显示。
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [messageApi, contextHolder] = message.useMessage()
  // 配置无法使用时阻止提交，仅显示简短故障提示；已成功加载的配置始终不展示。
  const blocked = busy || blockedByConfig
  const noticeText = blockedByConfig ? errorText.NOT_CONFIGURED : error || (!busy ? notice : undefined)
  const remembered = readRemembered()

  /** 点击按钮或回车都走同一提交入口：校验、等待 IPC 结果、切页或提示。 */
  async function submit(values: { username?: string; password?: string; remember?: boolean }) {
    if (busy || blocked) return

    // 从 antd 表单校验通过后的值读取。只修剪用户名的空白，密码中的空格保留原样。
    const username = String(values.username ?? '').trim()
    const password = String(values.password ?? '')
    if (!username || !password) {
      setError(errorText.INVALID_INPUT)
      return
    }

    // 发出请求前锁住提交，并清除上一次失败的提示。
    setBusy(true)
    setError('')
    try {
      // auth 来自 Preload；正常业务拒绝返回 ok:false，不会走 catch。
      const result = await auth.signIn({ username, password })
      if (result.ok) {
        writeRemembered(values.remember ? username : '')
        onSignedIn(result.user)
      } else setError(errorText[result.code])
    } catch {
      // IPC 没有得到正常返回时才显示桌面桥接类错误，不把它说成密码错误。
      setError('桌面登录暂不可用，请重试或重启应用。')
    } finally {
      setBusy(false)
    }
  }

  return (
    <ConfigProvider theme={{ token: { colorPrimary: '#1677ff' } }}>
      {contextHolder}
      <section className="card auth-card" aria-labelledby="login-title">
        <h1 id="login-title">Eclient</h1>
        <Form className="login-form" name="login" onFinish={submit} size="large"
          initialValues={{ username: remembered || suggestedUsername, remember: !!remembered }}>
          <Form.Item name="username" rules={[{ required: true, message: '请输入账号' }]}>
            <Input prefix={<UserOutlined />} placeholder="账号" maxLength={128} autoComplete="username" disabled={blocked} />
          </Form.Item>
          <Form.Item name="password" rules={[{ required: true, message: '请输入密码' }]}>
            <Input.Password prefix={<LockOutlined />} placeholder="密码" maxLength={512} autoComplete="current-password" disabled={blocked} />
          </Form.Item>
          <div className="login-row">
            <Form.Item name="remember" valuePropName="checked" noStyle>
              <Checkbox disabled={blocked}>记住我</Checkbox>
            </Form.Item>
            <Typography.Link onClick={() => messageApi.info('请联系管理员重置密码。')}>忘记密码</Typography.Link>
          </div>
          <Form.Item>
            <Button type="primary" htmlType="submit" block loading={busy} disabled={blockedByConfig}>登录</Button>
          </Form.Item>
        </Form>
        {noticeText && <Alert type="error" showIcon message={noticeText} />}
      </section>
    </ConfigProvider>
  )
}
