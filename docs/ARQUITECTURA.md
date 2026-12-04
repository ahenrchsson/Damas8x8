# 🏗️ Arquitectura

```
┌────────────────┐  HTTP /api   ┌──────────────────────────┐  SQL  ┌──────────────┐
│   Navegador    │◄────────────►│  Node.js 22 · Express    │◄─────►│ PostgreSQL16 │
│ landing · /play│  WebSocket   │  Socket.io · salas · Elo │       │ users·ratings│
│ engine.js (IA) │◄────────────►│  game.js (motor + IA)    │       │ games·sesión │
└────────────────┘              └──────────────────────────┘       └──────────────┘
```

Un único proceso Node sirve la web estática, la API REST, los WebSockets y valida todas las jugadas. PostgreSQL guarda lo persistente; **las salas y chats viven en memoria** del proceso.

## Componentes

| Archivo | Responsabilidad |
|---|---|
| `app/game.js` | Motor puro: generación de movimientos, capturas, calidad/cantidad, coronación, IA. **Sin dependencias**; corre en Node y en navegador |
| `app/server.js` | Auth, sesiones, rate-limit, salas, turnos, soplado, tablas, Elo, reconexión, consola admin, rutas estáticas |
| `app/db.js` | Pool `pg` y migración idempotente (`CREATE TABLE IF NOT EXISTS`) |
| `app/authRules.js` | Regex de usuario/contraseña compartidas por servidor y UI |
| `app/public/landing.*` | Presentación, tutorial y demo vs IA (usa `/engine.js`) |
| `app/public/app.js` | Cliente del juego: lobby, tablero, previsualización de rutas, chats |
| `app/public/admin.*` | Consola de administración |

## Flujo de una jugada

1. El cliente calcula rutas con las jugadas que le envía el servidor (`state.moveMap`) y emite `move { code, move }`.
2. El servidor **no confía en el cliente**: recalcula `computeMoves(board, turn)` y busca la jugada por `moveSignature`. Si no existe → `illegal_move`.
3. Aplica `applyMove`, registra historial y detecta si se **omitió una captura** → crea `pendingBlow` para el rival.
4. `recompute` evalúa fin de partida (sin fichas, sin movimientos, 40 jugadas, triple repetición).
5. Emite `state` a la sala; si es partida vs IA, `pickLegalAIMove` responde.
6. Al terminar, se calcula Elo (K=32) y se guarda en `games` y `ratings`.

## Modelo de datos

| Tabla | Campos clave |
|---|---|
| `app_users` | `username` único, `password_hash`, `recovery_hash`, `last_login`, `disabled` |
| `ratings` | `rating` (1200), `wins`, `losses`, `draws`, `games` |
| `active_rooms` | sala activa por usuario (reconexión) |
| `user_prefs` | último color elegido en IA / PvP |
| `games` | jugadores, ganador, resultado, `moves` JSONB |
| `user_sessions` | sesiones (`connect-pg-simple`) |

## IA (`game.js`)

- **Búsqueda**: negamax + poda alfa-beta; profundización iterativa con límite de tiempo en Difícil/Extremo.
- **Transposición**: hash Zobrist, tabla por búsqueda.
- **Quietud**: extiende capturas pendientes hasta profundidad 6.
- **Orden de jugadas**: killer moves, history heuristic, mejor jugada de la tabla.
- **Evaluación**: material, avance, centro, tablas de posición (PST) para peones y damas.
- **Dificultad**: profundidad, tiempo, azar y probabilidad de error por nivel (`AI_DIFFICULTY_CONFIG`).

## Seguridad

- Contraseñas con **bcrypt**; códigos de recuperación hasheados.
- Validación de entrada con **Zod**; reglas compartidas en `authRules.js`.
- **Rate-limit** global de API, de recuperación, de login admin y de registros por IP.
- **Helmet** y cookies de sesión `httpOnly`/`sameSite=lax`.
- El servidor es la autoridad de reglas; el cliente solo propone.

## Decisiones de diseño

| Decisión | Motivo |
|---|---|
| Motor único compartido cliente/servidor | Demo y tutorial sin duplicar reglas |
| Vanilla JS sin build | Despliegue trivial, cero tooling |
| Salas en memoria | Latencia mínima; reconexión vía `active_rooms` |
| Capturas no obligatorias + soplar | Regla de la variante; el servidor ofrece el soplido al rival |

## Limitaciones conocidas

- Al reiniciar el proceso se pierden salas y chats en curso.
- Un único proceso: escalar horizontalmente requeriría adaptador Socket.io (Redis) y estado de salas compartido.
- `damas-rs/` es una reescritura experimental en Rust, no usada por el despliegue Docker.
