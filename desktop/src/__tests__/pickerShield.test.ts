import { describe, it, expect, beforeAll } from 'vitest'

// The picker's shield is a classic script (it cannot import), so its state mapping
// leaves `shieldState` on the global, like the retry's helpers.
interface View {
  adapters: { name: string; address: string }[]
  saved: { adapter: string | null; systemProxy: boolean }
  inForce: { adapter: string | null; address: string | null; systemProxy: boolean; missing: string | null }
  health: { failures: number; lastCode: string | null }
}
type Kind = 'system' | 'direct' | 'adapter' | 'warn'
let shieldState: (v: View) => { kind: Kind; label: string }

beforeAll(async () => {
  await import('../pickerShield')
  shieldState = (globalThis as unknown as { shieldState: typeof shieldState }).shieldState
})

const view = (over: Partial<View['inForce']> = {}, health = { failures: 0, lastCode: null as string | null }): View => ({
  adapters: [], saved: { adapter: null, systemProxy: true },
  inForce: { adapter: null, address: null, systemProxy: true, missing: null, ...over }, health,
})

describe('the shield', () => {
  it('is quiet while Windows decides and the system proxy is followed: how the app always was', () => {
    const s = shieldState(view())
    expect(s.kind).toBe('system')
    expect(s.label).toMatch(/system proxy/i)
  })

  it('shows the proxy being skipped', () => {
    expect(shieldState(view({ systemProxy: false })).kind).toBe('direct')
  })

  it('shows a chosen adapter by name', () => {
    const s = shieldState(view({ adapter: 'Wi-Fi', address: '10.0.0.5', systemProxy: false }))
    expect(s.kind).toBe('adapter')
    expect(s.label).toContain('Wi-Fi')
  })

  it('warns when the chosen adapter is gone, and says which', () => {
    const s = shieldState(view({ missing: 'USB Ethernet' }))
    expect(s.kind).toBe('warn')
    expect(s.label).toContain('USB Ethernet')
  })

  it('warns when connections through the adapter are failing', () => {
    const s = shieldState(view({ adapter: 'Wi-Fi', address: '10.0.0.5', systemProxy: false }, { failures: 3, lastCode: 'ENETUNREACH' }))
    expect(s.kind).toBe('warn')
    expect(s.label).toMatch(/failing|failed/)
  })
})
