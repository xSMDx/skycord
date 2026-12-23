# Poke: design

**Status:** waiting for the owner to read it. Nothing is built.

## What it is

A Poke button, like TeamSpeak's. You poke someone, a message pops up on their screen and a sound
plays. You pick the sound others hear when *you* poke. In a voice call the whole room hears it,
which is the point: "some one sets their poke to a moan sound and every body in the room laughs".

## What the owner decided (2026-12-23)

- A poke button that pops up a message and plays a loud sound.
- People can set their own poke sound.
- Everyone may add their own sounds; a server can switch that off with a role permission.
- Sounds can be switched in Settings.

Everything else below is a proposal.

## How it works

**Poking.** Right-click a person (member list, voice list, DM, profile) → **Poke…**. A small box
opens: one optional line of text (up to 100 characters), the sound it will play with a play button,
and **Poke**. Enter sends it. Shift-click on Poke… sends at once with no text.

**Being poked.**

```
┌────────────────────────────────────┐
│  (Ana)  Ana poked you              │
│         "get in here, we're 4/5"   │
│                                    │
│  [Stop pokes from Ana]             │
│                [Close] [Poke back] │
└────────────────────────────────────┘
```

- It appears over whatever you are doing in Skycord, but never takes the keyboard: typing goes on
  where it was, and Enter in a chat cannot press a button in it.
- More pokes while it is open join the same box as a list, newest on top. Never a pile of boxes.
- With Skycord in the background you get a desktop notification as well.

**Who hears it**

| Where you both are | Who gets the pop-up | Who hears the sound |
|---|---|---|
| In the same voice call | The person poked | Everyone in that call |
| Anywhere else | The person poked | The person poked |

A deafened person hears nothing, poked or not. If it was them, the pop-up still shows.

**Your sounds.** Settings → Notifications → **Pokes**. You start with four built-in sounds. Add your
own: pick an audio file, drag a window of up to 5 seconds over it, listen, give it a name, save. Up
to 10 each. One is your current poke.

## The brakes

A poke is made to interrupt, so these come with the first version, not later:

- **One poke per person every 10 seconds**, and 20 in 10 minutes overall. The button counts down.
- **Every sound is levelled to the same loudness when it is saved.** A sound can be funny, never
  painful. "Loud" means well above the message sound, and it follows each listener's own volume.
- **Settings → Pokes: who can poke me** (everyone I share a server with / friends / nobody), and
  **what I hear** (their sound / always the normal poke / nothing). The second also covers pokes
  you only overhear in a call.
- **Stop pokes from Ana**, in the pop-up itself and in her right-click menu. She sees "Ben isn't
  taking pokes", the same words as for "nobody", so it doesn't single her out.
- **Do Not Disturb** stops pokes completely; the poker is told.
- **Per server**, two role permissions: **Poke Members**, and **Use Own Poke Sounds** (off = the
  person's poke plays the normal sound in that server's calls).
- A person you have muted for yourself in a call is silent when they poke, too.

## Approaches

**How does the room hear the sound?**

1. *Each person's app plays it (picked).* The server tells everyone in the call "Ana poked Ben, sound
   X" and each app plays its own copy. Volume, Deafen, "what I hear" and per-person mute all work,
   because each listener's app decides. A sound is downloaded once, then kept.
2. *The poker's app plays it into the call,* like the music bot. One stream, but nobody can turn it
   down on its own, and it fights with the poker's voice.
3. *A sound bot in the call.* Best for a full soundboard; far too much for a 5-second sound.

**How are uploads kept safe and level?**

1. *Your app converts it, the server checks it (picked).* The app cuts the window you chose, levels
   it, and sends plain uncompressed audio (WAV, mono, about 240 KB at most). The server reads the
   file itself: right format, 5 seconds or less, not above the loudness limit. A modified app cannot
   get a longer or louder one through, and the server needs no audio converter installed.
2. *Send the original and convert it on the server.* Smaller files, but it needs a converter on the
   server that opens files from strangers.

## What gets added

- **Server:** a `PokeSound` collection (owner, name, length, file), poke settings on the user, the two
  permissions, `POST /pokes`, sound upload, list, rename and delete, and one event, `poke`, sent to
  the person poked and to the people in their call. Additions only.
- **Permissions for servers that already exist:** both are on for everyone. New permissions normally
  start off, so these are added to each server's `@everyone` once, when the update first starts.
- **App:** the poke box, the pop-up, Settings → Notifications → Pokes with the sound cutter, two rows
  in Roles, and Poke… in the person menu.
- **Desktop app:** no new version needed.

## Left out of the first version

- A soundboard (playing sounds into a call without poking anyone). Your sounds would carry over.
- Server-owned sounds, and trading sounds between people.
- Poking someone who is offline, and pokes on Android while the app is in the background.
- A history of pokes.

## Questions for the owner

1. Outside a call, should people who are **not friends** but share a server be able to poke you?
   My pick: yes, with the switch above. In TeamSpeak everyone on the server can.
2. Should there be a **"mute poke sounds" switch for the whole call** that a moderator can press when
   it gets too much? My pick: not at first; the role permission covers it.

## How it will be checked

- The rules (cooldowns, who may poke whom, Do Not Disturb, "stop pokes from") against a real server,
  including two apps poking at the same moment.
- Uploads that lie: too long, too loud, not audio, right name with the wrong contents.
- The pop-up over a full-screen call, over Settings, on a phone, and while typing.
- Loudness measured on every built-in sound and on levelled uploads.
- By ear, in a real call with the owner: whether it is funny, and whether it is too loud.
