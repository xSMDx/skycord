/* Roadmap and changelog content, lifted verbatim from the app-shell
   landing page so there is one source of truth for both. */
(function (w) {
  'use strict';
  var ROADMAP = [
  {
    stage: 'now', label: 'Building now', title: 'Channels & servers',
    items: [
      'Servers with text and voice channels, categories, and invite links — live now',
      'Roles and permissions, and channels only some people can open — live now',
      'Server settings, with a page for the server, its roles, and each channel — live now',
      'Server Mute, Server Deafen and Disconnect for someone in a voice channel — live now',
      'Dragging channels and categories into whatever order you want — live now',
      'Moving somebody into a different voice channel, rather than only disconnecting them — live now',
      'Kicking and banning, with a list of who is banned and a message to the person — live now',
      'Per-server notification settings, and hiding muted channels — live now',
      'A per-server profile'
    ]
  },
  {
    // Un-frozen 2026-08-25. It was on hold while channels was desktop-only;
    // channels shipped, so the phone caught up. Built in slices, and only the
    // finished slice is described as done.
    stage: 'now', label: 'Building now', title: 'Phone layout',
    items: [
      'Servers and channels on a phone — the server rail sits beside the channel list — live now',
      'Everything you tap is thumb-sized, and the buttons that used to need a hover are just there — live now',
      'Voice on a phone: a full-screen call with big buttons, who is in the room, and the music playing in it — live now',
      'Every screen fits a phone: sign-up, Settings, Server Settings and the music player — live now',
      'Making channels and sending invites from your phone'
    ]
  },
  {
    stage: 'shipped', label: 'Live now', title: 'One-command install',
    items: [
      'One command on a fresh Linux server: the app, the database, and the voice server together — live now',
      'Sensible defaults, so the secure setup is the one you get without reading anything — live now',
      'Updates that are one command too, and a broken update puts the last version back by itself — live now'
    ]
  },
  {
    // Shipped in v0.21.0, the first Android release (built for 0.20.99 and
    // held back, owner 2026-11-02). Kept where it was rather than moved to
    // the end: it is the newest thing that went live. The phone layout and
    // call screen in the browser shipped in v0.20.99 and live on the Phone
    // layout card.
    stage: 'shipped', label: 'Live now', title: 'Android app, in beta',
    items: [
      'A real app rather than a website saved to your home screen, for Android 8 and newer',
      'Notifications that arrive when the app is closed, over the app’s own connection rather than Google’s',
      'Calls that ring full screen, even on the lock screen, with Answer and Decline',
      'Your own list of servers to switch between, like the desktop app',
      'It updates itself, the way the Windows app does',
      'iPhone, and the app stores, are not part of it. It is a download from the releases page'
    ]
  },
  {
    // Next after v0.21 (owner, 2026-10-26): the Windows app taken much
    // further than the web client in a window, then end-to-end encryption.
    stage: 'next', label: 'Next up', title: 'Desktop app, further',
    items: [
      'A real desktop app instead of a browser tab — for Windows and Linux, live now',
      'Much more of what a real Windows app can do, beyond the web app in a window — next',
      'Add other people’s servers and switch between them, like TeamSpeak — your friend hosts his, you host yours, one app for both — live now',
      'Your own screen-share picker, with the stream quality you choose — live now',
      'Notifications you can reply to, a tray icon, and an unread count on the taskbar — live now',
      'Push-to-talk that works while the app is in the background',
      'Invite links that open the app',
      'Per-app audio capture, so sharing a game does not echo the call back'
    ]
  },
  {
    // After the apps deliberately, not by preference: with messages deleted
    // from the server once delivered, the device holds the only copy, and a
    // browser tab that "clear site data" can wipe is the wrong place for it.
    stage: 'next', label: 'Next up', title: 'End-to-end encryption',
    items: [
      'Tick a box when you make a chat and nobody but the people in it can read it — not us, not whoever runs the server',
      'New devices approved from a device you are already signed in on',
      'A backup code, so losing your laptop does not lose your history',
      'Needs the desktop and phone apps first: once messages are deleted from the server, your device holds the only copy',
      'Encrypted calls as well as messages'
    ]
  },
  {
    stage: 'idea', label: 'Being looked at', title: 'Quality of life',
    items: [
      'Filtering out other people talking near you — a different, harder problem than noise, and not solved yet',
      'Screen-share sound from one app instead of the whole PC, so sharing audio no longer sends the call back as an echo',
      'Link previews in chat',
      'Jump straight to any message from a link'
    ]
  },
  {
    stage: 'idea', label: 'Being looked at', title: 'Fun stuff',
    items: [
      'Custom emoji uploads',
      'Soundboard for calls',
      'Activity status like "Listening to Spotify"',
      'Themes that follow you between devices, and browsing ones other people made'
    ]
  },
  {
    // Last, because it is history rather than plan — and kept rather than
    // deleted: a roadmap that quietly removes what it delivered reads as one
    // that never promised it.
    //
    // Shipped in v0.14.0/v0.14.1, and shipped DIFFERENTLY from what this card
    // used to say. The old wording survived four releases past delivery, still
    // sitting under "Next up" and still promising an auto-pick that was
    // deliberately dropped.
    stage: 'shipped', label: 'Live now', title: 'Choose your voice server',
    items: [
      'Run more than one voice server, so people far from the box do not sound like it',
      'A voice channel can be pinned to one of them, and everyone in that channel lands on the same one — otherwise nobody hears anybody',
      'For direct calls you pick your own default, and anyone in the call can move it somewhere else mid-conversation',
      'Every server carries its own credentials, encrypted where they are stored, so one leak cannot reach the others',
      'It does not silently pick the fastest one for you. That was the original plan and it was dropped: guessing wrong splits a call in half, and the app now names the server you actually landed on instead'
    ]
  }
];

  var RELEASES = [{
    v: 'v0.27.0', date: 'Dec 26, 2026', time: '23:30 UTC+1', title: 'Move people in voice, and private channels in one step',
    items: [
      ['add', 'Move people between voice channels. Right-click someone in a voice channel (long-press on a phone) and pick Move To, or on a computer drag them onto another voice channel. Their call switches by itself and tells them where they went. You need the Move members permission, you can only move people below you, and you must be able to join the channel you move them to. They only need to be able to see it, and they can stay as long as they are in it. Move members also gets you into a voice channel that is full.'],
      ['add', 'Private channels in one step. When you make a channel there is now a Private channel switch, if you have the Manage roles permission. The channel is hidden from everyone else from the start, you choose who gets in under Edit Channel, Permissions, and it carries a small lock in the list.'],
      ['add', 'A warning when a call keeps dropping. After three drops in three minutes, the call panel and the phone’s call screen say: “This call keeps dropping. Try another network.” Skycord still rejoins by itself.'],
      ['imp', 'The app offers only what your role allows. Without permission to send messages, a short note stands where the message box was. Pin, delete for other people’s messages and new reactions show only when your role has them. A channel you can see but not open is greyed out and says so when you click it.'],
      ['imp', 'A channel can stop a role from moving people. In a voice channel’s or a category’s Permissions, under Advanced permissions, deny Move members to the role. A channel rule can take this away, but not give it.'],
      ['imp', 'People with the Manage messages permission skip slowmode, as the server owner already did.'],
      ['fix', 'Permission changes now reach calls that are already running. Take Connect away and the people already in the channel are removed, unless a moderator moved them there and they can still see it. Take Speak or Video away and it stops at once. Other permission checks are tighter too. If you run your own server, please update soon.'],
      ['fix', 'A chat opens in the right place. Switching to a chat shows its newest message, or the spot you had scrolled up to in it. Before, a short chat could open below its messages after a long one.'],
      ['fix', 'Reading back is steadier. Loading older messages keeps you on the one you were reading, jumping to a search result, a reply or a pin scrolls to it even when it was not loaded yet, and Jump to present no longer leaves messages out of order.'],
    ]
  }, {
    v: 'v0.26.0', date: 'Dec 23, 2026', time: '18:00 UTC+1', title: 'Music that carries on, kick and ban, and your choice of network',
    items: [
      ['add', 'The music carries on by itself. Autoplay is on from the start: when a music channel runs out of songs and somebody is still listening, Skycord goes on with songs that fit the last ones people added, by other singers too. A song somebody adds always comes first, and whoever controls the channel can skip an Autoplay song without a vote. After 3 hours in which nobody touched the music, it stops.'],
      ['add', 'A switch for Autoplay, on the channel’s card and as a button on the phone sheet. For new channels it is in Server Settings › Music. Autoplay needs a music source Skycord can search. On a server without one, none of this is shown.'],
      ['add', 'Pick several songs at once. Search, your own queue and a channel’s Up next now have a Select button, like your library. Tick songs, Shift-click for a range, or use Select all, then add them or take them out together. A channel takes about 10 songs from one person at a time; the rest stay selected.'],
      ['add', 'Kick and ban. Right-click someone in the member list or a voice channel, or open Server Settings › Members. Both ask first and take a reason if you want to give one. A ban can also delete what they wrote in the last hour, up to the last 7 days. You need the Kick members or Ban members permission, and you can only do it to people below you.'],
      ['add', 'A Bans page. Server Settings › Bans lists who is banned and why, with a search field and Revoke Ban. Someone who is banned can’t come back with an invite or through Discover.'],
      ['add', 'The server tells you itself. If you are kicked or banned, the server sends you a message: who did it, when, in your own time, and the reason if one was given. It is waiting for you if Skycord was closed. When a ban is lifted, you get a message too. Each has its own sound, and both follow the Message sound switch in Settings › Notifications.'],
      ['add', 'Choose the network Skycord uses, in the Windows app. Settings › Network, the tray menu and a shield on the server list let you pick a network adapter, for instance to keep Skycord off a VPN, and choose whether it follows the Windows system proxy. It changes at once, without a restart. It covers Skycord’s web traffic and a call’s connection to the server, not the voice and video themselves. The Windows app needs its v0.26.0 update for this.'],
      ['fix', 'Songs picked in your library go where you are listening. While you listen to a music channel, adding picked songs puts them in that channel’s queue. Before, they went to your own queue.'],
      ['fix', 'Ranks are checked every time. There was a gap in the check that keeps moderators from acting on people above them. It is closed. If you run your own server, please update soon.'],
    ]
  }, {
    v: 'v0.25.0', date: 'Dec 22, 2026', time: '20:00 UTC+1', title: 'Search your music, and your own keys for mute',
    items: [
      ['add', 'Search your music where you play it. The call’s music panel, the music sheet on a phone and your music room now have a search field. Type a title or an artist and pick what happens: Add, Play next or Play now. A pasted link works in the same field.'],
      ['add', 'Search from the chat. /search lists what it finds, /pick 2 plays the second one and /picknext 2 puts it next.'],
      ['add', 'Hearts, and a Liked songs page. Tap the heart on a song of yours, or on a link that is playing, and it is kept under Liked songs in your music room. The heart on a link saves that song to your music first.'],
      ['add', 'Drag songs into order. With a mouse, take a song in Up next by its handle and the others make room. On a touch screen or a keyboard, Move up and Move down still do it.'],
      ['add', 'Play something again from History. A song you added from your own music has a replay arrow there, and on a computer a heart too. History now shows covers.'],
      ['add', 'Your own keys for mute and deafen. In Settings › Keybinds, record a key for each. In the Windows app they work with Skycord in the background, minimised, in the tray or behind a game, the key still reaches the game, and a mouse side button can be one. In the Linux app other programs stop receiving the key, and mouse buttons can’t be used. In a browser they work while the tab is focused. Nothing is set until you record one. The Windows and Linux apps need their v0.25.0 update for this. It has not been tried in a real game yet, so please tell us how it goes.'],
      ['imp', 'The card of a music channel has more to look at. The top takes its colour from the cover, Up next shows who added each song and how many are waiting, and a new title changes letter by letter.'],
      ['imp', 'A music sheet made for phones. A big cover in the middle, with Save and Add under the controls. In the Android app, Back goes back one step instead of closing everything.'],
      ['imp', 'A menu on each music channel. On a computer, right-click a channel in the call’s music panel, or use its ⋯ button, for Pause, Skip, Add a link and Close for everyone, which asks first.'],
      ['imp', 'Long titles slide. A title that doesn’t fit slides across and back when you point at it, and every 30 seconds on a phone. It stays still if you turned motion down.'],
      ['imp', 'Deafened, nobody’s sound reaches you. While you are deafened, by yourself or by a moderator, the app no longer receives any voices, music or screen share sound. Before, it received them and kept them silent. Cameras and shared screens still show. When you undeafen, the sound takes a short moment to come back, with your music channel, streams and volumes as you left them.'],
      ['fix', 'Deafen could miss a voice. Someone told us they still heard a few people while deafened. Reading through the code, we found ways a voice could keep playing past Deafen, such as when a call reconnects, and closed them. We still don’t know what caused it for them, so if you still hear someone while deafened, please tell us.'],
    ]
  }, {
    v: 'v0.24.2', date: 'Dec 22, 2026', time: '13:00 UTC+1', title: 'Dropdowns that look like Skycord',
    items: [
      ['imp', 'Dropdowns look and move like the rest of Skycord. In Settings, Server Settings, channel settings, search filters, your status, the camera preview and the call’s connection panel, a dropdown now opens Skycord’s own list instead of the browser’s. The list grows out of its field, the highlight follows your mouse, and your choice has a tick. From the keyboard, the arrows, Home, End, typing and Enter work, and Escape closes only the list. It follows your Motion and Blur effects settings. Phones and touch screens keep their own picker.'],
      ['imp', 'The + on a music row opens a menu of your playlists, like the other menus in the app, on every screen that shows it.'],
    ]
  }, {
    v: 'v0.24.1', date: 'Dec 22, 2026', time: '12:00 UTC+1', title: 'Screen share bitrate, unread chats under the logo',
    items: [
      ['add', 'Choose how much a screen share sends. In Settings › Voice & Video, under Screen share, Bitrate is Auto or a ceiling from 1 to 12 Mbps. Lower it if the people watching see your share stutter on a slow connection. It takes effect the next time you share. The Windows and Linux apps have the same choice in their share window, under Frame rate, and remember it. Auto sends what it always has.'],
      ['add', 'Unread chats under the logo. A DM or group chat with unread messages shows as a small round avatar with a red count under the Skycord logo, up to five and then a +N chip that opens Home. Click one to open the chat. The counts now come from the server, so they are still there after a reload. Muted and closed chats are left out.'],
      ['add', 'Share your screen without a preview. Settings › Voice & Video has a new switch, Let others see a preview of my screen. Turn it off to share your screen without showing people a still picture of it.'],
      ['imp', 'A louder message sound. The new message chime is about 8 dB louder, and a burst of messages gives one chime instead of a pile of them. A call line, a rename or someone being added no longer counts as unread or chimes, and a chat you closed opens again when someone writes to it, unless it is muted.'],
      ['fix', 'Screen shares from a browser were held to 15 frames a second. Whatever your screen was doing, a share started in a browser sent 15 fps at up to 2.5 Mbps. It now sends 30 fps at up to 5 Mbps, the same as the apps do for 1080p at 30 fps.'],
      ['fix', 'A server deafen silences the call sounds too. When a moderator server deafened you, the voices in the room stopped but the join and leave sounds and the call chat sound kept playing. Now they are silent as well.'],
    ]
  }, {
    v: 'v0.24.0', date: 'Dec 20, 2026', time: '22:00 UTC+1', title: 'Music the whole call controls, roles finished, and who is watching',
    items: [
      ['add', 'A queue the whole call shares. Songs take turns between the people who added them, so one person cannot fill the queue. Play next and Move up or Move down still go ahead of the turn order, and Clear empties what is waiting and leaves the song that is playing.'],
      ['add', 'Vote to skip. With three or more people listening, a skip needs half of them, and whoever added the song can always skip it. A banner shows the vote, with a Skip too button.'],
      ['add', 'Shuffle and loop. Off, one song or the whole queue, shown on the channel card.'],
      ['add', 'Who can change the music. By default the people listening to it, or everyone in the call if the server chooses. A new Manage music permission can always change it.'],
      ['add', 'A card for the channel music, and its history. In the call flyout and on a phone: what is playing, who is listening, the vote, Up next, and History, the last 50 songs played in that voice channel. Notices tell you when a song starts, when one is skipped by vote and when one could not be played.'],
      ['add', 'Server Settings › Music. Take turns, Songs per person, Who can change a channel and Vote to skip, for each server.'],
      ['add', 'Roles, finished. Drag a role on the Roles page, or use Alt and the up or down arrow, to put it in order, and the other rows glide aside. Deleting a role asks first and says how many people have it. You cannot move a role at or above your own.'],
      ['add', 'Roles on people. A Roles menu on a member in the member list ticks roles on and off while it is open, and the profile card shows the roles someone has. A new Members page in Server Settings lets you search people, filter by a role and add or remove roles, and it is read-only without the Manage Roles permission.'],
      ['add', 'Mention a role. Type @ and pick a role after the people, and everyone who has it gets the ping. A role can be pinged if it allows mentions, or if you may mention @everyone. Editing a message can take a ping away but never adds one.'],
      ['add', 'See who is watching a screen share. The faces of the people watching sit at the top left of the stream, four of them and then a count, and a name shows under a face when you hover it. On a phone a small chip opens a Watching list.'],
      ['add', 'Call sounds. A sound when someone starts sharing their screen, when someone starts watching your share (only you hear that) and when a message arrives in the chat of your call. Each has a switch in Settings › Notifications › In calls, and being deafened silences them.'],
      ['add', 'Hover previews. Hover someone who is live in the voice list for a Streaming now card with a still picture of their screen, who is watching and a Watch button. Hover a server icon to see who is in voice and who is streaming.'],
      ['imp', 'Escape closes only the menu. With a right-click menu open, Escape now closes the menu and nothing underneath it, such as Server Settings.'],
      ['fix', 'A song that cannot be played no longer loops forever. With Loop song on, a link that could not be played was tried again without end. Now it counts as a failed song and is skipped.'],
      ['fix', 'Roles are safer to edit. Changing the same role from two places at once no longer clashes, and a role colour is checked before it is saved.'],
    ]
  }, {
    v: 'v0.23.3', date: 'Dec 14, 2026', time: '16:00 UTC+1', title: 'Sliders show their number, Skycord opens with Windows',
    items: [
      ['add', 'Open Skycord when you sign in to Windows. A new switch in Settings › Notifications, in the Windows app, opens Skycord by itself after you sign in, so calls and messages reach you without opening it. It starts off. It follows Windows: if you turn Skycord off in Task Manager, under Startup apps, the switch shows off. Uninstalling Skycord removes it.'],
      ['imp', 'Sliders show their number. The handle on a slider is a small circle until you hold it. Then it opens into a pill with the value inside, and the unit with it: a percentage, minutes, pixels or kbps. On a phone the handle is bigger and the number also shows above your finger, so it is never hidden under it. The music seek bar shows minutes and seconds the same way.'],
    ]
  }, {
    v: 'v0.23.2', date: 'Dec 13, 2026', time: '07:00 UTC+1', title: 'Deafen stays deafened',
    items: [
      ['fix', 'Deafen holds when your connection drops. If your connection dropped while you were deafened, Skycord rejoined the call with your microphone on, and you could hear everyone again while the button still said deafened. Now a rejoin keeps you deafened and your microphone off. Mute holds the same way.'],
      ['fix', 'Your sound settings are remembered. The volume you set for each person, their stream volume and muting someone just for you now stay after you leave the call or reload the app, on that device. Your own Mute and Deafen stay as you left them too, and the next call you join starts that way.'],
    ]
  }, {
    v: 'v0.23.1', date: 'Dec 7, 2026', time: '23:00 UTC+1', title: 'Names in voice, Settings as a card',
    items: [
      ['add', 'Fold a voice channel to faces. A chevron on a voice channel folds its list down to a row of faces on the channel, and opens it again. Skycord remembers which channels you folded, on that device. On a phone the chevron is always there.'],
      ['imp', 'Names are back in voice channels. Everyone in a voice channel has their own row again, with their avatar, their name, a muted or deafened icon, and LIVE while they share their screen. Click a row for their profile. Someone who joins slides in; someone who leaves fades out.'],
      ['imp', 'Settings is a card again. On a computer, Settings opens as a large card over the dimmed app instead of filling the screen, and still grows out of the gear. Click outside it or press Esc to close it. On a phone it still fills the screen.'],
    ]
  }, {
    v: 'v0.23.0', date: 'Dec 7, 2026', time: '18:00 UTC+1', title: 'A smoother Skycord',
    items: [
      ['add', 'The app moves. Things used to jump into place. Now buttons press and spring back, panels and menus come into focus out of a soft blur, and menus and Settings grow out of whatever you clicked. All of it follows the Motion setting (Full, Less or None) and your system’s reduce-motion setting, which always wins.'],
      ['add', 'A Blur effects switch in Settings, Performance, Advanced. Off is lighter on older machines. The Light level turns it off for you.'],
      ['imp', 'Getting around. Server icons press and spring back, and unread badges roll their digits. Categories glide shut, and the member list slides in as a drawer. A voice channel shows who is in it as a row of faces; a busy one folds the rest into a count that opens to show everyone. In Settings, one highlight glides down the list and pages swap softly. On a phone, a settings page pushes the list aside.'],
      ['imp', 'Messages. One highlight follows your pointer down the conversation, with the action bar riding on it. Reaction counts roll. Messages from other people type themselves out as they arrive. A deleted message squeezes out while the gap closes, and an image grows out of its thumbnail. The reply bar slides up out of the composer, the typing dots wave, and the jump-to-new button floats.'],
      ['imp', 'Menus, dialogs and notices. Dialogs tip upright and the quick switcher fades in. Menus grow from the pointer, their rows unfold, and one highlight follows the arrow keys. Tooltips spring in. Notices stack three high, unfold when you hover them, and can be swiped away; the update notice is one of them. On a phone, sheets settle on a spring.'],
      ['imp', 'Switches, sliders and tabs. Every switch and every slider in the app is now the same one. A switch’s knob stretches while you hold it. A slider’s thumb swells, its fill trails and a bubble shows the value. Tabs get a pill that glides between them, and the main button on sign-in and Create Server fills like liquid.'],
      ['imp', 'Calls. Mute, deafen and camera draw a slash through the same icon. The speaking ring comes on fast and lets go slowly. Tiles spring in and out while the others slide over, and the connection bars rise on a spring.'],
      ['imp', 'Files and status. A file you attach comes into focus as its tile grows in, and one you remove shrinks away while the others slide over. When your status changes, every status dot fades to its new colour as its cut-out springs into shape, and the status on your profile card swaps only the letters that change.'],
      ['imp', 'Themes. Changing the theme or the accent colour cross-fades.'],
    ]
  }, {
    v: 'v0.22.1', date: 'Dec 6, 2026', time: '23:00 UTC+1', title: 'Calls that say why, and firmer rules',
    items: [
      ['fix', 'People on a shaky connection stay in the voice list. Someone whose connection dropped and came back could stay in a call, heard by everyone, and still vanish from the voice channel’s list until they left and joined again. The list now stays right however the connection drops, and the server checks it against the call itself. Joining on a second tab or device hands the call over cleanly, and muted and deafened icons survive a reconnect. A call that ended while you were offline leaves your list, and “Call ended” is no longer written into a call that hasn’t ended.'],
      ['fix', 'A refused call says why. When the server turns a call down, a full voice channel for example, the call now stops at once and shows the server’s reason. On a computer it appears on the connection strip and in the toast; on a phone, on the call screen. Before, it tried again for about 20 seconds, flashed “No route” between tries and ended on a plain “Couldn’t connect”. A full channel now turns you away at once, instead of the retries squeezing you in if someone left meanwhile.'],
      ['fix', 'Joining a call after your computer slept. If your session had lapsed meanwhile, joining now renews it once and carries on, instead of failing on the way in.'],
      ['fix', 'The video button turns your camera on. Starting a video call from a conversation’s header, with no call up, joined the call but left the camera off. The camera now goes live once the call is up, even when the join takes a second try.'],
      ['fix', 'Signing out leaves the call. Signing out in the middle of a call kept you in it: your microphone stayed on, you still heard the call from the sign-in page, and your tile stayed on everyone’s stage. Signing out, or being signed out from another device, now leaves the call with the leave chime, and cancels a call that was still joining.'],
      ['fix', 'A server restart no longer signs you out. The app renews your session in the background, and any answer to that other than OK signed you out, so a server restart or a short outage signed out everyone whose renewal landed in it. Now only the server turning your session down signs you out. Anything else keeps you signed in and tries again 30 seconds later, and an upload caught in it fails on its own instead of signing you out and clearing the whole batch.'],
      ['fix', 'Firmer rules behind the scenes. You can call someone only if you could message them: friends, a shared group, or an earlier conversation. Only your own friends can be added to a group, the same rule as starting one. Shared themes are checked value by value before anything is applied. And the server is more careful with what each connection sends it.'],
    ]
  }, {
    v: 'v0.22.0', date: 'Nov 9, 2026', time: '20:00 UTC+1', title: 'Files in chat, and Skycord for Linux',
    items: [
      ['add', 'Send files. Attach photos, videos and files to a message in DMs, groups and channels: pick them, paste them or drop them, up to 10 at a time, with or without text. Each one starts uploading as soon as you add it, and if one can’t go, it says why under its tile before you send. In a server it follows the Attach files permission, which is now enforced. **If you host your own instance: files are capped at 25 MB each, kept in your database, and scanned by ClamAV when <code>CLAMD_HOST</code> is set. With a scanner set but unreachable, uploads are refused rather than let through unscanned.**'],
      ['add', 'Previews instead of links. Photos and videos show in the message, several sharing one box, and open in a large view with download and arrows. Other files show as a card with their name, type and size, and a download button. GIFs play in place, including GIF links in the middle of a sentence; reduced motion and “tap to play” still hold them still until you ask. The conversation list, replies, pins, search and notifications say “Sent a photo”, “GIF” or the file’s name, never a raw link.'],
      ['add', 'Skycord for Linux. The desktop app now comes for Linux as an AppImage, which runs on a stock Ubuntu with nothing extra installed, and as a .deb. It has its own launcher entry and icon, an unread count where your desktop shows one, and the same custom title bar. Sharing one app’s sound, or the whole computer’s, isn’t available on Linux yet, and the share picker says so.'],
      ['add', 'Files on Android (beta). Download saves a file to the phone’s Downloads, and a message that is only files is notified as “Sent a photo”, “GIF” or the file’s name instead of “New message”.'],
      ['fix', 'Calls on a self-hosted server dropped and re-joined every 15 seconds. The bundled voice server is now LiveKit 1.13.11. **If you run your own LiveKit, it needs 1.9.1 or newer.**'],
      ['fix', 'Your own full profile showed only some of its parts. It now fills its card, banner and status line included, as other people’s profiles do.'],
    ]
  }, {
    v: 'v0.21.0', date: 'Nov 8, 2026', time: '06:00 UTC+1', title: 'Skycord for Android, in beta',
    items: [
      ['add', 'An Android app, in beta: the first version, so tell us what goes wrong. Install Skycord on an Android phone (Android 8 or newer) from its releases page. It opens your own server, or skycord.xyz, keeps a list of the servers you use, and updates itself. Links to other sites open in your browser, the back button closes whatever is on top before it leaves a chat, and files you attach come from the phone’s own picker. **If you host your own instance, update the server before handing out the app: it shows your server’s own web client, and its phone screens come with v0.20.99 or newer.**'],
      ['add', 'Notifications on Android, without Google. The app keeps its own quiet connection to your last server, so messages, mentions and calls reach you even with Skycord closed. You get one notification per conversation, with every line, and you can reply from it. Tapping it opens that chat. If the phone was off for a while, it catches up on what you missed when it comes back. Your friends don’t see you online just because the app is listening. There is nothing to set up on the server for it.'],
      ['add', 'Calls ring like a phone call. A DM or group call shows a full-screen incoming call with Answer and Decline, even on the lock screen. Answer opens the call, and a call you didn’t pick up leaves a missed-call notification.'],
      ['add', 'Back in a call. In the app, pressing Back on the call screen keeps the call going and takes you back to chatting, with a bar at the top to return to the call.'],
      ['add', 'The new logo on Android. The headphones mark is the launcher icon and the notification icon.'],
      ['add', 'Right-click a shared screen for its own menu: its Stream Volume, even before you join, and Join stream or Leave stream, with the sharer’s usual options below. Right-clicking the person, in the call or in the voice channel’s list, offers Join stream and Leave stream too. Joining from any of them brings the stream to the front, and leaving puts the grid back.'],
      ['imp', 'Calls show the caller’s display name instead of their username on the ringing screen, the call screen and the missed-call notification.'],
      ['fix', 'The Windows app’s launch and update-check window showed the old logo. Installs from before v0.20.99 still opened it with the old mark. It now shows the new one, and it no longer waits for the update check before the app opens. Updating once is enough.'],
      ['fix', 'On a phone, the member list couldn’t be closed with Back without leaving the channel.'],
    ]
  }, {
    v: 'v0.20.100', date: 'Nov 2, 2026', time: '20:00 UTC+1', title: 'Windows only: buttons that match',
    items: [
      ['imp', 'Skycord draws its own minimise, maximise and close buttons in the Windows app, to match the rest of the title bar: they take your theme’s colours, close turns red under the mouse, and maximise becomes restore while the window fills the screen. One thing goes with Windows’ own buttons: the Snap Layouts menu that appeared when you hovered over maximise. Win+Z still opens it, and dragging the window to an edge of the screen still snaps it. **This update is for the Windows app only; servers stay on v0.20.99.**'],
      ['fix', 'After updating to v0.20.99, the taskbar and Alt+Tab kept showing the old icon. The app now sets its icon itself every time it starts, and the installer asks Windows to rebuild its icon cache, so a shortcut pinned to the taskbar or Start picks up the new one too.'],
      ['fix', 'The title in the Windows app’s bar clipped the bottom of letters like g and q.'],
    ]
  }, {
    v: 'v0.20.99', date: 'Nov 2, 2026', time: '08:53 UTC+1', title: 'Calls in your pocket, music on hold',
    items: [
      ['add', 'A call screen made for phones, in the browser you already have. It is full screen, with big round buttons on a sheet at the bottom — mute, camera and hang up — and swiping the sheet up shows who is in the call, the music playing in it, Invite people and Voice settings. When someone turns their camera on, their video fills the screen with everyone else in small tiles, and the buttons step aside after a few seconds until you tap. The person talking gets the big spot, and it doesn’t jump around when two people talk over each other. Tap the arrow to keep chatting, and a bar at the top takes you back to the call. The screen stays on while you’re in one.'],
      ['add', 'Hold to talk on phones. In a channel that uses push to talk, a big Hold to talk bar replaces the keyboard key you don’t have. It asks for the microphone when you join, so the first press isn’t interrupted, and it tells you if your voice isn’t getting through.'],
      ['add', 'Music in the phone call screen. The Music card shows what’s playing, with the cover and a title that slides when it’s too long. Tap it for the call’s music channels: tune in, add songs, skip, start or close a channel. On a phone, closing a channel takes two taps, because it stops the music for everyone.'],
      ['add', 'Pause the music in a call. A call’s music channel can be paused and resumed for everyone listening, and it picks up where it stopped. **If you host your own instance, update the music service before the server to get Pause. With an older music service nothing breaks; the button simply doesn’t appear.**'],
      ['add', 'Pick several songs at once. Select songs in your library, then add them all to your queue or delete them, with one confirmation. In a playlist the same selection removes them from that playlist instead. A long run that reaches the server’s limit waits and carries on by itself, and Cancel stops it.'],
      ['add', 'Upload several songs at once. Choose or drag in as many files as you like. They upload one after another, each with its own progress. If you hit the upload limit, Skycord waits and carries on by itself, and a file that fails doesn’t stop the rest. If your connection drops, the rest wait for you, with a Retry button.'],
      ['add', 'Reorder your queue. Drag a song up or down by the handle on its left, with a mouse or a finger, or use the arrow keys on the handle.'],
      ['add', 'Join a screen share to watch it. Someone sharing their screen no longer starts downloading to everyone in the call. You see who is sharing and a Join stream button, and the stream only loads once you join. Leave it whenever you like without leaving the call. On a phone, tap the person in the call sheet to join or leave their stream, and the stream you join takes the screen.'],
      ['add', 'Stream volume. Right-click someone to turn their shared screen’s sound down without touching their voice. On a phone, tap them in the call sheet, or long-press the stream you’re watching.'],
      ['add', 'A new logo. The Skycord creature now wears headphones, because Skycord is first a place to talk. It’s on the app icons, the browser tab, the loading screens, the Windows tray and taskbar, and the default avatars, which still blink. The new icon arrives with the update: Windows refreshes its icon cache as the update installs, and an installed web app picks it up the next time the browser checks.'],
      ['imp', 'The whole app works on a phone. Sign-up scrolls and every field fits, nothing slides sideways, and Settings, Server Settings, Notifications and the music player fit the screen. Every control is big enough for a finger, the member list is reachable in servers, interface zoom no longer shrinks the layout, and the grey tap flash is gone.'],
      ['imp', 'The music player on a phone has its controls back: the queue, seeking within a song, and a playlist strip you can actually see.'],
      ['imp', 'A Push to Talk setting saved on a computer no longer silences your microphone on a phone, which has no key to press.'],
      ['imp', 'The push-to-talk key on a computer now says why a press did nothing — the microphone blocked, missing or in use by another app — instead of failing silently. And a key you let go of before the microphone had come on no longer leaves it on.'],
      ['imp', 'The call log names the caller by their display name instead of their username.'],
      ['imp', 'Your own profile offers Edit profile instead of Message and Add friend.'],
      ['imp', 'Uploading too many songs at once now says “Too many uploads — wait a moment” instead of a message about profile updates. Profile, server and sticker uploads keep their own limit and wording.'],
      ['fix', 'Joining a voice call played whatever song was on in it. Now you hear a call’s music channel only after you tap Listen; the person who starts or shares a song still hears it.'],
      ['fix', 'The music queue lost its bottom half. On a computer, scrolling down a full queue carried on into the library behind it and pushed the rest of the queue off the screen.'],
      ['fix', 'Turning someone up past 100% could stop their volume applying at all. Now it makes them louder, up to 200%. In a browser that can’t send the louder sound to an output device you picked (anything but Default), the slider stops at 100% and says “Max 100% with this output device”.'],
      ['fix', 'Your status could jump back to an old one when another tab or device reported you idle.'],
      ['fix', 'Leaving a group didn’t stop that group’s live updates reaching you.'],
      ['fix', 'Server Settings flashed “isn’t available yet” while it loaded.'],
      ['fix', 'A lifted server mute didn’t put the person back on the air.'],
    ]
  }, {
    v: 'v0.20.9', date: 'Oct 5, 2026', time: '00:20 UTC+2', title: 'Everyone hears the same song',
    items: [
      ['add', 'Music you listen to together. Upload your own tracks or paste a link to build a library, then open a music channel in any voice call: everyone in the call can tune in, add to one shared queue, skip, go back, or jump to any point in the song. The server plays it, so nobody has to share their screen or play songs into their mic. The chat box does the same from the keyboard \u2014 /play a song, /skip, /prev, /seek 1:30, /queue. **If you host your own instance, music is off unless you choose it: the installer asks, or pass --music.**'],
      ['add', 'Notifications. DMs, group messages, mentions, calls and friend requests now tell you when Skycord is not the window in front \u2014 in the Windows app as proper Windows notifications you can reply to or mark as read without opening anything, and in a browser as the browser\u2019s own. A call rings in a small window of its own, with Accept and Decline.'],
      ['add', 'The Windows app stays in the tray when you close it, so calls and messages keep arriving. The tray icon shows a dot for unread messages and the taskbar button a count, and during a call the tray menu can mute and deafen you.'],
      ['add', 'Notification settings like Discord\u2019s. Right-click a server, a category or a channel to mute it, for fifteen minutes or until you turn it back on, or to choose whether it notifies you about every message, only when you are mentioned, or never. Servers start at only mentions, and a server can hide its muted channels. Settings \u203a Notifications has separate switches for the pop-ups, each sound, taskbar flashing and the unread badge \u2014 so you can turn the pop-ups off and still hear messages arrive.'],
      ['imp', 'Message sounds follow the same rules as notifications. Every message in every channel used to make a sound, muted or not, including the conversation you were reading. Now a muted conversation is silent, Do Not Disturb is silent, and the chat you are reading only makes a sound if you ask it to.'],
      ['fix', '@everyone in a DM or group played its sound twice, and the little notice it put up ignored a muted conversation and Do Not Disturb.'],
      ['fix', 'An address with a broken id in it \u2014 cut off, or mistyped \u2014 made the server answer with an internal error and write a stack trace to its log. It now just says the id is invalid.'],
    ]
  }, {
    v: 'v0.20.6', date: 'Oct 3, 2026', time: '03:10 UTC+2', title: 'A way to knock the server over, closed',
    items: [
      ['fix', 'A fault in the library Skycord uses for its live connection \u2014 the one carrying presence, typing, and who is sitting in a voice channel \u2014 let anyone who could reach the server disrupt it without needing an account. It is fixed by an update underneath, and nothing about how you use Skycord changes. **If you host your own instance, this is worth updating for.**'],
      ['fix', 'Three places where picking something filled the row with your accent colour instead of the normal highlight: choosing people in New Message and in Invite to Group, and the row you are on while picking a name after typing @. The accent already means hover, mentions and buttons, so a fourth meaning made those lists harder to read than the rest of the app.'],
    ]
  }, {
    v: 'v0.20.5', date: 'Oct 2, 2026', time: '15:40 UTC+2', title: 'Saying the same thing the same way',
    items: [
      ['imp', 'The changelog page you are reading. It was a wall of grey where every release looked like every other one, and the lines of text ran about twice as wide as anyone reads comfortably. Releases now sit against a dated spine so you can find one by when it happened, and the text is set to a width you can actually track.'],
      ['imp', 'Empty states \u2014 the message you get when a list has nothing in it \u2014 now look the same everywhere. There were twenty-two of them written separately, and they had drifted into slightly different sizes, colours and spacings. A few of them also used an emoji where every other part of the app uses a proper icon.'],
    ]
  }, {
    v: 'v0.20.4', date: 'Oct 2, 2026', time: '12:17 UTC+2', title: 'What the UI audit turned up',
    items: [
      ['fix', 'A tooltip staying on screen after you clicked the button it was describing, sitting on top of the menu the click had just opened. It happened on nearly every button in the app — a click both dismissed the tooltip and immediately brought it back. Tooltips now stay out of the way after a click, and still appear when you reach a button by keyboard'],
      ['fix', 'Friends › Online showing an empty page instead of saying anything, when you had friends but none of them were online. It now tells you that, rather than leaving you looking at a blank panel wondering whether something failed to load'],
      ['imp', 'Form fields across Settings now say what they are to a screen reader, and clicking a field’s label puts the cursor in it. The password fields also announce that they are required instead of relying on a red asterisk, which said nothing to anyone not seeing the colour'],
      ['fix', 'Settings › Performance was a mess: its panels ran together into one slab, the Advanced section had no arrow and nothing to say it could open, and the dropdowns inside it were drawn in your browser’s own light styling against the dark panel. The longer explanations were also being cut off mid-word. All of it reads properly now, and the two switches in there match the ones everywhere else'],
      ['imp', 'Rounded corners across the app are consistent now. They had drifted into nine slightly different amounts \u2014 a card here at one radius, a near-identical card there at another \u2014 which you would not spot on any one screen but which made the whole thing feel a little unsettled. They all come from one set of five values now.']
    ]
  },
  {
    v: 'v0.20.3', date: 'Oct 2, 2026', time: '01:14 UTC+2', title: 'A blip is not a hang-up',
    items: [
      ['fix', 'People vanishing from a voice channel while still being in the call. Who is sitting in a channel and who you can see on the call screen came from two different places — the server’s own list, and the call itself — and only one of them noticed a brief network drop. Lose your connection for a second and the server took you out of the channel for everybody, while the call carried on and you stayed audible: a list of five people next to a call with eight in it. Your connection coming back now puts you back where you were, with your mute and deafen intact'],
      ['fix', 'A “Call ended” notice appearing in a DM or group while the call was still going on. Losing your connection for a second was read as hanging up, and the end of the call was written into the conversation for good — where nothing takes it back. Restarting the server did it to every call at once, each of which then carried straight on under a message saying it had finished. The server now waits to see whether anyone comes back before deciding a call is over. Leaving a call yourself, or being disconnected from one by a moderator, still ends it straight away']
    ]
  },
  {
    v: 'v0.20.2', date: 'Oct 1, 2026', time: '13:45 UTC+2', title: 'The app can tell you what it is',
    items: [
      ['fix', 'The Windows app stopped updating itself. It gave the download eight seconds at launch and then walked away from it, so the installer landed in a cache folder and was never applied — every launch, with nothing on screen to say so. One person ran a version eight days old while two releases shipped past them, and tested a feature three times on a build that did not contain it. The app no longer waits for anything at startup: an update downloads in the background while you use it, and installs when you press Restart'],
      ['add', 'Settings › Updates: what version you are on, what the updater is doing, a progress bar while it downloads, and a Restart button when it is ready. It also says when it last checked, and says so when there is nothing to do — an updater that has quietly given up should not look the same as one with no news'],
      ['add', 'A notice when an update is ready, which waits for an answer instead of fading away, and never appears while you are in a call'],
      ['add', 'A debug page, for when something is wrong and nobody can see why. Tap the server icon in Settings › About this instance seven times. It shows the app version, whether the screen-share components loaded, and what the updater last did, and copies the lot to your clipboard in one press — nothing on it is private'],
      ['imp', 'The launch screen no longer reports an update check it is not waiting for. It appears and gets out of the way'],
    ]
  },
  {
    v: 'v0.20.1', date: 'Sep 28, 2026', time: '13:47 UTC+2', title: 'The noise filter stops eating your voice',
    items: [
      ['fix', 'DeepFilterNet was cutting far too hard, and on some voices you could barely hear yourself. It shipped turning down whatever it judged not to be speech by 24dB, a figure checked against a synthesised voice — loud, clean and perfectly articulated, which is the easiest thing a speech model ever hears. A real voice on a real microphone is the hard case: measured against a quieter voice in more noise, the same setting cost 9.8dB at the peaks and the full 24dB through the body of the voice, because the model is unsure far more often on real input. The model being unsure is not something we can fix. How much it costs when it is, is: it now turns down by 12dB, so a wrong guess costs a quarter of what it did and a quiet voice comes back four times louder. Less noise is removed in exchange — a quarter of it left instead of a sixteenth, still twice what RNNoise manages on steady sound'],
      ['imp', 'DeepFilterNet is marked Beta, in Settings and here, and says what to listen for: if your voice sounds thin or drops out, switch back to RNNoise and tell us. It is measured, not finished, and the measuring used a synthesised voice — which is exactly how the fault above got shipped in the first place'],
      ['imp', 'A new skycord.xyz. The site shows the app doing each thing it describes rather than listing it, the Roadmap and the Changelog are their own pages now instead of sections, and a wrong address gets a real page and a real 404 instead of the front page pretending to be found'],
      ['fix', 'The filter’s one-off download is about 12MB, not the 10MB both the app and this page promised. The package documents 10.2MB compressed a way the server does not compress it'],
    ]
  },
  {
    v: 'v0.20.0', date: 'Sep 27, 2026', time: '20:45 UTC+2', title: 'Skycord for Windows, and a new coat of paint',
    items: [
      ['add', 'Skycord for Windows, as a release candidate. It is in <a href="#download" data-ch="download">#download</a>: one installer, and it keeps itself up to date from then on'],
      ['add', 'The app keeps a list of servers, yours and your friends’, and switches between them from Settings › Servers. The list lives in the app, so no server can see which others you use'],
      ['add', 'Its own screen-share picker: a window or a whole screen, the stream quality (Gaming, Screenshare, or your own resolution and frame rate), and the sound of your whole PC when you share the whole screen. That sound includes the call itself, and the picker says so'],
      ['fix', 'A screen share that stops going blurry. Three things were doing it, all on the sending side: everything from 30 fps up was published as “motion”, which tells the encoder to keep the frame rate and shrink the picture under any strain; the share went out in two sizes at once, and because a share tile is small in a call, every viewer was handed the small one; and under real strain the encoder was still free to choose. Now only 60 fps counts as motion, one size goes out, and the resolution is held. A share that stutters can be read — a share that goes soft cannot'],
      ['add', 'A title bar that belongs to Skycord: where you are — Friends, Direct Messages, or # channel and server — and back and forward through where you have been, with Alt+Left and Alt+Right too'],
      ['add', 'Settings › Performance, for a machine that is feeling its age. Max is everything as it was. Light turns the graphics card off, holds a call to two camera tiles at 360p, waits for a tap before animated pictures move, and uses the plain Windows title bar — measured at 41% less memory on the machine it was built on. Most of that one saving is the graphics card, and the drawing moves to the processor instead, so video can look worse and the fan can work harder. Advanced sets each switch by hand, and the page says which ones wait for a restart'],
      ['add', 'A third noise filter, in beta: DeepFilterNet 3, the strongest of them, and the one that copes with keyboards, clatter and echoey rooms rather than only steady sound like fans. Measured, it removes 24dB of noise and costs 1.9dB of your voice — but measured against a synthesised voice, not a room full of real ones, which is why it is marked beta. If yours sounds thin or drops out, switch back to RNNoise and tell us. It downloads about 12MB the first time you turn it on, asks more of your processor than RNNoise, and adds about 40ms to your voice'],
      ['fix', 'An invite you copy carries the address of the server you are on, so it works for the person you send it to'],
      ['fix', 'The app asks your server for its page every time it opens, instead of trusting a copy it kept. An update reaches you now rather than the next time the cache happens to give up'],
      ['imp', 'Signing in lasts. A login now runs for 90 days since you last used it, on the web and in the app, instead of ending seven days after you signed in however often you came back. A server set up by hand from an older .env.example still says 7d there: change it to 90d, or delete the line'],
      ['add', 'Light, Dark and Automatic at the top of Appearance. Automatic follows your system and remembers which light and which dark you like; the studio themes sit below them'],
      ['imp', 'Skycord’s colour is Sky now: buttons, links, mentions and the things you select. The light themes use a deeper Sky that stays readable. If you had picked Blurple yourself, you keep it, and an Automatic swatch brings the default back'],
      ['imp', 'Text on a coloured button is measured, not assumed: it picks dark or light by contrast, so every accent stays readable. Yellow buttons were close to unreadable before'],
      ['imp', 'Skycord’s own typefaces, Archivo and Chakra Petch, now load from your server instead of from Google'],
      ['add', 'Status is a shape as well as a colour: a dot for online, a crescent for idle, a bar for Do Not Disturb and a ring for offline, so nobody has to tell green from red'],
      ['fix', 'When your microphone cannot go live, Skycord says why: no access, none plugged in, in use by another app, or a channel you can only listen in. A refused unmute no longer shows an open microphone'],
      ['add', 'Settings › About this instance says who runs the server you are on and how to reach them. Settings › Legal holds its documents, next to Skycord’s licence, its source, and the licences of everything the app bundles'],
      ['add', 'Signing up names the server you are joining and links its documents, and every document can be read before you sign in. Hosts set all of it in the installer or in .env'],
      ['imp', 'Calls stay dark in the light themes, so video is not framed in white, and a muted microphone no longer wears the same red as going live'],
      ['fix', 'Searching the member list filters it, menus are grouped under names, and Home in the server rail works from the keyboard'],
      ['fix', 'Safari before 16.4 showed a blank page; it loads again. Avatars, server icons and flags that fail to load fall back instead of showing as broken, and a server named with an emoji or a “<” no longer breaks its icon'],
      ['imp', 'A lighter first load: the animation library arrives only when something animates, and nothing animates a layout property any more'],
      ['imp', 'skycord.xyz is a Skycord server now. You are reading this in one']
    ]
  },
  {
    v: 'v0.19.1', date: 'Sep 12, 2026', time: '10:26 UTC+2', title: 'One command to host your own',
    items: [
      ['add', 'One command installs a server: <code>curl -fsSL https://skycord.xyz/install.sh | sudo bash</code> on a fresh Linux machine. It asks for the address people will use and an email for certificate notices, and works out or generates everything else'],
      ['add', 'It sets up the whole thing: Skycord itself, MongoDB 4.4 with a password and reachable only by Skycord, LiveKit for voice and video on a single UDP port, and Caddy, which gets and renews the HTTPS certificate on its own'],
      ['add', 'Updates are one command too. <code>sudo skycord update</code> takes a backup first, and if the new version does not come up healthy it puts the previous one back by itself. <code>sudo skycord auto-update on</code> does it every night'],
      ['add', 'Everyday commands for hosts: <code>status</code> shows the version, health, disk, the last backup and whether an update is waiting; <code>logs</code> follows what it is doing; <code>config</code> changes settings; <code>backup</code> and <code>restore</code> do what they say'],
      ['add', 'It fits around what you already run: a web server of your own (Skycord then listens on 127.0.0.1 and prints the block to paste into it), an existing MongoDB or LiveKit, or no voice at all'],
      ['imp', 'Every release is rehearsed before it goes out: a fresh machine installs it, updates to it and rolls a broken update back, and only then is it published'],
      ['imp', 'The self-hosting guides were rewritten around the installer, and the manual steps are still there for anyone who wants them']
    ]
  },
  {
    v: 'v0.19.0', date: 'Sep 11, 2026', time: '21:40 UTC+2', title: 'Search, and scrolling all the way back',
    items: [
      ['add', 'Search. The box at the top right of a server searches all of it; in a direct message or a group it searches that conversation. Type words, put a phrase in quotes to keep it together, or put a minus in front of a word to leave it out. Words match whole and ignore case and accents, so 10 finds #10 but not #110, and cafe finds Café'],
      ['add', 'Filters, the ones you would expect: from: a person, in: a channel, has: a link, an image, a video or an embed, and mentions: a person. Type the word and its colon and the box suggests who or what you mean. More filters adds dates — before, after or on a day, by your own clock — and whether a message is pinned. Files, sounds, polls, stickers and forwards are listed and marked Soon, and so is author type, because none of those exist in Skycord yet'],
      ['add', 'Results open beside the chat, newest first or most relevant first, with the words you searched for marked. Pick one and the chat goes to it — into another channel if that is where it was posted, and as far back as it was written, not only as far as happened to be loaded. Your last few searches in each place are kept on your device and nowhere else'],
      ['imp', 'Search only ever looks where you can read. A private channel you cannot open, or a channel whose history is hidden from you, never turns up in your results'],
      ['add', 'On a phone, search is a screen of its own. The header there has no room for a box worth typing into, so the magnifier opens one that does'],
      ['add', 'Scroll back through the whole of a channel. It used to show its newest fifty messages and nothing before them, so a reply to anything older had nothing to jump to. Older messages now load as you scroll up, all the way to the first one, and a reply quote, a pinned message or a search result takes you to its message however old it is. When you are that far back, a bar says so, counts what has arrived since, and takes you back to the present in one click'],
      ['fix', 'Messages posted in a private channel were still sent to the devices of members who could not open it, and somebody joining a server through an invite saw its private channels listed until they reloaded. Who sees a channel is now decided by one rule everywhere — the channel list, what the server hands over, and what arrives live — and a change to roles or channel permissions takes effect straight away, without a reload'],
      ['add', 'The Members tab on a role does its job. Since roles arrived it has been a placeholder; now it lists who holds the role, with a box to filter them, and Add members offers everyone you are allowed to give it to. Taking a role away is one click, the role list shows real counts instead of a dash, and all of it updates live when somebody else changes a role'],
      ['imp', 'Menus follow permissions rather than ownership. The server menu, the channel and category menus and the plus for a new channel now appear for whoever holds Manage Channels or Manage Server. The permissions already allowed those things; the menus had not caught up'],
      ['fix', 'Dragging a category to a new place did nothing: it lifted, showed where it would land, and went back. It moves now — and categories also have Move Up and Move Down in their menu, for a keyboard, or a trackpad where a long drag is fiddly'],
      ['fix', 'The channel header showed the same line, “Discuss anything on Skycord”, for every channel. It shows the channel’s own topic now, with the full text on hover when it is long'],
      ['fix', 'The permissions page stacks its columns in a narrow window instead of squeezing them past the edge, and keyboard focus no longer vanishes when its save bar goes away'],
      ['fix', 'Tooltips no longer replace the names screen readers use for buttons that already had one']
    ]
  },
  {
    v: 'v0.18.0', date: 'Sep 10, 2026', time: '18:15 UTC+2', title: 'Moderation in voice, and switches that mean it',
    items: [
      ['add', 'Server Mute, Server Deafen and Disconnect. Right-click somebody sitting in a voice channel and, if you have the permission and outrank them, you can silence them for the whole room, cut them off from hearing it, or drop them out of the call. A mute sticks until somebody lifts it — leaving and coming back does not clear it, and neither does restarting the app. Disconnecting is not a punishment that lasts: they can walk straight back in, which is the point of having it separate from kicking'],
      ['add', 'Drag your channels into whatever order you like, inside a category or out of one, and drag the categories themselves into order too. Until now a sidebar could only ever be in the order things were created in, because nothing could write an order back'],
      ['imp', 'Speak and Video are real permissions now. Take Speak away in a channel and people can join and listen but cannot transmit — they arrive muted with no way to unmute. Take Video away and the camera and screen-share buttons stop being offered rather than failing when pressed. Both are enforced by the voice server itself, so they hold whatever the app is asked to do'],
      ['imp', 'Use Voice Activity forces push-to-talk on the people who do not have it — a way to keep a noisy channel usable. It is marked App-enforced in the permission list, and that label is doing real work: unlike the others, this one is honoured by the app rather than by the voice server, so treat it as tidying rather than as silencing somebody. Server Mute is the one that silences'],
      ['add', 'Read Message History, Mention @everyone, Add Reactions and Manage Messages all do something now. Without Read Message History a channel opens empty and fills up from the moment you arrive — you can still post. Without Mention @everyone the words still appear exactly as typed, because nobody should have their message edited to enforce a setting, but the channel does not light up. Without Add Reactions you cannot start a new reaction, though you can always join one somebody else started, and you can always take your own back'],
      ['add', 'Manage Messages covers pinning and deleting other people’s messages. Pinning used to be open to every member, including unpinning what a moderator had pinned. Deleting somebody else’s message could not be done by anyone at all, owner included, which meant a channel could not really be moderated. It can now — and it still never lets anyone EDIT what another person wrote, which is not moderation and never will be'],
      ['fix', 'Fifteen permission switches were doing nothing. The last release said seven were waiting on features that did not exist yet; the truth was that fifteen more were switches you could set, that read as working, and that changed no behaviour whatsoever. Turning off Speak did not stop anyone speaking. All fifteen are either enforced as of this release or labelled honestly, and there is now an automated check that fails if a switch is ever added without one or the other'],
      ['imp', 'The permission list says which kind of gap each unfinished switch has. Soon means the feature itself does not exist yet, so there is nothing to grant — twelve of them, including bans, attachments, custom emoji and the audit log. That is up from the seven claimed last time, which was an undercount rather than a regression'],
      ['fix', 'Clicking two servers quickly could leave you looking at one server’s channel list with another server’s conversation open beside it, if the second one finished loading first'],
      ['fix', 'Channel rows were announced to screen readers as a single control when they are two — the channel itself and the menu beside it — which left that menu unreachable without a mouse. The same was true of category headers and the buttons on them'],
      ['imp', 'Rearranging channels only needs Manage Channels now, rather than being the server owner’s alone. Anyone who could already rename a channel from its menu could not drag that same channel, which made no sense from either side']
    ]
  },
  {
    v: 'v0.17.0', date: 'Sep 2, 2026', time: '10:40 UTC+2', title: 'Roles, and channels only some people can open',
    items: [
      ['add', 'Roles. A server can have them now — a name, a colour, and a set of things holders are allowed to do. They live under Server Settings, they sit in an order, and that order is what decides who can edit whom: you can only manage a role below your own. Everyone already has @everyone, which is the floor the rest sit on'],
      ['add', 'Private channels. Open the settings for a channel, switch on Private, and pick the roles and people who get in. Everyone else stops seeing it entirely — it is gone from their sidebar, not greyed out, and the server refuses to hand over its messages even to someone who knows its address. If you would rather people could see that it exists and ask for access, there is a switch for that too'],
      ['add', 'Private voice channels lock joining as well as seeing. A voice channel that is merely hidden is still joinable by anyone who has been in it before, so switching one to private takes away both at once'],
      ['add', 'Categories carry permissions, and the channels inside follow along. Lock a category and everything under it is locked, with no copying and nothing to keep in step. A single channel can still open itself back up if you want one public room inside a private group'],
      ['add', 'An Advanced section on every channel and category, for the cases the Private switch cannot express — every permission individually set to allow, deny, or left to inherit from whatever is above it'],
      ['imp', 'Jobs that used to be owner-only are now permissions you can hand out. Creating and renaming channels, editing the server, managing invites and voice servers, kicking people — all of them can go to a role instead of only to you. Deleting the server stays yours alone, and no permission will ever grant it'],
      ['imp', 'Administrator grants everything and still does not reach the owner. An administrator cannot kick you, cannot ban you, cannot edit your roles, and cannot delete your server. That is not a setting; it is how the model is built'],
      ['imp', 'Anyone can create an invite by default now, rather than only the owner. If you would rather they could not, turn Create Invite off for @everyone under Roles'],
      ['imp', 'Every permission has a plain description saying what it actually lets someone do, and what it looks like when it is switched off. Seven of them are marked Soon — webhooks, slash commands, text-to-speech, nicknames, priority speaker and the audit log describe features Skycord does not have yet, so their switches are disabled rather than quietly doing nothing'],
      ['fix', 'Server settings pages that were listed but empty now say so on the row itself rather than only once you open them']
    ]
  },
  {
    v: 'v0.16.0', date: 'Sep 2, 2026', time: '03:10 UTC+2', title: 'Eight new looks, and a profile worth building',
    items: [
      ['add', 'Eight new themes under Appearance, borrowed from apps you already know the look of: Spotify, Graphite, Linear, Vercel, Stripe, GitHub, Notion and Stoat. Each one brings its own accent colour so it reads as itself straight away, and you can change that accent afterwards without losing the rest of the theme'],
      ['add', 'Save a look you have built, under a name of your own, in Appearance. Saved themes live on the device you saved them on for now — to move one to another computer, or send it to someone else, the share code further down that page already does exactly that'],
      ['add', 'Discover has two tabs now: Servers, and Themes. The Themes tab is a gallery of everything above plus anything you have saved. Click one and it applies immediately — nothing to confirm, and nothing you cannot undo by clicking another'],
      ['imp', 'Your profile is built around your card now. The card used to be a small preview beside a narrow column, with your display name and about-me stranded underneath it while your avatar, banner and status sat in a separate column entirely — two halves of the same thing, pretending to be unrelated. The card is large, it stays put while you scroll, and every control sits in one list beside it, writing to it as you go'],
      ['imp', 'Appearance keeps its preview on screen while you work. It used to sit at the top of the page and scroll away after the first section, which meant eight of the nine things you could change were changing something you could no longer see'],
      ['imp', 'Menus and dialogs now open out of the thing you clicked, the way they do on a Mac, rather than appearing from the middle of the screen with no connection to what you pressed'],
      ['fix', 'The banner colour picker opened in the wrong place. Clicking the banner on your card opened it far away, down beside a different control — because it was pinned to that control rather than to your click. It now opens where you clicked, whichever of the two ways you get to it'],
      ['fix', 'Tapping your avatar on the profile card opened a two-item menu just to reach the thing you had already asked for. It goes straight to the picker'],
      ['fix', 'A thin grey bar sat across the message box on a phone, looking like a scrollbar for something that could never scroll. It was never real — there was nothing to reach sideways'],
      ['fix', 'The GIF button is gone from the message box on a phone, and the space goes to the box you type in. Nothing is lost: the emoji button opens the same picker, already on its GIF tab, so a GIF is still one tap away on a row that now fits four comfortable targets instead of five cramped ones'],
      ['fix', 'The section list in Settings could not reach its own bottom. Scrolling all the way down left the highlight two or three items short, and clicking one of those scrolled as far as it could and then quietly moved the highlight back to where it had been'],
      ['imp', 'The roadmap listed "more themes and customization options" as something being looked at. Most of that shipped here, so it now says what is genuinely still missing: themes that follow you between devices, and somewhere to browse ones other people have made']
    ]
  },
  {
    v: 'v0.15.2', date: 'Sep 1, 2026', time: '11:38 UTC+2', title: 'Video calls, and a picker that fits your thumb',
    items: [
      ['add', 'The video button in a conversation actually starts a video call now — it used to say "coming soon". Press it and you get the camera preview first: pick which camera, see yourself, then join with video already on. If you are in a call and your camera is live, the same button turns it off. Hanging up stays with the phone button next to it'],
      ['imp', 'The emoji, GIF and sticker picker is a proper bottom sheet on a phone. It used to be a small floating card designed for a mouse, wedged above the message box with a strip of chat still showing beside it. Now it comes up from the bottom edge, fills the width, dims the app behind it, and closes when you tap away'],
      ['fix', 'The picker had no way out — it disappeared the instant you dismissed it, on computers too. It slides away now'],
      ['fix', 'Screen sharing from a phone was a button that did nothing at all and said nothing about why. It is now switched off with an explanation. Phone browsers genuinely cannot capture a screen — neither iPhone nor Android allows it from a web page, whatever the app. It needs the desktop app, which is on the way']
    ]
  },
  {
    v: 'v0.15.1', date: 'Sep 1, 2026', time: '11:00 UTC+2', title: 'Calmer, and easier to hit',
    items: [
      ['add', 'A Reduce motion switch, under Appearance. Turns off animations and transitions across the app — worth a try if Skycord feels sluggish on an older machine, or if movement bothers you. Loading spinners keep turning either way, because they are telling you something is happening rather than decorating. If your phone or computer already asks for less motion, that is respected whether this is on or off'],
      ['fix', 'Buttons in Settings and in the emoji, GIF and sticker pickers were too small to hit reliably on a phone — the emoji category strip was 28 pixels, about half what a thumb needs. Everything is a proper size now, and the category strip scrolls sideways instead of squeezing itself to fit'],
      ['fix', 'Tapping the search box in the emoji or GIF picker on an iPhone zoomed the whole page in and never zoomed back out'],
      ['imp', 'Messages no longer bounce as they arrive. Each one used to overshoot its place and settle back, which is charming the first time and tiring by the hundredth. It still slides in, just calmly, and quicker than before'],
      ['imp', 'The little toolbar on a message now fades in instead of snapping into existence, and it no longer sits invisibly in the way of a click'],
      ['imp', 'Less fidgeting in general. Things used to grow when you pointed at them — the avatar on every message, the buttons beside the message box, the reaction pills. Hovering now just changes colour, and the squeeze happens when you actually press. Reaction pills gained that press feedback, which they never had'],
      ['fix', 'The emoji and attachment buttons by the message box gave no sign they had been clicked on a computer'],
      ['fix', 'The loading screen could stay on top of everything after the app had finished loading, if you opened Skycord in a background tab. It cannot block you now'],
      ['imp', 'The roadmap said we were looking at "a stronger noise filter" — which is what shipped back in July. Rewritten to say what is actually still missing: handling clatter and echoey rooms, and separately, filtering out other people talking near you, which is a harder problem and not solved']
    ]
  },
  {
    v: 'v0.15.0', date: 'Sep 1, 2026', time: '06:59 UTC+2', title: 'Everywhere you are signed in',
    items: [
      ['add', 'Settings now has a Devices page: every place your account is signed in, what it is — “Chrome on Windows”, “Safari on iOS” — the address it connected from with that country’s flag beside it, and when it was last used. If a row is not you, sign it out from there'],
      ['add', 'Sign out one device, or all the others at once and keep the one you are holding. The Account page used to have a “Logged-in Devices” row that read “1 device” next to an arrow that did nothing — the number was made up, and it was never true for anyone signed in twice. It goes to the real page now'],
      ['imp', 'Working out the country happens on your own server, from a database on its disk. Nobody is told your address to draw a flag on it. It is a rough lookup and the page says so — a VPN or a phone network is often put in the wrong country'],
      ['fix', 'Signing out on one device signed you out on all of them. Close a session on a shared computer and your phone was logged out too, with no way to do one without the other. It signs out the one you are on'],
      ['fix', 'Changing your password did not sign your other devices out. That is backwards — someone changes their password precisely because they think a session somewhere is not theirs, and that was the one case where nothing happened. Every other device is signed out now, and you keep the one you are using'],
      ['fix', 'Declining a friend request did nothing at all. The row disappeared and the request was still there when you came back, and the person who sent it never found out. It actually declines it'],
      ['fix', 'The Friends tab on a phone was broken, not merely cramped. “Add Friend” was five pixels wide at the edge of the screen, the list was squeezed into a quarter of the width with every name invisible, and each row’s buttons were drawn outside the row on top of the column next to it. Rebuilt: one column, the tabs across the full width, names that fit, and everything big enough to hit with a thumb'],
      ['fix', 'A profile picture, banner or sticker could point anywhere — including at a page of someone’s choosing that quietly records the address and browser of everyone who looks at the profile. Only the size was ever checked. Now the address has to be a real image from a safe source'],
      ['imp', 'Theme codes you copy and paste now start with “skycord-theme:”. They used to say “sykord” — a spelling mistake in a folder name that had leaked out into the one part of this feature people actually read. Codes with the old spelling keep working, including ones already sitting in your messages'],
      ['imp', 'Buttons that are only an icon — closing a dialog, showing a password, the toggles in settings — now say what they do to a screen reader. Twenty-two of them said nothing at all'],
      ['imp', 'Small honesty fixes: the empty pictures in the Friends tab are proper icons rather than emoji, the “no friends” message says which thing is empty, and the two-factor and devices rows no longer pretend to be finished when they are not']
    ]
  },
  {
    v: 'v0.14.1', date: 'Aug 31, 2026', time: '02:40 UTC+2', title: 'One place to put your voice servers',
    items: [
      ['add', 'If you run Skycord yourself and have more than one voice server, you can now offer all of them to everyone on your instance at once. They go in a file next to your other settings, and every server on that instance can point a channel at any of them — instead of each owner adding the same ones by hand, over and over, and again every time a key changes'],
      ['imp', 'Your keys stay yours. A server owner picking one of your voice servers never sees the credentials for it — before this, the only way to share one was to hand them over. Nothing about them is written to the database or sent to a browser'],
      ['imp', 'They show up in every server’s voice settings marked as coming from the instance, and cannot be edited or deleted from inside the app — they are yours, not the app’s. Shown rather than hidden, so nobody re-adds a server that was already there'],
      ['fix', 'A bad entry in that file now stops the server from starting and says which entry is wrong, instead of looking fine until somebody joins a call and it does not work'],
      ['imp', 'Nothing changes if you do not use it. Instances with one voice server carry on exactly as before, with no file and nothing to configure'],
      ['imp', 'Notices in the app — the one about who can see your screen, and the one about a host disconnecting — read as part of the app now instead of a generic warning box']
    ]
  },
  {
    v: 'v0.14.0', date: 'Aug 30, 2026', time: '20:45 UTC+2', title: 'Your own voice servers',
    items: [
      ['add', 'Run your own voice servers and point channels at them. A server owner adds theirs once, and a voice channel can sit on whichever one is closest to the people using it — everyone in that channel connects to the same one, because a call only works if all of it is in one place'],
      ['add', 'Direct and group calls get a choice too: pick a default in Voice &amp; Video, and anyone in the call can move it while it is running. Everybody in the call moves together — it is their call, not whoever dialled first'],
      ['add', 'Every call now says which server it is on, in the connection panel. Whoever runs the machine your voice passes through can record what crosses it, so being sent to one is never silent'],
      ['add', 'A proper Edit Channel dialog — a topic, slowmode, a user limit, bitrate, invites, and the voice server, instead of renaming being the only thing you could change'],
      ['fix', 'Slowmode did nothing. It saved, it showed up in the dialog, and no part of sending a message ever looked at it, so anyone could post as fast as they liked. It works now: the wait is counted from your last message that actually landed, so a refresh or a second tab does not reset it. The box tells you how long is left, hands your text back rather than eating it, and says plainly when you are the one it does not apply to'],
      ['fix', 'A channel could quietly point at a voice server belonging to a different community — a setting that looked saved and did nothing. Refused now, rather than stored and ignored'],
      ['fix', 'Deleting a server left its voice servers behind in the database, unreachable and holding an encrypted key nothing could ever delete']
    ]
  },
  {
    v: 'v0.13.0', date: 'Aug 30, 2026', time: '18:10 UTC+2', title: 'Run it yourself, properly',
    items: [
      ['add', 'Self-hosting is real now, not a promise. Full guides for the whole thing: installing it, putting it on a domain, certificates, the firewall, email, backups — written from the server this instance actually runs on, mistakes included'],
      ['add', 'Pick how far you want to go. On your own machine takes minutes and skips almost all of it. Public with encryption is a middle step. Fully locked down is there if you want it. Only one combination genuinely does not work, and the server refuses to start in it rather than let you discover that through a login that never sticks'],
      ['fix', 'The part of Skycord that handles logins was answering the internet directly, on its own port, without encryption — alongside the proper encrypted route, not instead of it. Nothing suggests it was ever used, and the limits on login attempts applied there too, but it was a way in that had no reason to exist. It now only accepts connections from the machine it runs on'],
      ['fix', 'A self-hosted server used to hand out a certificate naming its own domain to anyone who asked for it by address — which is how a server behind a shield gets found anyway. The guides now close that, and say plainly which parts of hiding a server actually work and which are decoration'],
      ['fix', 'Two mistakes in those guides, found by reading them against the server they were written from: one page of the app was missing from the setup instructions and would have quietly 404’d, and the advice on voice servers was wrong in a way that would have published your address for no benefit'],
      ['add', 'Instructions for locking down a server and for backing it up. Nothing here backs itself up, and the guide says so rather than letting you assume otherwise'],
      ['imp', 'The encryption plan now requires the protocol to be written and attacked on paper before a line of it is built. Doing that immediately found a hole in this month’s own design — worth catching in a document rather than in a release']
    ]
  },
  {
    v: 'v0.12.8', date: 'Aug 30, 2026', time: '07:31 UTC+2', title: 'Open source, and a way back in',
    items: [
      ['add', 'Forgot your password? There is finally a way out. Ask for a link, click it, pick a new one — and every device signed into that account gets signed out, which is the point if the reason you are resetting is that somebody else is signed in'],
      ['add', 'Skycord is open source, AGPL, and the whole thing is on GitHub. Not a teaser repo — the code that runs this instance is the code you can read'],
      ['add', 'You can run your own. Guides for the whole thing: installing it, putting it on a domain, TLS and Cloudflare, the firewall, and the mail setup — written from the server this one actually runs on, including the mistakes that made it break'],
      ['imp', 'A server can now say when something is not set up rather than pretending it broke. No GIF key means "GIFs aren’t set up here" and a link to fix it, not a spinner and a lie'],
      ['fix', 'A self-hosted instance can no longer start with login cookies that anything on the network could read. It refuses to boot and says which setting is wrong — the sort of mistake that otherwise looks exactly like a working install'],
      ['imp', 'Running on Node 22, and the project now says so, so nobody spends an evening on a version that quietly cannot build it']
    ]
  },
  {
    v: 'v0.12.5', date: 'Aug 30, 2026', time: '05:51 UTC+2', title: 'Discover, and a long list of small wrongs',
    items: [
      ['add', 'Discover — a directory of servers, behind the compass in the rail. A server appears there only if its owner published it, so nothing private is ever listed; publishing arrives with Server Settings'],
      ['fix', 'The connection strip could say “Reconnecting…” forever over a connection that had already given up. Access tokens last fifteen minutes and are renewed on a timer, and timers stop while a laptop sleeps — so waking up reconnected with a token that expired mid-sleep, and nothing retried. It refreshes and reconnects on its own now'],
      ['fix', 'Clicking anything in the left rail flashed a white block behind it. The press highlight was a rectangle drawn across a square hit area wrapping a round icon'],
      ['fix', 'Tooltips on Home, Add Server and Explore appeared above the icon, landing on top of the next server. They sit beside it now'],
      ['fix', 'Discover borrowed the channel list of whichever server you were in last'],
      ['imp', 'Category headers read like headers: the name starts where the channel names start, with the arrow next to it instead of adrift at the far edge'],
      ['imp', 'A voice channel you are in no longer tints its row — the green icon and the list of who is in there already said so twice'],
      ['imp', 'Clicking with a mouse no longer leaves a focus ring behind. Keyboard focus still shows one; that is who it was for'],
      ['imp', 'More room for messages on a phone: a shorter header, no scrollbar eating into the server rail, and a composer that clears the home indicator instead of sitting under it'],
      ['imp', 'The send button on a phone stopped being a large grey square beside two bare icons'],
      ['fix', 'The eye that reveals your password moved around, and sometimes off the edge, depending on the phone. The login screen had no mobile handling at all'],
      ['imp', '“Go idle after” moved from Profile to Account. Profile is what other people see; how long your own inactivity takes to register is not part of that']
    ]
  },
  {
    v: 'v0.12', date: 'Aug 30, 2026', time: '01:07 UTC+2', title: 'The phone catches up',
    items: [
      ['add', 'Servers and channels on your phone at all — the server rail sits beside the channel list, where before there was no way to reach a server from a phone'],
      ['add', 'Tapping a channel, or a voice channel, actually opens it. It used to load behind the list and leave you looking at the list'],
      ['imp', 'Everything you tap is thumb-sized now, including the call controls, which were smaller than a fingertip — the two device pickers were 18 pixels wide'],
      ['imp', 'The buttons that only appeared when you hovered — making a channel, opening a channel menu — are simply there on a phone, where hovering does not exist'],
      ['fix', 'A long display name in a call stretched its tile wide enough to push everyone else onto another row'],
      ['fix', 'Every text box, slider and picker now tells a screen reader what it is; a placeholder is not a label']
    ]
  },
  {
    v: 'v0.11', date: 'Aug 25, 2026', time: '01:28 UTC+2', title: 'Servers, channels, and a lot of small honesty',
    items: [
      ['add', 'Servers with real text and voice channels, grouped into categories you can collapse'],
      ['add', 'Invite links — including one that drops the person straight into the voice channel you are sitting in'],
      ['add', 'A member list showing who is online, and who is in voice without you opening the call'],
      ['add', 'Mute, deafen and screen-share show on people in the channel list, so you can see the room at a glance'],
      ['add', 'Right-click someone in a voice channel for their profile, or to set their volume just for you'],
      ['add', 'Statuses that expire on their own — set one for an hour and forget about it'],
      ['add', 'Owners can drag a channel from one category into another'],
      ['add', 'Keyboard shortcuts, the same ones you already know: Ctrl+K to jump anywhere, Ctrl+Shift+M to mute, Ctrl+Shift+D to deafen, Alt and the arrow keys to change channel'],
      ['add', 'A Keybinds page in settings that lists them, instead of the placeholder that was there'],
      ['add', 'Shift+Enter writes a second line. The message box used to be a single-line field that could not hold one'],
      ['add', 'Deleting a message asks first, and quotes the message back so you can see which one you are about to lose'],
      ['imp', 'Menus, popouts and flyouts now close the way they opened. Seven of them used to fade in over a quarter of a second and then vanish between two frames'],
      ['imp', 'Buttons respond when you press them, not only when you point at them'],
      ['imp', 'Menus grow out of the thing you clicked instead of appearing from nowhere'],
      ['imp', 'Right-clicking a message gives you a menu you can drive with the arrow keys — it was the one menu in the app you could only use with a mouse'],
      ['imp', 'The whole app is reachable by keyboard now: the server rail, the channel list, and the buttons on a message. There is a skip link to jump straight to the message box'],
      ['imp', 'The selected channel is marked with an outline instead of a colour fill, so you can tell an open text channel and the voice channel you are sitting in apart'],
      ['imp', 'Long messages stop running the full width of a wide monitor'],
      ['imp', 'Settings sections that are not built yet say Soon, rather than looking finished until you click them'],
      ['fix', 'Timestamps and placeholder text were too faint to read. They failed a readability check on every single theme'],
      ['fix', 'The open channel was invisible in both light themes'],
      ['fix', 'Enter on a delete confirmation used to press Delete. It presses Cancel now'],
      ['fix', 'Mark as Unread did nothing at all. It has been removed rather than left there looking real'],
      ['fix', 'The loading placeholder appeared above your messages instead of in place of them']
    ]
  },
  {
    v: 'v0.10.1', date: 'Aug 17, 2026', title: 'Who is actually here',
    items: [
      ['fix', 'Everyone showed as offline in group members and the direct message list, even while they were online'],
      ['fix', 'Invisible is properly invisible again — it used to be readable as its own state instead of looking offline'],
      ['fix', 'Going idle now shows to your friends, not only to you'],
      ['imp', 'Choose how long you can be inactive before you go Idle, from 1 to 60 minutes. Five by default'],
      ['imp', 'The default profile picture blinks, and each person gets their own colour and their own rhythm']
    ]
  },
  {
    v: 'v0.10', date: 'Aug 17, 2026', title: 'Your phone, your face, your status',
    items: [
      ['add', 'Zoom and reposition your profile picture and your banner, animated ones included'],
      ['add', 'Banners crop in a proper wide window, with the parts you are cutting off dimmed around it'],
      ['add', 'A details screen for any conversation, behind the chevron in the header'],
      ['add', 'Search on the phone expands across the header, with a filter button beside it'],
      ['add', 'Group members are listed under the group name in the chat header'],
      ['imp', 'Your animated picture is framed the way you set it everywhere it appears, not only on your profile'],
      ['imp', 'Animated pictures hold still until you hover them on a computer, and play in short bursts on a phone, so a list of twenty is not twenty things moving at once'],
      ['imp', 'Menus and dialogs on the phone rise from the bottom and can be dragged away'],
      ['imp', 'Buttons across the phone layout are big enough to hit with a thumb'],
      ['imp', 'Online, Idle, Do Not Disturb and Invisible stay as you left them when you close and reopen Skycord'],
      ['imp', 'Skycord sets you to Idle on its own once you have been away a while'],
      ['fix', 'No more white or black band above your banner'],
      ['fix', 'A zoomed profile picture stays inside its circle instead of spilling over the buttons beside it'],
      ['fix', 'Typing into a box on an iPhone no longer zooms the whole page'],
      ['fix', 'The invite dropdown no longer opens every time you open a group'],
      ['fix', 'Your status no longer flips back to Online just because you reconnected']
    ]
  },
  {
    v: 'v0.9', date: 'Aug 14, 2026', title: 'Calls that tell you the truth',
    items: [
      ['add', 'A connection panel with a live ping graph, your average and last ping, and packet loss'],
      ['add', 'A Debug button in it, for when a call sounds wrong and you want to know why'],
      ['add', 'Save or copy those readings as a file, so a bug report can carry the evidence'],
      ['add', 'Camera and screen share moved next to the call status'],
      ['add', 'Right-click whoever you are calling to ring them again, or stop ringing'],
      ['add', 'The person you are calling now appears on the call, dimmed with a ring around them'],
      ['imp', 'The connection indicator is a proper signal meter'],
      ['imp', 'Call controls stay pinned to the bottom of the call'],
      ['imp', 'The call keeps a sensible minimum height'],
      ['imp', 'Fullscreen and hide-chat only appear when there is a camera or screen'],
      ['fix', 'Connection wobbles no longer turn pictures into grey letters'],
      ['fix', 'Skycord no longer starts ringing at a person you are already talking to'],
      ['fix', 'Faces stay centred in the call while you drag it bigger or smaller'],
      ['fix', 'The back-to-call button no longer squashes your name']
    ]
  },
  {
    v: 'v0.8', date: 'Aug 9, 2026', title: 'Skycord on your phone',
    items: [
      ['add', 'Skycord works properly on a phone now'],
      ['add', 'Tap a conversation for a full screen of it'],
      ['add', 'Press and hold anything for its menu'],
      ['add', 'Double-tap a word to select everything'],
      ['add', 'Settings rebuilt for a phone'],
      ['add', 'A connection strip that tells you when you drop out'],
      ['add', 'A back to call button next to your name'],
      ['imp', 'Security hardening throughout'],
      ['imp', 'A new icon set across the whole app'],
      ['imp', 'Hover text on buttons is ours now'],
      ['fix', 'The GIF button in the message box actually opens GIFs'],
      ['fix', 'Hide chat now hides the whole chat'],
      ['fix', 'The app no longer sits below the bottom of the screen']
    ]
  },
  {
    v: 'v0.7.1', date: 'Aug 8, 2026', title: 'Chats stay put',
    items: [
      ['fix', 'Removing someone as a friend no longer makes your conversation disappear'],
      ['imp', 'Your chat list is built from conversations you have actually had']
    ]
  },
  {
    v: 'v0.7', date: 'Aug 8, 2026', title: 'A profile worth showing',
    items: [
      ['add', 'A Profile page in settings'],
      ['add', 'Banner colour: pick anything you like'],
      ['add', 'Or upload a banner image — GIFs animate'],
      ['add', 'Custom status with a timer'],
      ['add', 'Click anyone avatar for their full profile'],
      ['imp', 'Profile popouts rebuilt'],
      ['imp', 'Softer edges, fewer boxes inside boxes'],
      ['fix', 'Clicking your avatar opens your profile'],
      ['fix', 'GIF search no longer shows old results']
    ]
  },
  {
    v: 'v0.6', date: 'Jul 20, 2026', title: 'Right-click everything',
    items: [
      ['add', 'Right-click menus across the app'],
      ['add', 'Pin a conversation to keep it at the top'],
      ['add', 'Mute a conversation for 15 minutes, an hour, 8 hours, a day'],
      ['add', 'Per-person volume, mute and hide-video inside a call'],
      ['add', 'Fullscreen a single stream'],
      ['add', 'A camera preview before you go live'],
      ['add', 'Device menus on the mic and headphone buttons'],
      ['add', 'A dial tone while you wait'],
      ['imp', 'New sound palette — lower, warmer'],
      ['imp', 'The ringtone carries properly on laptop speakers'],
      ['imp', 'Reading older messages no longer yanks you to the bottom'],
      ['imp', 'A jump-to-present button that counts what you missed'],
      ['fix', 'A crash that could stop the app updating'],
      ['fix', 'The camera now fits the call bar at any height'],
      ['fix', 'Muting a conversation silences its calls too'],
      ['fix', 'Groups no longer ding while you have them open']
    ]
  },
  {
    v: 'v0.5', date: 'Jul 19, 2026', title: 'Calls, your way',
    items: [
      ['add', 'Big screen — click any tile to focus it'],
      ['add', 'Fullscreen the call, and a hide-chat mode'],
      ['add', 'Drag the call bar bottom edge to resize it'],
      ['add', 'RNNoise — a stronger noise filter'],
      ['add', 'Input sensitivity now works as a noise gate'],
      ['imp', 'Calls now open at a comfortable size'],
      ['imp', 'A spotlighted stream automatically comes through at higher quality'],
      ['imp', 'Call logs in DMs now show a green start / red end marker'],
      ['fix', 'Input sensitivity and input volume now apply to real calls'],
      ['fix', 'People no longer show as online after closing Skycord'],
      ['fix', 'Calls already running are visible the moment you come online']
    ]
  },
  {
    v: 'v0.4.1', date: 'Jul 12, 2026', title: 'Call menus & polish',
    items: [
      ['add', 'Mic, camera and menu buttons on the call bar'],
      ['add', 'Instant speaking ring for your own voice'],
      ['imp', 'Shared-theme cards in chat got a cleaner look'],
      ['fix', 'Turning your camera off now clears your tile for everyone'],
      ['fix', 'Chrome stop-sharing bar stays in sync']
    ]
  },
  {
    v: 'v0.4', date: 'Jul 11, 2026', title: 'Calls got eyes',
    items: [
      ['add', 'Video calls — everyone can turn on a camera'],
      ['add', 'Screen share with a LIVE badge'],
      ['add', 'Clear errors when a camera or the server is unavailable']
    ]
  },
  {
    v: 'v0.3', date: 'Jun 24, 2026', title: 'Make it yours',
    items: [
      ['add', 'Theme sharing — send your look in chat'],
      ['add', 'Settings got sections, visual density options'],
      ['imp', 'Voice settings: input modes, push-to-talk, mic test']
    ]
  },
  {
    v: 'v0.2', date: 'Jun 23, 2026', title: 'Better together',
    items: [
      ['add', 'Group DMs with invite links and member management'],
      ['add', 'Reply threads, pins, and a quick switcher'],
      ['imp', 'Rich text, stickers, GIF search and reactions']
    ]
  },
  {
    v: 'v0.1', date: 'Jun 20, 2026', title: 'Hello, Skycord',
    items: [
      ['add', 'Voice calls in DMs and groups with self-healing reconnect'],
      ['add', 'Friends, DMs, and real-time everything']
    ]
  }
];

  w.SKYCORD_ROADMAP = ROADMAP;
  w.SKYCORD_RELEASES = RELEASES;
})(window);
