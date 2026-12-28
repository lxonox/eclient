import type { ProjectRow } from '../../../shared/check-item'

/** 实际检测项带原始行；回包未包含父项时，合成的分组只有标题。 */
interface ProjectNode { key: string; name: string; row: ProjectRow | null; children: ProjectNode[] }

function buildProjectTree(rows: ProjectRow[]) {
  // 先建节点再挂接，避免回包先列小项时找不到父项。
  const nodes = new Map<string, ProjectNode & { row: ProjectRow }>()
  for (const row of rows) nodes.set(row.checkItemId, { key: `item:${row.checkItemId}`, name: row.name, row, children: [] })
  const groups = new Map<string, ProjectNode>()
  const roots: ProjectNode[] = []
  for (const node of nodes.values()) {
    const { parentId, checkItemId, parentName } = node.row
    // 无父项或自指的记录先挂到根；自指不能生成以自己为父项的分组。
    if (!parentId || parentId === '0' || parentId === checkItemId) { roots.push(node); continue }
    const parent = nodes.get(parentId)
    if (parent) { parent.children.push(node); continue }
    let group = groups.get(parentId)
    if (!group) {
      group = { key: `group:${parentId}`, name: parentName ?? '未分组', row: null, children: [] }
      groups.set(parentId, group)
      roots.push(group)
    }
    group.children.push(node)
  }
  return { roots, nodes }
}

/** 大项只作标题。无父项的叶子如带检测字段，则保留为小项；全空又无子项时没有类型标记，沿用大项展示。 */
function isGroupRoot(node: ProjectNode): boolean {
  const row = node.row
  if (!row) return true
  if (row.parentId && row.parentId !== '0') return false
  return node.children.length > 0 || [row.status, row.username, row.recordCreatedAt, row.result].every(value => value == null)
}

/** 分组表的一行。大项是可折叠的标题，小项缩进排在它下面，不再显示小项数量。 */
export interface ItemLine {
  key: string
  kind: 'group' | 'item'
  name: string
  /** 小项所属大项；无分组时为空。折叠时据此清除组内小项的选中高亮。 */
  groupKey: string | null
  /** 大项下面是否真有小项。没有小项的标题不可折叠。 */
  collapsible: boolean
  row: ProjectRow | null
}

/** 默认展开大项；更深的小项也平铺在组内，不额外增加折叠层级。 */
export function toLines(rows: ProjectRow[], collapsed: ReadonlySet<string>): ItemLine[] {
  const lines: ItemLine[] = []
  const seen = new Set<ProjectNode>()
  const { roots, nodes } = buildProjectTree(rows)

  // 迭代更新访问记录，既不会在环上死循环，也不会因为层级异常深而消耗调用栈。
  const visitItems = (items: ProjectNode[], groupKey: string | null, visible: boolean) => {
    const stack = items.slice().reverse()
    while (stack.length) {
      const node = stack.pop()!
      if (seen.has(node)) continue
      seen.add(node)
      if (visible && node.row) {
        lines.push({ key: node.key, kind: 'item', name: node.name, groupKey, collapsible: false, row: node.row })
      }
      for (let i = node.children.length - 1; i >= 0; i--) stack.push(node.children[i])
    }
  }

  for (const node of roots) {
    if (!isGroupRoot(node)) { visitItems([node], null, true); continue }
    seen.add(node)
    lines.push({ key: node.key, kind: 'group', name: node.name, groupKey: node.key,
      collapsible: node.children.length > 0, row: null })
    // 已折叠的组也记录访问，避免它的小项被下方的兜底当作异常孤立项重新显示。
    visitItems(node.children, node.key, !collapsed.has(node.key))
  }
  // 环形父子关系挂不到正常根节点。保留为未分组小项，不虚构大项，也不重复渲染。
  for (const node of nodes.values()) if (!seen.has(node)) visitItems([node], null, true)
  return lines
}
