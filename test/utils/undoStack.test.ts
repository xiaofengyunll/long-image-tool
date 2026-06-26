import { describe, it, expect, beforeEach } from 'vitest'
import { createUndoStack } from '../../src/utils/undoStack'

describe('createUndoStack', () => {
  let stack: ReturnType<typeof createUndoStack>

  beforeEach(() => {
    stack = createUndoStack({ maxSteps: 20 })
  })

  it('starts empty with canUndo false', () => {
    expect(stack.getSize()).toBe(0)
    expect(stack.canUndo()).toBe(false)
  })

  it('canUndo returns true after at least 2 pushes', () => {
    stack.push('state1')
    stack.push('state2')
    expect(stack.canUndo()).toBe(true)
  })

  it('pop returns the most recent snapshot', () => {
    stack.push('state1')
    stack.push('state2')
    const snapshot = stack.pop()
    expect(snapshot?.data).toBe('state2')
  })

  it('does not pop the last remaining snapshot', () => {
    stack.push('state1')
    expect(stack.pop()).toBeNull()
    expect(stack.getSize()).toBe(1)
  })

  it('respects maxSteps', () => {
    const smallStack = createUndoStack({ maxSteps: 3 })
    smallStack.push('a')
    smallStack.push('b')
    smallStack.push('c')
    smallStack.push('d')
    expect(smallStack.getSize()).toBe(3)
  })

  it('clear empties the stack', () => {
    stack.push('a')
    stack.push('b')
    stack.clear()
    expect(stack.getSize()).toBe(0)
  })
})
