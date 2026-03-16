/**
 * Meet Hub — Default Configuration
 *
 * Shared constants and default values used across all extension contexts
 * (content script, service worker, side panel, options page).
 *
 * Since MV3 content scripts cannot use ES modules, this file defines
 * globals that are included via <script> tags or importScripts.
 */

// Storage key for persisting configuration in chrome.storage.local
const STORAGE_KEY = 'meetHubConfig';

// Message types used in chrome.runtime.sendMessage
const MSG_TYPES = {
  PARTICIPANT_UPDATE: 'participant-update',
  ROOM_UPDATE: 'room-update',
};

// Staleness timeout in milliseconds — rooms with no update within this
// window are marked "unknown"
const STALENESS_TIMEOUT_MS = 60 * 1000; // 60 seconds

// Heartbeat interval in milliseconds — content script sends periodic
// updates at this cadence regardless of DOM changes
const HEARTBEAT_INTERVAL_MS = 15 * 1000; // 15 seconds

// Publish throttle — service worker will not publish to ntfy.sh more
// often than this per room
const PUBLISH_THROTTLE_MS = 15 * 1000; // 15 seconds

// Staleness check interval — Side Panel checks for stale rooms at this rate
const STALENESS_CHECK_INTERVAL_MS = 10 * 1000; // 10 seconds

// Room code validation regex (format: xxx-xxxx-xxx, lowercase letters)
const ROOM_CODE_REGEX = /^[a-z]{3}-[a-z]{4}-[a-z]{3}$/;

// Default room definitions — used on first install when no config exists
const DEFAULT_ROOMS = [
  { name: 'Sala General', code: 'abc-defg-hij' },
  { name: 'Sala Dev', code: 'klm-nopq-rst' },
  { name: 'Sala Diseño', code: 'uvw-xyza-bcd' },
];

// Default ntfy.sh topic — user should change this in options
const DEFAULT_NTFY_TOPIC = '';

// Default display name — user should set this in options
const DEFAULT_DISPLAY_NAME = '';

// Default configuration object written to chrome.storage.local on first install
const DEFAULT_CONFIG = {
  rooms: DEFAULT_ROOMS,
  ntfyTopic: DEFAULT_NTFY_TOPIC,
  displayName: DEFAULT_DISPLAY_NAME,
};

// DOM selector strategies for participant extraction (ordered by reliability)
const SELECTOR_STRATEGIES = [
  '[data-participant-id]',
  '[role="list"] [role="listitem"]',
  '[data-tab-id="1"] [role="listitem"]',
];

// Reconnect backoff settings for WebSocket (in milliseconds)
const WS_RECONNECT_BASE_MS = 1000;
const WS_RECONNECT_MAX_MS = 30000;
