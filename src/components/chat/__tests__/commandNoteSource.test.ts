/// <reference types="node" />
import { readFileSync } from 'fs'
import { resolve } from 'path'
import { describe, it, expect } from 'vitest'
import input from '../MessageInput.vue?raw'

const script = /<script setup[^>]*>([\s\S]*?)<\/script>/.exec(input)?.[1] ?? ''
const tpl = /<\/script>\s*<template>([\s\S]*?)<\/template>\s*<style/.exec(input)?.[1] ?? ''

describe('the composer command note: how long it stays', () => {
  it('keeps the 8 s and 2.5 s of a one-line note', () => {
    expect(readFileSync(resolve(__dirname, '../commandNoteRules.ts'), 'utf8')).toMatch(/REFUSE_WITHIN_MS = 2500/)
    expect(script).toMatch(/ms = 8000/)
  })
  it('keeps a note with more than one line until something replaces it, it is dismissed or the channel changes', () => {
    const show = /const showNote = [\s\S]*?\n\}/.exec(script)?.[0] ?? ''
    expect(show).toMatch(/const lines = text\.trim\(\)\.split\('\\n'\)\.length/)
    expect(show).toMatch(/if \(lines > 1\) return/)
    expect(show).toMatch(/clearTimeout\(noteT\)/)
  })
  it('clears the note and ignores a pending answer when the channel changes', () => {
    expect(script).toMatch(/watch\(\(\) => props\.convKey, \(\) => \{[\s\S]*?asked\+\+[\s\S]*?clearNote\(\)/)
  })
})

describe('the composer command note: the answer to a command', () => {
  it('replaces the note whenever it arrives, unless a newer command or a channel change came first', () => {
    const run = /const runAct = [\s\S]*?\n\}/.exec(script)?.[0] ?? ''
    expect(run).toMatch(/const mine = \+\+asked/)
    expect(run).toMatch(/if \(mine === asked\) \{ refusals\.answered\(\); showNote\(t\) \}/)
    expect(run).toMatch(/if \(mine === asked\) \{ refusals\.answered\(\); showNote\('That did not work\.'\) \}/)
  })
  it('times a refusal by the rules module: opened on the command, restarted on its answer, closed on a channel change', () => {
    expect(script).toMatch(/createRefusalWindow\(\)/)
    expect(script).not.toMatch(/sentAt|refuseWithin/)
    const run = /const runAct = [\s\S]*?\n\}/.exec(script)?.[0] ?? ''
    expect(run).toMatch(/refusals\.open\(/)
    expect(run).toMatch(/if \(mine === asked\) \{ refusals\.answered\(\); showNote\(t\) \}/)
    expect(script).toMatch(/watch\(\(\) => props\.convKey, \(\) => \{[\s\S]*?refusals\.close\(\)/)
    expect(script).toMatch(/if \(e && refusals\.accepts\(\)\) showNote\(e\)/)
  })
})

describe('the composer command note: the dismiss control and the phone', () => {
  it('keeps the existing dismiss button and clears the note through one function', () => {
    expect(tpl).toMatch(/class="cmd-note-x" aria-label="Dismiss" @click="dismissNote"/)
    expect(script).toMatch(/const dismissNote = \(e: MouseEvent\): void => \{[\s\S]*?e\.detail === 0/)
    expect(tpl).toMatch(/<p class="cmd-note-text" tabindex="0">/)
    expect(script).toMatch(/const clearNote = \(\): void => \{[\s\S]*?note\.value = ''[\s\S]*?\}/)
  })
  it('lets a long list scroll inside the screen and break long words', () => {
    expect(input).toMatch(/\.cmd-note-text \{[^}]*max-height: min\(40vh, 18rem\)[^}]*overflow-y: auto[^}]*overflow-wrap: anywhere/)
  })
})
