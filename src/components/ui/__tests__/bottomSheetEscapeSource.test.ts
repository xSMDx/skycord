import { describe, it, expect } from 'vitest'
import sheet from '../BottomSheet.vue?raw'

describe('BottomSheet escape guard', () => {
  it('takes an escapeGuard like ModalBase: true means the content used the key', () => {
    expect(sheet).toMatch(/escapeGuard\?: \(\) => boolean/)
    expect(sheet).toMatch(/e\.key === 'Escape' && props\.open\) \{ if \(props\.escapeGuard\?\.\(\)\) return; emit\('close'\) \}/)
  })
})

describe('BottomSheet without a head', () => {
  it('can drop the head row and keep its name', () => {
    expect(sheet).toMatch(/headless\?: boolean/)
    expect(sheet).toMatch(/v-if="!headless && \(title \|\| \$slots\.head\)"/)
    expect(sheet).toMatch(/:aria-label="title"/)
  })
})
