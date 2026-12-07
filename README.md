<div align="center">

# ♟️ Damas 8×8

**Damas multijugador en tiempo real, con IA de 4 niveles, ranking Elo y tutorial interactivo.**
Un servicio Node.js + PostgreSQL que se despliega con un solo comando.

[![Node](https://img.shields.io/badge/Node.js-22-5fa04e?logo=node.js&logoColor=white)](https://nodejs.org)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16-336791?logo=postgresql&logoColor=white)](https://www.postgresql.org)
[![Socket.io](https://img.shields.io/badge/Socket.io-4-010101?logo=socket.io)](https://socket.io)
[![Docker](https://img.shields.io/badge/Docker-Compose-2496ed?logo=docker&logoColor=white)](docker-compose.yml)
[![Licencia](https://img.shields.io/badge/licencia-GPL-blue)](LICENSE)

![Presentación](docs/img/landing.png)

</div>

---

## ✨ Qué incluye

| | Capacidad | Detalle |
|---|---|---|
| 🌐 | **Lobby en tiempo real** | Salas con estado, usuarios conectados y observadores (Socket.io) |
| ⚔️ | **PvP y observación** | Crea una sala, comparte el código; otros pueden mirar en vivo |
| 🧠 | **IA de 4 niveles** | Negamax + poda α-β, transposición Zobrist, quietud, profundización iterativa (hasta profundidad 11) |
| 📜 | **Reglas completas** | Dama voladora, capturas encadenadas, ley de cantidad/calidad, coronación, **soplar ficha**, tablas |
| 🏆 | **Ranking Elo** | Victorias, derrotas, tablas y clasificación global |
| 💬 | **Chats** | Global (lobby) y privado de partida |
| 🔁 | **Reconexión** | Reanuda tu partida activa tras recargar |
| 🛡️ | **Seguridad y admin** | bcrypt, recuperación por código, rate-limit, Helmet, consola `/admin` |
| 🎓 | **Tutorial interactivo** | 6 lecciones y partida libre vs IA, sin registrarse (en la landing) |
| 🎨 | **Pulido** | 3 temas, animaciones, sonidos, pista, historial, rutas de captura previsualizadas, diseño móvil |

## 🚀 Puesta en marcha (4 pasos)

```bash
git clone https://github.com/ahenrchsson/Damas8x8.git && cd Damas8x8
cp .env.example .env            # edita las claves
docker compose up --build -d    # crea BD y tablas automáticamente
```

| URL | Qué es |
|---|---|
| `http://localhost:3000/` | Landing: presentación, **demo y tutorial interactivos** |
| `http://localhost:3000/play` | Lobby multijugador y partidas |
| `http://localhost:3000/admin` | Consola de administración |

¿Prefieres desarrollo local sin Docker? → [docs/INSTALACION.md](docs/INSTALACION.md)

## 📚 Documentación

| Guía | Contenido |
|---|---|
| [📦 Instalación y despliegue](docs/INSTALACION.md) | Docker, desarrollo local, proxy inverso HTTPS, variables, solución de problemas |
| [🎮 Guía de juego](docs/GUIA_DE_JUEGO.md) | Reglas, soplar ficha, controles, niveles de IA, consejos |
| [🏗️ Arquitectura](docs/ARQUITECTURA.md) | Componentes, flujo de una jugada, modelo de datos, decisiones de diseño |
| [🛠️ Implementación paso a paso](docs/IMPLEMENTACION.md) | Cómo está construido y cómo extenderlo (nueva regla, nuevo tema, nueva IA…) |
| [🔌 API y eventos](docs/API.md) | Endpoints REST y eventos Socket.io |

## 🖼️ Recorrido visual

Todas las capturas se generan desde la propia aplicación (v1.7.0).

**1 · Presentación y demo interactiva** — `/`

![Demo interactiva](docs/img/demo.png)

**2 · Acceso** — `/play`

![Acceso](docs/img/play-login.png)

**3 · Lobby**: tu perfil y Elo, Top 5, creación de sala PvP / partida vs IA / unirse por código, salas abiertas, usuarios conectados y chat global.

![Lobby](docs/img/play-lobby.png)

**4 · Partida**: controles, tablero con coordenadas, panel de rutas de captura, historial y chats.

![Partida](docs/img/play-partida.png)

**5 · Ranking global**

![Ranking](docs/img/play-ranking.png)

## 🗂️ Estructura del proyecto

```
Damas8x8/
├── docker-compose.yml        # app + PostgreSQL
├── .env.example              # plantilla de configuración
├── docs/                     # guías y capturas
├── app/
│   ├── server.js             # Express, sesiones, Socket.io, salas, Elo, admin
│   ├── game.js               # motor de reglas + IA (puro, sin dependencias)
│   ├── db.js                 # pool y migraciones de PostgreSQL
│   ├── authRules.js          # reglas de usuario/contraseña compartidas
│   ├── public/
│   │   ├── landing.html|css|js   # presentación + tutorial + demo vs IA
│   │   ├── index.html · app.js   # lobby y tablero multijugador (/play)
│   │   ├── style.css             # temas y estilos del juego
│   │   ├── admin.html|js         # consola de administración
│   │   └── audioManager.js · tips.js
│   ├── assets/sounds/        # efectos de sonido
│   └── test/                 # pruebas del motor, IA y contraseñas
└── damas-rs/                 # reescritura experimental en Rust (ver su Makefile)
```

> 💡 El servidor publica `game.js` en `/engine.js`, así la demo del navegador usa **el mismo motor** que valida las partidas reales.

## 🧪 Pruebas

```bash
cd app && npm install && npm test
```

Cubren obligatoriedad de captura, ley de calidad, dama voladora, rutas alternativas, coronación, legalidad de la IA y reglas de contraseña.

## ⚙️ Variables de entorno

| Variable | Obligatoria | Descripción |
|---|:---:|---|
| `POSTGRES_PASSWORD` | ✅ | Contraseña de la base de datos |
| `SESSION_SECRET` | ✅ | Secreto para firmar sesiones (`openssl rand -hex 32`) |
| `ADMIN_PASSWORD` | — | Habilita `/admin`; vacío = deshabilitada |
| `APP_PORT` | — | Puerto expuesto (3000 por defecto) |
| `PUBLIC_BASE_URL` | — | URL pública de la app |
| `TRUST_PROXY` | — | `true` si hay proxy inverso delante |
| `ALLOW_REGISTRATION` | — | `false` para cerrar registros |
| `REGISTRATION_LIMIT_PER_IP` | — | Registros por IP cada 24 h (3) |

## 📄 Licencia

Distribuido bajo la licencia incluida en [LICENSE](LICENSE).
