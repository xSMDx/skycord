/**
 * useMobileNav — the phone navigation stack.
 *
 * On desktop the sidebar and the conversation are visible at once. On a phone
 * there isn't room: the rail (68px) plus the sidebar (234px) leave 73px of a
 * 375px screen for the conversation. So the two become screens in a stack —
 * the list is the root, opening a conversation pushes on top of it.
 *
 * The list under it is one of four, chosen by the tabs at the bottom: chats,
 * servers, voice and you. There is still only one conversation above them, and
 * a tab keeps no screens of its own, so this is not a stack per tab: it is one
 * value for the list and one for whether the conversation covers it. Modelling
 * it as a real stack would be inventing depth the app doesn't have.
 *
 * Deliberately NOT vue-router: the app has no routes today, and adding routing
 * purely to track one boolean would be a much larger change than the problem
 * warrants. If deep links land (task #50) this is the thing that gets replaced.
 */
import { ref, computed, readonly } from 'vue'

/** Which screen the phone is showing. */
export type MobileScreen = 'list' | 'conversation'

/** The lists the tabs show, in the order of the bar. */
export const MOBILE_TABS = ['chats', 'servers', 'voice', 'you'] as const
export type MobileTab = (typeof MOBILE_TABS)[number]

const screen = ref<MobileScreen>('list')

/** The list under the conversation. A swipe does not change it. */
const tab = ref<MobileTab>('chats')

/**
 * 0 → list fully visible, 1 → conversation fully visible.
 * Driven directly by the finger mid-swipe, so it is NOT always 0 or 1.
 * Everything visual reads this rather than `screen`, which is why a drag can
 * be abandoned halfway and still look right.
 */
const progress = ref(0)

/** True only while a finger is actually driving `progress`. Transitions are
 *  suppressed during a drag so the pane tracks 1:1 instead of lagging. */
const dragging = ref(false)

export const useMobileNav = () => {
  /** For what was not tapped in a tab (a notification, a link), `home` is the
   *  tab to find under it. Without one the tab stays. */
  const openConversation = (home?: MobileTab) => {
    // Checked, as a template that names this as a handler hands it the event.
    if (home && MOBILE_TABS.includes(home)) tab.value = home
    screen.value = 'conversation'
    progress.value = 1
  }
  const backToList = () => { screen.value = 'list'; progress.value = 0 }
  /** Name the home tab and leave the screen as it is: a call answered. */
  const setHome = (home: MobileTab) => { tab.value = home }
  /** Show a tab's list. Takes a pushed conversation off the screen. */
  const selectTab = (t: MobileTab) => { tab.value = t; backToList() }

  return {
    screen:   readonly(screen),
    progress: readonly(progress),
    dragging: readonly(dragging),
    tab:      readonly(tab),

    onConversation: computed(() => screen.value === 'conversation'),

    openConversation,
    backToList,
    setHome,
    selectTab,

    /** Called by the gesture layer — the only writers of the raw refs. */
    setProgress: (p: number) => { progress.value = Math.min(1, Math.max(0, p)) },
    setDragging: (d: boolean) => { dragging.value = d },
    /** Settle to whichever end the gesture chose, keeping `screen` in step. */
    settle: (toConversation: boolean) => {
      screen.value   = toConversation ? 'conversation' : 'list'
      progress.value = toConversation ? 1 : 0
    },
  }
}
