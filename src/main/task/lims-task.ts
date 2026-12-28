import { taskViews, type TaskPage, type TaskQuery, type TaskRow } from '../../shared/task.ts'
import { assignmentPath, badResponse, codeText, createLimsReader, detectionBizType, ReadError,
  record, requiredId, requiredText, rows, text } from '../lims/client.ts'
import { isRecord } from '../lims/response.ts'

/** 在线和演示使用同一套界面页大小；仅在未传 size 时使用默认 20。 */
const taskPageSizes = [10, 20, 50] as const
const taskPageSize = 20
const pageSizeOf = (query: TaskQuery): number => query.size ?? taskPageSize

/** 旧客户端的在办状态集合，含检测、审核及编制；不把「进行中」误当成单状态 3。 */
const ongoingStatuses = new Set(['3', '8', '10', '11', '12', '13', '14', '16', '17', '18', '19'])
/** 未确认服务端多状态分页前，固定按 20 条扫描、最多 100 页；界面换页大小不改变查询上限。 */
const ongoingScanPageSize = 20
const maxOngoingScanPages = 100

/** 待接取和已完成可走单状态过滤；全部及进行中的原始扫描始终限定检测。 */
function statusFor(view: TaskQuery['view']): string | null {
  return view === 'pending' ? '2' : view === 'completed' ? '4' : null
}

/** Renderer 只选已开放的视图、页码和受控页大小；业务类型和后端查询键由 Main 固定。 */
export function parseTaskQuery(input: unknown): TaskQuery | null {
  if (!isRecord(input) || Object.keys(input).length < 2 || Object.keys(input).length > 3 ||
      !Object.hasOwn(input, 'view') || !Object.hasOwn(input, 'page')) return null
  const view = taskViews.find(value => value === input.view)
  const page = input.page
  // 页大小可选，但只能取白名单里的值；缺 size 时沿用默认 20，与旧调用保持一致。
  const size = Object.hasOwn(input, 'size') ? input.size : taskPageSize
  const allowedSize = taskPageSizes.find(value => value === size)
  if (allowedSize === undefined) return null
  return view && typeof page === 'number' && Number.isSafeInteger(page) && page >= 0 &&
    page <= Math.floor(Number.MAX_SAFE_INTEGER / allowedSize) ? { view, page, size: allowedSize } : null
}

/** 验证单页基本边界及检测口径；页长完整性由单页查询或连续扫描各自核对。 */
function decodeTaskPage(body: unknown, query: TaskQuery): TaskPage {
  const value = record(body)
  const total = value.totalElements
  const content = rows(value.content)
  const size = pageSizeOf(query)
  // 总数变小可使末页有效变空，但本应有数据的空页和超过总数的行属于契约异常。
  if (typeof total !== 'number' || !Number.isSafeInteger(total) || total < 0 || content.length > size ||
      (content.length > 0 && query.page * size + content.length > total) ||
      (content.length === 0 && query.page * size < total)) return badResponse()
  const ids = new Set<string>()
  const status = statusFor(query.view)
  const mapped = content.map((entry): TaskRow => {
    const row = record(entry)
    const taskDetailId = requiredId(row.taskDetailId)
    const taskStatus = codeText(row.taskStatus) ?? badResponse()
    const checkBizType = codeText(row.checkBizType) ?? badResponse()
    // 不能把服务端没有正确筛选的行删掉再使用它的总数，否则翻页会产生假空页。
    if (ids.has(taskDetailId) || (status !== null && status !== taskStatus) || checkBizType !== detectionBizType) return badResponse()
    ids.add(taskDetailId)
    // 业务类型已在 Main 校验，页面无需接收它，更不需要维护业务类型枚举。
    return { taskDetailId, taskNo: requiredText(row.taskNo), taskName: requiredText(row.taskName),
      taskStatus, auditStatusDesc: text(row.auditStatusDesc), realSampleNo: text(row.realSampleNo),
      sampleName: text(row.sampleName),
      planStartDate: text(row.planStartDate), deliverDate: text(row.deliverDate) }
  })
  return { rows: mapped, total, page: query.page, size }
}

/** 在线与演示实现同一只读任务列表协议。只有 Main 向它传认证上下文，演示分支不需要 token。 */
export interface TaskSource {
  list(query: TaskQuery, token: string | null, signal: AbortSignal): Promise<TaskPage>
}

/**
 * 创建基于旧端 GET 契约的检测任务数据源；baseUrl 来自本机配置，构造时不访问网络。
 * 慢服务器上的列表读取默认有 60 秒时限，包含等待响应头和读取正文；测试可注入请求函数及更短的时限。
 */
export function createLimsTaskSource(baseUrl: string, request: typeof fetch = fetch, timeoutMs = 60_000): TaskSource {
  const get = createLimsReader(baseUrl, request, timeoutMs)

  /** 单页远端读取：固定检测类型和排序，按调用方指定的页大小请求。 */
  async function readPage(query: TaskQuery, token: string | null, signal: AbortSignal): Promise<TaskPage> {
    const params = new URLSearchParams()
    const status = statusFor(query.view)
    if (status !== null) params.set('taskStatus', status)
    params.set('page', String(query.page))
    params.set('checkBizType', detectionBizType)
    params.set('sort', 'id,desc')
    params.set('size', String(pageSizeOf(query)))
    return decodeTaskPage(await get(assignmentPath, params, token, signal), query)
  }

  /**
   * 旧端在同步后筛选进行中；这里按需遍历检测分页，不落盘，也不在单页筛完后沿用未过滤的总数。
   * 整次扫描共享时限与会话取消信号。逐页核对总数、长度及重叠，发现列表变动时明确让用户重试。
   */
  async function readOngoing(query: TaskQuery, token: string | null, signal: AbortSignal): Promise<TaskPage> {
    const deadline = AbortSignal.timeout(timeoutMs)
    const scanSignal = AbortSignal.any([signal, deadline])
    const size = pageSizeOf(query)
    const seen = new Set<string>()
    const matches: TaskRow[] = []
    try {
      const scanQuery: TaskQuery = { view: 'all', page: 0, size: ongoingScanPageSize }
      const first = await readPage(scanQuery, token, scanSignal)
      const pages = Math.ceil(first.total / ongoingScanPageSize)
      if (pages > maxOngoingScanPages) throw new ReadError('SCAN_LIMIT')
      for (let page = 0; page < Math.max(1, pages); page++) {
        const result = page === 0 ? first : await readPage({ ...scanQuery, page }, token, scanSignal)
        const expected = Math.min(ongoingScanPageSize, first.total - page * ongoingScanPageSize)
        if (result.total !== first.total || result.rows.length !== expected) throw new ReadError('LIST_CHANGED')
        for (const task of result.rows) {
          if (seen.has(task.taskDetailId)) throw new ReadError('LIST_CHANGED')
          seen.add(task.taskDetailId)
          if (ongoingStatuses.has(task.taskStatus)) matches.push(task)
        }
      }
      const offset = query.page * size
      return { rows: matches.slice(offset, offset + size), total: matches.length, page: query.page, size }
    } catch (error) {
      if (!signal.aborted && deadline.aborted && error instanceof ReadError && error.code === 'CANCELLED') {
        throw new ReadError('TIMEOUT')
      }
      throw error
    }
  }

  return {
    async list(query, token, signal) {
      if (query.view === 'ongoing') return readOngoing(query, token, signal)
      const result = await readPage(query, token, signal)
      // 合法末页可以不足一页；若总数缩小到当前页之外，只能返回空页。
      const expected = Math.min(result.size, Math.max(0, result.total - result.page * result.size))
      if (result.rows.length !== expected) return badResponse()
      return result
    }
  }
}

/** 离线演示用固定虚构数据，不访问配置服务器；待接取 21 条便于在本机验证翻页。 */
export const mockTaskSource: TaskSource = {
  async list(query) {
    const status = statusFor(query.view)
    // 提供待接取 21 条、已完成 3 条、进行中 3 条，后者含检测及审核状态。
    const all = Array.from({ length: 27 }, (_, index): TaskRow => ({
      taskDetailId: `demo-${index + 1}`, taskNo: `DEMO-${String(index + 1).padStart(3, '0')}`,
      taskName: `演示样品检测 ${index + 1}`, taskStatus: index < 21 ? '2' : index < 24 ? '4' : ['3', '10', '11'][index - 24],
      auditStatusDesc: null, realSampleNo: `YP-${String(index + 1).padStart(3, '0')}`,
      sampleName: `演示样品 ${index + 1}`, planStartDate: '2026-01-14', deliverDate: '2026-01-23'
    }))
    const filtered = query.view === 'ongoing' ? all.filter(row => ongoingStatuses.has(row.taskStatus))
      : status === null ? all : all.filter(row => row.taskStatus === status)
    const size = pageSizeOf(query)
    const offset = query.page * size
    return { rows: filtered.slice(offset, offset + size), total: filtered.length, page: query.page, size }
  }
}
