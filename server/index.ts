import { createServer } from 'http'
import { config }       from './config/env'
import { connectDB }    from './config/database'
import { createApp }    from './app'
import { initSocket, cancelAllCallEnds } from './sockets/chatSocket'
import { loadInstanceVoiceServers, setInstanceVoiceServers } from './config/instanceVoice'
import { backfillSearchFields } from './utils/searchBackfill'
import { readInstanceProfile, scanInstanceDir, instanceDir } from './utils/instanceProfile'
import { sweepAttachments } from './services/attachments'
import { sweepPictures } from './previews/pictures'
import { startPreviews } from './previews/service'

const start = async () => {
  try { config } catch (err) {
    console.error('❌ Env error:', (err as Error).message)
    process.exit(1)
  }

  // Before the database and before the socket: a misconfigured media server
  // should stop the process, not surface when somebody joins a call.
  try {
    const list = loadInstanceVoiceServers(config.livekit.serversFile)
    setInstanceVoiceServers(list)
    if (list.length) {
      const names = list.map(s => s.name).join(', ')
      console.log('✓ ' + list.length + ' instance voice server(s): ' + names)
    }
  } catch (err) {
    console.error('❌ Voice servers:', (err as Error).message)
    process.exit(1)
  }

  // Once, at boot: the route stays quiet, so a bad value is not repeated in the
  // log on every request. Nothing here stops the process — every problem has a
  // safe fallback, which is the whole point of reporting it instead.
  const instance = readInstanceProfile(process.env, scanInstanceDir(instanceDir(process.env, process.cwd())))
  for (const warning of instance.warnings) console.warn('⚠ Instance profile: ' + warning)

  try {
    await connectDB()
  } catch (err) {
    console.error('❌ MongoDB failed:', err)
    process.exit(1)
  }

  // Search fields for messages written before search existed. Not awaited:
  // the server comes up at once, and old links and mentions become searchable
  // a few seconds later on the first boot. Harmless on every boot after.
  backfillSearchFields()
    .then(n => { if (n) console.log(`✓ Search fields filled on ${n} message(s)`) })
    .catch(err => console.error('❌ Search backfill failed:', err))

  // Uploads nobody sent, and files whose message is gone. Hourly; unref'd
  // so it never holds the process open on shutdown.
  setInterval(() => {
    sweepAttachments()
      .then(r => { if (r.unsent || r.orphaned) console.log(`✓ Attachments swept: ${r.unsent} unsent, ${r.orphaned} orphaned`) })
      .catch(err => console.error('❌ Attachment sweep failed:', err))
  }, 60 * 60 * 1000).unref()

  // Preview pictures no message shows, and whatever is over their space.
  // Also when previews are off: the ones already kept still age out.
  setInterval(() => {
    sweepPictures()
      .then(r => { if (r.unused || r.evicted) console.log(`✓ Preview pictures swept: ${r.unused} unused, ${r.evicted} over the limit`) })
      .catch(err => console.error('❌ Preview picture sweep failed:', err))
  }, 60 * 60 * 1000).unref()

  const app        = createApp()
  const httpServer = createServer(app)

  initSocket(httpServer)
  console.log('✓ Socket.io ready')
  // After the socket, which the cards are sent over.
  startPreviews()

  /**
   * Bind to a single interface, loopback by default.
   *
   * Without the host argument Node listens on 0.0.0.0, which on a public box
   * means the API answers directly on the server's IP — over plain HTTP,
   * skipping the reverse proxy and therefore TLS, any CDN in front of it, and
   * every rule the proxy enforces. Found exactly that way on the production
   * host: `http://<origin-ip>:3001/health` returned 200 from the open internet
   * while every hostname was correctly proxied.
   *
   * Nothing legitimate needs it: the proxy connects over loopback. Overridable
   * via BIND_HOST for setups where the proxy runs on another machine or in a
   * separate container network — 0.0.0.0 is then a deliberate choice rather
   * than the silent default it used to be.
   */
  const host = process.env.BIND_HOST || '127.0.0.1'
  httpServer.listen(config.port, host, () =>
    console.log(`🚀 Skycord server → http://${host}:${config.port} [${config.nodeEnv}]`)
  )

  const shutdown = async (sig: string) => {
    console.log(`\n${sig} — shutting down...`)
    // Before anything waits: a room that emptied moments ago is inside its
    // grace period, and httpServer.close() below waits for open connections,
    // which is long enough for one of them to expire. A call this process is
    // about to stop tracking has not ended — on a restart the clients
    // reconnect to the NEW process and rejoin there — so a parting
    // "Call ended" would be the very thing the grace period exists to stop.
    cancelAllCallEnds()
    httpServer.close(async () => {
      const m = await import('mongoose')
      await m.default.disconnect()
      console.log('✓ Clean shutdown')
      process.exit(0)
    })
  }

  process.on('SIGTERM', () => shutdown('SIGTERM'))
  process.on('SIGINT',  () => shutdown('SIGINT'))
  process.on('unhandledRejection', (r) => console.error('Unhandled rejection:', r))
}

start()