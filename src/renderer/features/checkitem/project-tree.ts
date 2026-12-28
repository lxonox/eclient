import type { ProjectRow } from '../../../shared/check-item'

/**
 * 把服务端平铺返回的检测项按 parent_id 还原成树。
 * 大项（parent_id 为空）也在返回数据里时成为根，小项（parent_id 指向大项）挂到其下；
 * 大项没有返回时，用返回的 parentName 合成一个分组。每个节点带自己的数据行（合成分组为 null）。
 */
interface ProjectNode { key: string; name: string; row: ProjectRow | null; children: ProjectNode[] }

function buildProjectTree(rows: ProjectRow[]): ProjectNode[] {
  // 先为每一行建立节点，再统一挂接，避免结果依赖服务端的返回顺序。
  const nodes = new Map<string, ProjectNode>()
  for (const row of rows) nodes.set(row.checkItemId, { key: `item:${row.checkItemId}`, name: row.name, row, children: [] })
  const groups = new Map<string, ProjectNode>()
  const roots: ProjectNode[] = []
  for (const node of nodes.values()) {
    const row = node.row as ProjectRow
    const parentId = row.parentId
    // 自指向的 parent_id 视作根，不能让节点成为自己的子节点。
    const parent = parentId && parentId !== row.checkItemId ? nodes.get(parentId) : undefined
    if (parent) { parent.children.push(node); continue }
    const unassigned = !parentId || parentId === '0'
    if (unassigned) { roots.push(node); continue }
    let group = groups.get(parentId)
    if (!group) {
      group = { key: `group:${parentId}`, name: row.parentName ?? '未分组', row: null, children: [] }
      groups.set(parentId, group); roots.push(group)
    }
    group.children.push(node)
  }
  // 互为父子的环状数据会让节点挂不进任何根；把它们提到根上，保证所有返回的检测项都能显示。
  const seen = new Set<ProjectNode>()
  const mark = (node: ProjectNode) => { if (seen.has(node)) return; seen.add(node); node.children.forEach(mark) }
  roots.forEach(mark)
  for (const node of nodes.values()) if (!seen.has(node)) { roots.push(node); mark(node) }
  return roots
}

/** 大项没有上级，表格里只作分组标题；小项才是带状态和操作的数据行。 */
function isGroupNode(node: ProjectNode): boolean {
  return !node.row || !node.row.parentId || node.row.parentId === '0'
}

/** 分组下的全部小项。更深的下级也摊平到同一组，不再显示成可展开的树。 */
function collectItems(node: ProjectNode): ProjectRow[] {
  const rows: ProjectRow[] = []
  for (const child of node.children) {
    if (child.row && !isGroupNode(child)) rows.push(child.row)
    rows.push(...collectItems(child))
  }
  return rows
}

/** 分组表的一行。大项是可折叠的标题，小项缩进排在它下面，不再显示小项数量。 */
export interface ItemLine {
  key: string
  kind: 'group' | 'item'
  name: string
  /** 小项所属大项；无分组的小项为空。折叠时用来判断要不要收起下方详情。 */
  groupKey: string | null
  /** 大项下面是否真有小项。没有小项的标题不可折叠。 */
  collapsible: boolean
  row: ProjectRow | null
}

/**
 * 每个大项先排一行标题。默认展开，折叠集合里的大项不再排出小项。
 * 小项没有自己的下级，所以只有大项这一层可以收起。
 */
export function toLines(rows: ProjectRow[], collapsed: ReadonlySet<string>): ItemLine[] {
  const lines: ItemLine[] = []
  const seen = new Set<string>()
  const pushItem = (row: ProjectRow, groupKey: string | null) => {
    if (seen.has(row.checkItemId)) return
    seen.add(row.checkItemId)
    lines.push({ key: `item:${row.checkItemId}`, kind: 'item', name: row.name, groupKey, collapsible: false, row })
  }
  for (const node of buildProjectTree(rows)) {
    if (isGroupNode(node)) {
      const items = collectItems(node)
      lines.push({ key: node.key, kind: 'group', name: node.name, groupKey: node.key,
        collapsible: items.length > 0, row: null })
      if (!collapsed.has(node.key)) items.forEach(row => pushItem(row, node.key))
      continue
    }
    if (node.row) pushItem(node.row, null)
    collectItems(node).forEach(row => pushItem(row, null))
  }
  return lines
}
