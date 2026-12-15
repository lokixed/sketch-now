# Open Canvas

A minimal collaborative drawing canvas built with Vite, vanilla JavaScript, and [Trystero](https://trystero.dev/). People who open the same room link can draw on one shared canvas in real time.

## Features

- Real-time peer-to-peer drawing with Trystero and WebRTC.
- Shareable room links. A room is identified by the `room` query parameter.
- Pen color presets and a custom color picker.
- Adjustable pen size.
- Undo your own most recent stroke.
- Clear the shared canvas for everyone in the room.
- Download the current canvas as a PNG.
- Late joiners request a snapshot from an existing peer and receive the current drawing.
- Responsive canvas with mouse, pen, and touch input.
- No application server, user account, or database is required.

## Requirements

- Node.js 20 or newer (Node 22 LTS is recommended).
- npm.
- A modern browser with WebRTC and Web Crypto support.
- Internet access for Trystero's peer discovery/signaling and normal WebRTC connectivity.

## Run locally

1. Extract the ZIP and open a terminal in the `open-canvas` folder.
2. Install dependencies:

   ```bash
   npm install
   ```

3. Start the development server:

   ```bash
   npm run dev
   ```

4. Open the local URL printed by Vite, usually `http://localhost:5173`.

5. Click **Copy invite** to copy the room URL. Everyone must open the same URL to join that room.

To test with two participants on one computer, open the same URL in two different browsers or in a normal and private/incognito window. This project uses Trystero's `identity: 'none'` mode so each tab gets its own participant identity.

**Sharing beyond your computer:** the copied link contains the exact host name you are using. A `localhost` link only works on your own computer. For other devices on your LAN, use a host name/IP they can reach and account for browser secure-context requirements. For remote collaborators, build the app and host the `dist/` folder over HTTPS; a static hosting provider is sufficient.

## Build for hosting

```bash
npm run build
npm run preview
```

The production files are generated in `dist/`. You can host that folder on any static hosting provider that serves HTTPS. WebRTC features generally require a secure context; `localhost` is also treated as secure by browsers.

## Important configuration before public deployment

Open `src/collaboration.js` and change:

```js
const APP_ID = 'open-canvas.demo';
```

to a globally unique, stable identifier that you control, for example:

```js
const APP_ID = 'your-domain.example/open-canvas';
```

Every participant must run a build that uses the same `APP_ID`. Different applications should not reuse one another's ID because Trystero uses it as part of room discovery.

## How collaboration works

- Each pointer stroke is streamed as small messages through a Trystero action channel. The local drawing is rendered immediately; other participants receive the stroke as it is drawn.
- When a peer joins, the app requests a snapshot from that peer so late joiners can see strokes that were drawn earlier.
- Clear operations advance a shared logical epoch. A stroke from an older epoch is ignored, preventing delayed old drawing messages from restoring a cleared board.
- Undo sends a delete event for the current user's latest stroke. Clear is room-wide and affects everyone.

## Notes and limitations

- This is a lightweight peer-to-peer whiteboard, not a hosted document service. The drawing exists while at least one participant retains the room state. If every participant leaves, there is no server-side copy to restore later.
- Room names are not private passwords. Anyone who gets the invite link can join. Trystero encrypts WebRTC data channels, but the room ID itself is a discovery key, not an access-control system.
- Peer-to-peer connectivity depends on browser/network conditions. Some restrictive NATs, corporate firewalls, or VPNs may prevent a direct connection; a TURN server may be needed for reliable connectivity in those environments.
- A very large number of strokes can increase memory use and snapshot transfer time. This starter app is intended for small collaborative rooms.
- The public Trystero signaling infrastructure is used for peer discovery; the drawing payloads travel over peer-to-peer WebRTC connections.

## Project structure

```text
open-canvas/
├── index.html
├── package.json
├── README.md
└── src/
    ├── canvas.js
    ├── collaboration.js
    ├── main.js
    └── styles.css
```
