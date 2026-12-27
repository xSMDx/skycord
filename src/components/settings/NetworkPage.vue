<script setup lang="ts">
/**
 * Settings › Network, inside the Windows app only: which network adapter Skycord
 * uses, and whether it follows the Windows system proxy.
 *
 * The choices live in the app's own Network window, not here, so no server's page
 * (this one included) can read the adapters on this machine or switch the proxy.
 * This page says what they do, and what they cannot do, and opens that window.
 */
import { appBridge } from '@/composables/desktopBridge'
import { pickerHints } from '@/composables/shareOptions'

const desktop = appBridge()
const open = () => { void desktop?.network?.open(pickerHints()) }
</script>

<template>
  <div v-if="desktop?.network" class="st-card">
    <div class="st-field">
      <div class="st-field-left">
        <span class="st-field-label">Network adapter and proxy</span>
        <span class="st-field-value muted">
          Pick the adapter Skycord's connections leave from, for instance to keep it off a VPN, and choose whether it
          follows the Windows system proxy or connects directly.
          This covers Skycord's web traffic and a call's connection to the server, with the server's name asked of
          that adapter's own DNS first. It does not move the voice and video itself, which WebRTC sends by Windows'
          own routing.
          The choices are kept by the app, so no server can read or change them.
        </span>
      </div>
      <button type="button" class="st-btn" @click="open">Open network settings</button>
    </div>
  </div>
</template>
