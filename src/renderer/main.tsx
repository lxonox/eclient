import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { AuthGate } from './features/auth/AuthGate'
import './style.css'

// React 入口只负责挂载页面。AuthGate 根据本地会话切换登录前后的界面，不在此发送后端请求。
function App() {
  return (
    <main className="shell">
      <header className="header"><span className="brand">Eclient</span><span className="label">LIMS8000 桌面客户端</span></header>
      <AuthGate auth={window.eclient?.auth} />
    </main>
  )
}

// index.html 提供唯一挂载节点。开发时 StrictMode 会重复检查部分生命周期，帮助发现遗漏的清理。
const root = document.getElementById('root')
if (!root) throw new Error('Renderer root element is missing.')
createRoot(root).render(<StrictMode><App /></StrictMode>)
