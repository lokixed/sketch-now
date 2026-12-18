# Sketch Now

A minimal collaborative drawing canvas built with Vite, vanilla JavaScript, and [Trystero](https://trystero.dev/). People who open the same room link can draw on one shared canvas in real time.

## Features

- Real-time peer-to-peer drawing with Trystero and WebRTC.
- Shareable room links with generated codes in `000-000-XX` format. A room is identified by the `room` query parameter; existing named room links remain supported.
- Display a scannable QR code for the current room invite URL.
- Pen color presets and a custom color picker.
- Drawing controls share the canvas header with Eraser and Full screen. The pen-size button opens a vertical slider; fullscreen actions are in the **More** menu, and the default pen color follows the light or dark theme.
- Live cursors: see where every other connected device is pointing, each in its own color. A finger or stylus leaves its dot at the last spot it touched.
- Adjustable pen size.
- Use a phone as a stylus pad: choose **Stylus** on the computer and scan the code. The phone shows a blank pad, and what you draw on it appears on the computer with the computer's color, size and tool. Colors, pen size, undo, redo, eraser, download, restore and clear are on the phone too, and stay in sync with the computer.
- Undo and redo your own strokes.
- Keyboard shortcuts: Ctrl/Cmd+Z undo, Ctrl/Cmd+Shift+Z or Ctrl+Y redo, E eraser, `[` and `]` brush size.
- Clear the shared canvas for everyone in the room, and undo a clear.
- Boards are saved in the browser (IndexedDB), so refreshing keeps your drawing and your ability to undo it. Saved boards expire after 30 days.
- Every screen shows the same 16:9 board, and the default pen adapts to each viewer's light or dark theme.
- Download the current canvas as a PNG.
- Late joiners request a snapshot from an existing peer and receive the current drawing.
- Responsive canvas with mouse, pen, and touch input. Once a stylus is detected, touch no longer draws until the page is reloaded, and an in-progress touch stroke is discarded. Large touch contacts are always ignored as palms.
- No application server, user account, or database is required.

## Requirements

- [Bun](https://bun.com/) (latest stable version recommended).
- A modern browser with WebRTC and Web Crypto support.
- Internet access for Trystero's peer discovery/signaling and normal WebRTC connectivity.

> **Package manager/runtime:** This project can be installed and run with Bun. You do not need npm or a separate Node.js installation for the normal development and build workflow.

## Run locally with Bun

1. Install Bun by following the [official installation guide](https://bun.com/docs/installation).
2. Extract the ZIP and open a terminal in the `open-canvas` folder.
3. Install dependencies:

   ```bash
   bun install
   ```

4. Start the development server:

   ```bash
   bun run dev
   ```

5. Open the local URL printed by Vite, usually `http://localhost:5173`.
6. Click **Copy invite** to copy the room URL. Everyone must open the same URL to join that room.

To test with two participants on one computer, open the same URL in two different browsers or in a normal and private/incognito window. Tabs in the same browser profile share one saved identity and count as one person.

Bun creates a `bun.lock` lockfile when dependencies are installed. Keep that file with the project if you want reproducible installs.

## Build for hosting

Create a production build:

```bash
bun run build
```

Preview the production build locally:

```bash
bun run preview
```

The production files are generated in `dist/`. You can host that folder on any static hosting provider that serves HTTPS. WebRTC features generally require a secure context; `localhost` is also treated as secure by browsers.

## Deploy to Firebase Hosting

The Firebase Hosting configuration publishes the Vite production build from `dist/`. Sign in to Firebase CLI and make sure the project configured in `.firebaserc` is available, then run:

```bash
bun run build
bunx firebase-tools deploy --only hosting
```

## Sharing with other people

The copied invite link contains the exact host name you are using. A `localhost` link only works on your own computer. For other devices on your local network, use a host name or IP address they can reach and account for browser secure-context requirements. For remote collaborators, build the app and host the `dist/` folder over HTTPS; a static hosting provider is sufficient.

## Important configuration before public deployment

If you deploy your own copy, open `src/collaboration.js` and change `APP_ID` to a globally unique, stable identifier that you control:

```js
const APP_ID = 'sketch-now.web.app/v2';
```

Every participant must run a build that uses the same `APP_ID`. Different applications should not reuse one another's ID because Trystero uses it as part of room discovery.

## How collaboration works

- Each pointer stroke is streamed as small messages through a Trystero action channel. The local drawing is rendered immediately; other participants receive the stroke as it is drawn.
- When a peer joins, the app requests a snapshot from that peer so late joiners can see strokes that were drawn earlier.
- A clear is a shared record of the strokes it hides, so a stale copy cannot bring them back and strokes it never saw are kept. Anyone in the room can undo the three most recent clears.
- A stylus pad phone connects to the computer through a separate room named by a random secret in the QR code. The phone sends only pointer positions and never joins the drawing room. Refreshing the computer ends the link, so scan a new code afterwards.
- Undo sends a delete event for the current user's latest stroke. Clear is room-wide and affects everyone.

## Notes and limitations

- This is a lightweight peer-to-peer whiteboard, not a hosted document service. There is no server-side copy: a drawing survives only in the browsers of people who opened the room, for up to 30 days.
- Room names are not private passwords. Anyone who gets the invite link can join. Trystero encrypts WebRTC data channels, but the room ID itself is a discovery key, not an access-control system.
- Peer-to-peer connectivity depends on browser/network conditions. Some restrictive NATs, corporate firewalls, or VPNs may prevent a direct connection; a TURN server may be needed for reliable connectivity in those environments.
- A very large number of strokes can increase memory use and snapshot transfer time. This starter app is intended for small collaborative rooms.
- The public Trystero signaling infrastructure is used for peer discovery; the drawing payloads travel over peer-to-peer WebRTC connections.

## Project structure

```text
open-canvas/
├── index.html
├── pad.html
├── package.json
├── README.md
├── vite.config.js
└── src/
    ├── board.js
    ├── board.test.js
    ├── canvas.js
    ├── collaboration.js
    ├── main.js
    ├── pad.css
    ├── pad.js
    ├── pointer.js
    ├── storage.js
    ├── styles.css
    ├── stylus-link.js
    └── stylus-link.test.js
```

## Useful Bun commands

| Task | Command |
|---|---|
| Install dependencies | `bun install` |
| Start development server | `bun run dev` |
| Create production build | `bun run build` |
| Run the board tests | `bun run test` |
| Preview production build | `bun run preview` |
