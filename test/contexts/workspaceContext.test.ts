import { describe, expect, it, vi } from 'vitest'
import {
  clampShapePlacementPoint,
  computeCircleResizePatch,
  computeLineResizePatch,
  createAsyncAnimationFrameThrottle,
  getHorizontallyCenteredShapeX,
  shouldSelectShapeForCanvasClick,
} from '../../src/contexts/workspaceContext'

describe('workspace context placement helpers', () => {
  it('clamps line placement with the line default width instead of the generic shape width', () => {
    expect(clampShapePlacementPoint({ x: 190, y: 90 }, 240, 120, 'line')).toEqual({
      x: 60,
      y: 90,
    })
  })

  it('clamps ordinary shapes with their own default dimensions', () => {
    expect(clampShapePlacementPoint({ x: 190, y: 90 }, 240, 120, 'rect')).toEqual({
      x: 120,
      y: 40,
    })
  })

  it('lets the active text tool place a text box over a shape instead of selecting it', () => {
    expect(shouldSelectShapeForCanvasClick(true, true)).toBe(false)
    expect(shouldSelectShapeForCanvasClick(false, true)).toBe(true)
    expect(shouldSelectShapeForCanvasClick(false, false)).toBe(false)
  })

  it('centers a shape against the long-image width with two-decimal precision', () => {
    expect(getHorizontallyCenteredShapeX(244, 120)).toBe(62)
    expect(getHorizontallyCenteredShapeX(243.333, 100.111)).toBe(71.61)
    expect(getHorizontallyCenteredShapeX(100, 120)).toBe(0)
  })

  it('resizes line length and visual width with two-decimal precision', () => {
    expect(computeLineResizePatch({
      handle: 'se',
      initialX: 10.129,
      initialWidth: 100.456,
      initialStrokeWidth: 2.345,
      deltaX: 12.3456,
      deltaY: 1.1111,
      canvasWidth: 500,
    })).toEqual({
      x: 10.13,
      width: 112.8,
      strokeWidth: 4.57,
    })

    expect(computeLineResizePatch({
      handle: 'nw',
      initialX: 10,
      initialWidth: 100,
      initialStrokeWidth: 6,
      deltaX: 5.555,
      deltaY: 1.234,
      canvasWidth: 500,
    })).toEqual({
      x: 15.56,
      width: 94.45,
      strokeWidth: 3.53,
    })
  })

  it('keeps circles square while resizing from corners and edges', () => {
    expect(computeCircleResizePatch({
      handle: 'se',
      initialX: 20,
      initialY: 30,
      initialDiameter: 100,
      deltaX: 12.345,
      deltaY: 6,
      canvasWidth: 300,
      canvasHeight: 300,
    })).toEqual({ x: 20, y: 30, width: 112.35, height: 112.35 })

    expect(computeCircleResizePatch({
      handle: 'w',
      initialX: 20,
      initialY: 30,
      initialDiameter: 100,
      deltaX: 10,
      deltaY: 0,
      canvasWidth: 300,
      canvasHeight: 300,
    })).toEqual({ x: 30, y: 35, width: 90, height: 90 })
  })

  it('throttles continuous preview updates by animation frame and keeps the latest trailing update', async () => {
    const callbacks = new Map<number, FrameRequestCallback>()
    let nextFrameId = 1
    let finishFirstRender: (() => void) | undefined
    const firstRender = new Promise<void>((resolve) => {
      finishFirstRender = resolve
    })
    const task = vi.fn()
      .mockReturnValueOnce(firstRender)
      .mockResolvedValue(undefined)
    const throttle = createAsyncAnimationFrameThrottle(task, {
      requestFrame: (callback) => {
        const frameId = nextFrameId
        nextFrameId += 1
        callbacks.set(frameId, callback)
        return frameId
      },
      cancelFrame: (frameId) => callbacks.delete(frameId),
    })

    throttle.schedule()
    throttle.schedule()
    expect(callbacks.size).toBe(1)

    const firstCallback = callbacks.get(1)
    callbacks.delete(1)
    firstCallback?.(0)
    expect(task).toHaveBeenCalledTimes(1)

    throttle.schedule()
    throttle.schedule()
    expect(callbacks.size).toBe(0)

    finishFirstRender?.()
    await Promise.resolve()
    await Promise.resolve()
    expect(callbacks.size).toBe(1)

    const secondCallback = callbacks.get(2)
    callbacks.delete(2)
    secondCallback?.(16)
    await Promise.resolve()
    expect(task).toHaveBeenCalledTimes(2)
  })
})
