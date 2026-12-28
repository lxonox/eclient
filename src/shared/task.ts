import type { ReadResult } from './result'

// IPC 是桌面应用内部的进程间通信。这里定义 Preload 发送、Main 接收的通道名，不是后端 URL。
export const taskChannels = {
  list: 'task:list' // 按检测任务状态分页，不跨业务类型。
} as const

/** 「全部」是所有检测任务状态，不代表服务器上的所有业务。 */
export const taskViews = ['ongoing', 'pending', 'completed', 'all'] as const
export type TaskView = typeof taskViews[number]

/** 页面只能选择视图、页码和受控的每页条数；检测口径与排序由 Main 固定。 */
export interface TaskQuery {
  view: TaskView
  /** 从 0 开始，界面展示时才加 1。 */
  page: number
  /** 可选，缺省为 20；Main 只接受 10/20/50，其他值按非法输入拒绝。 */
  size?: number
}

/** 从后端分派记录投影出的列表行，不携带内部 taskId 或存储对象 ID。 */
export interface TaskRow {
  /** 业务键兼作界面行键，必须用字符串保存长整数精度。 */
  taskDetailId: string
  /** 面向用户的任务编号，用于显示，不用它查询项目。 */
  taskNo: string
  /** 分派回包里的任务名称。 */
  taskName: string
  /** 原始任务状态码；状态未知时页面显示原值，不伪造业务含义。 */
  taskStatus: string
  /** 后端提供的审核描述优先用于显示，不作为筛选条件。 */
  auditStatusDesc: string | null
  /** 可选摘要缺失时保留 null，不用空字符串冒充有效编号或名称。 */
  realSampleNo: string | null
  /** 分派回包里的样品名称；接口未返回时为空，不另查样品清单。 */
  sampleName: string | null
  /** 任务的计划开始时间和交付日期，均来自任务分派，而不是任一小项的时间。 */
  planStartDate: string | null
  deliverDate: string | null
}

/** total 与 rows 必须属于同一筛选口径；total 为整个匹配结果的条数，不是当前页行数。 */
export interface TaskPage {
  rows: TaskRow[]
  total: number
  page: number
  size: number
}

/** 任务桥：Preload 暴露给 React 的只读任务列表接口。 */
export interface TaskAPI {
  list(query: TaskQuery): Promise<ReadResult<TaskPage>>
}
