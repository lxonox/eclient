import { useRef, useState } from 'react'
import type { AuthAPI, AuthMode, SessionUser } from '../../../shared/auth'
import type { TaskAPI, TaskView } from '../../../shared/task'
import type { CheckItemAPI } from '../../../shared/check-item'
import { Avatar, Button, Layout, Menu, Space, message } from 'antd'
import {
  AppstoreOutlined,
  CheckCircleOutlined,
  InboxOutlined,
  LogoutOutlined,
  PlayCircleOutlined,
  SyncOutlined,
  UserOutlined
} from '@ant-design/icons'
import { TaskWorkbench } from '../task/Task'
import './HomePage.css'

const { Header, Sider, Content } = Layout

/** 四个任务视图的侧栏菜单：key 与 TaskView 一致，label 给中文，icon 只做视觉辅助。 */
const viewItems = [
  { key: 'ongoing', label: '进行中', icon: <PlayCircleOutlined /> },
  { key: 'pending', label: '待接取', icon: <InboxOutlined /> },
  { key: 'completed', label: '已完成', icon: <CheckCircleOutlined /> },
  { key: 'all', label: '全部任务', icon: <AppstoreOutlined /> }
]
/** 顶栏显示当前视图标题，与侧栏选中项保持一致。 */
const viewTitles: Record<TaskView, string> = {
  ongoing: '进行中', pending: '待接取', completed: '已完成', all: '全部任务'
}

/**
 * 已登录首页外壳：负责显示会话、退出、视图切换及装载工作台，不直接发任务 HTTP。
 * user 来自登录快照（包括当前科室）；mode 只区分文案，tasks 的在线或演示数据源由 Main 决定。
 * 任务视图切换放在左侧菜单，作为受控状态向下传给工作台。
 */
export function HomePage({ auth, task, checkItem, user, mode, onSignedOut }: {
  auth: AuthAPI; task: TaskAPI | undefined; checkItem: CheckItemAPI | undefined;
  user: SessionUser; mode: AuthMode; onSignedOut: () => void
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const pending = useRef(false)
  // 当前任务视图由外壳持有，切换时传给工作台重建列表；标签高亮与列表始终一致。
  const [view, setView] = useState<TaskView>('ongoing')
  // 每次点击视图菜单都加一。点当前视图（例如已经在「进行中」时再点一次）用来退出检测项。
  const [listNonce, setListNonce] = useState(0)
  const [messageApi, contextHolder] = message.useMessage()

  /** 等主进程确认本地会话已清理，再通知 AuthGate 切回登录表单。 */
  async function signOut() {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    setError(false)
    try {
      // 这里走桌面桥接，不调用后端注销接口。
      await auth.signOut()
      onSignedOut()
    } catch {
      // 没收到其成功确认就不切页，保留当前显示并提示重试。
      setError(true)
    } finally {
      // 无论成功或失败，都归还本次操作占用的按钮状态。
      pending.current = false
      setBusy(false)
    }
  }

  // 同步数据目前只占位：点击后给出一句话提示，不调用桌面桥。接入时在 TaskAPI 增加方法并在这里调用。
  function sync() {
    messageApi.info('同步数据暂未开放。')
  }

  // 桌面客户端骨架：左侧 Sider 放系统标识、视图导航与用户信息，右侧顶栏放当前视图标题、同步与退出，
  // 内容区只放工作台。点当前视图菜单项（如已在「进行中」）同样触发 listNonce，退出检测项回到列表。
  return (
    <Layout className="app-shell" aria-label="检测任务工作台">
      {contextHolder}
      <Sider className="app-sider" width={196} theme="light">
        <div className="sys-mark">LIMS 检测客户端</div>
        <Menu className="app-menu" theme="light" mode="inline"
          selectedKeys={[view]} items={viewItems}
          onClick={({ key }) => {
            setView(key as TaskView)
            setListNonce(current => current + 1)
          }} />
        {/* 用户信息是静态展示，放侧栏底部独立区域，与菜单分隔，不做成按钮或标签。 */}
        <div className="sider-user" title={`${user.displayName} · ${user.deptName}`}>
          <Avatar className="sider-user-avatar" size={32} icon={<UserOutlined />} />
          <div className="sider-user-meta">
            <div className="sider-user-name">{user.displayName}</div>
            <div className="sider-user-dept">{user.deptName}</div>
          </div>
        </div>
      </Sider>
      <Layout className="app-main">
        <Header className="top-bar">
          <div className="view-title">{viewTitles[view]}</div>
          {/* 顶栏只放功能键：同步（占位，接口未开放）与退出。 */}
          <Space size={12}>
            <Button size="small" icon={<SyncOutlined />} onClick={sync}>同步</Button>
            <Button size="small" icon={<LogoutOutlined />} loading={busy} onClick={() => void signOut()}>
              {busy ? '正在退出…' : '退出'}
            </Button>
          </Space>
        </Header>
        <Content className="app-content">
          {error && <p className="error workspace-alert" role="alert">退出未完成，请重试；也可关闭客户端清理会话。</p>}
          {task && checkItem
            ? <TaskWorkbench task={task} checkItem={checkItem} view={view} listNonce={listNonce} />
            : <p className="error workspace-alert" role="alert">任务功能未加载，请重启应用。</p>}
        </Content>
      </Layout>
    </Layout>
  )
}
