# Meet Hub

**Extensión de Chrome para monitorear salas de Google Meet en tiempo real.**

Visualiza de un vistazo qué salas están ocupadas, quién está en cada una, y unite con un click — todo sincronizado entre el equipo via [ntfy.sh](https://ntfy.sh).

---

## Características

- Panel lateral persistente con el estado de todas las salas configuradas
- Detección automática de participantes cuando tenés una pestaña de Meet abierta
- Sincronización en tiempo real entre usuarios via ntfy.sh (sin servidor propio)
- Indicadores visuales de estado: ocupada (verde), vacía (gris), sin datos (amarillo)
- Botón "Unirse" para entrar a cualquier sala con un click
- Página de configuración para tópico ntfy, nombre y lista de salas
- Vanilla JS puro — sin build, sin framework, sin dependencias

---

## Vista del Side Panel

```
┌─────────────────────────────────┐
│  ● Meet Hub          ⚙ Config  │
├─────────────────────────────────┤
│                                 │
│  ┌───────────────────────────┐  │
│  │ ● Sala General        (3) │  │  ← verde = ocupada
│  │   Alice, Bob, Carol       │  │
│  │               [Unirse →]  │  │
│  └───────────────────────────┘  │
│                                 │
│  ┌───────────────────────────┐  │
│  │ ● Sala Dev            (0) │  │  ← gris = vacía
│  │   (vacía)                 │  │
│  │               [Unirse →]  │  │
│  └───────────────────────────┘  │
│                                 │
│  ┌───────────────────────────┐  │
│  │ ● Sala Diseño         (?) │  │  ← amarillo = sin datos
│  │   Sin datos               │  │
│  │               [Unirse →]  │  │
│  └───────────────────────────┘  │
│                                 │
├─────────────────────────────────┤
│  ● Conectado  │  Última: 5s    │
└─────────────────────────────────┘
```

---

## Arquitectura

```
┌─── Chrome del Usuario A ──────────────────────────────────┐
│                                                            │
│  meet.google.com/abc-defg-hij          Side Panel          │
│  ┌───────────────────┐          ┌────────────────────┐     │
│  │  Content Script    │──msg──▶ │  Service Worker     │     │
│  │  - MutationObserver│         │  - rutea mensajes   │     │
│  │  - lee DOM         │         │  - POST a ntfy.sh   │     │
│  │  - heartbeat 15s   │         └────────┬───────────┘     │
│  └───────────────────┘                   │                 │
│                                ┌─────────▼──────────┐      │
│                                │  Side Panel UI      │      │
│                                │  - renderiza salas  │      │
│                                │  - WebSocket ntfy   │◄──┐ │
│                                └─────────────────────┘   │ │
└──────────────────────────────────────────────────────────┘ │
                                                              │
                      ┌──────────────────┐                    │
                      │     ntfy.sh      │  WebSocket (wss)   │
                      │   /{topic}/ws    │────────────────────┘
                      └────────┬─────────┘
                               │ WebSocket
┌─── Chrome del Usuario B ─────▼───────────────────────────┐
│                    ┌──────────────────┐                    │
│                    │  Side Panel       │                    │
│                    │  - ve los datos   │                    │
│                    │    del Usuario A  │                    │
│                    │  - [Unirse]       │                    │
│                    └──────────────────┘                    │
└───────────────────────────────────────────────────────────┘
```

**Flujo resumido**: Content Script extrae participantes del DOM → Service Worker rutea el mensaje al Side Panel y lo publica en ntfy.sh → los Side Panels de otros usuarios reciben la actualización via WebSocket.

---

## Prerrequisitos

- **Google Chrome 110+** (requerido para la API de Side Panel)
- **Cuenta de Google Workspace** con acceso a Google Meet
- Conexión a internet (para sincronización via ntfy.sh)

---

## Instalación

1. Descargá o cloná el repositorio:
   ```bash
   git clone <url-del-repo>
   ```

2. Abrí Chrome y navegá a `chrome://extensions`

3. Activá el **Modo desarrollador** (esquina superior derecha)

4. Hacé click en **Cargar descomprimida** y seleccioná la carpeta `meet-hub/`

5. La extensión aparece en la barra de herramientas. Hacé click en el ícono para abrir el Side Panel.

> **Nota**: Chrome muestra un aviso de "modo desarrollador" al iniciar. Es normal para extensiones no publicadas en la Web Store — se puede descartar.

---

## Configuración

Hacé click en **⚙ Config** en el header del Side Panel (o click derecho en el ícono → Opciones).

### Tópico ntfy.sh

Un identificador compartido entre todo el equipo. Todos los miembros deben usar el mismo tópico.

- Solo letras, números y guiones
- Ejemplo: `meethub-equipo-abc123`
- Funciona como una "contraseña ligera" — cualquiera que conozca el tópico puede suscribirse

### Nombre para mostrar

Tu nombre como aparecerá en los reportes de participantes. Se envía como `reporter` en los mensajes.

### Salas de Meet

Cada sala necesita:
- **Nombre**: identificador visual (ej: "Sala General")
- **Código**: el código de la URL de Meet, formato `xxx-xxxx-xxx` (ej: `abc-defg-hij`)

Podés agregar o eliminar salas según las necesidades del equipo.

---

## Uso

1. **Abrí el Side Panel** haciendo click en el ícono de Meet Hub
2. Las salas configuradas aparecen como tarjetas con su estado actual
3. **Para reportar participantes**: simplemente abrí una sala de Meet en una pestaña — el Content Script detecta automáticamente quién está en la sala
4. **Para ver quién está**: mirá el Side Panel — muestra los datos reportados por vos y por el resto del equipo
5. **Para unirte a una sala**: hacé click en **Unirse** en la tarjeta de la sala

### Indicadores de estado

| Color | Significado |
|-------|-------------|
| Verde | Sala ocupada — hay participantes |
| Gris | Sala vacía — 0 participantes reportados |
| Amarillo | Sin datos — no se recibieron actualizaciones en los últimos 60 segundos |

---

## Cómo funciona

### Detección de participantes

El **Content Script** se inyecta en páginas de Google Meet (`meet.google.com/*-*-*`). Usa `MutationObserver` para detectar cambios en la lista de participantes y selectores resilientes (`[data-participant-id]`, `[role="listitem"]`, etc.) en lugar de clases CSS ofuscadas que Google cambia frecuentemente.

### Sincronización

Cada 15 segundos (heartbeat), el Content Script envía el estado actual al **Service Worker**, que lo publica como JSON en un tópico de ntfy.sh via HTTP POST. Los Side Panels de todos los usuarios se suscriben al mismo tópico via WebSocket (`wss://ntfy.sh/{topic}/ws`).

### Staleness (datos obsoletos)

Si una sala no recibe actualizaciones en 60 segundos, se marca como "sin datos" (amarillo). Esto cubre los casos donde alguien cierra la pestaña de Meet sin que la extensión lo detecte.

### Reconciliación

Cuando llegan múltiples reportes para la misma sala, gana el timestamp más reciente. Los datos locales (del Content Script propio) y los remotos (via ntfy.sh) se tratan igual.

---

## Estructura del proyecto

```
meet-hub/
├── manifest.json           # Manifest V3: permisos, content scripts, side panel
├── config.js               # Constantes compartidas, configuración por defecto
├── service-worker.js       # Background: ruteo de mensajes, publicación a ntfy.sh, ciclo de vida de tabs
├── content-script.js       # Inyectado en Meet: scraping DOM, MutationObserver, heartbeat
├── sidepanel/
│   ├── sidepanel.html      # Estructura del panel lateral
│   ├── sidepanel.js        # Lógica: WebSocket, gestión de estado, renderizado
│   └── sidepanel.css       # Estilos del panel
├── options/
│   ├── options.html        # Página de configuración
│   ├── options.js          # Lógica: carga/guardado en chrome.storage.local, validación
│   └── options.css         # Estilos de opciones
└── icons/
    ├── icon16.png
    ├── icon48.png
    └── icon128.png
```

---

## Limitaciones

- **Solo reporta salas que alguien del equipo tiene abiertas**: si nadie tiene la pestaña de una sala, su estado es "sin datos"
- **Depende de la estructura DOM de Google Meet**: si Google cambia los selectores, el scraping puede dejar de funcionar (los selectores están diseñados para ser resilientes, pero no es infalible)
- **ntfy.sh como único canal de sync**: si ntfy.sh tiene downtime, la sincronización entre usuarios se interrumpe (los datos locales siguen funcionando)
- **Sin autenticación fuerte**: el tópico de ntfy.sh funciona como contraseña ligera — cualquiera que lo conozca puede suscribirse
- **Sin historial**: solo muestra el estado actual, no guarda registro de ocupación pasada
- **Sin soporte mobile**: es una extensión de Chrome de escritorio únicamente
- **Aviso de modo desarrollador**: Chrome muestra un popup al iniciar cuando hay extensiones sideloaded

---

## Contribuir

1. Forkeá el repositorio
2. Creá una rama para tu feature: `git checkout -b feature/mi-mejora`
3. Hacé tus cambios y verificá que la extensión carga sin errores en `chrome://extensions`
4. Commiteá con un mensaje descriptivo
5. Abrí un Pull Request

Para probar cambios en el Content Script, recargá la extensión en `chrome://extensions` y refrescá la pestaña de Meet.

---

## Licencia

[MIT](LICENSE)
