import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { ConfigProvider } from 'antd'
import zhCN from 'antd/locale/zh_CN'
import { AuthGate } from './features/auth/AuthGate'
import 'antd/dist/reset.css'
import './global.css'

// antd 主题令牌：以白灰为主，主色用中性深灰，圆角适度，保持紧凑。
const theme = {
  token: {
    colorPrimary: '#3f444a',
    borderRadius: 8,
    fontSize: 15
  }
}

// React 入口只负责挂载页面。AuthGate 根据本地会话切换登录前后的界面，不在此发送后端请求。
function App() {
  return (
    <ConfigProvider locale={zhCN} theme={theme}>
      <AuthGate auth={window.eclient?.auth} task={window.eclient?.task} checkItem={window.eclient?.checkItem} />
    </ConfigProvider>
  )
}

// index.html 提供唯一挂载节点。开发时 StrictMode 会重复检查部分生命周期，帮助发现遗漏的清理。
const root = document.getElementById('root')
if (!root) throw new Error('Renderer root element is missing.')
createRoot(root).render(<StrictMode><App /></StrictMode>)
