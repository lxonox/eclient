import { useCallback, useMemo, useState } from 'react'
import { Button, Space, Table, Tag } from 'antd'
import type { TableColumnsType } from 'antd'
import type { TaskRow } from '../../../shared/task'
import type { CheckItemAPI, ProjectRow } from '../../../shared/check-item'
import { Notice, useRead, useResizableColumns, type ResizableColumn } from '../share/table'
import { toLines, type ItemLine } from './project-tree'
import '../share/table.css'
import './CheckItem.css'

/** 小项状态与任务状态分别解码，避免把同一个数字显示成另一层业务的含义。 */
const projectStatusLabels: Record<string, string> = { '0': '未上传', '1': '进行中', '2': '已完成', '3': '打回' }

/** 小项状态的辅助颜色，与任务状态的色调集合互不混用。 */
function projectStatusColor(status: string): string {
  return status === '2' ? 'green' : status === '3' ? 'red' : status === '1' ? 'blue' : 'default'
}

/** 检测项行操作：测试 / 下载 / 打回，目前占位，接入业务时绑定到 CheckItemAPI 的新方法。 */
const projectActions = [
  { key: 'test', label: '测试' }, { key: 'download', label: '下载' }, { key: 'reject', label: '打回' }
] as const
type ProjectActionKey = typeof projectActions[number]['key']

/** 数据列可拖拽调整宽度；操作列固定，宽度不变，按钮从左往右排。名称列不带表头，下面直接是大项标题。 */
const projectColumns = [
  { key: 'name', label: '', min: 160, default: 240, fixed: false },
  { key: 'status', label: '状态', min: 96, default: 110, fixed: false },
  { key: 'owner', label: '检测员', min: 90, default: 100, fixed: false },
  { key: 'time', label: '检测时间', min: 140, default: 160, fixed: false },
  { key: 'result', label: '结果', min: 100, default: 120, fixed: false },
  { key: 'actions', label: '操作', min: 156, default: 156, fixed: true }
] as const satisfies readonly ResizableColumn[]
type ProjectColKey = typeof projectColumns[number]['key']

/**
 * 任务的检测项：同一张 antd Table 里，大项是合并单元格的分组标题，小项缩进显示。
 * 大项默认全部展开，再点一次收起。检测项一次取全，不再分页，避免一组被拆到两页。
 * 点小项只高亮选中行；历史与封面展示已从页面移除，对应接口
 * （/api/toolLocalStorageHis、/api/taskItems/queryCoverBindCheckItem）保留备用。
 * 点顶部任务标签回到任务表。
 */
export function CheckItem({ api, task }: { api: CheckItemAPI; task: TaskRow }) {
  const [project, setProject] = useState<ProjectRow | null>(null)
  // 空集合表示全部展开。只记录用户收起的大项，新数据进来后仍默认可见。
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set())
  const { widths: colWidth, headerCell, components } = useResizableColumns<ProjectColKey>(projectColumns)
  const read = useCallback(() => api.listProjects({ taskDetailId: task.taskDetailId }), [api, task.taskDetailId])
  const reading = useRead(task.taskDetailId, read)
  const lines = useMemo(() => toLines(reading.data ?? [], collapsed), [reading.data, collapsed])
  // 合并只发生在可滚动的数据列里。操作列是单独的固定列，分组行留空，避免合并跨过固定列。
  const dataColumnCount = projectColumns.filter(col => col.key !== 'actions').length

  const toggleGroup = (key: string) => {
    const hiding = !collapsed.has(key)
    setCollapsed(current => {
      const next = new Set(current)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
    if (hiding) setProject(current => current && lines.some(line => line.groupKey === key && line.row?.checkItemId === current.checkItemId) ? null : current)
  }

  const runAction = (action: ProjectActionKey, row: ProjectRow) => {
    const label = projectActions.find(item => item.key === action)?.label ?? action
    void row
    void label
  }

  const columns: TableColumnsType<ItemLine> = projectColumns.map((col, index) => ({
    key: col.key,
    title: col.label,
    width: colWidth[col.key],
    onHeaderCell: () => headerCell(index),
    fixed: col.key === 'actions' ? 'right' : undefined,
    // 检测项名称换行显示完整，其余数据列超宽省略。
    ellipsis: false,
    onCell: record => {
      if (record.kind !== 'group') return {}
      if (col.key === 'name') return { colSpan: dataColumnCount }
      if (col.key === 'actions') return {}
      return { colSpan: 0 }
    },
    render: (_value, record) => {
      if (record.kind === 'group') {
        if (col.key !== 'name') return null
        const expanded = !collapsed.has(record.key)
        return <span className="group-title">
          {record.collapsible && <i className={expanded ? 'group-caret' : 'group-caret is-collapsed'} aria-hidden="true" />}
          {record.name}
        </span>
      }
      const row = record.row
      if (!row) return '—'
      if (col.key === 'name') return <span className="item-name">{row.name}</span>
      if (col.key === 'status') return <Tag color={row.status ? projectStatusColor(row.status) : 'default'}>
        {row.status ? (projectStatusLabels[row.status] ?? `状态 ${row.status}`) : '—'}</Tag>
      if (col.key === 'owner') return row.username ?? '—'
      if (col.key === 'time') return <span className="cell-date">{row.recordCreatedAt ?? '—'}</span>
      if (col.key === 'result') return row.result ?? '—'
      return <Space size={0} className="task-actions" role="group" aria-label={`${row.name}的操作`}>
        {projectActions.map(action => (
          <Button key={action.key} type="link" size="small" className="task-action"
            onClick={event => { event.stopPropagation(); runAction(action.key, row) }}>{action.label}</Button>
        ))}
      </Space>
    }
  }))

  const taskHint = [task.taskNo, task.taskName].filter(Boolean).join(' · ') || '—'
  const sampleHint = [task.realSampleNo, task.sampleName].filter(Boolean).join(' · ') || '—'

  return <section className="detail-workspace" aria-label="检测项">
    {/* 任务只作上下文提示，独立成条，与下方检测项表格分开。 */}
    <div className="task-hint">
      <p className="task-hint-field"><b>任务</b><span title={taskHint}>{taskHint}</span></p>
      <i className="task-hint-sep" aria-hidden="true" />
      <p className="task-hint-field"><b>样品</b><span title={sampleHint}>{sampleHint}</span></p>
    </div>
    <div className="workspace-panel detail-panel">
      {reading.error && <Notice reading={reading} />}
      <Table<ItemLine> className="item-table" size="middle" tableLayout="fixed"
      rowKey="key" columns={columns} dataSource={lines} components={components} pagination={false}
      loading={reading.loading}
      scroll={{ x: projectColumns.reduce((sum, col) => sum + colWidth[col.key], 0) }}
      locale={{ emptyText: reading.loading ? '正在查询…' : '该任务暂无检测项。' }}
      rowClassName={record => record.kind === 'group'
        ? record.collapsible ? 'is-group' : 'is-group is-static'
        : record.row && project?.checkItemId === record.row.checkItemId ? 'is-open' : ''}
      onRow={record => ({
        'aria-expanded': record.kind === 'group' && record.collapsible ? !collapsed.has(record.key) : undefined,
        onClick: event => {
          if ((event.target as HTMLElement).closest('button, a')) return
          if (record.kind === 'group') {
            if (record.collapsible) toggleGroup(record.key)
            return
          }
          if (!record.row) return
          const row = record.row
          setProject(current => current?.checkItemId === row.checkItemId ? null : row)
        }
      })} />
    </div>
  </section>
}
