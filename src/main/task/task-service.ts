import type { ReadResult } from '../../shared/result.ts'
import type { TaskPage } from '../../shared/task.ts'
import type { SessionService } from '../auth/session.ts'
import { failure, runWithSession } from '../lims/client.ts'
import { parseTaskQuery, type TaskSource } from './lims-task.ts'

/** 任务桥的服务端：校验视图、页码与受控页大小，在有效会话内只读任务列表。 */
export class TaskService {
  private readonly session: SessionService
  private readonly source: TaskSource
  private readonly onExpired: () => void

  constructor(session: SessionService, source: TaskSource, onExpired: () => void = () => {}) {
    this.session = session
    this.source = source
    this.onExpired = onExpired
  }

  /** 接收 IPC 页码和视图；条件无效时立即返回，不发 HTTP。 */
  list(input: unknown): Promise<ReadResult<TaskPage>> {
    const query = parseTaskQuery(input)
    if (!query) return Promise.resolve(failure('INVALID_INPUT'))
    return runWithSession(this.session, this.onExpired, (token, signal) => this.source.list(query, token, signal))
  }
}
