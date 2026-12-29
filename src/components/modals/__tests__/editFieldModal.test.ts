import { describe, it, expect } from 'vitest'
import source from '../EditFieldModal.vue?raw'

const style = source.slice(source.indexOf('<style')).replace(/\r/g, '').replace(/\/\*[\s\S]*?\*\//g, '')
const phoneAt = style.indexOf('@media (max-width: 768px) {')
const phone = phoneAt === -1 ? '' : style.slice(phoneAt, style.indexOf('\n}', phoneAt))

describe('the small dialog on a phone', () => {
  it('gives close, Cancel and Done at least 44px', () => {
    expect(phone).toContain('.efm-x { width: 44px; height: 44px; margin: -8px -8px 0 0; }')
    expect(phone).toContain('.efm-btn { min-height: 44px; min-width: 44px; }')
  })
  it('keeps the computer’s sizes', () => {
    expect(style.slice(0, phoneAt)).toContain('color: var(--text-3); width: 28px; height: 28px;')
  })
})
