export interface UndoSnapshot {
  id: number
  timestamp: number
  data: string // JSON-serialized state snapshot
}

export interface UndoStackConfig {
  maxSteps?: number
  keepLastSnapshot?: boolean
}

export function createUndoStack(config: UndoStackConfig = {}) {
  const maxSteps = Math.max(1, config.maxSteps ?? 20)
  const keepLastSnapshot = config.keepLastSnapshot ?? true
  const stack: UndoSnapshot[] = []
  let nextId = 1

  function push(data: string) {
    stack.push({
      id: nextId,
      timestamp: Date.now(),
      data,
    })
    nextId += 1
    while (stack.length > maxSteps) {
      stack.shift()
    }
  }

  function pop(): UndoSnapshot | null {
    if (stack.length === 0 || (keepLastSnapshot && stack.length <= 1)) {
      return null
    }
    return stack.pop() ?? null
  }

  function peek(): UndoSnapshot | null {
    return stack.length > 0 ? stack[stack.length - 1]! : null
  }

  function clear() {
    stack.length = 0
    nextId = 1
  }

  function getSize() {
    return stack.length
  }

  function canUndo() {
    return stack.length > (keepLastSnapshot ? 1 : 0)
  }

  return { push, pop, peek, clear, getSize, canUndo }
}

export type UndoStack = ReturnType<typeof createUndoStack>
