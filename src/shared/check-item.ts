import type { ReadResult } from './result'

// IPC 是桌面应用内部的进程间通信。通道名只用于 Preload 与 Main 之间的消息，不是后端 URL。
export const checkItemChannels = {
  projects: 'check-item:projects', // 由公开的任务详情 ID 读取项目分组。
  sources: 'check-item:sources' // 通过任务和检测项的组合读取历史及封面。
} as const

/** 界面只传公开的任务详情 ID，Main 负责解析内部任务映射。 */
export interface ProjectQuery { taskDetailId: string }

/** 来源查询还需要检测项 ID；Main 再核对项目是否属于该任务。 */
export interface ProjectSourceQuery extends ProjectQuery { checkItemId: string }

/** 单个检测项的只读摘要，不包含文件和修改权限。 */
export interface ProjectRow {
  checkItemId: string
  name: string
  /** 父项 ID 用于分组，组名只用于显示；二者都可能缺失。 */
  parentId: string | null
  parentName: string | null
  /** 沿用业务回包里的责任人账号，不查人员目录。 */
  username: string | null
  /** 项目状态与任务状态是不同的状态域。 */
  status: string | null
  /** 旧端用于显示的首条记录创建时间；缺少记录时为空，不用任务日期替代。 */
  recordCreatedAt: string | null
  /** 首条记录里的检测结果；缺结果时为空，不用状态码或日期替代。 */
  result: string | null
}

/** 历史只显示候选与文件是否存在，不把存储 ID 或下载能力交给页面。 */
export interface ProjectSources {
  /** 保留服务端返回顺序，不把第一条画成最新版本。 */
  history: { createdAt: string | null; status: string | null; hasRecord: boolean; hasReport: boolean }[]
  /** 仅提供封面编号和编制状态，不提供绑定/解除操作。 */
  covers: { coverId: string | null; status: string | null }[]
}

/** 检测项桥：Preload 暴露给 React 的只读检测项与来源接口。 */
export interface CheckItemAPI {
  listProjects(query: ProjectQuery): Promise<ReadResult<ProjectRow[]>>
  readSources(query: ProjectSourceQuery): Promise<ReadResult<ProjectSources>>
}
