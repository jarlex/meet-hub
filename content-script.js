/**
 * Meet Hub — Content Script
 *
 * Injected into Google Meet pages (meet.google.com/*-*-*) at document_idle.
 *
 * Responsibilities:
 * - Extract room code from URL
 * - Scrape participant names from the DOM using resilient selectors
 * - Watch for DOM changes via MutationObserver (debounced)
 * - Send heartbeat updates every 15 seconds
 * - Communicate participant state to the service worker
 *
 * Error policy: catch everything — this script must never crash.
 */
(() => {
  'use strict';

  // ── Inline constants (config.js is not loaded in content script context) ──

  const MSG_TYPE_PARTICIPANT_UPDATE = 'participant-update';
  const HEARTBEAT_INTERVAL_MS = 15 * 1000; // 15 seconds
  const MUTATION_DEBOUNCE_MS = 500; // debounce MutationObserver callbacks

  // DOM selector strategies for participant extraction (ordered by reliability).
  // Google Meet uses obfuscated classes — these selectors target stable
  // aria / data attributes and structural roles instead.
  const SELECTOR_STRATEGIES = [
    '[data-participant-id]',
    '[role="list"] [role="listitem"]',
    '[data-tab-id="1"] [role="listitem"]',
  ];

  // ── Room code extraction ──

  /**
   * Extract the room code (xxx-xxxx-xxx) from the current URL pathname.
   * Returns the code string or null if the URL doesn't look like a Meet room.
   */
  function extractRoomCode() {
    try {
      const path = window.location.pathname.replace(/^\//, '');
      // Validate format: 3 lowercase letters, dash, 4 lowercase, dash, 3 lowercase
      if (/^[a-z]{3}-[a-z]{4}-[a-z]{3}$/.test(path)) {
        return path;
      }
      // Some Meet URLs have trailing segments (e.g., /abc-defg-hij?authuser=0)
      // The pathname itself should just be the code after stripping the slash.
      // If not a valid code, still return whatever we have — the service worker
      // can decide whether to process it.
      return path || null;
    } catch (err) {
      console.warn('[MeetHub CS] Failed to extract room code:', err);
      return null;
    }
  }

  const roomCode = extractRoomCode();
  if (!roomCode) {
    console.warn('[MeetHub CS] No room code found in URL — content script will not activate.');
    return;
  }

  console.log(`[MeetHub CS] Content script activated on room: ${roomCode}`);

  // ── Participant extraction ──

  /**
   * Extract a display name from a DOM element.
   * Checks aria-label first, then textContent of the first text-bearing child.
   * Returns a trimmed string or empty string.
   */
  function extractNameFromElement(el) {
    try {
      // Strategy A: aria-label (most reliable when present)
      const ariaLabel = el.getAttribute('aria-label');
      if (ariaLabel && ariaLabel.trim()) {
        return ariaLabel.trim();
      }

      // Strategy B: textContent of first text-bearing child
      // Walk childNodes looking for a text node or an element with short text
      for (const child of el.childNodes) {
        if (child.nodeType === Node.TEXT_NODE) {
          const text = child.textContent.trim();
          if (text) return text;
        }
        if (child.nodeType === Node.ELEMENT_NODE) {
          const text = child.textContent.trim();
          // Participant names are typically short; skip large blocks
          if (text && text.length < 100) return text;
        }
      }

      // Strategy C: direct textContent as last resort
      const directText = el.textContent.trim();
      if (directText && directText.length < 100) {
        return directText;
      }

      return '';
    } catch (err) {
      console.warn('[MeetHub CS] Error extracting name from element:', err);
      return '';
    }
  }

  /**
   * Extract participant names from the Google Meet DOM.
   * Tries multiple selector strategies in order of reliability.
   * Returns a deduplicated array of non-empty name strings.
   */
  function extractParticipants() {
    try {
      for (const selector of SELECTOR_STRATEGIES) {
        const elements = document.querySelectorAll(selector);
        if (elements.length > 0) {
          const names = [];
          elements.forEach((el) => {
            const name = extractNameFromElement(el);
            if (name) {
              names.push(name);
            }
          });

          // Deduplicate (preserve insertion order)
          const unique = [...new Set(names)];

          if (unique.length > 0) {
            return unique;
          }
          // If this selector matched elements but yielded no names,
          // try the next strategy
        }
      }

      // No strategy produced results
      return [];
    } catch (err) {
      console.warn('[MeetHub CS] Error extracting participants:', err);
      return [];
    }
  }

  // ── Messaging ──

  /**
   * Send a participant-update message to the service worker.
   * Catches all errors — never throws.
   */
  function sendParticipantUpdate(participants) {
    try {
      const message = {
        type: MSG_TYPE_PARTICIPANT_UPDATE,
        room: roomCode,
        participants: participants,
        timestamp: new Date().toISOString(),
      };

      chrome.runtime.sendMessage(message, () => {
        // Check for runtime errors (e.g., service worker not ready)
        if (chrome.runtime.lastError) {
          console.warn(
            '[MeetHub CS] sendMessage error:',
            chrome.runtime.lastError.message
          );
        }
      });
    } catch (err) {
      console.warn('[MeetHub CS] Failed to send participant update:', err);
    }
  }

  // ── Change detection helpers ──

  /**
   * Compare two sorted participant arrays for equality.
   */
  function participantListsEqual(a, b) {
    if (a.length !== b.length) return false;
    const sortedA = [...a].sort();
    const sortedB = [...b].sort();
    return sortedA.every((name, i) => name === sortedB[i]);
  }

  // Previous participant list — used for change detection in MutationObserver
  let previousParticipants = [];

  // ── MutationObserver ──

  let debounceTimer = null;

  /**
   * Handle DOM mutations. Debounced to avoid excessive processing when
   * Google Meet updates the DOM rapidly (e.g., during participant join/leave
   * animations).
   */
  function onMutation() {
    if (debounceTimer) {
      clearTimeout(debounceTimer);
    }

    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      try {
        const participants = extractParticipants();

        // Only send if the participant list actually changed
        if (!participantListsEqual(participants, previousParticipants)) {
          previousParticipants = participants;
          sendParticipantUpdate(participants);
          console.log(
            `[MeetHub CS] Participant change detected (${participants.length}):`,
            participants
          );
        }
      } catch (err) {
        console.warn('[MeetHub CS] Error in MutationObserver callback:', err);
      }
    }, MUTATION_DEBOUNCE_MS);
  }

  let observer = null;

  /**
   * Start observing DOM mutations on document.body.
   */
  function startObserver() {
    try {
      if (observer) {
        observer.disconnect();
      }

      observer = new MutationObserver(onMutation);
      observer.observe(document.body, {
        childList: true,
        subtree: true,
      });

      console.log('[MeetHub CS] MutationObserver started.');
    } catch (err) {
      console.warn('[MeetHub CS] Failed to start MutationObserver:', err);
    }
  }

  /**
   * Stop observing DOM mutations and clean up timers.
   */
  function stopObserver() {
    try {
      if (observer) {
        observer.disconnect();
        observer = null;
      }
      if (debounceTimer) {
        clearTimeout(debounceTimer);
        debounceTimer = null;
      }
    } catch (err) {
      console.warn('[MeetHub CS] Error stopping observer:', err);
    }
  }

  // ── Heartbeat ──

  let heartbeatInterval = null;

  /**
   * Start the periodic heartbeat. Sends the current participant list
   * every HEARTBEAT_INTERVAL_MS regardless of whether the list changed.
   */
  function startHeartbeat() {
    // Send an initial update immediately
    try {
      const participants = extractParticipants();
      previousParticipants = participants;
      sendParticipantUpdate(participants);
    } catch (err) {
      console.warn('[MeetHub CS] Error in initial heartbeat:', err);
    }

    heartbeatInterval = setInterval(() => {
      try {
        const participants = extractParticipants();
        previousParticipants = participants;
        sendParticipantUpdate(participants);
      } catch (err) {
        console.warn('[MeetHub CS] Error in heartbeat:', err);
      }
    }, HEARTBEAT_INTERVAL_MS);

    console.log(
      `[MeetHub CS] Heartbeat started (every ${HEARTBEAT_INTERVAL_MS / 1000}s).`
    );
  }

  /**
   * Stop the heartbeat interval.
   */
  function stopHeartbeat() {
    if (heartbeatInterval) {
      clearInterval(heartbeatInterval);
      heartbeatInterval = null;
    }
  }

  // ── Lifecycle ──

  /**
   * Clean up on page unload: disconnect observer, stop heartbeat.
   */
  function cleanup() {
    console.log('[MeetHub CS] Cleaning up before unload.');
    stopObserver();
    stopHeartbeat();
  }

  window.addEventListener('beforeunload', cleanup);

  // ── Initialize ──

  startObserver();
  startHeartbeat();
})();
