/**
 * Meet Hub — Side Panel
 *
 * Displays room occupancy status, manages WebSocket subscription
 * to ntfy.sh, and handles state management with reconciliation.
 *
 * Data sources:
 * 1. Local content scripts via chrome.runtime.onMessage ("room-update")
 * 2. Remote ntfy.sh via WebSocket (cross-user sync)
 * 3. State recovery via ntfy.sh HTTP poll on open
 *
 * Config is loaded from chrome.storage.local (key: STORAGE_KEY from config.js).
 */

(function () {
  'use strict';

  // --- Constants (from config.js loaded via <script> tag) ---
  // Globals available: STORAGE_KEY, STALENESS_TIMEOUT_MS, STALENESS_CHECK_INTERVAL_MS,
  // WS_RECONNECT_BASE_MS, WS_RECONNECT_MAX_MS, MSG_TYPES, DEFAULT_CONFIG

  var storageKey = (typeof STORAGE_KEY !== 'undefined') ? STORAGE_KEY : 'meetHubConfig';
  var stalenessTimeout = (typeof STALENESS_TIMEOUT_MS !== 'undefined') ? STALENESS_TIMEOUT_MS : 60000;
  var stalenessCheckInterval = (typeof STALENESS_CHECK_INTERVAL_MS !== 'undefined') ? STALENESS_CHECK_INTERVAL_MS : 10000;
  var wsReconnectBase = (typeof WS_RECONNECT_BASE_MS !== 'undefined') ? WS_RECONNECT_BASE_MS : 1000;
  var wsReconnectMax = (typeof WS_RECONNECT_MAX_MS !== 'undefined') ? WS_RECONNECT_MAX_MS : 30000;

  // --- DOM refs ---

  var roomListEl = document.getElementById('room-list');
  var setupPromptEl = document.getElementById('setup-prompt');
  var setupLinkEl = document.getElementById('setup-link');
  var configLinkEl = document.getElementById('config-link');
  var connectionStatusEl = document.getElementById('connection-status');
  var lastUpdateEl = document.getElementById('last-update');
  var headerDotEl = document.querySelector('.header-title .status-dot');

  // --- State ---

  /** @type {Object<string, {name: string, participants: string[], reporter: string, timestamp: string, status: string}>} */
  var roomState = {};

  /** Current config loaded from storage */
  var currentConfig = null;

  /** WebSocket instance */
  var ws = null;

  /** Reconnect attempt counter for exponential backoff */
  var reconnectAttempt = 0;

  /** Reconnect timeout handle */
  var reconnectTimer = null;

  /** Staleness check interval handle */
  var stalenessTimer = null;

  /** Timestamp of last received update (any room) */
  var lastUpdateTime = null;

  /** Whether we intentionally closed the WebSocket (no reconnect needed) */
  var intentionalClose = false;

  // --- Config loading ---

  /**
   * Load config from chrome.storage.local.
   * @param {function(Object|null)} callback - receives config or null
   */
  function loadConfig(callback) {
    try {
      chrome.storage.local.get(storageKey, function (result) {
        if (chrome.runtime.lastError) {
          console.warn('[MeetHub Panel] Error loading config:', chrome.runtime.lastError.message);
          callback(null);
          return;
        }
        var config = result[storageKey] || null;
        callback(config);
      });
    } catch (err) {
      console.warn('[MeetHub Panel] Exception loading config:', err);
      callback(null);
    }
  }

  // --- State management (task 5.3) ---

  /**
   * Initialize roomState from config rooms. All start as "unknown".
   * @param {Array<{name: string, code: string}>} rooms
   */
  function initState(rooms) {
    var newState = {};

    rooms.forEach(function (room) {
      // Preserve existing state if room was already tracked
      if (roomState[room.code]) {
        newState[room.code] = roomState[room.code];
        // Update name in case it changed in config
        newState[room.code].name = room.name;
      } else {
        newState[room.code] = {
          name: room.name,
          participants: [],
          reporter: '',
          timestamp: '',
          status: 'unknown'
        };
      }
    });

    roomState = newState;
  }

  /**
   * Update a room's state. Only applies if timestamp is newer than current.
   * @param {string} roomCode
   * @param {string[]} participants
   * @param {string} reporter
   * @param {string} timestamp - ISO 8601
   */
  function updateRoom(roomCode, participants, reporter, timestamp) {
    if (!roomCode || !timestamp) return;

    // If room is not in our configured list, ignore
    if (!roomState[roomCode]) return;

    var current = roomState[roomCode];

    // Reconciliation: newer timestamp wins
    if (current.timestamp && timestamp <= current.timestamp) {
      return;
    }

    current.participants = Array.isArray(participants) ? participants : [];
    current.reporter = reporter || '';
    current.timestamp = timestamp;
    current.status = current.participants.length > 0 ? 'occupied' : 'empty';

    // Track last update time
    lastUpdateTime = new Date();
  }

  /**
   * Check all rooms for staleness. If no update in STALENESS_TIMEOUT_MS, mark "unknown".
   */
  function checkStaleness() {
    var now = Date.now();
    var anyChange = false;

    Object.keys(roomState).forEach(function (code) {
      var room = roomState[code];
      if (room.timestamp && room.status !== 'unknown') {
        var elapsed = now - new Date(room.timestamp).getTime();
        if (elapsed > stalenessTimeout) {
          room.status = 'unknown';
          room.participants = [];
          room.reporter = '';
          anyChange = true;
        }
      }
    });

    if (anyChange) {
      renderRooms();
    }

    updateLastUpdateDisplay();
  }

  // --- Rendering (task 5.4) ---

  /**
   * Render all rooms into the room list container.
   */
  function renderRooms() {
    roomListEl.innerHTML = '';

    var codes = Object.keys(roomState);

    if (codes.length === 0) {
      roomListEl.innerHTML = '<p class="placeholder">No hay salas configuradas.</p>';
      updateHeaderDot();
      return;
    }

    codes.forEach(function (code) {
      var room = roomState[code];
      var card = createRoomCard(code, room);
      roomListEl.appendChild(card);
    });

    updateHeaderDot();
  }

  /**
   * Create a single room card element.
   * @param {string} code
   * @param {Object} room
   * @returns {HTMLElement}
   */
  function createRoomCard(code, room) {
    var card = document.createElement('div');
    card.className = 'room-card';

    // Header row: status dot + name + count
    var header = document.createElement('div');
    header.className = 'room-header';

    var info = document.createElement('div');
    info.className = 'room-info';

    var dot = document.createElement('span');
    dot.className = 'status-dot ' + room.status;

    var name = document.createElement('span');
    name.className = 'room-name';
    name.textContent = room.name;

    info.appendChild(dot);
    info.appendChild(name);

    var count = document.createElement('span');
    count.className = 'room-count';
    if (room.status === 'unknown') {
      count.textContent = '(?)';
    } else {
      count.textContent = '(' + room.participants.length + ')';
    }

    header.appendChild(info);
    header.appendChild(count);

    // Participant list
    var participants = document.createElement('div');
    participants.className = 'room-participants';

    if (room.status === 'unknown') {
      participants.textContent = 'Sin datos';
      participants.classList.add('empty-label');
    } else if (room.participants.length === 0) {
      participants.textContent = '(vacia)';
      participants.classList.add('empty-label');
    } else {
      participants.textContent = room.participants.join(', ');
    }

    // Actions row: join button
    var actions = document.createElement('div');
    actions.className = 'room-actions';

    var joinBtn = document.createElement('button');
    joinBtn.className = 'btn-join';
    joinBtn.textContent = 'Unirse';
    joinBtn.title = 'Abrir ' + room.name + ' en nueva pestana';
    joinBtn.addEventListener('click', function () {
      joinRoom(code);
    });

    // Link icon
    var linkIcon = document.createElement('span');
    linkIcon.textContent = '\uD83D\uDD17'; // chain link emoji
    joinBtn.appendChild(linkIcon);

    actions.appendChild(joinBtn);

    card.appendChild(header);
    card.appendChild(participants);
    card.appendChild(actions);

    return card;
  }

  /**
   * Update the header dot to reflect aggregate status.
   * Green if any room is occupied, grey if all empty, yellow if all unknown.
   */
  function updateHeaderDot() {
    if (!headerDotEl) return;

    var hasOccupied = false;
    var hasEmpty = false;
    var allUnknown = true;

    Object.keys(roomState).forEach(function (code) {
      var status = roomState[code].status;
      if (status === 'occupied') { hasOccupied = true; allUnknown = false; }
      if (status === 'empty') { hasEmpty = true; allUnknown = false; }
    });

    headerDotEl.className = 'status-dot';
    if (hasOccupied) {
      headerDotEl.classList.add('occupied');
    } else if (allUnknown) {
      headerDotEl.classList.add('unknown');
    } else {
      headerDotEl.classList.add('empty');
    }
  }

  /**
   * Update the "last update" display in the footer.
   */
  function updateLastUpdateDisplay() {
    if (!lastUpdateEl) return;

    if (!lastUpdateTime) {
      lastUpdateEl.textContent = '';
      return;
    }

    var elapsed = Math.round((Date.now() - lastUpdateTime.getTime()) / 1000);
    if (elapsed < 5) {
      lastUpdateEl.textContent = 'Ahora';
    } else if (elapsed < 60) {
      lastUpdateEl.textContent = 'Hace ' + elapsed + 's';
    } else {
      var mins = Math.round(elapsed / 60);
      lastUpdateEl.textContent = 'Hace ' + mins + 'm';
    }
  }

  // --- Join room (task 5.4) ---

  /**
   * Open a Meet room in a new tab.
   * @param {string} code - room code (xxx-xxxx-xxx)
   */
  function joinRoom(code) {
    try {
      chrome.tabs.create({
        url: 'https://meet.google.com/' + code,
        active: true
      });
    } catch (err) {
      console.warn('[MeetHub Panel] Error opening tab:', err);
    }
  }

  // --- WebSocket subscription (task 5.5) ---

  /**
   * Connect to ntfy.sh WebSocket for real-time updates.
   * @param {string} topic
   */
  function connectWebSocket(topic) {
    if (!topic) return;

    // Clean up existing connection
    closeWebSocket();
    intentionalClose = false;

    var wsUrl = 'wss://ntfy.sh/' + encodeURIComponent(topic) + '/ws';

    try {
      ws = new WebSocket(wsUrl);
    } catch (err) {
      console.warn('[MeetHub Panel] WebSocket creation failed:', err);
      scheduleReconnect(topic);
      return;
    }

    ws.onopen = function () {
      console.log('[MeetHub Panel] WebSocket connected');
      reconnectAttempt = 0;
      setConnectionStatus('connected', 'Conectado');
    };

    ws.onmessage = function (event) {
      try {
        handleNtfyMessage(event.data);
      } catch (err) {
        console.warn('[MeetHub Panel] Error handling WS message:', err);
      }
    };

    ws.onerror = function (err) {
      console.warn('[MeetHub Panel] WebSocket error:', err);
      // onclose will handle reconnection
    };

    ws.onclose = function () {
      console.log('[MeetHub Panel] WebSocket closed');
      ws = null;

      if (!intentionalClose) {
        setConnectionStatus('reconnecting', 'Reconectando...');
        scheduleReconnect(topic);
      } else {
        setConnectionStatus('disconnected', 'Desconectado');
      }
    };
  }

  /**
   * Close WebSocket intentionally (e.g., topic change).
   */
  function closeWebSocket() {
    intentionalClose = true;

    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }

    if (ws) {
      try {
        ws.close();
      } catch (err) {
        // Ignore
      }
      ws = null;
    }
  }

  /**
   * Schedule a WebSocket reconnect with exponential backoff.
   * @param {string} topic
   */
  function scheduleReconnect(topic) {
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
    }

    var delay = Math.min(wsReconnectBase * Math.pow(2, reconnectAttempt), wsReconnectMax);
    reconnectAttempt++;

    console.log('[MeetHub Panel] Reconnecting in ' + delay + 'ms (attempt ' + reconnectAttempt + ')');

    reconnectTimer = setTimeout(function () {
      reconnectTimer = null;
      connectWebSocket(topic);
    }, delay);
  }

  /**
   * Parse and handle a ntfy.sh message (from WebSocket or recovery poll).
   * ntfy.sh wraps the message in an envelope with an `event` and `message` field.
   * The actual payload is in the `message` field as a JSON string.
   * @param {string} raw - raw message data from WebSocket
   */
  function handleNtfyMessage(raw) {
    if (!raw) return;

    var envelope;
    try {
      envelope = JSON.parse(raw);
    } catch (err) {
      // Not JSON — ignore
      return;
    }

    // ntfy.sh sends different event types; we only care about "message"
    if (envelope.event && envelope.event !== 'message') return;

    // The payload is in the "message" field as a JSON string
    var payload;
    var messageBody = envelope.message || '';

    try {
      payload = JSON.parse(messageBody);
    } catch (err) {
      // Message body is not JSON — ignore
      return;
    }

    // Validate required fields
    if (!payload.room || !Array.isArray(payload.participants) || !payload.timestamp) {
      return;
    }

    updateRoom(payload.room, payload.participants, payload.reporter || '', payload.timestamp);
    renderRooms();
  }

  // --- State recovery (task 5.6) ---

  /**
   * Recover recent state from ntfy.sh cached messages.
   * Fetches last 5 minutes of messages via HTTP poll.
   * @param {string} topic
   * @param {function} callback - called when done (success or failure)
   */
  function recoverState(topic, callback) {
    if (!topic) {
      callback();
      return;
    }

    var url = 'https://ntfy.sh/' + encodeURIComponent(topic) + '/json?since=5m&poll=1';

    try {
      fetch(url)
        .then(function (response) {
          if (!response.ok) {
            console.warn('[MeetHub Panel] Recovery fetch failed:', response.status);
            return '';
          }
          return response.text();
        })
        .then(function (text) {
          if (!text) {
            callback();
            return;
          }

          // ntfy returns newline-delimited JSON
          var lines = text.trim().split('\n');
          lines.forEach(function (line) {
            if (!line.trim()) return;

            try {
              var envelope = JSON.parse(line);

              // Only process "message" events
              if (envelope.event && envelope.event !== 'message') return;

              var messageBody = envelope.message || '';
              var payload;
              try {
                payload = JSON.parse(messageBody);
              } catch (err) {
                return;
              }

              if (payload.room && Array.isArray(payload.participants) && payload.timestamp) {
                updateRoom(payload.room, payload.participants, payload.reporter || '', payload.timestamp);
              }
            } catch (err) {
              // Malformed line — skip
            }
          });

          renderRooms();
          callback();
        })
        .catch(function (err) {
          console.warn('[MeetHub Panel] Recovery fetch error:', err);
          callback();
        });
    } catch (err) {
      console.warn('[MeetHub Panel] Recovery exception:', err);
      callback();
    }
  }

  // --- Local message listener (task 5.7) ---

  /**
   * Listen for "room-update" messages from the service worker.
   */
  function setupLocalMessageListener() {
    try {
      chrome.runtime.onMessage.addListener(function (message, sender, sendResponse) {
        try {
          if (message && message.type === (typeof MSG_TYPES !== 'undefined' ? MSG_TYPES.ROOM_UPDATE : 'room-update')) {
            updateRoom(message.room, message.participants, message.reporter || '', message.timestamp);
            renderRooms();
          }
        } catch (err) {
          console.warn('[MeetHub Panel] Error handling local message:', err);
        }
        return false; // synchronous
      });
    } catch (err) {
      console.warn('[MeetHub Panel] Error setting up message listener:', err);
    }
  }

  // --- Connection status UI ---

  /**
   * Update footer connection status display.
   * @param {'connected'|'disconnected'|'reconnecting'} status
   * @param {string} label
   */
  function setConnectionStatus(status, label) {
    if (!connectionStatusEl) return;

    var dotClass = 'conn-dot';
    if (status === 'connected') dotClass += ' connected';
    else if (status === 'reconnecting') dotClass += ' reconnecting';
    else dotClass += ' disconnected';

    connectionStatusEl.innerHTML = '<span class="' + dotClass + '"></span> ' + label;
  }

  // --- Storage change listener (task 5.9) ---

  /**
   * Listen for config changes from options page.
   */
  function setupStorageListener() {
    try {
      chrome.storage.onChanged.addListener(function (changes, areaName) {
        if (areaName !== 'local') return;
        if (!changes[storageKey]) return;

        var newConfig = changes[storageKey].newValue;
        if (!newConfig) return;

        console.log('[MeetHub Panel] Config changed, reinitializing');

        var oldTopic = currentConfig ? currentConfig.ntfyTopic : '';
        var newTopic = newConfig.ntfyTopic || '';

        currentConfig = newConfig;

        // Re-init rooms
        if (Array.isArray(newConfig.rooms)) {
          initState(newConfig.rooms);
          renderRooms();
        }

        // Reconnect WebSocket if topic changed
        if (newTopic !== oldTopic) {
          if (newTopic) {
            showRoomList();
            // Recover state and reconnect
            recoverState(newTopic, function () {
              connectWebSocket(newTopic);
            });
          } else {
            closeWebSocket();
            showSetupPrompt();
          }
        }
      });
    } catch (err) {
      console.warn('[MeetHub Panel] Error setting up storage listener:', err);
    }
  }

  // --- UI mode switching (task 5.8) ---

  /**
   * Show the setup prompt (no topic configured).
   */
  function showSetupPrompt() {
    if (roomListEl) roomListEl.classList.add('hidden');
    if (setupPromptEl) setupPromptEl.classList.remove('hidden');
  }

  /**
   * Show the room list (topic configured).
   */
  function showRoomList() {
    if (setupPromptEl) setupPromptEl.classList.add('hidden');
    if (roomListEl) roomListEl.classList.remove('hidden');
  }

  // --- Initialization ---

  /**
   * Main initialization sequence.
   */
  function init() {
    console.log('[MeetHub Panel] Side Panel loaded');

    // Config link → options page
    if (configLinkEl) {
      configLinkEl.addEventListener('click', function (e) {
        e.preventDefault();
        try {
          chrome.runtime.openOptionsPage();
        } catch (err) {
          console.warn('[MeetHub Panel] Error opening options page:', err);
        }
      });
    }

    // Setup link → options page
    if (setupLinkEl) {
      setupLinkEl.addEventListener('click', function (e) {
        e.preventDefault();
        try {
          chrome.runtime.openOptionsPage();
        } catch (err) {
          console.warn('[MeetHub Panel] Error opening options page:', err);
        }
      });
    }

    // Set up listeners
    setupLocalMessageListener();
    setupStorageListener();

    // Load config and bootstrap
    loadConfig(function (config) {
      currentConfig = config;

      if (!config || !config.ntfyTopic) {
        // No topic configured — show setup prompt
        if (config && Array.isArray(config.rooms)) {
          initState(config.rooms);
        }
        showSetupPrompt();
        setConnectionStatus('disconnected', 'Sin configurar');
        return;
      }

      // Initialize room state from config
      if (Array.isArray(config.rooms)) {
        initState(config.rooms);
      }

      // Render initial state (all "unknown")
      showRoomList();
      renderRooms();

      // Recover recent state, then connect WebSocket
      setConnectionStatus('reconnecting', 'Conectando...');
      recoverState(config.ntfyTopic, function () {
        connectWebSocket(config.ntfyTopic);
      });

      // Start staleness checker
      stalenessTimer = setInterval(checkStaleness, stalenessCheckInterval);
    });
  }

  // --- Boot ---

  document.addEventListener('DOMContentLoaded', init);

})();
