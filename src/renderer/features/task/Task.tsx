import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { Button, Space, Table, Tag } from 'antd'
import type { TableColumnsType } from 'antd'
import { type TaskAPI, type TaskRow, type TaskView } from '../../../shared/task'
import type { CheckItemAPI } from '../../../shared/check-item'
import { Notice, useRead, useResizableColumns, type ResizableColumn } from '../share/table'
import { CheckItem } from '../checkitem/CheckItem'
import '../share/table.css'
import './Task.css'

/** 按状态切换检测任务；「全部」不改变业务范围。 */
const viewLabels: Record<TaskView, string> = { ongoing: '进行中', pending: '待接取', completed: '已完成', all: '全部任务' }
/** 任务状态的显示字典，与项目状态、界面视图的枚举各自独立。 */
const statusLabels: Record<string, string> = {
  '2': '待接取', '3': '检测中', '4': '已完成', '5': '暂停', '6': '终止', '8': '待审查',
  '10': '待校核', '11': '待审核', '12': '待签发', '13': '签章待审核', '14': '二级审核通过',
  '16': '签章待批准', '17': '主管部门待审核', '18': '总报告待编制', '19': '分报告待编制'
}

/**
 * 每条任务记录固定展示的操作入口（纯文字链接，排在记录最右侧）。
 * 目前只定义名称，不绑定任何桌面通道；接入业务时在 TaskAPI 增加方法，再替换 runAction 里的占位点击。
 */
const taskActions = [
  { key: 'cover', label: '封面' }, { key: 'report', label: '报告' }, { key: 'record', label: '记录' },
  { key: 'attachment', label: '附件' }
] as const
type TaskActionKey = typeof taskActions[number]['key']

/** 任务状态使用服务端审核描述优先；未识别的编码照原值展示，便于现场核对。 */
function taskStatusText(task: TaskRow): string {
  return task.auditStatusDesc ?? statusLabels[task.taskStatus] ?? `状态 ${task.taskStatus}`
}

/** 任务状态映射到 antd Tag 的预设色；颜色只是辅助，徽标始终带文字。 */
function taskStatusColor(task: TaskRow): string {
  switch (task.taskStatus) {
    case '2': return 'gold'
    case '3': return 'blue'
    case '4': return 'green'
    case '5': case '6': return 'red'
    default: return 'purple'
  }
}

/** 数据列可拖拽调整宽度；操作列固定，宽度不变，按钮从左往右排。 */
const taskColumns = [
  { key: 'name', label: '任务名称', min: 160, default: 260, fixed: false },
  { key: 'taskNo', label: '任务编号', min: 100, default: 130, fixed: false },
  { key: 'status', label: '任务状态', min: 96, default: 116, fixed: false },
  { key: 'planStartDate', label: '开始时间', min: 110, default: 126, fixed: false },
  { key: 'deliverDate', label: '结束时间', min: 110, default: 126, fixed: false },
  { key: 'actions', label: '操作', min: 188, default: 188, fixed: true }
] as const satisfies readonly ResizableColumn[]
type TaskColKey = typeof taskColumns[number]['key']

/** 短暂提示：显示一句话，2.6 秒后自动消失，用于占位操作的反馈，避免没有反应的“死按钮”。 */
function useTransientNotice() {
  const [notice, setNotice] = useState<string | null>(null)
  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => setNotice(null), 2600)
    return () => window.clearTimeout(timer)
  }, [notice])
  return { notice, show: setNotice }
}

/**
 * 计算表格体高度，交给 Table 的 scroll.y：面板撑满内容区，扣掉表头、分页、提示条等固定部分。
 * 这样窗口变矮时表格仍占满可用高度、分页留在底部，只有行确实放不下才出现表内纵向滚动，
 * 不会「下方留白却还要下拉」。version 变化时（提示条/返回按钮增减）会重新测量。
 */
function useTableBodyHeight(panelRef: RefObject<HTMLElement | null>, version: string): number | undefined {
  const [height, setHeight] = useState<number | undefined>(undefined)
  useLayoutEffect(() => {
    const panel = panelRef.current
    if (!panel) return
    const outerHeight = (el: Element) => {
      const style = getComputedStyle(el)
      return (el as HTMLElement).offsetHeight +
        (parseFloat(style.marginTop) || 0) + (parseFloat(style.marginBottom) || 0)
    }
    const measure = () => {
      if (!panel.clientHeight) return
      let chrome = 0
      for (const selector of ['.ant-table-thead', '.ant-pagination', '.panel-notice']) {
        const el = panel.querySelector(selector)
        if (el) chrome += outerHeight(el)
      }
      const next = Math.max(120, Math.floor(panel.clientHeight - chrome))
      setHeight(prev => prev === next ? prev : next)
    }
    const observer = new ResizeObserver(measure)
    observer.observe(panel)
    measure()
    return () => observer.disconnect()
  }, [panelRef, version])
  return height
}

/**
 * 工作台只负责展示区内容：任务视图切换已提升到外壳层（HomePage），
 * 这里接收当前视图作为受控 props；切换时由外壳更新 view，列表按新视图重建。
 */
export function TaskWorkbench({ task, checkItem, view, listNonce }: {
  task: TaskAPI; checkItem: CheckItemAPI; view: TaskView; listNonce: number
}) {
  return <div className="workspace-content">
    {/* 视图切换重建列表，页码和选中任务不串用；旧请求即使回来了也不会刷新新列表。 */}
    <TaskList key={view} task={task} checkItem={checkItem} view={view} listNonce={listNonce} />
  </div>
}

/**
 * 当前视图的只读任务列表；点击某条任务后，中间区域整体切换为该任务的检测项视图。
 * 数据列可拖拽调宽，操作列 fixed 在右侧，超出由 Table 的 scroll.x 横向滚动。
 * 翻页与每页条数都用 Table 自带分页，不另做一条分页条。
 * 列表面板在进入检测项时只隐藏不卸载，返回后页码和滚动位置还在。
 */
function TaskList({ task, checkItem, view, listNonce }: {
  task: TaskAPI; checkItem: CheckItemAPI; view: TaskView; listNonce: number
}) {
  // 页码从 0 开始，选中的任务只属于当前页的查询快照。
  const [page, setPage] = useState(0)
  const [size, setSize] = useState(20)
  const [selection, selectTask] = useState<TaskRow | null>(null)
  const actionNotice = useTransientNotice()
  const panelRef = useRef<HTMLElement | null>(null)
  const { widths: colWidth, headerCell, components } = useResizableColumns<TaskColKey>(taskColumns)
  const read = useCallback(() => task.list({ view, page, size }), [task, view, page, size])
  const reading = useRead(`${view}:${page}:${size}`, read)
  const totalPages = reading.data ? Math.ceil(reading.data.total / reading.data.size) : 0
  // 面板尺寸、加载/数据状态或提示条变化时重算表体高度，让表格正好填满展示区、分页不被挤出。
  const bodyHeight = useTableBodyHeight(panelRef,
    `${reading.loading}:${!!reading.error}:${reading.data?.rows.length ?? 0}:${size}:${!reading.data && !reading.loading && page > 0}`)

  // 再次点击当前任务标签（例如「进行中」）时退出检测项，页码保留。切换到别的标签会整表重建。
  useEffect(() => { selectTask(null) }, [listNonce])
  useEffect(() => {
    if (reading.data && !reading.loading && !reading.error && page >= Math.max(1, totalPages)) {
      selectTask(null)
      setPage(Math.max(0, totalPages - 1))
    }
  }, [reading.data, reading.loading, reading.error, page, totalPages])

  // 翻页或切状态先收起旧任务的项目；刷新也不继续开放过期快照里的项目入口。
  const changePage = (next: number) => { selectTask(null); setPage(next) }

  /** 任务行操作的占位入口：只弹出一句话提示，不调用桌面桥，也不改变当前选中的任务。 */
  const runAction = (action: TaskActionKey, row: TaskRow) => {
    const label = taskActions.find(item => item.key === action)?.label ?? action
    actionNotice.show(`「${row.taskName}」的${label}暂未开放。`)
  }

  const locked = reading.loading || !!reading.error
  const rows = reading.data?.rows ?? []

  /** 单个单元格：任务名称可点击展开检测项，其余列直接显示，操作列渲染四个占位链接。 */
  const renderCell = (col: TaskColKey, row: TaskRow) => col === 'name' ? (
    <button type="button" className="row-link" disabled={locked}
      aria-expanded={selection?.taskDetailId === row.taskDetailId}
      title={row.taskName} onClick={() => selectTask(prev => prev?.taskDetailId === row.taskDetailId ? null : row)}>
      <span className="row-title">{row.taskName}</span>
    </button>
  ) : col === 'taskNo' ? (
    <span className="cell-date">{row.taskNo ?? '—'}</span>
  ) : col === 'status' ? (
    <Tag color={taskStatusColor(row)}>{taskStatusText(row)}</Tag>
  ) : col === 'actions' ? (
    <Space size={0} className="task-actions" role="group" aria-label={`${row.taskName}的操作`}>
      {taskActions.map(action => (
        <Button key={action.key} type="link" size="small" className="task-action"
          title={`${action.label}（暂未开放）`}
          onClick={event => { event.stopPropagation(); runAction(action.key, row) }}>{action.label}</Button>
      ))}
    </Space>
  ) : (
    <span className="cell-date">{row[col] ?? '—'}</span>
  )

  const columns: TableColumnsType<TaskRow> = taskColumns.map((col, index) => ({
    key: col.key,
    title: col.label,
    width: colWidth[col.key],
    // 数据列用表格自带的 onHeaderCell + react-resizable 调宽；操作列固定右侧，不参与拖拽。
    onHeaderCell: () => headerCell(index),
    fixed: col.key === 'actions' ? 'right' : undefined,
    // 任务名称换行显示完整，其余数据列超宽省略。
    ellipsis: col.key !== 'actions' && col.key !== 'name',
    render: (_value, row) => renderCell(col.key, row)
  }))
  const tableWidth = taskColumns.reduce((sum, col) => sum + colWidth[col.key], 0)

  return <>
    <section className="workspace-panel task-list-panel" ref={panelRef} aria-label={viewLabels[view]} hidden={!!selection}>
      {reading.error && <Notice reading={reading} />}
      <Table<TaskRow> className="task-table" size="middle" tableLayout="fixed"
        rowKey="taskDetailId" columns={columns} dataSource={rows} components={components}
        loading={reading.loading} scroll={{ x: tableWidth, y: bodyHeight }}
        rowClassName={row => selection?.taskDetailId === row.taskDetailId ? 'is-selected' : ''}
        locale={{ emptyText: reading.loading ? '正在查询…' : '当前没有任务。' }}
        pagination={{
          current: page + 1,
          pageSize: size,
          total: reading.data?.total ?? 0,
          showSizeChanger: true,
          pageSizeOptions: [10, 20, 50],
          disabled: locked,
          onChange: (next, nextSize) => {
            selectTask(null)
            if (nextSize !== size) { setSize(nextSize); setPage(0) }
            else setPage(next - 1)
          }
        }}
        onRow={row => ({ onClick: event => {
          if ((event.target as HTMLElement).closest('button, a')) return
          selectTask(prev => prev?.taskDetailId === row.taskDetailId ? null : row)
        } })} />
      {!reading.data && !reading.loading && page > 0 && <Button type="link" onClick={() => changePage(0)}>返回第 1 页</Button>}
    </section>
    {/* 选中任务后中间区域整体换成检测项视图；以任务 ID 为组件键，切任务会重置展开项。 */}
    {selection && <CheckItem key={selection.taskDetailId} api={checkItem} task={selection} />}
    {actionNotice.notice && <p className="task-toast" role="status">{actionNotice.notice}</p>}
  </>
}
