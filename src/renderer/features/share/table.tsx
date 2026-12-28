import { useEffect, useState } from 'react'
import { Resizable, type ResizeCallbackData } from 'react-resizable'
import { type ReadErrorCode, type ReadResult } from '../../../shared/result'

/** 界面翻译结构化错误；BRIDGE 专指桌面调用失败，而不是后端拒绝。 */
const feedback: Record<ReadErrorCode | 'BRIDGE', string> = {
  INVALID_INPUT: '查询条件不正确。', AUTH_REQUIRED: '登录会话已失效，请重新登录。',
  FORBIDDEN: '当前账号无权查看这些数据。', NOT_FOUND: '未找到对应的任务或项目，请刷新列表。',
  AMBIGUOUS: '任务对应多条分派，暂不能确定要打开的项目。', NETWORK: '无法连接 LIMS，请检查网络后重试。',
  TIMEOUT: '查询超时，请重试。', SERVICE_UNAVAILABLE: 'LIMS 暂不可用，请稍后重试。',
  BAD_RESPONSE: '服务响应不符合查询约定，请联系管理员。', CANCELLED: '本次查询已取消。',
  SCAN_LIMIT: '任务量超过进行中查询上限，请改用「全部任务」或联系维护人员。',
  LIST_CHANGED: '查询期间任务列表发生变化，请刷新重试。',
  BRIDGE: '桌面查询暂不可用，请重试或重启应用。'
}

/** data 为 null 表示没有可展示的快照；空数组则是服务端明确返回的空结果。 */
type Reading<T> = { key: string; data: T | null; loading: boolean; error: ReadErrorCode | 'BRIDGE' | null }
const initial = <T,>(key: string): Reading<T> => ({ key, data: null, loading: true, error: null })

/**
 * 用 key 区分视图、页码或选中对象，read 负责实际的桌面调用，refresh 只重读同一条件。
 * 页面只处理结果的显示顺序，不用页面状态替代 Main 的会话校验或网络取消。
 */
export function useRead<T>(key: string, read: () => Promise<ReadResult<T>>) {
  const [state, setState] = useState<Reading<T>>(() => initial(key))
  const [version, setVersion] = useState(0)
  useEffect(() => {
    let active = true
    setState(current => current.key === key ? { ...current, loading: true, error: null } : initial(key))
    // 等本轮挂载稳定再发请求，避免 StrictMode 的试探性挂载多发送一次。
    void Promise.resolve().then(async () => {
      if (!active) return
      try {
        const result = await read()
        if (!active) return
        if (result.ok) setState({ key, data: result.data, loading: false, error: null })
        // 权限拒绝或异常格式清空快照，暂时性故障只保留同一个查询条件的旧结果。
        else setState(current => ({ key, loading: false, error: result.error.code,
          data: result.error.retryable && current.key === key ? current.data : null }))
      } catch {
        if (active) setState({ key, data: null, loading: false, error: 'BRIDGE' })
      }
    })
    return () => { active = false }
  }, [key, read, version])
  return { ...(state.key === key ? state : initial<T>(key)), refresh: () => setVersion(current => current + 1) }
}

/** 统一展示加载、错误和明确空数据；存在旧快照时把过期提示与表格同时展示。 */
export function Notice({ reading, empty }: { reading: Reading<unknown>; empty?: string }) {
  if (reading.loading) return <p className="panel-notice" role="status">{reading.data ? '正在刷新…' : '正在查询…'}</p>
  if (reading.error) return <p className="error panel-notice" role="alert">{feedback[reading.error]}{reading.data ? '当前显示上一次结果。' : ''}</p>
  return empty ? <p className="lead panel-notice" role="status">{empty}</p> : null
}

/** 列宽定义：fixed 列（操作）不参与拖拽，宽度始终固定。 */
export interface ResizableColumn { key: string; label: string; min: number; default: number; fixed?: boolean }
type ColumnWidths = Record<string, number>

/**
 * 表头单元格：Ant Design 官方「可伸缩列」示例的写法，用 react-resizable 包住 th。
 * 没有 onResize 的列（如固定操作列）原样返回 th，不渲染把手。
 */
function ResizableTitle(props: React.HTMLAttributes<HTMLTableCellElement> & {
  width?: number
  onResize?: (event: React.SyntheticEvent, data: ResizeCallbackData) => void
}) {
  const { width, onResize, ...rest } = props
  if (!width || !onResize) return <th {...rest} />
  return <Resizable width={width} height={0} onResize={onResize}
    handle={<span className="col-resizer" onClick={event => event.stopPropagation()} />}
    draggableOpts={{ enableUserSelectHack: false }}>
    <th {...rest} />
  </Resizable>
}

/**
 * 管理两张表的列宽与拖拽。列宽增减不改变其他列，总宽超出容器时由 Table 的 scroll.x 横向滚动；
 * 操作列 fixed:'right' 留在视口右侧。沿用 antd 官方推荐的 react-resizable 方案。
 */
export function useResizableColumns<K extends string>(columns: readonly ResizableColumn[]) {
  const [widths, setWidths] = useState<ColumnWidths>(() =>
    Object.fromEntries(columns.map(col => [col.key, col.default])))
  const resize = (index: number) => (_event: React.SyntheticEvent, data: ResizeCallbackData) => {
    const column = columns[index]
    if (!column || column.fixed) return
    setWidths(current => ({ ...current, [column.key]: Math.max(column.min, Math.round(data.size.width)) }))
  }
  const headerCell = (index: number) => {
    const column = columns[index]
    return column && !column.fixed ? { width: widths[column.key], onResize: resize(index) } : {}
  }
  return {
    widths: widths as Record<K, number>,
    headerCell,
    components: { header: { cell: ResizableTitle } }
  }
}
