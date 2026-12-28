import type { ReadResult } from '../../shared/result.ts'
import type { ProjectRow, ProjectSources } from '../../shared/check-item.ts'
import type { SessionService } from '../auth/session.ts'
import { failure, runWithSession, validId } from '../lims/client.ts'
import { isRecord } from '../lims/response.ts'
import type { CheckItemSource } from './lims-check-item.ts'

/** 检测项桥的服务端：校验公开 ID，在有效会话内只读检测项与来源，并核对归属。 */
export class CheckItemService {
  private readonly session: SessionService
  private readonly source: CheckItemSource
  private readonly onExpired: () => void

  constructor(session: SessionService, source: CheckItemSource, onExpired: () => void = () => {}) {
    this.session = session
    this.source = source
    this.onExpired = onExpired
  }

  /** 项目入口只接受任务详情 ID；拒绝页面自带的内部 taskId、链接或其他参数。 */
  projects(input: unknown): Promise<ReadResult<ProjectRow[]>> {
    if (!isRecord(input) || Object.keys(input).length !== 1 || !Object.hasOwn(input, 'taskDetailId') || !validId(input.taskDetailId)) {
      return Promise.resolve(failure('INVALID_INPUT'))
    }
    const query = { taskDetailId: input.taskDetailId }
    return runWithSession(this.session, this.onExpired, (token, signal) => this.source.projects(query, token, signal))
  }

  /** 历史和封面需要任务与检测项的组合；这里校验输入形状，数据源再核实归属。 */
  sources(input: unknown): Promise<ReadResult<ProjectSources>> {
    if (!isRecord(input) || Object.keys(input).length !== 2 || !Object.hasOwn(input, 'taskDetailId') ||
        !Object.hasOwn(input, 'checkItemId') || !validId(input.taskDetailId) || !validId(input.checkItemId)) {
      return Promise.resolve(failure('INVALID_INPUT'))
    }
    const query = { taskDetailId: input.taskDetailId, checkItemId: input.checkItemId }
    return runWithSession(this.session, this.onExpired, (token, signal) => this.source.sources(query, token, signal))
  }
}
