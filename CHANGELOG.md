# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.1.0] - 2026-03-16

### Added

- Chrome Extension (Manifest V3) with a persistent Side Panel for monitoring Google Meet rooms
- Content Script that detects participants via DOM scraping with MutationObserver
- Real-time synchronization between team members via ntfy.sh (WebSocket)
- "Join" button to enter any room with a single click
- Visual status indicators: busy, empty, no data
- Options page to configure rooms, ntfy.sh topic, and username
- State recovery when opening the Side Panel (last 5 minutes via ntfy.sh)
- Detection of Meet tab closure with automatic empty-room notification
- Throttling of ntfy.sh publications (at most 1 every 15s per room)
- Stale data timeout (60s without updates marks status as "unknown")
- WebSocket reconnection with exponential backoff (1s–30s)

[Unreleased]: https://github.com/jarlex/meet-hub/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/jarlex/meet-hub/releases/tag/v0.1.0
