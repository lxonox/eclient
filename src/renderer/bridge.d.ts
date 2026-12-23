import type { DesktopAPI } from '../shared/desktop'

// 让 TypeScript 识别 Preload 在运行时挂到 window 上的对象；此声明本身不会创建桥接。
declare global {
  interface Window {
    /** 普通浏览器打开页面或 Preload 未加载时可能不存在，界面必须处理这种情况。 */
    eclient?: DesktopAPI
  }
}

// 维持当前文件的模块作用域，不导出运行时代码。
export {}
