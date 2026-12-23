import { useEffect, useState } from 'react'
import type { AuthAPI, SessionState } from '../../../shared/auth'
import { LoginPage } from './LoginPage'
import { SignedInPage } from './SignedInPage'

/** 登录功能的页面入口：读取 Main 的会话，根据结果决定显示登录表单还是已登录页面。 */
export function AuthGate({ auth }: { auth: AuthAPI | undefined }) {
  // state 为 null 表示尚未读完；state.user 为 null 才表示已经读完且未登录。
  const [state, setState] = useState<SessionState | null>(null)
  // 独立记录桥接调用失败，不能把读取失败误当成服务器拒绝登录或未登录。
  const [failed, setFailed] = useState(false)

  // 装载时只查询主进程中的本地状态，不重新请求 LIMS 接口。
  useEffect(() => {
    if (!auth) return
    let active = true
    void auth.getSession().then((session) => {
      if (active) setState(session)
    }).catch(() => {
      if (active) setFailed(true)
    })
    // 卸载或桥接变化后忽略这次读取的结果；不会取消 Main 的现有会话。
    return () => { active = false }
  }, [auth])

  // 先处理桥接不可用和加载中，再根据用户信息选择页面，避免加载时闪出登录表单。
  if (!auth || failed) return <section className="card" role="alert">桌面登录不可用，请通过 Electron 启动或重启应用。</section>
  if (!state) return <section className="card" role="status">正在读取会话…</section>

  // 子页面等 Main 确认登录或退出后才调用回调；回调更新显示，认证模式保持不变。
  return state.user
    ? <SignedInPage auth={auth} user={state.user} mode={state.mode} onSignedOut={() => setState({ ...state, user: null })} />
    : <LoginPage auth={auth} mode={state.mode} suggestedUsername={state.suggestedUsername} configStatus={state.configStatus} onSignedIn={(user) => setState({ ...state, user })} />
}
