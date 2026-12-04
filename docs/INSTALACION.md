# 📦 Instalación y despliegue

Dos caminos: **Docker** (recomendado, 3 comandos) o **desarrollo local**.

## Requisitos

| Camino | Necesitas |
|---|---|
| Docker | Docker 24+ con Compose v2 |
| Local | Node.js 22+, npm y un PostgreSQL 14+ accesible |

---

## Opción A · Docker Compose

**Paso 1 — Clonar**

```bash
git clone https://github.com/ahenrchsson/Damas8x8.git
cd Damas8x8
```

**Paso 2 — Configurar**

```bash
cp .env.example .env
openssl rand -hex 32     # úsalo como SESSION_SECRET
```

Edita `.env`: como mínimo `POSTGRES_PASSWORD` y `SESSION_SECRET`. Pon `ADMIN_PASSWORD` si quieres la consola `/admin`.

**Paso 3 — Levantar**

```bash
docker compose up --build -d
docker compose logs -f app      # espera "Damas web vX.Y.Z listo en :3000"
```

La base de datos y las tablas se crean solas (migración al arrancar).

**Paso 4 — Jugar**

- `http://localhost:3000/` → presentación, demo y tutorial
- `http://localhost:3000/play` → lobby multijugador
- `http://localhost:3000/admin` → administración

**Actualizar**

```bash
git pull && docker compose up --build -d
```

Los datos viven en el volumen `damas_pg` y se conservan.

**Respaldo y restauración**

```bash
docker compose exec db pg_dump -U damas damas > respaldo.sql
docker compose exec -T db psql -U damas damas < respaldo.sql
```

---

## Opción B · Desarrollo local

```bash
# 1. PostgreSQL
docker run -d --name damas-pg -p 5432:5432 \
  -e POSTGRES_DB=damas -e POSTGRES_USER=damas -e POSTGRES_PASSWORD=damas postgres:16-alpine

# 2. Dependencias
cd app && npm install

# 3. Arranque
DATABASE_URL=postgres://damas:damas@localhost:5432/damas \
SESSION_SECRET=dev ADMIN_PASSWORD=admin npm start

# 4. Pruebas
npm test
```

También puedes guardar esas variables en `app/.env` (se carga con `dotenv`).

---

## HTTPS con proxy inverso

La app habla HTTP en el puerto 3000. Para producción ponla detrás de Nginx/Traefik/Caddy, activa `TRUST_PROXY=true` y reenvía WebSockets. Ejemplo Nginx:

```nginx
location / {
  proxy_pass http://127.0.0.1:3000;
  proxy_http_version 1.1;
  proxy_set_header Upgrade $http_upgrade;
  proxy_set_header Connection "upgrade";
  proxy_set_header Host $host;
  proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
  proxy_set_header X-Forwarded-Proto $scheme;
}
```

## Solución de problemas

| Síntoma | Causa probable | Solución |
|---|---|---|
| `Define POSTGRES_PASSWORD en .env` | Falta `.env` | `cp .env.example .env` y edítalo |
| `DATABASE_URL faltante` | Arranque local sin variable | Exporta `DATABASE_URL` |
| El lobby no actualiza detrás de proxy | WebSocket bloqueado | Reenvía `Upgrade`/`Connection` |
| IP incorrecta / rate-limit raro | Falta `TRUST_PROXY=true` | Actívalo si hay proxy |
| `/admin` no acepta la clave | `ADMIN_PASSWORD` vacío | Defínela y reinicia |
| Puerto ocupado | Otro servicio en 3000 | Cambia `APP_PORT` |
