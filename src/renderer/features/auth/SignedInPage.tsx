import { useRef, useState } from 'react'
import type { AuthAPI, AuthMode, SessionUser } from '../../../shared/auth'

/** 已登录页面：展示登录回包中的用户与科室，不在这里查询部门或人员接口。 */
export function SignedInPage({ auth, user, mode, onSignedOut }: {
  auth: AuthAPI; user: SessionUser; mode: AuthMode; onSignedOut: () => void
}) {
  // busy 控制按钮外观，error 表示退出失败；pending 同步拦住重复点击。
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const pending = useRef(false)

  /** 等主进程确认本地会话已清理，再通知 AuthGate 切回登录表单。 */
  async function signOut() {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    setError(false)
    try {
      // 这里走桌面桥接，不调用后端注销接口。
      await auth.signOut()
      onSignedOut()
    } catch {
      // 没收到其成功确认就不切页，保留当前显示并提示重试。
      setError(true)
    } finally {
      // 无论成功或失败，都归还本次操作占用的按钮状态。
      pending.current = false
      setBusy(false)
    }
  }

  // mode 只决定演示或联调标签；科室名称来自 Main 返回的公开会话字段。
  return (
    <section className="card" aria-labelledby="session-title">
      <p className="eyebrow">{mode === 'mock' ? '离线演示会话' : 'LIMS 在线会话'}</p>
      <h1 id="session-title">你好，{user.displayName}</h1>
      <p className="lead">已登录。</p>
      <div className="status"><dl><div><dt>当前科室</dt><dd>{user.deptName}</dd></div></dl></div>
      {error && <p className="error" role="alert">退出未完成，请重试；也可关闭客户端清理会话。</p>}
      <footer><button type="button" onClick={() => void signOut()} disabled={busy}>{busy ? '正在退出…' : '退出登录'}</button></footer>
    </section>
  )
}
