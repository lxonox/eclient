import react from '@vitejs/plugin-react'
import { defineConfig } from 'electron-vite'

// 内容安全策略（CSP）的公共限制：默认不加载资源，按具体指令放行应用所需的内容。
const baseCsp = "default-src 'none'; img-src 'self' data:; font-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'"

// 分开构建 Main、Preload 和 React；空配置表示使用 electron-vite 的默认入口和构建设置。
export default defineConfig({
  main: {},
  preload: {},
  renderer: {
    // 开发服务器只监听本机；开发响应额外允许热更新所需的内联脚本、样式和回环 WebSocket。
    server: {
      host: '127.0.0.1',
      headers: {
        'Content-Security-Policy': `${baseCsp}; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; connect-src 'self' ws://127.0.0.1:*`
      }
    },
    plugins: [
      react(),
      {
        // 正式页面由 Electron 从磁盘加载，没有开发服务器头；构建时把限制写入 HTML。
        name: 'eclient-production-csp',
        apply: 'build',
        transformIndexHtml: {
          order: 'post',
          handler: () => [{
            tag: 'meta',
            attrs: {
              'http-equiv': 'Content-Security-Policy',
              // 正式 React 页面不直接连接网络。访问 LIMS 的请求由 Main 发出，不经过这份页面策略。
              // style-src 需允许内联：antd v5 用 CSS-in-JS 在运行时注入 <style>，纯 'self' 会拦截掉全部组件样式。
              content: `${baseCsp}; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'none'`
            },
            injectTo: 'head-prepend'
          }]
        }
      }
    ]
  }
})
