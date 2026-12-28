import assert from 'node:assert/strict'
import test from 'node:test'
import { createServer } from 'node:http'
import { mkdirSync, mkdtempSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { once } from 'node:events'
import { createLimsVerifier, verifyMock } from '../src/main/auth/lims-auth.ts'
import { SessionService } from '../src/main/auth/session.ts'
import { LIMS_CONFIG_FILENAME, loadLimsConfig, resolveLimsUrl } from '../src/main/config/lims-config.ts'

const credentials = { username: 'fixture-user', password: ' fixture-pass ' }
const reply = '{"token":"fixture-token","user":{"user":{"id":9007199254740997,"dept":{"id":9223372036854775807,"name":"样例科室"}}}}'
const expectedUser = { userId: '9007199254740997', deptId: '9223372036854775807', deptName: '样例科室', displayName: 'fixture-user' }

test('uses local demo login in both modes when config.json is missing or has no server address', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'eclient-auth-demo-'))
  t.after(() => rmdirSync(dir))
  const file = join(dir, LIMS_CONFIG_FILENAME)
  for (const packaged of [false, true]) {
    const config = loadLimsConfig(dir, { packaged })
    assert.deepEqual(config, { mode: 'mock' })
    const service = new SessionService(config.mode, verifyMock)
    assert.equal((await service.signIn({ username: 'demo', password: 'demo' })).ok, true)
    try {
      for (const contents of ['{}', '{"baseUrl":""}', '{"baseUrl":"  "}', '{"username":"fixture-user"}']) {
        writeFileSync(file, contents)
        assert.deepEqual(loadLimsConfig(dir, { packaged }), { mode: 'mock' })
      }
    } finally {
      unlinkSync(file)
    }
  }
})

test('uses a valid config.json address for online login and does not hide invalid configuration', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'eclient-auth-config-'))
  t.after(() => rmdirSync(dir))
  const file = join(dir, LIMS_CONFIG_FILENAME)
  const packaged = { packaged: true }
  writeFileSync(file, '\uFEFF{"baseUrl":"https://local.example.test:8443/lims/","username":" fixture-user "}')
  try {
    const expected = {
      mode: 'integration', source: 'local', baseUrl: 'https://local.example.test:8443/lims', suggestedUsername: 'fixture-user'
    }
    assert.deepEqual(loadLimsConfig(dir, packaged), expected)
    assert.deepEqual(loadLimsConfig(dir), expected)
    for (const url of ['not-a-url', 'https://user:pass@example.test', 'https://example.test/?unexpected=true']) {
      writeFileSync(file, JSON.stringify({ baseUrl: url }))
      assert.deepEqual(loadLimsConfig(dir, packaged), { mode: 'unavailable', issue: 'invalid-base' })
    }
    for (const value of ['{"password":"ignored"}', '{"baseUrl":null}', '{"allowInsecureHttp":"true"}', '[]', 'null']) {
      writeFileSync(file, value)
      assert.deepEqual(loadLimsConfig(dir, packaged), { mode: 'unavailable', issue: 'invalid-fields' })
    }
    writeFileSync(file, '{"baseUrl":')
    assert.deepEqual(loadLimsConfig(dir, packaged), { mode: 'unavailable', issue: 'invalid-json' })
    writeFileSync(file, '{"baseUrl":"http://local.example.test"}')
    assert.deepEqual(loadLimsConfig(dir), { mode: 'unavailable', issue: 'http-disabled' })
    writeFileSync(file, '{"baseUrl":"http://local.example.test", "allowInsecureHttp":true}')
    assert.equal(loadLimsConfig(dir).mode, 'integration')
    assert.deepEqual(loadLimsConfig(dir, packaged), { mode: 'unavailable', issue: 'https-required' })
  } finally {
    unlinkSync(file)
  }
  mkdirSync(file)
  try {
    assert.deepEqual(loadLimsConfig(dir, packaged), { mode: 'unavailable', issue: 'unreadable' })
  } finally {
    rmdirSync(file)
  }
})

test('resolves module paths under the configured proxy prefix and encodes query parameters', () => {
  const base = 'https://example.test:8443/lims/'
  assert.equal(resolveLimsUrl(base, '/auth/clientLogin'), 'https://example.test:8443/lims/auth/clientLogin')
  assert.equal(resolveLimsUrl(base, '/api/tasks', new URLSearchParams({ name: 'a & b' })),
    'https://example.test:8443/lims/api/tasks?name=a+%26+b')
  for (const route of ['https://other.test/login', '//other.test/login', '/\\other.test', '/a/../login', '/%2e%2e/login', '/a%2fb', '/a?b=c']) {
    assert.throws(() => resolveLimsUrl(base, route), TypeError)
  }
})

test('publishes only the username hint without attempting to log in', () => {
  const service = new SessionService('integration', () => assert.fail('unexpected login'), 'fixture-user', { source: 'local' })
  assert.deepEqual(service.getState(), {
    mode: 'integration', user: null, suggestedUsername: 'fixture-user', configStatus: { source: 'local' }
  })
})

test('uses the legacy HTTP contract against a local test server and returns no token to the UI', async (t) => {
  let observed
  const server = createServer(async (req, res) => {
    let body = ''
    for await (const part of req) body += part
    observed = { method: req.method, path: req.url, contentType: req.headers['content-type'], data: JSON.parse(body) }
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(reply)
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => new Promise((resolve) => { server.close(resolve); server.closeAllConnections() }))
  const dir = mkdtempSync(join(tmpdir(), 'eclient-auth-online-'))
  const file = join(dir, LIMS_CONFIG_FILENAME)
  t.after(() => { unlinkSync(file); rmdirSync(dir) })
  writeFileSync(file, JSON.stringify({ baseUrl: `http://127.0.0.1:${server.address().port}/lims`, allowInsecureHttp: true }))
  const config = loadLimsConfig(dir)
  assert.equal(config.mode, 'integration')
  const url = resolveLimsUrl(config.baseUrl, '/auth/clientLogin')
  const service = new SessionService(config.mode, createLimsVerifier(url))
  assert.deepEqual(await service.signIn(credentials), { ok: true, user: expectedUser })
  assert.deepEqual(observed, { method: 'POST', path: '/lims/auth/clientLogin', contentType: 'application/json', data: credentials })
  assert.deepEqual(service.getState(), { mode: 'integration', user: expectedUser })
  service.signOut()
  assert.deepEqual(service.getState(), { mode: 'integration', user: null })
})

test('distinguishes rejected, forbidden, malformed and unavailable responses', async () => {
  const signal = new AbortController().signal
  for (const [status, body, code] of [
    [401, '', 'REJECTED'], [403, '', 'FORBIDDEN'], [503, '', 'SERVICE_UNAVAILABLE'],
    [200, '{"message":"invalid"}', 'REJECTED'], [200, '<html>', 'BAD_RESPONSE'],
    [200, '{"token":"test"}', 'BAD_RESPONSE'], [200, 'x'.repeat(1_048_577), 'BAD_RESPONSE'],
    [307, '', 'BAD_RESPONSE']
  ]) {
    const verify = createLimsVerifier('https://example.test', async (_, options) => {
      assert.equal(options.redirect, 'manual')
      return new Response(body, { status })
    })
    assert.deepEqual(await verify(credentials, signal), { ok: false, code })
  }
  const network = createLimsVerifier('https://example.test', async () => { throw new Error('failed') })
  assert.deepEqual(await network(credentials, signal), { ok: false, code: 'NETWORK' })
})

test('times out on the request and while reading the response body', async () => {
  const signal = new AbortController().signal
  const socket = createLimsVerifier('https://example.test', async (_, options) => {
    await once(options.signal, 'abort')
    throw options.signal.reason
  }, 10)
  const keepAlive = setInterval(() => {}, 100)
  try {
    assert.deepEqual(await socket(credentials, signal), { ok: false, code: 'TIMEOUT' })
    const slowBody = createLimsVerifier('https://example.test', async (_, options) => new Response(new ReadableStream({
      start(controller) {
        options.signal.addEventListener('abort', () => controller.error(options.signal.reason), { once: true })
      }
    })), 10)
    assert.deepEqual(await slowBody(credentials, signal), { ok: false, code: 'TIMEOUT' })
  } finally {
    clearInterval(keepAlive)
  }
})

test('mock credentials, invalid input and cancellation do not leak a session', async () => {
  const mock = new SessionService('mock', verifyMock)
  assert.deepEqual(await mock.signIn([]), { ok: false, code: 'INVALID_INPUT' })
  assert.deepEqual(await mock.signIn(credentials), { ok: false, code: 'REJECTED' })
  assert.equal((await mock.signIn({ username: ' demo ', password: 'demo' })).ok, true)
  assert.deepEqual(await mock.signIn(credentials), { ok: false, code: 'BUSY' })
  const unavailable = new SessionService('unavailable', verifyMock)
  assert.deepEqual(await unavailable.signIn(credentials), { ok: false, code: 'NOT_CONFIGURED' })

  let finish
  const service = new SessionService('integration', () => new Promise((resolve) => { finish = resolve }))
  const pending = service.signIn(credentials)
  assert.deepEqual(await service.signIn(credentials), { ok: false, code: 'BUSY' })
  service.signOut()
  finish({ ok: true, token: 'late-token', user: expectedUser })
  assert.deepEqual(await pending, { ok: false, code: 'CANCELLED' })
  assert.equal(service.getState().user, null)
})
