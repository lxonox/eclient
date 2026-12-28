import assert from 'node:assert/strict'
import test from 'node:test'
import { toLines } from '../src/renderer/features/checkitem/project-tree.ts'

const row = (checkItemId, parentId, fields = {}) => ({
  checkItemId, name: checkItemId, parentId, parentName: null,
  username: null, status: null, recordCreatedAt: null, result: null, ...fields
})

test('检测大项只生成标题，小项保留完整数据并按组折叠', () => {
  const small = row('小项', '大项', { status: '2', username: 'fixture-user', recordCreatedAt: '2026-12-28 09:00', result: '合格' })
  const deep = row('更深小项', '小项')
  const rows = [small, deep, row('大项', null), row('空大项', '0')]
  const [group, item, nestedItem, emptyGroup] = toLines(rows, new Set())
  assert.deepEqual(group, { key: 'item:大项', kind: 'group', name: '大项', groupKey: 'item:大项', collapsible: true, row: null })
  assert.equal(item.row, small)
  assert.equal(nestedItem.row, deep)
  assert.equal(nestedItem.groupKey, group.key)
  assert.equal(emptyGroup.kind, 'group')
  assert.equal(emptyGroup.row, null)
  assert.equal(emptyGroup.collapsible, false)
  assert.deepEqual(toLines(rows, new Set([group.key])), [group, emptyGroup])
})

test('缺失父项时合成标题，带检测字段的无父小项保留原始行', () => {
  const grouped = row('小项', '缺失的父项', { parentName: '理化检测' })
  const standalone = row('独立小项', null, { status: '0' })
  const standaloneZero = row('独立小项二', '0', { username: 'fixture-user' })
  const [group, item, first, second] = toLines([grouped, standalone, standaloneZero], new Set())
  assert.equal(group.name, '理化检测')
  assert.equal(group.kind, 'group')
  assert.equal(group.row, null)
  assert.equal(item.groupKey, group.key)
  assert.equal(item.row, grouped)
  for (const [line, original] of [[first, standalone], [second, standaloneZero]]) {
    assert.equal(line.kind, 'item')
    assert.equal(line.groupKey, null)
    assert.equal(line.row, original)
  }
})

test('循环父子关系与自指不生成假大项，每条原始记录只显示一次', () => {
  const rows = [row('下级', '环一'), row('环一', '环二'), row('自指', '自指'), row('环二', '环一')]
  const lines = toLines(rows, new Set())
  assert.equal(lines.length, rows.length)
  assert.deepEqual(new Set(lines.map(line => line.row)), new Set(rows))
  assert.ok(lines.every(line => line.kind === 'item' && line.groupKey === null))
})
