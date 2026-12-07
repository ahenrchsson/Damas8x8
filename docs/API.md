# 🔌 API y eventos

## Páginas y recursos

| Ruta | Descripción |
|---|---|
| `GET /` | Landing con demo y tutorial |
| `GET /play` | Aplicación del juego |
| `GET /admin` | Consola de administración |
| `GET /engine.js` | `game.js` empaquetado para navegador (`window.DamasEngine`) |

## REST

| Método y ruta | Auth | Descripción |
|---|:---:|---|
| `POST /api/auth/register` | — | Registro (`username`, `password`); devuelve código de recuperación |
| `POST /api/auth/login` | — | Inicio de sesión |
| `POST /api/auth/recover` | — | Nueva contraseña con código de recuperación |
| `POST /api/auth/logout` | ✅ | Cierra sesión |
| `GET /api/auth/config` | — | Estado del registro y reglas |
| `GET /api/me` | — | Sesión actual: `username`, `rating`, `wins`, `losses`, `draws`, `games` |
| `GET /api/leaderboard` | — | Top 50 por Elo |
| `GET /api/version` | — | `{ "version": "vX.Y.Z" }` |
| `POST /api/resume/cancel` | ✅ | Descarta la reanudación pendiente |
| `POST /api/rooms/:code/close` | ✅ | Cierra una sala |

### Administración (requiere login admin)

`POST /api/admin/login` · `POST /api/admin/logout` · `GET /api/admin/me` · `GET /api/admin/users` · `POST /api/admin/users/:id/reset-password` · `POST /api/admin/users/:id/regenerate-recovery` · `POST /api/admin/users/:id/disable`

## Socket.io

**Cliente → servidor**

| Evento | Payload | Efecto |
|---|---|---|
| `listRooms` / `observeRoom` | — / `code` | Listar o mirar salas |
| `newRoom` | `{ mode, name }` | Crear sala PvP o IA |
| `joinRoom` | `{ code }` | Unirse como jugador |
| `rejoinRoom` / `declineResume` | `{ code }` | Reanudar o rechazar |
| `move` | `{ code, move }` | Jugada con `path` y `captures`; revalidada en servidor |
| `blowPiece` | `{ code, target }` | Soplar ficha del rival |
| `requestDraw` / `respondDraw` | — / `{ accept }` | Tablas |
| `resign` | — | Rendirse |
| `globalMessage` | `{ text }` | Chat global |
| `chatMessage` | `{ code, text }` | Chat de sala (solo jugadores) |

**Servidor → cliente**

`lobbyRooms` · `state` · `gameOver` · `blowOffered` · `resumePrompt` · `globalChat` · `globalChatHistory` · `err { error }`

Errores frecuentes: `no_auth`, `not_your_turn`, `bad_move`, `illegal_move`, `invalid_blow_target`.
