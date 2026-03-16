# Changelog

Todos los cambios notables de este proyecto se documentan en este archivo.

El formato se basa en [Keep a Changelog](https://keepachangelog.com/es/1.1.0/),
y este proyecto adhiere a [Semantic Versioning](https://semver.org/lang/es/).

## [Unreleased]

## [0.1.0] - 2026-03-16

### Added

- Chrome Extension Manifest V3 con Side Panel persistente para monitoreo de salas Google Meet
- Content Script que detecta participantes via DOM scraping con MutationObserver
- Sincronización en tiempo real entre miembros del equipo via ntfy.sh (WebSocket)
- Botón "Unirse" para entrar a cualquier sala con un click
- Indicadores visuales de estado: ocupada, vacía, sin datos
- Página de opciones para configurar salas, topic de ntfy.sh y nombre de usuario
- Recuperación de estado al abrir el Side Panel (últimos 5 minutos via ntfy.sh)
- Detección de cierre de pestaña Meet con publicación automática de sala vacía
- Throttling de publicaciones a ntfy.sh (máximo 1 cada 15s por sala)
- Timeout de datos obsoletos (60s sin actualización → estado "desconocido")
- Reconexión WebSocket con backoff exponencial (1s-30s)

[Unreleased]: https://github.com/jarlex/meet-hub/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/jarlex/meet-hub/releases/tag/v0.1.0
