import { useEffect, useState } from 'react'
import type { AuthAPI, SessionState } from '../../../shared/auth'
import type { TaskAPI } from '../../../shared/task'
import type { CheckItemAPI } from '../../../shared/check-item'
import { LoginPage } from './LoginPage'
import { HomePage } from '../home/HomePage'

/**
 * 认证页面入口，使用 Main 返回的公开会话决定显示登录表单还是检测工作台。
 * auth、task、checkItem 是 Preload 注入的窄接口；未加载桌面桥时不尝试由页面请求业务服务器。
 */
export function AuthGate({ auth, task, checkItem }: {
  auth: AuthAPI | undefined; task: TaskAPI | undefined; checkItem: CheckItemAPI | undefined
}) {
  // state 为 null 表示尚未读完；state.user 为 null 才表示已经读完且未登录。
  const [state, setState] = useState<SessionState | null>(null)
  // 独立记录桥接调用失败，不能把读取失败误当成服务器拒绝登录或未登录。
  const [failed, setFailed] = useState(false)
  // 只有业务会话失效才出现提示，主动退出不显示失效文案，重新登录成功后清除。
  const [expired, setExpired] = useState(false)

  // 先订阅，再读取 Main 快照。收到业务 401 通知时，即便当时已切到另一页，也要卸载工作台。
  useEffect(() => {
    if (!auth) return
    let active = true
    let invalidated = false
    const unsubscribe = auth.onExpired(() => {
      if (!active) return
      invalidated = true
      setExpired(true)
      setState(current => current ? { ...current, user: null } : current)
    })
    void auth.getSession().then((session) => {
      if (active) setState(invalidated ? { ...session, user: null } : session)
    }).catch(() => {
      if (active) setFailed(true)
    })
    // 开发模式会重挂载；卸载时必须同时忽略旧结果和解除订阅。
    return () => { active = false; unsubscribe() }
  }, [auth])

  // 启动读取和桥接错误也留在登录布局，不提前渲染工作台的页头或空白大卡片。
  if (!auth || failed) return <main className="login-shell"><section className="card auth-card">
    <h1>Eclient</h1><p className="error" role="alert">桌面登录不可用，请重启应用。</p>
  </section></main>
  if (!state) return <main className="login-shell"><section className="card auth-card">
    <h1>Eclient</h1><p className="sr-only" role="status">正在读取会话…</p>
  </section></main>

  // 登录后由工作台控制会话栏和默认任务视图；认证入口不直接发任务查询。
  if (state.user) return <HomePage auth={auth} task={task} checkItem={checkItem} user={state.user} mode={state.mode}
    onSignedOut={() => setState(current => current ? { ...current, user: null } : current)} />

  // 会话过期提示交给登录卡片，不在卡片外增加横幅；不把配置来源或错误细节传给表单。
  return <main className="login-shell">
    <LoginPage auth={auth} blockedByConfig={state.mode === 'unavailable'} suggestedUsername={state.suggestedUsername}
      notice={expired ? '登录会话已失效，请重新登录。' : undefined}
      onSignedIn={(user) => { setExpired(false); setState(current => current ? { ...current, user } : current) }} />
  </main>
}
