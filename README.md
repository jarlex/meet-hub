# Meet Hub

**Chrome Extension for monitoring Google Meet rooms in real time.**

See at a glance which rooms are occupied, who is in each one, and join with a single click — all synced across your team via [ntfy.sh](https://ntfy.sh).

---

## Features

- Persistent side panel showing the status of all configured rooms
- Automatic participant detection when you have a Meet tab open
- Real-time sync between users via ntfy.sh (no self-hosted server required)
- Visual status indicators: occupied (green), empty (gray), no data (yellow)
- "Join" button to enter any room with one click
- Settings page for ntfy topic, display name, and room list
- Pure vanilla JS — no build step, no framework, no dependencies

---

## Side Panel Preview

```
┌─────────────────────────────────┐
│  ● Meet Hub          ⚙ Config  │
├─────────────────────────────────┤
│                                 │
│  ┌───────────────────────────┐  │
│  │ ● General Room        (3) │  │  ← green = occupied
│  │   Alice, Bob, Carol       │  │
│  │                 [Join →]  │  │
│  └───────────────────────────┘  │
│                                 │
│  ┌───────────────────────────┐  │
│  │ ● Dev Room            (0) │  │  ← gray = empty
│  │   (empty)                 │  │
│  │                 [Join →]  │  │
│  └───────────────────────────┘  │
│                                 │
│  ┌───────────────────────────┐  │
│  │ ● Design Room         (?) │  │  ← yellow = no data
│  │   No data                 │  │
│  │                 [Join →]  │  │
│  └───────────────────────────┘  │
│                                 │
├─────────────────────────────────┤
│  ● Connected  │  Last: 5s ago  │
└─────────────────────────────────┘
```

---

## Architecture

```
┌─── User A's Chrome ────────────────────────────────────────┐
│                                                            │
│  meet.google.com/abc-defg-hij          Side Panel          │
│  ┌───────────────────┐          ┌────────────────────┐     │
│  │  Content Script    │──msg──▶ │  Service Worker     │     │
│  │  - MutationObserver│         │  - routes messages  │     │
│  │  - reads DOM       │         │  - POSTs to ntfy.sh │     │
│  │  - heartbeat 15s   │         └────────┬───────────┘     │
│  └───────────────────┘                   │                 │
│                                ┌─────────▼──────────┐      │
│                                │  Side Panel UI      │      │
│                                │  - renders rooms    │      │
│                                │  - WebSocket ntfy   │◄──┐ │
│                                └─────────────────────┘   │ │
└──────────────────────────────────────────────────────────┘ │
                                                              │
                      ┌──────────────────┐                    │
                      │     ntfy.sh      │  WebSocket (wss)   │
                      │   /{topic}/ws    │────────────────────┘
                      └────────┬─────────┘
                               │ WebSocket
┌─── User B's Chrome ──────────▼──────────────────────────┐
│                    ┌──────────────────┐                   │
│                    │  Side Panel       │                   │
│                    │  - sees data from │                   │
│                    │    User A         │                   │
│                    │  - [Join]         │                   │
│                    └──────────────────┘                   │
└──────────────────────────────────────────────────────────┘
```

**Flow summary**: Content Script extracts participants from the DOM → Service Worker routes the message to the Side Panel and publishes it to ntfy.sh → other users' Side Panels receive the update via WebSocket.

---

## Prerequisites

- **Google Chrome 110+** (required for the Side Panel API)
- **Google Workspace account** with access to Google Meet
- Internet connection (for sync via ntfy.sh)

---

## Installation

1. Download or clone the repository:
   ```bash
   git clone <repo-url>
   ```

2. Open Chrome and navigate to `chrome://extensions`

3. Enable **Developer Mode** (top-right corner)

4. Click **Load unpacked** and select the `meet-hub/` folder

5. The extension will appear in the toolbar. Click the icon to open the Side Panel.

> **Note**: Chrome displays a "developer mode" warning on startup. This is normal for extensions not published on the Web Store — it can be safely dismissed.

---

## Configuration

Click **⚙ Config** in the Side Panel header (or right-click the extension icon → Options).

### ntfy.sh Topic

A shared identifier used by the entire team. All members must use the same topic.

- Only letters, numbers, and hyphens
- Example: `meethub-team-abc123`
- Acts as a "lightweight password" — anyone who knows the topic can subscribe

### Display Name

Your name as it will appear in participant reports. It is sent as `reporter` in messages.

### Meet Rooms

Each room requires:
- **Name**: a visual label (e.g., "General Room")
- **Code**: the code from the Meet URL, format `xxx-xxxx-xxx` (e.g., `abc-defg-hij`)

You can add or remove rooms as your team's needs change.

---

## Usage

1. **Open the Side Panel** by clicking the Meet Hub icon
2. Configured rooms appear as cards showing their current status
3. **To report participants**: simply open a Meet room in a tab — the Content Script automatically detects who is in the room
4. **To see who's there**: check the Side Panel — it displays data reported by you and the rest of your team
5. **To join a room**: click **Join** on the room card

### Status Indicators

| Color  | Meaning |
|--------|---------|
| Green  | Room occupied — there are participants |
| Gray   | Room empty — 0 participants reported |
| Yellow | No data — no updates received in the last 60 seconds |

---

## How It Works

### Participant Detection

The **Content Script** is injected into Google Meet pages (`meet.google.com/*-*-*`). It uses `MutationObserver` to detect changes in the participant list and relies on resilient selectors (`[data-participant-id]`, `[role="listitem"]`, etc.) instead of obfuscated CSS classes that Google changes frequently.

### Synchronization

Every 15 seconds (heartbeat), the Content Script sends the current state to the **Service Worker**, which publishes it as JSON to an ntfy.sh topic via HTTP POST. The Side Panels of all users subscribe to the same topic via WebSocket (`wss://ntfy.sh/{topic}/ws`).

### Staleness (Stale Data)

If a room receives no updates within 60 seconds, it is marked as "no data" (yellow). This covers cases where someone closes the Meet tab without the extension detecting it.

### Reconciliation

When multiple reports arrive for the same room, the most recent timestamp wins. Local data (from the user's own Content Script) and remote data (via ntfy.sh) are treated equally.

---

## Project Structure

```
meet-hub/
├── manifest.json           # Manifest V3: permissions, content scripts, side panel
├── config.js               # Shared constants and default configuration
├── service-worker.js       # Background: message routing, ntfy.sh publishing, tab lifecycle
├── content-script.js       # Injected into Meet: DOM scraping, MutationObserver, heartbeat
├── sidepanel/
│   ├── sidepanel.html      # Side panel markup
│   ├── sidepanel.js        # Logic: WebSocket, state management, rendering
│   └── sidepanel.css       # Panel styles
├── options/
│   ├── options.html        # Settings page
│   ├── options.js          # Logic: load/save via chrome.storage.local, validation
│   └── options.css         # Settings page styles
└── icons/
    ├── icon16.png
    ├── icon48.png
    └── icon128.png
```

---

## Limitations

- **Only reports rooms that someone on the team has open**: if nobody has a room's tab open, its status is "no data"
- **Depends on Google Meet's DOM structure**: if Google changes the selectors, scraping may break (selectors are designed to be resilient, but this is not foolproof)
- **ntfy.sh as the sole sync channel**: if ntfy.sh experiences downtime, cross-user sync is interrupted (local data still works)
- **No strong authentication**: the ntfy.sh topic acts as a lightweight password — anyone who knows it can subscribe
- **No history**: only shows current state, does not store past occupancy records
- **No mobile support**: this is a desktop-only Chrome Extension
- **Developer mode warning**: Chrome shows a popup on startup when sideloaded extensions are present

---

## Contributing

1. Fork the repository
2. Create a branch for your feature: `git checkout -b feature/my-improvement`
3. Make your changes and verify that the extension loads without errors at `chrome://extensions`
4. Commit with a descriptive message
5. Open a Pull Request

To test Content Script changes, reload the extension at `chrome://extensions` and refresh the Meet tab.

---

## License

[MIT](LICENSE)
