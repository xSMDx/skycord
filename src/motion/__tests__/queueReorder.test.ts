import { describe, it, expect } from 'vitest'
import { classifyUpdate, predictedOrder, drawnBases, pointerMoved, latches, canDrag, startsDrag, heldRaw, dropFor, rebase, commitFor, shiftTargets, restFor } from '../queueReorder'

const slots = [0, 1, 2, 3].map(i => ({ top: i * 50, height: 48 }))

describe('who may drag', () => {
  it('only a person who controls the channel, and only when there is something to swap with', () => {
    expect(canDrag(true, 2)).toBe(true)
    expect(canDrag(true, 1)).toBe(false)
    expect(canDrag(false, 5)).toBe(false)
  })
  it('only a mouse, only its main button', () => {
    expect(startsDrag({ pointerType: 'mouse', button: 0 })).toBe(true)
    expect(startsDrag({ pointerType: 'mouse', button: 2 })).toBe(false)
    expect(startsDrag({ pointerType: 'touch', button: 0 })).toBe(false)
    expect(startsDrag({ pointerType: 'pen', button: 0 })).toBe(false)
  })
})

describe('where the held row is, and where it would land', () => {
  it('follows the pointer 1:1 from where it was grabbed', () => {
    // grabbed 10px below the row's top; row 1 sits at top 50; pointer at 130 in a list that starts at 20
    expect(heldRaw(130, 20, 10, 50)).toBe(50)
  })
  it('lands where its centre has passed neighbours', () => {
    expect(dropFor(slots, 1, 0).to).toBe(1)
    expect(dropFor(slots, 1, 60).to).toBe(2)
    expect(dropFor(slots, 1, -60).to).toBe(0)
    expect(dropFor(slots, 1, 400).to).toBe(3)
    expect(dropFor(slots, 1, -400).to).toBe(0)
  })
  it('stops hard at the ends of the list (the owner\'s pick: no stretch past them)', () => {
    expect(dropFor(slots, 0, -300).offset).toBe(0)
    expect(dropFor(slots, 0, 900).offset).toBe(150)
    expect(dropFor(slots, 3, -900).offset).toBe(-150)
  })
  it('moves the neighbours it passed, one place the other way', () => {
    expect(shiftTargets(4, 1, 3, 50)).toEqual([0, 0, -50, -50])
    expect(shiftTargets(4, 3, 1, 50)).toEqual([0, 50, 50, 0])
    expect(shiftTargets(4, 2, 2, 50)).toEqual([0, 0, 0, 0])
  })
  it('settles into the slot it takes', () => {
    expect(restFor(slots, 1, 3)).toBe(100)
    expect(restFor(slots, 2, 0)).toBe(-100)
    expect(restFor(slots, 2, 2)).toBe(0)
  })
})

describe('the queue changing under a drag: song ids, never stale indexes', () => {
  const ids = ['a', 'b', 'c', 'd']
  it('finds the dragged song again wherever it went', () => {
    expect(rebase(ids, 'c')).toBe(2)
    expect(rebase(['x', 'y', 'a', 'c'], 'c')).toBe(3)
  })
  it('knows when the song is gone (played, removed, cleared)', () => {
    expect(rebase(['a', 'b', 'd'], 'c')).toBe(-1)
    expect(rebase([], 'c')).toBe(-1)
  })
  it('sends the song id with the index counted in the list as it is now', () => {
    expect(commitFor(ids, 'a', 2)).toEqual({ entryId: 'a', toIndex: 2 })
    expect(commitFor(['x', 'a', 'b'], 'a', 0)).toEqual({ entryId: 'a', toIndex: 0 })
  })
  it('sends nothing when it is dropped where it started', () => {
    expect(commitFor(ids, 'b', 1)).toBeNull()
  })
  it('sends nothing for a song that is gone', () => {
    expect(commitFor(['a', 'b'], 'zzz', 0)).toBeNull()
  })
  it('keeps the target inside the list when the list shrank', () => {
    expect(commitFor(['a', 'b'], 'a', 7)).toEqual({ entryId: 'a', toIndex: 1 })
    expect(commitFor(['a', 'b'], 'b', -3)).toEqual({ entryId: 'b', toIndex: 0 })
  })
})

describe('classifyUpdate: what a new list means for a drag', () => {
  it('ignores a list with the same songs in the same order while nothing waits', () => {
    expect(classifyUpdate(['a', 'b'], ['a', 'b'])).toBe('ignore')
    expect(classifyUpdate(['a', 'b'], ['a', 'b'])).toBe('ignore')
  })
  it('an update with the same order leaves a waiting drop alone (the timeout settles a re-dealt answer)', () => {
    expect(classifyUpdate(['a', 'b'], ['a', 'b'])).toBe('ignore')
  })
  it('a different list is applied', () => {
    expect(classifyUpdate(['a', 'b'], ['b', 'a'])).toBe('apply')
    expect(classifyUpdate(['a', 'b'], ['a'])).toBe('apply')
  })
})

describe('grabbing again while a drop waits', () => {
  it('knows the order the drop will make', () => {
    expect(predictedOrder(['a', 'b', 'c', 'd'], 'a', 2)).toEqual(['b', 'c', 'a', 'd'])
    expect(predictedOrder(['a', 'b'], 'zz', 0)).toEqual(['a', 'b'])
  })
  it('keeps each row where it is drawn: its place in that order, less where the list lays it', () => {
    // the list lays a b c at 0 48 96; the drop made b c a
    expect(drawnBases(['b', 'c', 'a'], ['a', 'b', 'c'], [0, 48, 96])).toEqual([-48, -48, 96])
  })
  it('a press that does not travel is not a move', () => {
    expect(pointerMoved(100, 100)).toBe(false)
    expect(pointerMoved(100, 103)).toBe(false)
    expect(pointerMoved(100, 104)).toBe(true)
    expect(pointerMoved(100, 90)).toBe(true)
  })
})

describe('latches: only the person\'s own hand makes a press a drag', () => {
  const wheel = (deltaY: number, ctrlKey = false, deltaX = 0) => ({ deltaY, deltaX, ctrlKey })
  it('a still press stays a press, whatever the list does under it', () => {
    expect(latches(false, 100, 100)).toBe(false)
  })
  it('3 px of travel does not latch, 4 px does', () => {
    expect(latches(false, 100, 103)).toBe(false)
    expect(latches(false, 100, 104)).toBe(true)
    expect(latches(false, 100, 96)).toBe(true)
  })
  it('a vertical wheel latches under a still pointer, either way', () => {
    expect(latches(false, 100, 100, wheel(40))).toBe(true)
    expect(latches(false, 100, 100, wheel(-40))).toBe(true)
  })
  it('a horizontal wheel does not, and neither does Ctrl with the wheel (zoom)', () => {
    expect(latches(false, 100, 100, wheel(0))).toBe(false)
    expect(latches(false, 100, 100, wheel(40, true))).toBe(false)
  })
  it('a sideways swipe with a little vertical in it does not', () => {
    expect(latches(false, 100, 100, wheel(3, false, 40))).toBe(false)
    expect(latches(false, 100, 100, wheel(-3, false, -40))).toBe(false)
    expect(latches(false, 100, 100, wheel(20, false, 20))).toBe(false)
    expect(latches(false, 100, 100, wheel(40, false, 3))).toBe(true)
  })
  it('stays latched back at the start', () => {
    expect(latches(true, 100, 100)).toBe(true)
    expect(latches(true, 100, 100, wheel(0))).toBe(true)
  })
})
