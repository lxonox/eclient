import assert from 'node:assert/strict'
import test from 'node:test'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { SessionService } from '../src/main/auth/session.ts'
import { verifyMock } from '../src/main/auth/lims-auth.ts'
import { createLimsTaskSource, mockTaskSource } from '../src/main/task/lims-task.ts'
import { TaskService } from '../src/main/task/task-service.ts'
import { createLimsCheckItemSource, mockCheckItemSource } from '../src/main/check-item/lims-check-item.ts'
import { CheckItemService } from '../src/main/check-item/check-item-service.ts'

const user = { userId: 'user', deptId: 'dept', deptName: '样例科室', displayName: '样例用户' }
const credentials = { username: 'test', password: 'fixture-password' }
const pending = { view: 'pending', page: 0 }
const failure = (code, retryable = false) => ({ ok: false, error: { code, retryable } })
const largeDetailId = '9007199254740997'
const largeTaskId = '9223372036854775807'
const largeCheckId = '9007199254740999'

async function signIn(session) {
  assert.equal((await session.signIn(credentials)).ok, true)
}

// 两个业务桥共用会话与失效通知，但走各自的数据源；HTTP 注入函数可同时服务两类接口。
function online(baseUrl, request, timeoutMs, onExpired) {
  const session = new SessionService('integration', async () => ({ ok: true, user, token: 'fixture-token' }))
  return {
    session,
    tasks: new TaskService(session, createLimsTaskSource(baseUrl, request, timeoutMs), onExpired),
    checkItems: new CheckItemService(session, createLimsCheckItemSource(baseUrl, request, timeoutMs), onExpired)
  }
}

// 原始 JSON 数字字面量不能经过 JSON.stringify(Number)，否则测试样本本身已失真。
function taskRows(page, total, taskStatus = '2', size = 20) {
  const count = Math.min(size, Math.max(0, total - page * size))
  const content = Array.from({ length: count }, (_, index) => `{"taskDetailId":${BigInt(largeDetailId) + BigInt(page * size + index)},"taskNo":"DEMO","taskName":"检测样品","taskStatus":${taskStatus},"checkBizType":2}`)
  return `{"totalElements":${total},"content":[${content.join(',')}]}`
}

test('M02 online list uses only confirmed filters, preserves IDs, and handles 0/20/21 rows', async t => {
  const observed = []
  let total = 21
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1')
    observed.push([req.method, req.url, req.headers.authorization])
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(taskRows(Number(url.searchParams.get('page')), total,
      url.searchParams.get('taskStatus') ?? '2', Number(url.searchParams.get('size'))))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections() }))
  const { tasks, session } = online(`http://127.0.0.1:${server.address().port}/lims`)
  assert.deepEqual(await tasks.list(pending), failure('AUTH_REQUIRED'))
  assert.equal(observed.length, 0)
  await signIn(session)
  const first = await tasks.list(pending)
  assert.equal(first.data.rows[0].taskDetailId, largeDetailId)
  assert.equal(first.data.rows[0].realSampleNo, null)
  assert.equal(first.data.rows.length, 20)
  assert.equal(first.data.total, 21)
  assert.equal((await tasks.list({ ...pending, page: 1 })).data.rows.length, 1)
  total = 20
  assert.deepEqual((await tasks.list({ ...pending, page: 1 })).data, { rows: [], total: 20, page: 1, size: 20 })
  total = 0
  assert.deepEqual((await tasks.list(pending)).data, { rows: [], total: 0, page: 0, size: 20 })
  await tasks.list({ view: 'completed', page: 0 })
  await tasks.list({ view: 'all', page: 0 })
  assert.deepEqual(observed[0], ['GET', '/lims/api/taskReportAssign?taskStatus=2&page=0&checkBizType=2&sort=id%2Cdesc&size=20', 'fixture-token'])
  assert.match(observed[4][1], /taskStatus=4/)
  assert.doesNotMatch(observed[5][1], /taskStatus=/)
  assert.doesNotMatch(JSON.stringify(first), /fixture-token|fixture-password/)
})

test('M02 page size switch passes a controlled size to the backend', async t => {
  const observed = []
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1')
    observed.push(url.searchParams.get('size'))
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(taskRows(0, 21, '2', Number(url.searchParams.get('size'))))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections() }))
  const { tasks, session } = online(`http://127.0.0.1:${server.address().port}/lims`)
  await signIn(session)
  const ten = await tasks.list({ ...pending, size: 10 })
  assert.equal(ten.data.size, 10)
  assert.equal(ten.data.rows.length, 10)
  assert.deepEqual(observed, ['10'])
})

test('M02 rejects short nonempty ordinary pages instead of showing an incomplete result', async () => {
  const { tasks, session } = online('https://fixture.test', async url => {
    const params = new URL(url).searchParams
    return Response.json({ totalElements: 22, content: [{
      taskDetailId: 'short-page', taskNo: 'T-1', taskName: '检测任务', taskStatus: params.get('taskStatus') ?? '3', checkBizType: 2
    }] })
  })
  await signIn(session)
  for (const view of ['all', 'pending', 'completed']) {
    for (const page of [0, 2]) {
      assert.deepEqual(await tasks.list({ view, page, size: 10 }), failure('BAD_RESPONSE'))
    }
  }
})

test('M02 pagination only accepts a controlled page size', async () => {
  const { tasks, session } = online('https://fixture.test', async () => assert.fail('unexpected request'))
  await signIn(session)
  for (const size of [9, 15, 100, 0, '10']) {
    assert.deepEqual(await tasks.list({ ...pending, size }), failure('INVALID_INPUT'))
  }
})

test('M02 ongoing filters every detection page before reporting its own total and pagination', async () => {
  // 混合待接取、完成、暂停和在办；按两层页码分别验证源数据扫描和筛选后的页边界。
  const statuses = ['2', ...Array(19).fill('3'), '4', '10', '11', '5']
  const requested = []
  const { tasks, session } = online('https://fixture.test', async url => {
    const params = new URL(url).searchParams
    assert.equal(params.get('checkBizType'), '2')
    assert.equal(params.has('taskStatus'), false)
    const page = Number(params.get('page'))
    requested.push(page)
    return Response.json({ totalElements: statuses.length,
      content: statuses.slice(page * 20, page * 20 + 20).map((taskStatus, index) => ({
        taskDetailId: String(page * 20 + index + 1), taskNo: 'FIX', taskName: '检测任务', taskStatus, checkBizType: 2
      })) })
  })
  await signIn(session)
  const first = await tasks.list({ view: 'ongoing', page: 0 })
  const second = await tasks.list({ view: 'ongoing', page: 1 })
  assert.equal(first.data.total, 21)
  assert.equal(first.data.rows.length, 20)
  assert.equal(first.data.rows.at(-1).taskStatus, '10')
  assert.deepEqual(second.data.rows.map(row => row.taskStatus), ['11'])
  assert.deepEqual(requested, [0, 1, 0, 1])
})

test('M02 ongoing scans the same dataset regardless of interface page size', async () => {
  const scanRequests = []
  const { tasks, session } = online('https://fixture.test', async url => {
    const params = new URL(url).searchParams
    const page = Number(params.get('page'))
    const size = Number(params.get('size'))
    scanRequests.push([page, size])
    return new Response(taskRows(page, 1001, '3', size))
  })
  await signIn(session)
  for (const size of [10, 20, 50]) {
    const result = await tasks.list({ view: 'ongoing', page: 1, size })
    assert.equal(result.ok, true)
    assert.equal(result.data.total, 1001)
    assert.equal(result.data.page, 1)
    assert.equal(result.data.size, size)
    assert.equal(result.data.rows.length, size)
    assert.equal(result.data.rows[0].taskDetailId, String(BigInt(largeDetailId) + BigInt(size)))
    assert.deepEqual(scanRequests.splice(0), Array.from({ length: 51 }, (_, page) => [page, 20]))
  }
})

test('M02 ongoing reports excessive or changing results rather than a false total', async () => {
  // 超上限只发首个请求；分页期间总数或行键发生变化则要求刷新，不显示部分结果。
  for (const [scenario, expected] of [['limit', 'SCAN_LIMIT'], ['change', 'LIST_CHANGED'], ['duplicate', 'LIST_CHANGED']]) {
    let calls = 0
    const { tasks, session } = online('https://fixture.test', async () => {
      const call = calls++
      if (scenario === 'limit') return new Response(taskRows(0, 2001, '3'))
      if (call === 0) return new Response(taskRows(0, 21, '3'))
      if (scenario === 'change') return new Response(taskRows(1, 22, '3'))
      return new Response(taskRows(0, 1, '3').replace('"totalElements":1', '"totalElements":21'))
    })
    await signIn(session)
    assert.deepEqual(await tasks.list({ view: 'ongoing', page: 0 }), failure(expected, expected === 'LIST_CHANGED'))
    assert.equal(calls, scenario === 'limit' ? 1 : 2)
  }
})

test('M02 offline login shows pagination and projects without an online authorization token', async () => {
  const session = new SessionService('mock', verifyMock)
  const tasks = new TaskService(session, mockTaskSource)
  const checkItems = new CheckItemService(session, mockCheckItemSource)
  assert.equal((await session.signIn({ username: 'demo', password: 'demo' })).ok, true)
  assert.equal((await tasks.list(pending)).data.total, 21)
  assert.equal((await tasks.list({ ...pending, page: 1 })).data.rows.length, 1)
  assert.equal((await tasks.list({ view: 'completed', page: 0 })).data.total, 3)
  assert.equal((await checkItems.projects({ taskDetailId: 'demo-1' })).data[0].name, '演示性能检测')
  assert.equal((await checkItems.sources({ taskDetailId: 'demo-1', checkItemId: 'demo-check' })).data.history[0].hasRecord, true)
})

test('M02 rejects invalid IPC inputs before any HTTP request', async () => {
  const { tasks, checkItems, session } = online('https://fixture.test', async () => assert.fail('unexpected request'))
  await signIn(session)
  for (const input of [null, [], {}, { view: 'unknown-view', page: 0 }, { ...pending, page: -1 },
    { ...pending, page: '0' }, { ...pending, page: Number.MAX_SAFE_INTEGER }, { ...pending, size: 99 }]) {
    assert.deepEqual(await tasks.list(input), failure('INVALID_INPUT'))
  }
  for (const taskDetailId of ['../22', '%2f', 9, '', 'http://fixture.test']) {
    assert.deepEqual(await checkItems.projects({ taskDetailId }), failure('INVALID_INPUT'))
  }
  assert.deepEqual(await checkItems.sources({ taskDetailId: 'valid', checkItemId: 'x', taskId: 'bypass-input' }), failure('INVALID_INPUT'))
})

test('M02 handles 403, bad responses, redirects and service errors without losing the session', async () => {
  const invalid = [
    [403, '', 'FORBIDDEN'], [302, '', 'BAD_RESPONSE'], [503, '', 'SERVICE_UNAVAILABLE'], [429, '', 'SERVICE_UNAVAILABLE'],
    [200, '{}', 'BAD_RESPONSE'], [200, '{"totalElements":3,"content":[]}', 'BAD_RESPONSE'],
    [200, taskRows(0, 1, '4'), 'BAD_RESPONSE'], [200, taskRows(0, 1).replace('"checkBizType":2','"checkBizType":1'), 'BAD_RESPONSE'],
    [200, taskRows(0, 1).replace(largeDetailId, '2.5'), 'BAD_RESPONSE'], [200, ' '.repeat(1_048_577), 'BAD_RESPONSE']
  ]
  for (const [status, body, code] of invalid) {
    const { tasks, session } = online('https://fixture.test', async (_, options) => {
      assert.equal(options.redirect, 'manual')
      return new Response(body, { status, headers: { Location: 'https://other.test' } })
    })
    await signIn(session)
    assert.deepEqual(await tasks.list(pending), failure(code, code === 'SERVICE_UNAVAILABLE'))
    assert.deepEqual(session.getState().user, user)
  }
})

test('M02 defaults to 60 seconds per request and treats a slow response body as a retryable timeout', async t => {
  // 接管定时信号以核对默认值，在读取正文时触发超时，不必让测试实际等待一分钟。
  const timer = new AbortController()
  const timeout = t.mock.method(AbortSignal, 'timeout', () => timer.signal)
  const { tasks, session } = online('https://fixture.test', async (_, { signal }) =>
    new Response(new ReadableStream({
      start(controller) {
        signal.addEventListener('abort', () => controller.error(signal.reason), { once: true })
      }
    })))
  await signIn(session)
  const reading = tasks.list(pending)
  assert.deepEqual(timeout.mock.calls.map(call => call.arguments), [[60_000]])
  timer.abort(new DOMException('Fixture timeout', 'TimeoutError'))
  assert.deepEqual(await reading, failure('TIMEOUT', true))
  assert.deepEqual(session.getState().user, user)
})

test('M02 current 401 expires once; a late 401 from the old login cannot expire a new session', async () => {
  const pendingResponses = []
  let notifications = 0
  const { tasks, session } = online('https://fixture.test', async (_, options) =>
    new Promise(resolve => pendingResponses.push({ resolve, signal: options.signal })), undefined, () => { notifications++ })
  await signIn(session)
  const old = tasks.list(pending)
  session.signOut()
  assert.equal(pendingResponses[0].signal.aborted, true)
  await signIn(session)
  pendingResponses.shift().resolve(new Response('', { status: 401 }))
  assert.deepEqual(await old, failure('CANCELLED'))
  assert.deepEqual(session.getState().user, user)
  assert.equal(notifications, 0)
  const current = tasks.list(pending)
  const concurrent = tasks.list(pending)
  pendingResponses[0].resolve(new Response('', { status: 401 }))
  assert.deepEqual(await current, failure('AUTH_REQUIRED'))
  assert.equal(pendingResponses[1].signal.aborted, true)
  pendingResponses[1].resolve(new Response(taskRows(0, 1)))
  assert.deepEqual(await concurrent, failure('CANCELLED'))
  assert.equal(session.getState().user, null)
  assert.equal(notifications, 1)
})

test('M02 maps task, project, history and cover without guessing the latest file or exposing storage IDs', async () => {
  const observed = []
  const { checkItems, session } = online('https://fixture.test/lims', async url => {
    const parsed = new URL(url)
    observed.push(parsed.pathname + parsed.search)
    if (parsed.pathname.endsWith('/taskReportAssign')) return new Response(`{"totalElements":1,"content":[{"taskDetailId":${largeDetailId},"taskId":${largeTaskId},"id":9007199254740995,"checkBizType":2}]}`)
    if (parsed.pathname.endsWith(`/${largeTaskId}`)) return new Response(`[{"checkItemId":${largeCheckId},"parentCheckItemId":${largeTaskId},"parentCheckItem":"样例组","checkItem":"测量","username":"fixture-user","itemStatus":2,"localStorageHisList":[{"createTime":"2026-02-03 08:30:00","checkItemResult":"合格"},{"createTime":"2026-02-04 09:00:00","checkItemResult":"不合格"}]},{"checkItemId":"no-history","checkItem":"无记录小项","localStorageHisList":[]}]`)
    if (parsed.pathname.endsWith('/toolLocalStorageHis')) return new Response('{"content":[{"recordStorageId":9007199254740993,"reportStorageId":"0","itemStatus":2}]}')
    if (parsed.pathname.endsWith('/queryCoverBindCheckItem')) return new Response(`[{"checkItemId":${largeCheckId},"coverId":${largeTaskId},"prepareStatus":1}]`)
    assert.fail(`unexpected request: ${parsed.pathname}`)
  })
  await signIn(session)
  // 小项时间与结果仅来自回包首条记录，不猜最新版本；没有记录的小项保持空值。
  assert.deepEqual((await checkItems.projects({ taskDetailId: largeDetailId })).data, [{ checkItemId: largeCheckId,
    name: '测量', parentId: largeTaskId, parentName: '样例组', username: 'fixture-user', status: '2', recordCreatedAt: '2026-02-03 08:30:00', result: '合格' },
  { checkItemId: 'no-history', name: '无记录小项', parentId: null, parentName: null, username: null, status: null, recordCreatedAt: null, result: null }])
  const result = await checkItems.sources({ taskDetailId: largeDetailId, checkItemId: largeCheckId })
  assert.deepEqual(result.data, { history: [{ createdAt: null, status: '2', hasRecord: true, hasReport: false }],
    covers: [{ coverId: largeTaskId, status: '1' }] })
  assert.deepEqual(await checkItems.sources({ taskDetailId: largeDetailId, checkItemId: 'another' }), failure('NOT_FOUND'))
  assert.equal(observed.filter(path => path.includes('/toolLocalStorageHis')).length, 1)
  assert.ok(observed.includes(`/lims/api/taskReportAssign?taskDetailId=${largeDetailId}`))
  assert.ok(observed.includes(`/lims/api/toolLocalStorageHis?checkItemId=${largeCheckId}&type=2&taskId=${largeTaskId}`))
  assert.ok(observed.includes(`/lims/api/taskItems/queryCoverBindCheckItem?checkItemId=${largeCheckId}&taskId=${largeTaskId}`))
  assert.doesNotMatch(JSON.stringify(result), /9007199254740993|recordStorageId/)
})

test('M02 project and source lookups require an explicit detection assignment', async () => {
  // 页面可以直接提交任务详情 ID，必须在走项目、历史和封面接口前再次核对检测类型。
  for (const [fields, expected] of [[{ checkBizType: 99 }, 'NOT_FOUND'], [{}, 'BAD_RESPONSE']]) {
    let requested = 0
    const { checkItems, session } = online('https://fixture.test', async url => {
      requested++
      assert.match(url, /taskReportAssign\?taskDetailId=/)
      return Response.json({ totalElements: 1, content: [{ taskDetailId: largeDetailId, id: 'assign', taskId: largeTaskId, ...fields }] })
    })
    await signIn(session)
    assert.deepEqual(await checkItems.projects({ taskDetailId: largeDetailId }), failure(expected))
    assert.deepEqual(await checkItems.sources({ taskDetailId: largeDetailId, checkItemId: largeCheckId }), failure(expected))
    assert.equal(requested, 2)
    assert.deepEqual(session.getState().user, user)
  }
})

test('M02 handles empty and ambiguous task mappings without guessing a project request', async () => {
  const id = { taskDetailId: largeDetailId }
  for (const [total, content, expected] of [[0, [], 'NOT_FOUND'], [2, [id], 'AMBIGUOUS'], [2, [id, id], 'AMBIGUOUS']]) {
    let called = 0
    const { checkItems, session } = online('https://fixture.test', async () => {
      called++
      return Response.json({ totalElements: total, content })
    })
    await signIn(session)
    assert.deepEqual(await checkItems.projects(id), failure(expected))
    assert.equal(called, 1)
  }
})
