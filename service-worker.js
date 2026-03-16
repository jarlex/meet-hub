/**
 * Meet Hub — Service Worker
 *
 * Background service worker for the Meet Hub extension.
 * Handles message routing between content scripts and Side Panel,
 * ntfy.sh publishing with throttling, tab lifecycle events,
 * extension installation, and periodic cleanup.
 *
 * IMPORTANT: MV3 service workers sleep after ~30s of inactivity.
 * Never rely on persistent in-memory state. Read from
 * chrome.storage.local when needed.
 */

// Load shared constants (STORAGE_KEY, MSG_TYPES, PUBLISH_THROTTLE_MS, etc.)
importScripts('config.js');

// ---------------------------------------------------------------------------
// In-memory caches (ephemeral — will be lost when SW sleeps)
// These are used as fast-path optimizations; authoritative state is in storage.
// ---------------------------------------------------------------------------

/** @type {Map<string, number>} room code → last publish timestamp (ms) */
const lastPublishTime = new Map();

/** @type {Map<string, {payload: object, timerId: number}>} room code → deferred publish info */
const deferredPublishes = new Map();

// ---------------------------------------------------------------------------
// 4.6 — Side Panel behavior: open on extension icon click
// ---------------------------------------------------------------------------

chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });

// ---------------------------------------------------------------------------
// 4.5 — Extension install handler + alarm registration
// ---------------------------------------------------------------------------

chrome.runtime.onInstalled.addListener(async (details) => {
  try {
    if (details.reason === 'install') {
      console.log('[MeetHub SW] First install — initializing default config');
      const data = await chrome.storage.local.get(STORAGE_KEY);
      if (!data[STORAGE_KEY]) {
        await chrome.storage.local.set({ [STORAGE_KEY]: DEFAULT_CONFIG });
        console.log('[MeetHub SW] Default config written to storage');
      }
    }

    // Register cleanup alarm (runs every 5 minutes)
    await chrome.alarms.create('cleanup', { periodInMinutes: 5 });
    console.log('[MeetHub SW] Cleanup alarm registered');
  } catch (err) {
    console.error('[MeetHub SW] onInstalled error:', err);
  }
});

// ---------------------------------------------------------------------------
// Alarm handler — periodic cleanup of stale tab tracking data
// ---------------------------------------------------------------------------

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name !== 'cleanup') return;

  try {
    console.log('[MeetHub SW] Running periodic cleanup');

    // Clean up stale Meet tab entries (tabs that no longer exist)
    const data = await chrome.storage.local.get('meetTabMap');
    const tabMap = data.meetTabMap || {};
    const tabIds = Object.keys(tabMap).map(Number);

    if (tabIds.length === 0) return;

    const existingTabs = await chrome.tabs.query({});
    const existingTabIds = new Set(existingTabs.map((t) => t.id));

    let changed = false;
    for (const tabId of tabIds) {
      if (!existingTabIds.has(tabId)) {
        delete tabMap[tabId];
        changed = true;
        console.log(`[MeetHub SW] Cleanup: removed stale tab ${tabId}`);
      }
    }

    if (changed) {
      await chrome.storage.local.set({ meetTabMap: tabMap });
    }

    // Clean up stale lastPublishTime entries from storage
    const publishData = await chrome.storage.local.get('lastPublishTime');
    const storedPublishTimes = publishData.lastPublishTime || {};
    const now = Date.now();
    let publishChanged = false;

    for (const [room, ts] of Object.entries(storedPublishTimes)) {
      // Remove entries older than 10 minutes (no longer relevant for throttling)
      if (now - ts > 10 * 60 * 1000) {
        delete storedPublishTimes[room];
        publishChanged = true;
      }
    }

    if (publishChanged) {
      await chrome.storage.local.set({ lastPublishTime: storedPublishTimes });
    }
  } catch (err) {
    console.error('[MeetHub SW] Cleanup alarm error:', err);
  }
});

// ---------------------------------------------------------------------------
// 4.1 — Message listener: route participant-update from content scripts
// ---------------------------------------------------------------------------

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type !== MSG_TYPES.PARTICIPANT_UPDATE) return false;

  // Process asynchronously — cannot use async directly in onMessage
  handleParticipantUpdate(message, sender).catch((err) => {
    console.error('[MeetHub SW] Error handling participant update:', err);
  });

  // Return false — we don't send a synchronous response
  return false;
});

/**
 * Handle a participant-update message from a content script.
 *
 * 1. Read config to get reporter name and ntfy topic.
 * 2. Forward enriched room-update to Side Panel (and other contexts).
 * 3. Publish to ntfy.sh (throttled).
 * 4. Track the tab → room mapping.
 *
 * @param {object} message - { type, room, participants, timestamp }
 * @param {chrome.runtime.MessageSender} sender
 */
async function handleParticipantUpdate(message, sender) {
  const { room, participants, timestamp } = message;

  if (!room || !Array.isArray(participants) || !timestamp) {
    console.warn('[MeetHub SW] Malformed participant-update, ignoring:', message);
    return;
  }

  // Read config for reporter name and topic
  let config;
  try {
    const data = await chrome.storage.local.get(STORAGE_KEY);
    config = data[STORAGE_KEY] || DEFAULT_CONFIG;
  } catch (err) {
    console.error('[MeetHub SW] Failed to read config:', err);
    config = DEFAULT_CONFIG;
  }

  const reporter = config.displayName || 'Anonymous';
  const topic = config.ntfyTopic || '';

  // Forward enriched message to Side Panel and other contexts
  const roomUpdate = {
    type: MSG_TYPES.ROOM_UPDATE,
    room,
    participants,
    reporter,
    timestamp,
    source: 'local',
  };

  try {
    await chrome.runtime.sendMessage(roomUpdate);
  } catch (_err) {
    // Side Panel may not be open — this is expected
  }

  // Track this tab as a Meet tab (for tab lifecycle handling)
  if (sender.tab && sender.tab.id) {
    try {
      const data = await chrome.storage.local.get('meetTabMap');
      const tabMap = data.meetTabMap || {};
      tabMap[sender.tab.id] = room;
      await chrome.storage.local.set({ meetTabMap: tabMap });
    } catch (err) {
      console.error('[MeetHub SW] Failed to update tab map:', err);
    }
  }

  // Publish to ntfy.sh (throttled)
  if (topic) {
    const payload = { room, participants, reporter, timestamp };
    await throttledPublish(topic, room, payload);
  }
}

// ---------------------------------------------------------------------------
// 4.2 — Publish to ntfy.sh
// ---------------------------------------------------------------------------

/**
 * Publish a payload to ntfy.sh via HTTP POST.
 * On failure, retries once after 5 seconds.
 *
 * @param {string} topic - ntfy.sh topic name
 * @param {object} payload - { room, participants, reporter, timestamp }
 * @param {boolean} [isRetry=false] - whether this is a retry attempt
 */
async function publishToNtfy(topic, payload, isRetry = false) {
  try {
    // Send JSON payload as plain text body. ntfy.sh stores raw POST body as
    // the "message" field in notifications. Using Content-Type: text/plain
    // (or omitting it) prevents ntfy from interpreting the body as an ntfy
    // notification object (which would happen with application/json).
    const response = await fetch(`https://ntfy.sh/${encodeURIComponent(topic)}`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}: ${response.statusText}`);
    }

    console.log(`[MeetHub SW] Published to ntfy.sh/${topic} for room ${payload.room}`);
  } catch (err) {
    console.error(`[MeetHub SW] ntfy.sh publish failed${isRetry ? ' (retry)' : ''}:`, err.message);

    if (!isRetry) {
      // Schedule one retry after 5 seconds
      setTimeout(() => {
        publishToNtfy(topic, payload, true).catch((retryErr) => {
          console.error('[MeetHub SW] ntfy.sh retry also failed:', retryErr.message);
        });
      }, 5000);
    }
  }
}

// ---------------------------------------------------------------------------
// 4.3 — Publish throttling (max once per PUBLISH_THROTTLE_MS per room)
// ---------------------------------------------------------------------------

/**
 * Throttle ntfy.sh publishing to at most once per PUBLISH_THROTTLE_MS per room.
 *
 * If the throttle window hasn't elapsed, stores the latest payload and schedules
 * a deferred publish at the end of the window. Always publishes the LATEST state.
 *
 * Since the SW can sleep, we also persist lastPublishTime to storage and read
 * it back when the in-memory map is empty.
 *
 * @param {string} topic
 * @param {string} room
 * @param {object} payload
 */
async function throttledPublish(topic, room, payload) {
  const now = Date.now();

  // If in-memory cache is empty for this room, try to load from storage
  if (!lastPublishTime.has(room)) {
    try {
      const data = await chrome.storage.local.get('lastPublishTime');
      const stored = data.lastPublishTime || {};
      if (stored[room]) {
        lastPublishTime.set(room, stored[room]);
      }
    } catch (err) {
      console.error('[MeetHub SW] Failed to read lastPublishTime from storage:', err);
    }
  }

  const lastTime = lastPublishTime.get(room) || 0;
  const elapsed = now - lastTime;

  if (elapsed >= PUBLISH_THROTTLE_MS) {
    // Enough time has passed — publish immediately
    lastPublishTime.set(room, now);
    persistLastPublishTime(room, now);
    await publishToNtfy(topic, payload);
  } else {
    // Throttle window active — store latest payload for deferred publish
    const deferred = deferredPublishes.get(room);

    // Update payload (always keep the latest)
    if (deferred && deferred.timerId) {
      // Timer already scheduled — just update the payload
      deferred.payload = payload;
    } else {
      // Schedule a new deferred publish
      const delay = PUBLISH_THROTTLE_MS - elapsed;
      const timerId = setTimeout(async () => {
        try {
          const d = deferredPublishes.get(room);
          if (d) {
            const now = Date.now();
            lastPublishTime.set(room, now);
            persistLastPublishTime(room, now);
            deferredPublishes.delete(room);
            await publishToNtfy(topic, d.payload);
          }
        } catch (err) {
          console.error('[MeetHub SW] Deferred publish error:', err);
          deferredPublishes.delete(room);
        }
      }, delay);

      deferredPublishes.set(room, { payload, timerId });
    }
  }
}

/**
 * Persist the lastPublishTime for a room to chrome.storage.local.
 * This allows the SW to recover throttle state after waking from sleep.
 *
 * @param {string} room
 * @param {number} timestamp - Date.now() value
 */
async function persistLastPublishTime(room, timestamp) {
  try {
    const data = await chrome.storage.local.get('lastPublishTime');
    const stored = data.lastPublishTime || {};
    stored[room] = timestamp;
    await chrome.storage.local.set({ lastPublishTime: stored });
  } catch (err) {
    console.error('[MeetHub SW] Failed to persist lastPublishTime:', err);
  }
}

// ---------------------------------------------------------------------------
// 4.4 — Tab lifecycle handling
// ---------------------------------------------------------------------------

/**
 * When a tab is removed, check if it was a Meet tab.
 * If so, publish an empty participant list for that room.
 */
chrome.tabs.onRemoved.addListener(async (tabId, _removeInfo) => {
  try {
    const data = await chrome.storage.local.get(['meetTabMap', STORAGE_KEY]);
    const tabMap = data.meetTabMap || {};
    const room = tabMap[tabId];

    if (!room) return; // Not a tracked Meet tab

    console.log(`[MeetHub SW] Meet tab ${tabId} closed (room: ${room})`);

    // Remove from tab map
    delete tabMap[tabId];
    await chrome.storage.local.set({ meetTabMap: tabMap });

    // Check if another tab is still in the same room
    const stillActive = Object.values(tabMap).includes(room);
    if (stillActive) {
      console.log(`[MeetHub SW] Another tab still open for room ${room}, skipping empty publish`);
      return;
    }

    // Read config for reporter and topic
    const config = data[STORAGE_KEY] || DEFAULT_CONFIG;
    const reporter = config.displayName || 'Anonymous';
    const topic = config.ntfyTopic || '';
    const timestamp = new Date().toISOString();

    // Forward empty room-update to Side Panel
    const roomUpdate = {
      type: MSG_TYPES.ROOM_UPDATE,
      room,
      participants: [],
      reporter,
      timestamp,
      source: 'local',
    };

    try {
      await chrome.runtime.sendMessage(roomUpdate);
    } catch (_err) {
      // Side Panel may not be open
    }

    // Publish empty participant list to ntfy.sh
    if (topic) {
      const payload = { room, participants: [], reporter, timestamp };
      // Bypass throttle for tab-close — this is an important state change
      lastPublishTime.set(room, Date.now());
      persistLastPublishTime(room, Date.now());
      await publishToNtfy(topic, payload);
    }
  } catch (err) {
    console.error('[MeetHub SW] Tab onRemoved error:', err);
  }
});

/**
 * When a tab's URL changes, detect navigation away from Meet.
 * If a tracked Meet tab navigates to a non-Meet URL, treat it
 * like a tab close for that room.
 */
chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  // Only care about URL changes
  if (!changeInfo.url) return;

  try {
    const data = await chrome.storage.local.get(['meetTabMap', STORAGE_KEY]);
    const tabMap = data.meetTabMap || {};
    const previousRoom = tabMap[tabId];

    const isMeetUrl = changeInfo.url.includes('meet.google.com/');
    const meetRoomMatch = changeInfo.url.match(/meet\.google\.com\/([a-z]{3}-[a-z]{4}-[a-z]{3})/);
    const newRoom = meetRoomMatch ? meetRoomMatch[1] : null;

    if (previousRoom && (!isMeetUrl || (newRoom && newRoom !== previousRoom))) {
      // Tab navigated away from Meet or to a different room
      console.log(`[MeetHub SW] Tab ${tabId} left room ${previousRoom}`);

      // Remove old mapping
      delete tabMap[tabId];

      // If navigated to a different room, the content script will re-register it
      if (newRoom && newRoom !== previousRoom) {
        tabMap[tabId] = newRoom;
      }

      await chrome.storage.local.set({ meetTabMap: tabMap });

      // Publish empty list for the old room if no other tab covers it
      const stillActive = Object.values(tabMap).includes(previousRoom);
      if (!stillActive) {
        const config = data[STORAGE_KEY] || DEFAULT_CONFIG;
        const reporter = config.displayName || 'Anonymous';
        const topic = config.ntfyTopic || '';
        const timestamp = new Date().toISOString();

        // Forward to Side Panel
        try {
          await chrome.runtime.sendMessage({
            type: MSG_TYPES.ROOM_UPDATE,
            room: previousRoom,
            participants: [],
            reporter,
            timestamp,
            source: 'local',
          });
        } catch (_err) {
          // Side Panel may not be open
        }

        // Publish to ntfy.sh
        if (topic) {
          lastPublishTime.set(previousRoom, Date.now());
          persistLastPublishTime(previousRoom, Date.now());
          await publishToNtfy(topic, {
            room: previousRoom,
            participants: [],
            reporter,
            timestamp,
          });
        }
      }
    }
  } catch (err) {
    console.error('[MeetHub SW] Tab onUpdated error:', err);
  }
});

// ---------------------------------------------------------------------------
// Startup log
// ---------------------------------------------------------------------------

console.log('[MeetHub SW] Service worker loaded');
