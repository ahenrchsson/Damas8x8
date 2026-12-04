# 🛠️ Implementación paso a paso

Esta guía explica cómo está construido el proyecto, en el orden en que conviene reconstruirlo o extenderlo.

## Paso 1 · El motor de reglas (`app/game.js`)

El tablero es una matriz 8×8: `0` vacío, `1/-1` peón rojo/negro, `2/-2` dama.

1. `initialBoard()` coloca 12 fichas por bando en casillas oscuras `(r+c)%2===1`.
2. `generateManCaptureSequences` / `generateKingCaptureSequences` hacen búsqueda en profundidad de **rutas completas** de captura.
3. `filterByQuantityAndQuality` deja las capturas recomendadas (máx. piezas, luego máx. damas).
4. `computeMoves(board, color)` devuelve `{ moves, captures, piecesWithCapture, forced }`: incluye jugadas simples aunque haya captura, porque omitir es legal (y soplable).
5. `applyMove` retira capturadas, mueve y corona.

✅ Valida con `npm test` antes de continuar.

## Paso 2 · Base de datos (`app/db.js`)

`migrate(pool)` crea tablas con `IF NOT EXISTS` y `ALTER … ADD COLUMN IF NOT EXISTS`, así actualizar no requiere herramientas de migración.

## Paso 3 · Autenticación (`server.js`)

1. Esquemas Zod con las regex de `authRules.js`.
2. Registro: bcrypt + código de recuperación (se muestra una sola vez).
3. Sesión con `express-session` + `connect-pg-simple`.
4. `requireAuth` protege rutas; Socket.io reutiliza la sesión.

## Paso 4 · Salas y tiempo real

- `rooms: Map<code, room>` con `board`, `turn`, `players`, `observers`, `moveHistory`, `pendingBlow`, `pendingDraw`.
- Eventos: crear/unirse/observar, `move`, `blowPiece`, `requestDraw`, `resign`, chats (ver [API](API.md)).
- Cada `move` se **revalida** en servidor (`moveSignature`).

## Paso 5 · IA

`pickLegalAIMove(board, color, { difficulty })` elige con `selectAIMove` y garantiza que el resultado es una jugada legal (con respaldo). El servidor lo invoca tras cada jugada humana en salas vs IA.

## Paso 6 · Elo y ranking

`eloUpdate(rA, rB, scoreA, k=32)` al finalizar partidas puntuadas; `GET /api/leaderboard` devuelve el top 50.

## Paso 7 · Interfaz

- **/play** (`index.html` + `app.js` + `style.css`): tablero con celdas, rutas de captura numeradas, panel de movimientos, historial, chats, drawer de ranking, modales de reanudación y fin de partida, modal **Guía**.
- **Temas**: clases `theme-*` que redefinen variables CSS (`--board-light`, `--piece-light`, …).
- **/** (`landing.*`): presentación + demo. El servidor expone `game.js` como `/engine.js` (`window.DamasEngine`).

## Paso 8 · Empaquetado

`app/Dockerfile` + `docker-compose.yml` (app + `postgres:16-alpine` con healthcheck). Variables en `.env`.

---

## Recetas para extender

### Añadir un tema visual

1. En `app/public/style.css`, copia un bloque `body.theme-wooden { … }` como `body.theme-miTema` y cambia colores.
2. Añade `<option value="miTema">` en `#themeSelect` (`index.html`).
3. En la landing, añade `[data-theme="miTema"]` en `landing.css` y un botón en `#themeSeg`.

### Cambiar la dificultad de la IA

Edita `AI_DIFFICULTY_CONFIG` en `app/game.js` (`maxDepth`, `timeLimitMs`, `randomness`, `blunderChance`). Reinicia el servidor: la demo web lo recibe automáticamente.

### Añadir una lección al tutorial

En `app/public/landing.js`, añade un objeto al arreglo `lessons`:

```js
{
  title: "Mi lección",
  body: "Explicación…",
  goal: "Qué debe lograr",
  board: parse([ /* 8 filas, '.' vacío, r/R rojo, b/B negro (mayúscula = dama) */ ]),
  check: (move, ctx) => move.isCapture
    ? { ok: true,  msg: "¡Bien!" }
    : { ok: false, msg: "Inténtalo de nuevo" }   // ctx: { skipped, wasKing }
}
```

Las casillas válidas cumplen `(fila + columna) % 2 === 1`. El contador «de N» se actualiza solo.

### Cambiar una regla

1. Modifica `game.js` (p. ej. `filterByQuantityAndQuality`).
2. Añade un caso en `app/test/game.test.js` con `emptyBoard()` y la posición mínima.
3. `npm test`. El servidor, la IA, la demo y el tutorial heredan el cambio.

### Añadir un endpoint

Registra la ruta en `server.js` **antes** de `express.static`, valida con Zod y protege con `requireAuth` si procede. Documenta en [API](API.md).

## Lista de comprobación antes de publicar

- [ ] `npm test` en verde
- [ ] `.env` con claves propias (`SESSION_SECRET`, `POSTGRES_PASSWORD`, `ADMIN_PASSWORD`)
- [ ] Proxy HTTPS + `TRUST_PROXY=true`
- [ ] Respaldo programado de `pg_dump`
- [ ] Probar `/`, `/play` y `/admin`
