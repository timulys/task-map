import { useCallback, useState } from 'react'
import type { Tree } from '../../packages/shared/model'

export function useBranchFolds(tree: Tree) {
  const [folds, setFolds] = useState(() => new Set<number>())
  const toggle = useCallback(
    (id: number) => {
      setFolds((previous) => {
        const next = new Set(previous)
        if (previous.has(id)) {
          next.delete(id)
          // Opening a branch reveals one level, without touching its siblings.
          for (const child of tree.under(id)) {
            if (tree.under(child.id).length) next.add(child.id)
          }
        } else {
          next.add(id)
        }
        return next
      })
    },
    [tree],
  )
  const resetFolds = useCallback(() => setFolds(new Set()), [])
  return { folds, toggle, resetFolds }
}
