/**
 * Avatar cannot be mounted here (vitest runs in node), so how it is wired is
 * read from the source. What it decides is tested with useFramedBox.
 */
import { describe, it, expect } from 'vitest'
import source from '../Avatar.vue?raw'

const script = source.slice(0, source.indexOf('\n<template>'))

describe('a picture being put in', () => {
  it('never asks for the layout, and observes only through useFramedBox', () => {
    expect(script).not.toMatch(/\.(clientWidth|clientHeight|offsetWidth|offsetHeight)\b|getBoundingClientRect\(/)
    expect(script).not.toContain('new ResizeObserver')
    expect(script).toContain('useFramedBox(el, computed(() => !isIdentityCrop(props.crop)))')
  })

  it('takes in the picture’s own size from each of its loads', () => {
    expect(source.match(/<img [^>]*ref="el"[^>]*@load="loaded"[^>]*>/g)).toHaveLength(2)
  })

  it('frames from what was taken in, not from the element', () => {
    expect(script).toContain('cropLayout(natural.value.w, natural.value.h, box.value.w, box.value.h, c)')
  })
})
