import { describe, it, expect, afterEach } from 'vitest'
import { ref, computed } from 'vue'
import {
  isAction, isSection, menuGroups, navigableIndices, actionOrdinal,
  hasSubmenu, resolveSubmenu, menuItems, openMenu, closeMenu,
  type MenuAction, type MenuItem,
} from '../useContextMenu'

const row = (label: string, extra: Partial<MenuAction> = {}): MenuItem => ({ label, ...extra })
const slider: MenuItem = { slider: true, label: 'User Volume', value: 100, onInput: () => {} }

describe('isSection', () => {
  it('recognises a section and never mistakes it for an action', () => {
    const s: MenuItem = { section: 'Manage' }
    expect(isSection(s)).toBe(true)
    expect(isAction(s)).toBe(false)
    expect(isSection(row('Server Settings'))).toBe(false)
  })
})

describe('menuGroups', () => {
  it('puts rows before the first section in an unlabelled group', () => {
    const items: MenuItem[] = [row('Mark As Read'), { sep: true }, { section: 'Manage' }, row('Server Settings')]
    expect(menuGroups(items)).toEqual([
      { rows: [{ item: items[0], index: 0 }, { item: items[1], index: 1 }] },
      { label: 'Manage', rows: [{ item: items[3], index: 3 }] },
    ])
  })

  it('keeps each row\'s index in the flat list, because keyboard state is keyed on it', () => {
    const items: MenuItem[] = [{ section: 'One' }, row('A'), { section: 'Two' }, row('B')]
    const indices = menuGroups(items).flatMap(g => g.rows.map(r => r.index))
    expect(indices).toEqual([1, 3])
  })

  it('drops a section with nothing under it, so a label never heads empty space', () => {
    const items: MenuItem[] = [{ section: 'Empty' }, { section: 'Manage' }, row('Server Settings')]
    expect(menuGroups(items).map(g => g.label)).toEqual(['Manage'])
  })

  it('ends a labelled group at the next separator, so the rows past it are under no label', () => {
    // The server dropdown's shape: without this, Delete Server and Copy Server
    // ID were announced as part of "Manage".
    const items: MenuItem[] = [
      { section: 'Manage' }, row('Server Settings'), row('Voice Servers'),
      { sep: true }, row('Delete Server'), { sep: true }, row('Copy Server ID'),
    ]
    expect(menuGroups(items)).toEqual([
      { label: 'Manage', rows: [{ item: items[1], index: 1 }, { item: items[2], index: 2 }] },
      { rows: [3, 4, 5, 6].map(index => ({ item: items[index], index })) },
    ])
  })

  it('drops a label whose rows were all filtered away, and keeps the line between what remains', () => {
    const items: MenuItem[] = [row('A'), { section: 'Lines' }, { sep: true }, { section: 'B' }, row('B1')]
    expect(menuGroups(items)).toEqual([
      { rows: [{ item: items[0], index: 0 }] },
      { rows: [{ item: items[2], index: 2 }] },
      { label: 'B', rows: [{ item: items[4], index: 4 }] },
    ])
  })

  it('never loses or reorders a row, whatever the sections around it', () => {
    const items: MenuItem[] = [
      { section: 'X' }, row('A'), { sep: true }, { section: 'Empty' }, { sep: true }, row('B'), slider,
      { section: 'T' }, row('C'), { sep: true }, row('D'),
    ]
    expect(menuGroups(items).flatMap(g => g.rows.map(r => r.index)))
      .toEqual(items.flatMap((it, i) => (isSection(it) ? [] : [i])))
  })

  it('keeps a group whose only row is a slider — it is a real row', () => {
    expect(menuGroups([{ section: 'Volume' }, slider]).map(g => g.label)).toEqual(['Volume'])
  })

  it('returns no groups for an empty menu', () => {
    expect(menuGroups([])).toEqual([])
  })
})

describe('navigableIndices', () => {
  it('stops on enabled actions only — never a section, separator, slider or disabled row', () => {
    const items: MenuItem[] = [
      { section: 'S' }, row('One'), { sep: true }, slider, row('Off', { disabled: true }), row('Two'),
    ]
    expect(navigableIndices(items)).toEqual([1, 5])
  })
})

describe('actionOrdinal', () => {
  it('counts only rows that render a button, so sections and sliders do not shift the lookup', () => {
    // ContextMenu finds a submenu row's element as the Nth `.cm-row`. Only
    // actions render one; counting sliders or sections here would open the
    // flyout beside the wrong row.
    const items: MenuItem[] = [{ section: 'S' }, slider, row('One'), { sep: true }, row('Two')]
    expect(actionOrdinal(items, 2)).toBe(0)
    expect(actionOrdinal(items, 4)).toBe(1)
  })
})

describe('submenus: an array, or a function that returns one', () => {
  const kid = (label: string): MenuItem => ({ label })

  it('resolveSubmenu returns an array submenu as it is, and a function submenu\'s result', () => {
    const arr = [kid('A')]
    expect(resolveSubmenu(row('P', { submenu: arr }) as MenuAction)).toBe(arr)
    expect(resolveSubmenu(row('P', { submenu: () => arr }) as MenuAction)).toBe(arr)
    expect(resolveSubmenu(row('P') as MenuAction)).toEqual([])
  })

  it('hasSubmenu is true for a non-empty array or a function returning rows, false for empty or none', () => {
    expect(hasSubmenu(row('P', { submenu: [kid('A')] }))).toBe(true)
    expect(hasSubmenu(row('P', { submenu: () => [kid('A')] }))).toBe(true)
    expect(hasSubmenu(row('P', { submenu: [] }))).toBe(false)
    expect(hasSubmenu(row('P', { submenu: () => [] }))).toBe(false)
    expect(hasSubmenu(row('P'))).toBe(false)
    expect(hasSubmenu({ sep: true })).toBe(false)
  })

  it('arrow keys still skip the parent row\'s disabled siblings the same way with a function submenu', () => {
    const items: MenuItem[] = [row('P', { submenu: () => [kid('A')] }), row('Off', { disabled: true }), row('Q')]
    expect(navigableIndices(items)).toEqual([0, 2])
  })

  describe('through openMenu (prepare)', () => {
    afterEach(() => { closeMenu() })
    // openMenu remembers the focused element; the node environment has no document.
    ;(globalThis as any).document ??= { activeElement: null }

    it('keeps a function submenu a function, so it is read again each time the flyout renders', () => {
      const held = ref<string[]>([])
      const sub = () => ['Mods', 'Helpers'].map(n => ({ label: n, check: held.value.includes(n) }) as MenuItem)
      openMenu({ clientX: 0, clientY: 0, preventDefault() {}, stopPropagation() {} }, [row('Roles', { submenu: sub })])
      const parent = menuItems.value[0] as MenuAction
      expect(typeof parent.submenu).toBe('function')

      // The flyout derives its rows from the parent, exactly as ContextMenu does.
      const flyout = computed(() => resolveSubmenu(menuItems.value[0] as MenuAction))
      expect(flyout.value.map(i => (i as MenuAction).check)).toEqual([false, false])
      held.value = ['Helpers']
      expect(flyout.value.map(i => (i as MenuAction).check)).toEqual([false, true])
    })

    it('still prepares the rows a function submenu returns (icons marked raw), and array submenus unchanged', () => {
      const Icon = { render: () => null }
      openMenu({ clientX: 0, clientY: 0, preventDefault() {}, stopPropagation() {} }, [
        row('Fn', { submenu: () => [row('A', { icon: Icon as any })] }),
        row('Arr', { submenu: [row('B', { icon: Icon as any })] }),
      ])
      const [fn, arr] = menuItems.value as MenuAction[]
      const a = resolveSubmenu(fn)[0] as MenuAction
      const b = resolveSubmenu(arr)[0] as MenuAction
      expect(a.label).toBe('A'); expect(b.label).toBe('B')
      expect((a.icon as any).__v_skip).toBe(true)
      expect((b.icon as any).__v_skip).toBe(true)
      expect(Array.isArray(arr.submenu)).toBe(true)
    })
  })
})
