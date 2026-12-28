import assert from 'node:assert/strict'
import test from 'node:test'
import { isTrustedRendererUrl } from '../src/main/security/renderer-origin.ts'

const dev = 'http://127.0.0.1:5173/'
const built = 'file:///opt/Eclient/out/renderer/index.html'

test('allows only the configured loopback origin and entry path in development', () => {
  assert.equal(isTrustedRendererUrl(`${dev}#welcome`, dev), true)
  assert.equal(isTrustedRendererUrl('http://127.0.0.1:5174/', dev), false)
  assert.equal(isTrustedRendererUrl(`${dev}other`, dev), false)
  assert.equal(isTrustedRendererUrl('http://192.0.2.1/', 'http://192.0.2.1/'), false)
})

test('allows only the configured local renderer entry in a built app', () => {
  assert.equal(isTrustedRendererUrl(`${built}#welcome`, built), true)
  assert.equal(isTrustedRendererUrl('file:///opt/Eclient/out/renderer/other.html', built), false)
  assert.equal(isTrustedRendererUrl('https://example.test/', built), false)
  assert.equal(isTrustedRendererUrl('invalid URL', built), false)
})
