import { memo, useEffect, useMemo } from 'react'
import {
  Background,
  BackgroundVariant,
  Handle,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useNodesState,
  useReactFlow,
  useViewport,
  type Edge,
  type Node,
  type NodeProps,
} from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import {
  ChevronsDownUp,
  ChevronsUpDown,
  Minus,
  Plus,
  Scan,
  Network,
  Folder,
  ListTree,
  CornerDownRight,
} from 'lucide-react'
import {
  type Tree,
  type Item,
  visibleStates,
  kindLabel,
  stateLabel,
  type rollup,
  type progress,
} from '../../packages/shared/model'
import { Badge, Person, Prerequisites } from './ui'
import { useBranchFolds } from './useBranchFolds'

const colors = {
  doing: '#8f85f6',
  done: '#6cc8ac',
  awaiting_verification: '#469cce',
  paused: '#e3a771',
  candidate: '#c7a34b',
  todo: '#bbc3d4',
  discarded: '#aaa',
}
interface Props {
  root: Item
  focus?: { id: number }
  tree: Tree
  visible: Set<number>
  scores: ReturnType<typeof rollup>['scores']
  open: (i: Item) => void
  add?: (i: Item) => void
}
type CardData = {
  tree: Tree
  item: Item
  score: ReturnType<typeof progress>
  root: boolean
  left: boolean
  children: number
  folded: boolean
  toggle: () => void
  add?: (i: Item) => void
}
type CardNode = Node<CardData, 'card'>
function EpicFold({ data, onCard = false }: { data: CardData; onCard?: boolean }) {
  if (data.item.kind !== 'work' || !data.children) return null
  const label = data.folded ? '한 단계 펼치기' : '전체 접기'
  const Icon = data.folded ? ChevronsUpDown : ChevronsDownUp
  return (
    <button
      className="epic-fold nodrag"
      aria-expanded={!data.folded}
      aria-label={onCard ? data.item.title + ' ' + label : label}
      title={data.folded ? '에픽 바로 아래의 그룹과 작업만 펼치기' : '에픽 아래 모든 가지 접기'}
      onClick={(event) => {
        event.stopPropagation()
        data.toggle()
      }}
    >
      <Icon size={15} />
      {label}
    </button>
  )
}

const TaskCard = memo(function TaskCard({ data }: NodeProps<CardNode>) {
  const { item, tree, score, root, left, children, folded, toggle, add } = data
  const group = item.kind !== 'task'
  return (
    <div
      className={`graph-card ${root ? 'root-card' : group ? 'folder-card ' + item.kind : item.status} ${left ? 'left' : 'right'}`}
    >
      <Handle type="target" position={left ? Position.Right : Position.Left} />
      {root && <Handle id="l" type="source" position={Position.Left} />}
      <Handle id="r" type="source" position={left ? Position.Left : Position.Right} />
      <div className="card-meta">
        {root || group ? (
          <span className="card-kind">
            {item.kind === 'group' ? <Folder size={15} /> : <Network size={15} />}
            {kindLabel[item.kind]}
          </span>
        ) : (
          <Badge status={item.status} />
        )}
        <Prerequisites item={item} tree={tree} />
        {!root && <small>#{item.id}</small>}
        {root && <EpicFold data={data} onCard />}
        {root && add && (
          <button
            className="round nodrag"
            aria-label="하위 항목 추가"
            onClick={(e) => {
              e.stopPropagation()
              add(item)
            }}
          >
            <Plus size={15} />
          </button>
        )}
      </div>
      <div className="card-name" title={item.title}>
        {item.title}
      </div>
      {group ? (
        <div className="graph-progress">
          <span className="meter">
            <i style={{ width: score.percent + '%' }} />
          </span>
          <span>
            {score.done}/{score.total} 완료
          </span>
        </div>
      ) : (
        <div className="card-bottom">
          <Person who={item.assignee} />
          {children > 0 && (
            <span className="subs">
              <ListTree size={14} />
              {score.done}/{score.total}
            </span>
          )}
        </div>
      )}
      {!root && children > 0 && (
        <button
          className="fold nodrag"
          aria-expanded={!folded}
          aria-label={item.title + (folded ? ' 하위 작업 펼치기' : ' 하위 작업 접기')}
          onClick={(e) => {
            e.stopPropagation()
            toggle()
          }}
          title={folded ? '바로 아래 한 단계만 펼치기' : '하위 작업 접기'}
        >
          {folded ? <Plus size={13} /> : <Minus size={13} />}
        </button>
      )}
    </div>
  )
})
const types = { card: TaskCard }
function layout(
  { root, tree, visible, add, scores }: Props,
  folds: Set<number>,
  toggle: (id: number) => void,
) {
  const children = (i: Item) => tree.under(i.id).filter((c) => visible.has(c.id))
  const expandedChildren = (item: Item) => (folds.has(item.id) ? [] : children(item))
  const source = [root]
  const heights = new Map<number, number>()
  // Work bottom-up; no recursive calls or hard cap on the tree depth.
  for (let i = 0; i < source.length; i++) source.push(...expandedChildren(source[i]))
  for (let i = source.length - 1; i >= 0; i--) {
    const item = source[i]
    const sum = expandedChildren(item).reduce((s, c) => s + heights.get(c.id)!, 0)
    heights.set(item.id, Math.max(1, sum))
  }
  // Keep related tasks together while balancing the two sides of the map.
  const first = expandedChildren(root)
  let pivot = first.length < 2 ? 0 : Math.ceil(first.length / 2)
  if (first.length > 2) {
    let cost = Infinity
    let acc = 0
    for (let i = 0; i < first.length - 1; i++) {
      acc += heights.get(first[i].id)!
      const imbalance = Math.abs(heights.get(root.id)! - 2 * acc)
      if (imbalance < cost) {
        cost = imbalance
        pivot = i + 1
      }
    }
  }
  const nodes: CardNode[] = [],
    edges: Edge[] = []
  const queue = [{ item: root, level: 0, mid: 0 }]
  function branch(group: Item[], level: number, mid: number) {
    const size = group.reduce((sum, n) => sum + heights.get(n.id)!, 0)
    let start = mid - size * 75
    for (const n of group) {
      const span = heights.get(n.id)! * 150
      queue.push({ item: n, level, mid: start + span / 2 })
      start += span
    }
  }
  for (let i = 0; i < queue.length; i++) {
    const { item, level, mid } = queue[i]
    const left = level < 0,
      center = !level
    const folded = folds.has(item.id)
    const subs = children(item)
    nodes.push({
      id: String(item.id),
      type: 'card',
      position: { x: level * 285 - (center ? 112 : 100), y: mid - (center ? 63 : 55) },
      ariaLabel: item.title,
      data: {
        item,
        tree,
        score: scores.get(item.id)!,
        root: center,
        left,
        children: subs.length,
        folded,
        toggle: () => toggle(item.id),
        add,
      },
    })
    if (!center) {
      edges.push({
        id: 'edge' + item.id,
        source: String(item.parentId),
        target: String(item.id),
        sourceHandle: level === -1 ? 'l' : 'r',
        type: 'default',
        style: {
          stroke: item.kind === 'group' ? '#a39ae8' : colors[item.status],
          strokeWidth: 2.1,
          strokeDasharray: item.status === 'candidate' ? '5 5' : undefined,
        },
      })
      if (!folded) branch(subs, level + (left ? -1 : 1), mid)
    } else if (!folded) {
      branch(subs.slice(0, pivot), -1, mid)
      branch(subs.slice(pivot), 1, mid)
    }
  }
  return { nodes, edges }
}
const fit = { padding: 0.105, maxZoom: 1.1, minZoom: 0.18 }
function MapControls({ root }: { root: CardData }) {
  const { zoomIn, zoomOut, fitView } = useReactFlow()
  const { zoom } = useViewport()
  return (
    <div className="zoom-group float">
      <button className="icon" title="축소" onClick={() => zoomOut({ duration: 160 })}>
        <Minus size={16} />
      </button>
      <button className="percent" title="전체 보기" onClick={() => fitView(fit)}>
        {Math.round(zoom * 100)}%
      </button>
      <button className="icon" title="확대" onClick={() => zoomIn({ duration: 160 })}>
        <Plus size={16} />
      </button>
      <span className="vline" />
      <button className="icon" title="화면에 맞추기" onClick={() => fitView({ ...fit, duration: 200 })}>
        <Scan size={17} />
      </button>
      <EpicFold data={root} />
    </div>
  )
}
function MapView(props: Props) {
  const { root, open, tree, visible, add } = props
  const { folds, toggle, resetFolds } = useBranchFolds(tree)
  const model = useMemo(
    () => layout(props, folds, toggle),
    [tree, root, visible, add, props.scores, folds, toggle],
  )
  const [nodes, setNodes, onNodesChange] = useNodesState(model.nodes)
  const { fitView, setCenter, getNode } = useReactFlow()
  const structureOf = (nodes: CardNode[]) => nodes.map((n) => n.id + '/' + n.data.item.parentId).join()
  const structure = structureOf(model.nodes)
  useEffect(() => {
    setNodes((prev) => {
      const same = structureOf(prev) === structure
      return model.nodes.map((n, i) => (same ? { ...n, position: prev[i].position } : n))
    })
  }, [model, structure, setNodes])
  useEffect(() => {
    const t = setTimeout(() => fitView({ ...fit, duration: 180 }), 90)
    return () => clearTimeout(t)
  }, [structure, fitView])
  useEffect(() => {
    if (!props.focus) return
    const id = String(props.focus.id)
    resetFolds()
    const t = setTimeout(() => {
      const n = getNode(id)
      if (n) void setCenter(n.position.x + 100, n.position.y + 55, { zoom: 1.15, duration: 260 })
    }, 370)
    return () => clearTimeout(t)
  }, [props.focus, getNode, setCenter, resetFolds])
  return (
    <div className="graph">
      <ReactFlow
        nodes={nodes}
        edges={model.edges}
        nodeTypes={types}
        onNodesChange={onNodesChange}
        onNodeClick={(_, node) => open(node.data.item)}
        nodesConnectable={false}
        fitView
        fitViewOptions={fit}
        minZoom={0.04}
        maxZoom={2.5}
        nodesDraggable
        deleteKeyCode={null}
        selectionKeyCode={null}
        elementsSelectable={false}
        onlyRenderVisibleElements={nodes.length > 200}
        proOptions={{ hideAttribution: true }}
      >
        <Background variant={BackgroundVariant.Dots} color="#ced3e1" gap={20} size={1.15} />
      </ReactFlow>
      <MapControls root={model.nodes[0].data} />
      <div className="legend float">
        <span>연결선은 소속</span>
        {visibleStates.map((s) => (
          <span key={s}>
            <i style={{ background: colors[s] }} />
            {stateLabel[s]}
          </span>
        ))}
      </div>
      {model.nodes[0].data.children === 0 && (
        <div className="empty-map">
          {props.tree.under(root.id).length ? (
            '조건에 맞는 작업이 없습니다.'
          ) : add ? (
            <button className="text-link" onClick={() => add(root)}>
              <CornerDownRight size={15} />첫 {root.kind === 'project' ? '일감' : '작업'} 추가
            </button>
          ) : (
            '등록된 작업이 없습니다.'
          )}
        </div>
      )}
    </div>
  )
}
export default function TaskGraph(p: Props) {
  return (
    <ReactFlowProvider>
      <MapView {...p} />
    </ReactFlowProvider>
  )
}
