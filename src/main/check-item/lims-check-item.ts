import type { ProjectQuery, ProjectRow, ProjectSourceQuery, ProjectSources } from '../../shared/check-item.ts'
import { assignmentPath, badResponse, codeText, createLimsReader, detectionBizType, ReadError,
  record, requiredId, rows, text, validId } from '../lims/client.ts'
import { isRecord } from '../lims/response.ts'

/** 在线与演示实现同一只读检测项协议。只有 Main 向它传认证上下文，演示分支不需要 token。 */
export interface CheckItemSource {
  projects(query: ProjectQuery, token: string | null, signal: AbortSignal): Promise<ProjectRow[]>
  sources(query: ProjectSourceQuery, token: string | null, signal: AbortSignal): Promise<ProjectSources>
}

/**
 * 创建基于旧端 GET 契约的检测项数据源；baseUrl 来自本机配置，构造时不访问网络。
 * 项目、历史和封面读取每个 HTTP 请求默认有 60 秒时限，包含等待响应头和读取正文。
 */
export function createLimsCheckItemSource(baseUrl: string, request: typeof fetch = fetch, timeoutMs = 60_000): CheckItemSource {
  const get = createLimsReader(baseUrl, request, timeoutMs)

  /** 按公开 ID 精确找到唯一检测分派；验证业务类型后才允许使用内部 taskId。 */
  async function resolveTask(taskDetailId: string, token: string | null, signal: AbortSignal): Promise<string> {
    const mapping = record(await get(assignmentPath, new URLSearchParams({ taskDetailId }), token, signal))
    const content = rows(mapping.content).map(record)
    const exact = content.filter(row => row.taskDetailId === taskDetailId)
    // 服务端分页截断或存在多条分派时，不从首条猜 taskId；分派 ID 在 Main 校验，不交给页面。
    if (exact.length > 1 || typeof mapping.totalElements === 'number' && mapping.totalElements > content.length) {
      throw new ReadError('AMBIGUOUS')
    }
    if (!exact.length) throw new ReadError('NOT_FOUND')
    // 不能只依赖列表过滤：项目 IPC 也能直接携带任务详情 ID。缺少类型就拒绝，绝不猜成检测。
    const checkBizType = codeText(exact[0].checkBizType) ?? badResponse()
    if (checkBizType !== detectionBizType) throw new ReadError('NOT_FOUND')
    requiredId(exact[0].id)
    return requiredId(exact[0].taskId)
  }

  /** 项目接口用的是后端 taskId。缺失的可选分组/责任人字段保持 null。 */
  async function projects(taskId: string, token: string | null, signal: AbortSignal): Promise<ProjectRow[]> {
    const data = rows(await get(`/api/taskDetail/checkItemFromTaskId/${taskId}`, undefined, token, signal))
    const ids = new Set<string>()
    return data.map(entry => {
      const row = record(entry)
      const checkItemId = requiredId(row.checkItemId)
      if (ids.has(checkItemId)) return badResponse()
      ids.add(checkItemId)
      // 沿用旧端列表的时间显示字段，但不据此认定最新版本或检测完成时间。
      const firstRecord = Array.isArray(row.localStorageHisList) ? row.localStorageHisList[0] : undefined
      return { checkItemId, name: text(row.checkItem) ?? `项目 ${checkItemId}`, parentId: validId(row.parentCheckItemId) ? row.parentCheckItemId : null,
        parentName: text(row.parentCheckItem), username: text(row.username), status: codeText(row.itemStatus),
        recordCreatedAt: isRecord(firstRecord) ? text(firstRecord.createTime) : null,
        result: isRecord(firstRecord) ? text(firstRecord.checkItemResult) : null }
    })
  }

  return {
    async projects(query, token, signal) {
      return projects(await resolveTask(query.taskDetailId, token, signal), token, signal)
    },
    async sources(query, token, signal) {
      const { checkItemId } = query
      const taskId = await resolveTask(query.taskDetailId, token, signal)
      // 先核对任务与项目组合，再读取两类来源；不从 Renderer 接收内部 taskId。
      if (!(await projects(taskId, token, signal)).some(row => row.checkItemId === checkItemId)) throw new ReadError('NOT_FOUND')
      const replies = await Promise.allSettled([
        get('/api/toolLocalStorageHis', new URLSearchParams({ checkItemId, type: '2', taskId }), token, signal),
        get('/api/taskItems/queryCoverBindCheckItem', new URLSearchParams({ checkItemId, taskId }), token, signal)
      ])
      // 两路并行时，不能让先返回的其他错误掩盖同次读取的 401。
      for (const reply of replies) {
        if (reply.status === 'rejected' && reply.reason instanceof ReadError && reply.reason.code === 'AUTH_REQUIRED') throw reply.reason
      }
      const [history, covers] = replies
      if (history.status === 'rejected') throw history.reason
      if (covers.status === 'rejected') throw covers.reason
      // 旧服务用 0 表示无文件；页面只拿存在标记，不拿原件存储 ID，也不猜哪条是最新版。
      const hasStorage = (value: unknown) => validId(value) && value !== '0'
      return {
        history: rows(record(history.value).content).map(entry => {
          const row = record(entry)
          return { createdAt: text(row.createTime), status: codeText(row.itemStatus),
            hasRecord: hasStorage(row.recordStorageId), hasReport: hasStorage(row.reportStorageId) }
        }),
        covers: rows(covers.value).map(entry => {
          const row = record(entry)
          if (row.checkItemId != null && row.checkItemId !== checkItemId) return badResponse()
          return { coverId: hasStorage(row.coverId) ? requiredId(row.coverId) : null, status: codeText(row.prepareStatus) }
        })
      }
    }
  }
}

/** 离线演示用固定虚构数据，不访问配置服务器。 */
export const mockCheckItemSource: CheckItemSource = {
  async projects({ taskDetailId }) {
    if (!/^demo-(?:[1-9]|1[0-9]|2[0-7])$/.test(taskDetailId)) throw new ReadError('NOT_FOUND')
    // 同领域的两个小项与另一个领域用于展示树的两层缩进及独立折叠。
    return [
      { checkItemId: 'demo-check', name: '演示性能检测', parentId: 'demo-group', parentName: '理化性能', username: 'demo', status: '1', recordCreatedAt: '2026-01-15 09:00:00', result: '合格' },
      { checkItemId: 'demo-check-2', name: '密度检测', parentId: 'demo-group', parentName: '理化性能', username: 'demo', status: '0', recordCreatedAt: null, result: null },
      { checkItemId: 'demo-check-3', name: '外观检查', parentId: 'demo-appearance', parentName: '外观质量', username: 'demo', status: '2', recordCreatedAt: '2026-01-16 14:30:00', result: '不合格' }
    ]
  },
  async sources(query, token, signal) {
    if (!(await mockCheckItemSource.projects(query, token, signal)).some(row => row.checkItemId === query.checkItemId)) {
      throw new ReadError('NOT_FOUND')
    }
    return { history: [{ createdAt: '2026-01-15 09:00:00', status: '0', hasRecord: true, hasReport: false }],
      covers: [{ coverId: 'demo-cover', status: '0' }] }
  }
}
