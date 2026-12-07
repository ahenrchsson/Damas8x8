require("dotenv").config();

const express = require("express");
const http = require("http");
const path = require("path");
const fs = require("fs");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const session = require("express-session");
const PgSession = require("connect-pg-simple")(session);
const bcrypt = require("bcryptjs");
const { z } = require("zod");
const { nanoid } = require("nanoid");
const { Server } = require("socket.io");
const {
  PASSWORD_REGEX_SOURCE,
  PASSWORD_RULE_MESSAGE,
  USERNAME_REGEX_SOURCE
} = require("./authRules");

const {
  makePool,
  migrate,
  ensureUserRating,
  getRating,
  upsertRating,
  setActiveRoom,
  clearActiveRoom,
  getActiveRoom,
  getUserPrefs,
  setUserPrefs
} = require("./db");
const {
  initialBoard,
  computeMoves,
  applyMove,
  serializeMoveMap,
  hasAnyPieces,
  colorOf,
  moveSignature,
  coordKey,
  boardToKey,
  pickLegalAIMove
} = require("./game");

let VERSION = "v1.5.0";
try {
  const raw = fs.readFileSync(path.join(__dirname, "VERSION"), "utf8");
  if (raw) VERSION = raw.trim();
} catch (_) {
  VERSION = "v1.5.0";
}
const DATABASE_URL = process.env.DATABASE_URL;
const SESSION_SECRET = process.env.SESSION_SECRET || "dev";
const TRUST_PROXY = (process.env.TRUST_PROXY || "false").toLowerCase() === "true";
const ALLOW_REGISTRATION = (process.env.ALLOW_REGISTRATION || "true").toLowerCase() === "true";
const REGISTRATION_LIMIT_PER_IP = Number.parseInt(process.env.REGISTRATION_LIMIT_PER_IP || "3", 10);
const RECOVERY_RATE_LIMIT = Number.parseInt(process.env.RECOVERY_RATE_LIMIT || "5", 10);
const RECOVERY_CODE_LENGTH = Number.parseInt(process.env.RECOVERY_CODE_LENGTH || "14", 10);
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "";

console.log(`Starting Damas8x8 ${VERSION}`);

if (!DATABASE_URL) throw new Error("DATABASE_URL faltante");

const pool = makePool(DATABASE_URL);
const INACTIVITY_MS = 30_000;
const BUZZ_COOLDOWN_MS = 10_000;
const REGISTRATION_WINDOW_MS = 24 * 60 * 60 * 1000;
const registrationByIp = new Map();

function eloUpdate(rA, rB, scoreA, k = 32) {
  const expA = 1 / (1 + Math.pow(10, (rB - rA) / 400));
  const expB = 1 - expA;
  const scoreB = 1 - scoreA;
  return {
    newA: Math.round(rA + k * (scoreA - expA)),
    newB: Math.round(rB + k * (scoreB - expB))
  };
}

function normalizeClientIp(req) {
  return req.ip || req.connection?.remoteAddress || "unknown";
}

function getRegistrationEntry(ip) {
  const now = Date.now();
  const entry = registrationByIp.get(ip);
  if (!entry || entry.resetAt <= now) {
    return { count: 0, resetAt: now + REGISTRATION_WINDOW_MS };
  }
  return entry;
}

function isRegistrationLimited(ip) {
  if (!Number.isFinite(REGISTRATION_LIMIT_PER_IP) || REGISTRATION_LIMIT_PER_IP <= 0) {
    return { limited: false };
  }
  const entry = getRegistrationEntry(ip);
  if (entry.count >= REGISTRATION_LIMIT_PER_IP) {
    return { limited: true, retryAt: entry.resetAt };
  }
  return { limited: false, entry };
}

function recordRegistration(ip) {
  if (!Number.isFinite(REGISTRATION_LIMIT_PER_IP) || REGISTRATION_LIMIT_PER_IP <= 0) {
    return;
  }
  const entry = getRegistrationEntry(ip);
  registrationByIp.set(ip, { count: entry.count + 1, resetAt: entry.resetAt });
}

function flipColor(color) {
  return color === "red" ? "black" : "red";
}

async function nextColorPreference(userId, mode) {
  const prefs = await getUserPrefs(pool, userId);
  const field = mode === "ai" ? "last_color_ai" : "last_color_pvp";
  const last = prefs?.[field] || null;
  const next = last === "red" ? "black" : "red";
  return { field, last, next };
}

async function persistColorPreference(userId, mode, color) {
  const { field } = await nextColorPreference(userId, mode);
  await setUserPrefs(pool, userId, { [field]: color });
}

async function main() {
  await migrate(pool);

  const app = express();
  app.set("trust proxy", TRUST_PROXY);

  app.use(helmet({
    contentSecurityPolicy: false // simple para no pelear con inline scripts del demo
  }));
  app.use(express.json());

  app.use("/api", rateLimit({
    windowMs: 60_000,
    limit: 120
  }));

  const sessionMiddleware = session({
    store: new PgSession({
      pool,
      tableName: "user_sessions",
      createTableIfMissing: true
    }),
    secret: SESSION_SECRET,
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      sameSite: "lax",
      secure: false
    }
  });

  app.use(sessionMiddleware);

  // ---------- Auth ----------
  const USERNAME_MIN = 3;
  const USERNAME_MAX = 20;
  const PASSWORD_MIN = 8;
  const PASSWORD_REGEX = new RegExp(PASSWORD_REGEX_SOURCE);
  const USERNAME_REGEX = new RegExp(USERNAME_REGEX_SOURCE);
  const passwordSchema = z
    .string()
    .max(200)
    .regex(PASSWORD_REGEX, { message: PASSWORD_RULE_MESSAGE });
  const usernameSchema = z.string().min(USERNAME_MIN).max(USERNAME_MAX).regex(USERNAME_REGEX);
  const loginSchema = z.object({
    username: usernameSchema,
    password: z.string().min(1).max(200)
  });
  const registerSchema = z.object({
    username: usernameSchema,
    password: passwordSchema
  });
  const recoverSchema = z.object({
    username: usernameSchema,
    recoveryCode: z.string().min(6).max(64),
    newPassword: passwordSchema
  });

  function requireAuth(req, res, next) {
    if (!req.session.userId) return res.status(401).json({ error: "no_auth" });
    next();
  }

  function requireAdmin(req, res, next) {
    if (!req.session?.isAdmin) return res.status(401).json({ error: "admin_required" });
    next();
  }

  async function logAdminAction(req, action, targetUserId = null, meta = {}) {
    const adminSession = req.sessionID || null;
    const payload = {
      action,
      targetUserId,
      meta
    };
    console.log("[admin]", payload);
    try {
      await pool.query(
        `INSERT INTO admin_audit (admin_session, action, target_user_id, meta)
         VALUES ($1, $2, $3, $4)`,
        [adminSession, action, targetUserId, meta]
      );
    } catch (err) {
      console.error("admin_audit_failed", err);
    }
  }

  app.post("/api/auth/register", async (req, res) => {
    if (!ALLOW_REGISTRATION) {
      return res.status(403).json({ error: "registration_disabled" });
    }
    const ip = normalizeClientIp(req);
    const limitCheck = isRegistrationLimited(ip);
    if (limitCheck.limited) {
      return res.status(429).json({ error: "registration_limited", retryAt: limitCheck.retryAt });
    }
    const parsed = registerSchema.safeParse(req.body);
    if (!parsed.success) {
      const hasWeakPassword = parsed.error?.issues?.some(
        (issue) => issue.message === PASSWORD_RULE_MESSAGE
      );
      return res.status(400).json({ error: hasWeakPassword ? PASSWORD_RULE_MESSAGE : "bad_input" });
    }

    const { username, password } = parsed.data;
    const hash = await bcrypt.hash(password, 10);
    const recoveryCode = nanoid(RECOVERY_CODE_LENGTH);
    const recoveryHash = await bcrypt.hash(recoveryCode, 10);

    try {
    const { rows } = await pool.query(
      `INSERT INTO app_users (username, password_hash, recovery_hash, last_login)
         VALUES ($1,$2,$3, NOW())
         RETURNING id, username`,
      [username, hash, recoveryHash]
    );
      const user = rows[0];
      await ensureUserRating(pool, user.id);
      req.session.userId = user.id;
      req.session.username = user.username;
      recordRegistration(ip);
      return res.json({ ok: true, user: { id: user.id, username: user.username }, recoveryCode });
    } catch (e) {
      return res.status(409).json({ error: "username_taken" });
    }
  });

  app.post("/api/auth/login", async (req, res) => {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: "bad_input" });

    const { username, password } = parsed.data;
    const { rows } = await pool.query(
      `SELECT id, username, password_hash, disabled FROM app_users WHERE username=$1`,
      [username]
    );
    if (!rows[0]) return res.status(401).json({ error: "bad_credentials" });
    if (rows[0].disabled) return res.status(403).json({ error: "account_disabled" });
    const ok = await bcrypt.compare(password, rows[0].password_hash);
    if (!ok) return res.status(401).json({ error: "bad_credentials" });

    await ensureUserRating(pool, rows[0].id);
    await pool.query(`UPDATE app_users SET last_login=NOW() WHERE id=$1`, [rows[0].id]);
    req.session.userId = rows[0].id;
    req.session.username = rows[0].username;
    return res.json({ ok: true, user: { id: rows[0].id, username: rows[0].username } });
  });

  const recoveryLimiter = rateLimit({
    windowMs: 60_000,
    limit: RECOVERY_RATE_LIMIT
  });

  const adminLoginLimiter = rateLimit({
    windowMs: 60_000,
    limit: 8
  });

  app.post("/api/auth/recover", recoveryLimiter, async (req, res) => {
    const parsed = recoverSchema.safeParse(req.body);
    if (!parsed.success) {
      const hasWeakPassword = parsed.error?.issues?.some(
        (issue) => issue.message === PASSWORD_RULE_MESSAGE
      );
      return res.status(400).json({ error: hasWeakPassword ? PASSWORD_RULE_MESSAGE : "bad_input" });
    }

    const { username, recoveryCode, newPassword } = parsed.data;
    const { rows } = await pool.query(
      `SELECT id, recovery_hash, disabled FROM app_users WHERE username=$1`,
      [username]
    );
    if (!rows[0] || !rows[0].recovery_hash) {
      return res.status(400).json({ error: "recovery_failed" });
    }
    if (rows[0].disabled) {
      return res.status(403).json({ error: "account_disabled" });
    }
    const matches = await bcrypt.compare(recoveryCode, rows[0].recovery_hash);
    if (!matches) {
      return res.status(400).json({ error: "recovery_failed" });
    }
    const nextPasswordHash = await bcrypt.hash(newPassword, 10);
    const nextRecoveryCode = nanoid(RECOVERY_CODE_LENGTH);
    const nextRecoveryHash = await bcrypt.hash(nextRecoveryCode, 10);
    await pool.query(
      `UPDATE app_users SET password_hash=$1, recovery_hash=$2 WHERE id=$3`,
      [nextPasswordHash, nextRecoveryHash, rows[0].id]
    );
    return res.json({ ok: true, recoveryCode: nextRecoveryCode });
  });

  app.post("/api/auth/logout", (req, res) => {
    req.session.destroy(() => res.json({ ok: true }));
  });

  app.get("/api/auth/config", (_req, res) => {
    res.json({
      allowRegistration: ALLOW_REGISTRATION,
      username: { min: USERNAME_MIN, max: USERNAME_MAX, pattern: USERNAME_REGEX_SOURCE },
      password: { min: PASSWORD_MIN, regex: PASSWORD_REGEX_SOURCE, message: PASSWORD_RULE_MESSAGE }
    });
  });

  app.get("/api/me", async (req, res) => {
    if (!req.session.userId) return res.json({ user: null });
    const r = await getRating(pool, req.session.userId);
    return res.json({ user: {
      id: req.session.userId,
      username: req.session.username,
      rating: r?.rating ?? 1200,
      wins: r?.wins ?? 0,
      losses: r?.losses ?? 0,
      draws: r?.draws ?? 0,
      games: r?.games ?? 0
    } });
  });

  // ---------- Leaderboard ----------
  app.get("/api/leaderboard", async (_req, res) => {
    const { rows } = await pool.query(`
      SELECT u.username, r.rating, r.wins, r.losses, r.draws, r.games
      FROM ratings r
      JOIN app_users u ON u.id = r.user_id
      ORDER BY r.rating DESC, r.wins DESC
      LIMIT 50
    `);
    res.json({ leaderboard: rows });
  });

  app.get("/api/version", (_req, res) => {
    res.json({ version: VERSION });
  });

  async function cancelResume(userId, codeHint = null) {
    const ref = userRoomMap.get(userId);
    const active = await getActiveRoom(pool, userId);
    const code = (codeHint || ref?.code || active?.room_code || "").toUpperCase();

    if (ref) userRoomMap.delete(userId);
    if (active) await clearActiveRoom(pool, userId);

    const room = code ? rooms.get(code) : null;
    if (room) {
      const isPlayer = room.players.red?.id === userId || room.players.black?.id === userId;
      if (isPlayer && room.ai) {
        await cleanupRoom(room, "resume_cancelled", userId);
      }
    }
  }

  app.post("/api/resume/cancel", requireAuth, async (req, res) => {
    const code = (req.body?.code || "").toUpperCase();
    await cancelResume(req.session.userId, code);
    res.json({ ok: true });
  });

  const closeRoomSchema = z.object({
    reason: z.enum(["leave", "finished", "surrender", "ai_exit"]).optional(),
    requestedBy: z.number().optional()
  });

  async function handleCloseRequest(req, res) {
    if (!req.session.userId) return res.status(401).json({ error: "no_auth" });
    const parsed = closeRoomSchema.safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ error: "bad_input" });

    const code = (req.params.roomCode || req.params.code || "").toUpperCase();
    const room = rooms.get(code);
    if (!room) return res.status(404).json({ error: "room_not_found" });

    const uid = req.session.userId;
    const isPlayer = room.players.red?.id === uid || room.players.black?.id === uid;
    if (!isPlayer) return res.status(403).json({ error: "not_player" });

    const reason = parsed.data.reason || (room.ai ? "ai_exit" : "leave");
    await cleanupRoom(room, reason, uid);
    return res.json({ ok: true });
  }

  app.post("/rooms/:roomCode/close", requireAuth, handleCloseRequest);
  app.post("/api/rooms/:roomCode/close", requireAuth, handleCloseRequest);

  // ---------- Static ----------
  app.get("/admin", (_req, res) => {
    res.sendFile(path.join(__dirname, "public", "admin.html"));
  });
  // Landing / showcase en "/" y la aplicación (lobby + partidas) en "/play".
  app.get("/", (_req, res) => {
    res.sendFile(path.join(__dirname, "public", "landing.html"));
  });
  app.get("/play", (_req, res) => {
    res.sendFile(path.join(__dirname, "public", "index.html"));
  });
  // El mismo motor (game.js) que valida las partidas en el servidor se sirve al
  // navegador como `window.DamasEngine`, para la demo interactiva y el tutorial.
  const engineBundle =
    "(function (g) {\nvar module = { exports: {} }; var exports = module.exports;\n" +
    fs.readFileSync(path.join(__dirname, "game.js"), "utf8") +
    "\ng.DamasEngine = module.exports;\n})(window);\n";
  app.get("/engine.js", (_req, res) => {
    res.type("application/javascript").send(engineBundle);
  });
  app.use(express.static(path.join(__dirname, "public")));
  app.use("/assets", express.static(path.join(__dirname, "assets")));

  const server = http.createServer(app);
  const io = new Server(server, { cors: { origin: false } });

  io.use((socket, next) => {
    sessionMiddleware(socket.request, {}, (err) => {
      if (err) return next(err);
      const sess = socket.request.session;
      if (sess?.userId) {
        socket.data.userId = sess.userId;
        socket.data.username = sess.username;
      }
      next();
    });
  });

  // ---------- Game Rooms (in-memory state) ----------
  const rooms = new Map(); // roomCode -> roomState
  const userRoomMap = new Map(); // userId -> { code, color }
  const globalMessages = [];
  const lobbyRoomName = "lobby";
  const MAX_ROOM_MSGS = 100;
  const MAX_GLOBAL_MSGS = 200;
  const presenceByUser = new Map(); // userId -> { username, connectedAt, sockets: Set, statusBySocket: Map }
  const presenceBySocket = new Map(); // socketId -> { userId, status }
  const statusPriority = ["Jugando", "En sala", "Observando", "En lobby"];

  function aggregatePresenceStatus(entry) {
    const statuses = Array.from(entry.statusBySocket.values());
    if (statuses.length === 0) return "En lobby";
    statuses.sort((a, b) => statusPriority.indexOf(a) - statusPriority.indexOf(b));
    return statuses[0] || "En lobby";
  }

  function getPresenceList() {
    return Array.from(presenceByUser.entries())
      .map(([userId, entry]) => ({
        userId,
        username: entry.username,
        status: aggregatePresenceStatus(entry),
        connectedAt: entry.connectedAt,
        connections: entry.sockets.size
      }))
      .sort((a, b) => a.username.localeCompare(b.username));
  }

  function broadcastPresence() {
    io.emit("presence:update", { users: getPresenceList() });
  }

  function setPresenceStatus(userId, username, socketId, status) {
    if (!userId || !socketId) return;
    const entry = presenceByUser.get(userId) || {
      username,
      connectedAt: Date.now(),
      sockets: new Set(),
      statusBySocket: new Map()
    };
    entry.username = username || entry.username;
    entry.sockets.add(socketId);
    entry.statusBySocket.set(socketId, status);
    presenceByUser.set(userId, entry);
    presenceBySocket.set(socketId, { userId, status });
    broadcastPresence();
  }

  function removePresenceSocket(socketId) {
    const data = presenceBySocket.get(socketId);
    if (!data) return;
    const entry = presenceByUser.get(data.userId);
    if (entry) {
      entry.sockets.delete(socketId);
      entry.statusBySocket.delete(socketId);
      if (entry.sockets.size === 0) {
        presenceByUser.delete(data.userId);
      }
    }
    presenceBySocket.delete(socketId);
    broadcastPresence();
  }

  function setUserPresence(userId, status) {
    const entry = presenceByUser.get(userId);
    if (!entry) return;
    entry.statusBySocket.forEach((_val, socketId) => {
      entry.statusBySocket.set(socketId, status);
      const socketData = presenceBySocket.get(socketId);
      if (socketData) socketData.status = status;
    });
    broadcastPresence();
  }

  // ---------- Admin ----------
  app.post("/api/admin/login", adminLoginLimiter, async (req, res) => {
    if (!ADMIN_PASSWORD) {
      return res.status(503).json({ error: "admin_not_configured" });
    }
    const password = req.body?.password || "";
    if (!password) return res.status(400).json({ error: "bad_input" });
    if (password !== ADMIN_PASSWORD) {
      return res.status(401).json({ error: "bad_credentials" });
    }
    req.session.isAdmin = true;
    req.session.adminLoggedAt = Date.now();
    await logAdminAction(req, "login", null, { ip: normalizeClientIp(req) });
    return res.json({ ok: true });
  });

  app.post("/api/admin/logout", requireAdmin, async (req, res) => {
    req.session.isAdmin = false;
    delete req.session.adminLoggedAt;
    await logAdminAction(req, "logout");
    return res.json({ ok: true });
  });

  app.get("/api/admin/me", (req, res) => {
    res.json({ isAdmin: !!req.session?.isAdmin });
  });

  app.get("/api/admin/users", requireAdmin, async (_req, res) => {
    const { rows } = await pool.query(`
      SELECT id, username, created_at, last_login, disabled, recovery_hash
      FROM app_users
      ORDER BY username ASC
    `);
    const presenceList = getPresenceList();
    const presenceById = new Map(presenceList.map((entry) => [String(entry.userId), entry]));
    const users = rows.map((row) => {
      const presence = presenceById.get(String(row.id));
      return {
        id: row.id,
        username: row.username,
        createdAt: row.created_at,
        lastLogin: row.last_login,
        disabled: row.disabled,
        hasRecovery: !!row.recovery_hash,
        presence: presence ? {
          status: presence.status,
          connectedAt: presence.connectedAt,
          connections: presence.connections
        } : null
      };
    });
    res.json({ users });
  });

  app.post("/api/admin/users/:id/reset-password", requireAdmin, async (req, res) => {
    const userId = Number.parseInt(req.params.id, 10);
    if (!Number.isFinite(userId)) return res.status(400).json({ error: "bad_input" });
    const parsed = z.object({ newPassword: passwordSchema }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: "bad_input" });
    const hash = await bcrypt.hash(parsed.data.newPassword, 10);
    const result = await pool.query(
      `UPDATE app_users SET password_hash=$1 WHERE id=$2`,
      [hash, userId]
    );
    if (!result.rowCount) return res.status(404).json({ error: "user_not_found" });
    await logAdminAction(req, "reset_password", userId);
    return res.json({ ok: true });
  });

  app.post("/api/admin/users/:id/regenerate-recovery", requireAdmin, async (req, res) => {
    const userId = Number.parseInt(req.params.id, 10);
    if (!Number.isFinite(userId)) return res.status(400).json({ error: "bad_input" });
    const nextRecoveryCode = nanoid(RECOVERY_CODE_LENGTH);
    const nextRecoveryHash = await bcrypt.hash(nextRecoveryCode, 10);
    const result = await pool.query(
      `UPDATE app_users SET recovery_hash=$1 WHERE id=$2`,
      [nextRecoveryHash, userId]
    );
    if (!result.rowCount) return res.status(404).json({ error: "user_not_found" });
    await logAdminAction(req, "regenerate_recovery", userId);
    return res.json({ ok: true, recoveryCode: nextRecoveryCode });
  });

  app.post("/api/admin/users/:id/disable", requireAdmin, async (req, res) => {
    const userId = Number.parseInt(req.params.id, 10);
    if (!Number.isFinite(userId)) return res.status(400).json({ error: "bad_input" });
    const parsed = z.object({ disabled: z.boolean() }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: "bad_input" });
    const result = await pool.query(
      `UPDATE app_users SET disabled=$1 WHERE id=$2`,
      [parsed.data.disabled, userId]
    );
    if (!result.rowCount) return res.status(404).json({ error: "user_not_found" });
    await logAdminAction(req, parsed.data.disabled ? "disable_user" : "enable_user", userId);
    return res.json({ ok: true });
  });

  function roomPresenceStatus(room, role) {
    if (role === "observer") return "Observando";
    return roomStatus(room) === "in_game" ? "Jugando" : "En sala";
  }

  function computeRoomState(room) {
    const generated = computeMoves(room.board, room.turn);
    room.forced = generated.forced;
    room.legalMoves = generated.moves;
    room.availableCaptures = generated.captures;
    room.allCaptures = generated.allCaptures;
    room.availableNormals = generated.normals;
    room.moveMap = serializeMoveMap(room.legalMoves);
    room.captureMap = serializeMoveMap(room.allCaptures);
    room.recommendedCaptureMap = serializeMoveMap(room.availableCaptures);
  }

  function recordLastMove(room, color, move) {
    room.lastMove = { color, move };
    const turnNumber = room.turnCount;
    room.lastMovedByColor[color] = {
      from: move.pieceFrom,
      to: move.pieceTo,
      turnNumber,
      color
    };
  }

  function makeRoomState({ code, name, mode, players, ai = false, aiColor = null, difficulty = null }) {
    const now = Date.now();
    const board = initialBoard();
    const turn = "red"; // rojo parte
    const room = {
      code,
      name: name || `Sala ${code}`,
      mode, // 'pvp' | 'ai'
      difficulty: ai ? (difficulty || "easy") : null,
      createdAt: Date.now(),
      board,
      turn,
      turnCount: 1,
      forced: false,
      moveMap: {},
      captureMap: {},
      recommendedCaptureMap: {},
      allCaptures: [],
      availableCaptures: [],
      availableNormals: [],
      players: players || { red: null, black: null },
      observers: new Map(), // socketId -> { username }
      ai,
      aiColor,
      lastMove: null,
      lastMovedByColor: { red: null, black: null },
      over: false,
      pendingDraw: null,
      pendingBlow: null,
      missedCapture: null,
      messages: [],
      lastActivityAt: {
        red: players?.red?.id ? now : null,
        black: players?.black?.id ? now : null
      },
      lastBuzzAt: { red: 0, black: 0 },
      // Draw detection
      boardHistory: new Map(),   // boardKey -> count (for threefold repetition)
      halfMoveClock: 0,          // moves without capture or promotion (40-move rule)
      moveHistory: []            // [{color, from, to, capture, promoted, turnCount}]
    };
    // Record initial position
    const initKey = boardToKey(board, turn);
    room.boardHistory.set(initKey, 1);
    computeRoomState(room);
    return room;
  }

  function roomStatus(room) {
    if (room.over) return "finished";
    if (room.players.red && room.players.black) return "in_game";
    return "waiting";
  }

  function updatePresenceForRoomPlayers(room) {
    ["red", "black"].forEach((color) => {
      const player = room.players[color];
      if (!player?.id) return;
      const status = roomPresenceStatus(room, "player");
      if (player.sid) {
        setPresenceStatus(player.id, player.username, player.sid, status);
      } else {
        setUserPresence(player.id, status);
      }
    });
  }

  function publicStateFor(room) {
    return {
      code: room.code,
      name: room.name,
      mode: room.mode,
      difficulty: room.difficulty || null,
      board: room.board,
      turn: room.turn,
      forced: room.forced,
      moveMap: room.moveMap,
      captureMap: room.captureMap,
      recommendedCaptureMap: room.recommendedCaptureMap,
      legalMoves: room.legalMoves || [],
      lastMovedByColor: {
        red: room.lastMovedByColor.red ? { ...room.lastMovedByColor.red } : null,
        black: room.lastMovedByColor.black ? { ...room.lastMovedByColor.black } : null
      },
      players: {
        red: room.players.red ? { id: room.players.red.id, username: room.players.red.username } : null,
        black: room.players.black ? { id: room.players.black.id, username: room.players.black.username } : (room.ai ? { username: "AI" } : null)
      },
      lastMove: room.lastMove,
      over: room.over,
      pendingDraw: room.pendingDraw,
      pendingBlow: room.pendingBlow,
      missedCapture: room.missedCapture,
      aiColor: room.aiColor,
      observers: room.observers.size,
      status: roomStatus(room),
      turnCount: room.turnCount,
      activity: {
        red: room.lastActivityAt?.red ?? null,
        black: room.lastActivityAt?.black ?? null
      },
      messages: room.messages.slice(-MAX_ROOM_MSGS).map(m => ({
        id: m.id,
        user: m.username,
        text: m.text,
        ts: m.ts
      })),
      halfMoveClock: room.halfMoveClock || 0,
      moveHistory: (room.moveHistory || []).slice(-200)
    };
  }

  const HALFMOVE_DRAW_LIMIT = 40;
  const REPETITION_DRAW_LIMIT = 3;

  function recordBoardHistory(room) {
    const key = boardToKey(room.board, room.turn);
    const count = (room.boardHistory.get(key) || 0) + 1;
    room.boardHistory.set(key, count);
    return count;
  }

  function recompute(room) {
    computeRoomState(room);
    // sin piezas
    if (!hasAnyPieces(room.board, "red")) {
      room.over = true;
      return { over: true, winner: "black", reason: "no_pieces" };
    }
    if (!hasAnyPieces(room.board, "black")) {
      room.over = true;
      return { over: true, winner: "red", reason: "no_pieces" };
    }
    // sin movimientos = pierde el jugador del turno
    if (Object.keys(room.moveMap).length === 0) {
      room.over = true;
      return { over: true, winner: room.turn === "red" ? "black" : "red", reason: "no_moves" };
    }
    // Las reglas de tablas solo se verifican en posiciones estables
    // (sin soplado pendiente). Si hay un pendingBlow, la posición cambiará
    // cuando el soplado se resuelva o se omita.
    if (!room.pendingBlow) {
      // Regla de 40 movimientos sin captura ni promoción
      if (room.halfMoveClock >= HALFMOVE_DRAW_LIMIT) {
        room.over = true;
        return { over: true, winner: null, reason: "draw_40_moves" };
      }
      // Triple repetición
      const repCount = recordBoardHistory(room);
      if (repCount >= REPETITION_DRAW_LIMIT) {
        room.over = true;
        return { over: true, winner: null, reason: "draw_repetition" };
      }
    }
    return { over: false };
  }

  function isUsersTurn(room, userId) {
    const p = room.players[room.turn];
    return p && p.id === userId;
  }

  function setPlayerActivity(room, color, userId) {
    if (!room || !color) return;
    const now = Date.now();
    if (!room.lastActivityAt) {
      room.lastActivityAt = { red: null, black: null };
    }
    room.lastActivityAt[color] = now;
    io.to(room.code).emit("activity:update", { color, userId, lastActivityAt: now });
  }

  function markActivity(room, userId) {
    if (!room || !userId) return null;
    const color = room.players.red?.id === userId ? "red" : room.players.black?.id === userId ? "black" : null;
    if (!color) return null;
    setPlayerActivity(room, color, userId);
    return color;
  }

  function pushChatMessage(room, { userId, username, text }) {
    if (!text) return;
    const msg = {
      id: nanoid(8),
      userId,
      username,
      text,
      ts: Date.now()
    };
    room.messages.push(msg);
    if (room.messages.length > MAX_ROOM_MSGS) {
      room.messages = room.messages.slice(-MAX_ROOM_MSGS);
    }
    return msg;
  }

  async function finalizeRatedGame(room, winnerColor) {
    // Solo rankeamos pvp humano vs humano
    if (room.mode !== "pvp") return;

    const red = room.players.red;
    const black = room.players.black;
    if (!red || !black) return;

    await ensureUserRating(pool, red.id);
    await ensureUserRating(pool, black.id);

    const redR = await getRating(pool, red.id);
    const blackR = await getRating(pool, black.id);

    let scoreRed = 0.5;
    let result = "draw";
    let winnerId = null;

    if (winnerColor === "red") { scoreRed = 1; result = "red"; winnerId = red.id; }
    else if (winnerColor === "black") { scoreRed = 0; result = "black"; winnerId = black.id; }

    const { newA, newB } = eloUpdate(redR.rating, blackR.rating, scoreRed);

    const redWins = redR.wins + (result === "red" ? 1 : 0);
    const redLoss = redR.losses + (result === "black" ? 1 : 0);
    const redDraw = redR.draws + (result === "draw" ? 1 : 0);

    const blkWins = blackR.wins + (result === "black" ? 1 : 0);
    const blkLoss = blackR.losses + (result === "red" ? 1 : 0);
    const blkDraw = blackR.draws + (result === "draw" ? 1 : 0);

    await upsertRating(pool, red.id, {
      rating: newA,
      wins: redWins,
      losses: redLoss,
      draws: redDraw,
      games: redR.games + 1,
      last_played: new Date()
    });

    await upsertRating(pool, black.id, {
      rating: newB,
      wins: blkWins,
      losses: blkLoss,
      draws: blkDraw,
      games: blackR.games + 1,
      last_played: new Date()
    });

    await pool.query(
      `INSERT INTO games (rated, room_code, player_red, player_black, winner, result, moves)
       VALUES (true, $1, $2, $3, $4, $5, $6)`,
      [room.code, red.id, black.id, winnerId, result, JSON.stringify({ lastMove: room.lastMove })]
    );
  }

  async function cleanupRoom(room, reason = "manual", requestedBy = null) {
    if (!room) return;
    io.to(room.code).emit("roomClosed", {
      code: room.code,
      reason,
      requestedBy,
      message: "La sala ha sido cerrada."
    });

    const redId = room.players.red?.id;
    const blackId = room.players.black?.id;

    if (redId) {
      userRoomMap.delete(redId);
      await clearActiveRoom(pool, redId);
      setUserPresence(redId, "En lobby");
    }
    if (blackId && !room.ai) {
      userRoomMap.delete(blackId);
      await clearActiveRoom(pool, blackId);
      setUserPresence(blackId, "En lobby");
    }

    rooms.delete(room.code);
    io.in(room.code).socketsLeave(room.code);
    emitLobby();
  }

  function lobbyList() {
    return Array.from(rooms.values())
      .filter((room) => room.mode === "pvp" && !room.ai && roomStatus(room) !== "finished")
      .filter((room) => room.players.red || room.players.black)
      .map((room) => ({
        code: room.code,
        name: room.name,
        status: roomStatus(room),
        players: [
          room.players.red ? room.players.red.username : null,
          room.players.black ? room.players.black.username : null
        ],
        observers: room.observers.size,
        over: room.over
      }));
  }

  function emitLobby() {
    io.to(lobbyRoomName).emit("lobbyRooms", lobbyList());
  }

  async function maybePlayAI(room) {
    if (!room.ai || room.over) return;
    if (room.turn !== room.aiColor) return;

    if (room.pendingBlow && (!room.pendingBlow.offeredTo || room.pendingBlow.offeredTo === room.turn)) {
      const blowTarget = (room.pendingBlow.blowablePieces || [])[0];
      if (blowTarget) {
        const piece = room.board[blowTarget.r]?.[blowTarget.c];
        if (piece && colorOf(piece) === room.pendingBlow.pieceColor) {
          room.board[blowTarget.r][blowTarget.c] = 0;
        }
      }
      room.pendingBlow = null;
      room.missedCapture = null;
      const blowCheck = recompute(room);
      io.to(room.code).emit("state", publicStateFor(room));
      if (blowCheck.over) {
        io.to(room.code).emit("gameOver", { ...blowCheck, reason: blowCheck.reason || "blown" });
        await finalizeRatedGame(room, blowCheck.winner === "red" || blowCheck.winner === "black" ? blowCheck.winner : null);
        await cleanupRoom(room, "finished");
        return;
      }
    }

    room.pendingDraw = null;
    room.missedCapture = null;
    const { move, generated, legalMoves = [] } = pickLegalAIMove(room.board, room.turn, {
      difficulty: room.difficulty || "easy"
    });
    if (!move || legalMoves.length === 0) return;

    const match = legalMoves.find((m) => moveSignature(m) === moveSignature(move));
    const chosen = match || legalMoves[0];
    if (!match) {
      console.warn("AI generated illegal move, falling back to first legal move");
    }

    const aiPiecesWithCapture = legalMoves.filter((m) => m.isCapture).map((m) => m.pieceFrom);
    const aiSkippedCapture = aiPiecesWithCapture.length > 0 && !chosen.isCapture;
    const prevAiTurn = room.turn;

    room.board = applyMove(room.board, chosen);
    recordLastMove(room, room.aiColor, chosen);
    room.turn = flipColor(room.turn);
    room.turnCount += 1;

    // Update draw counters for AI move
    if (chosen.isCapture || chosen.promotes) {
      room.halfMoveClock = 0;
    } else {
      room.halfMoveClock += 1;
    }
    room.moveHistory.push({
      color: room.aiColor,
      from: chosen.pieceFrom,
      to: chosen.pieceTo,
      capture: chosen.isCapture,
      promoted: !!chosen.promotes,
      turnCount: room.turnCount - 1
    });

    const aiBlowablePieces = aiSkippedCapture ? aiPiecesWithCapture.map((p) => {
      const movedThisPiece = coordKey(p) === coordKey(chosen.pieceFrom);
      return movedThisPiece ? chosen.pieceTo : p;
    }).filter((pos) => {
      const piece = room.board[pos.r]?.[pos.c];
      return piece && colorOf(piece) === prevAiTurn;
    }) : [];

    room.pendingBlow = aiSkippedCapture && aiBlowablePieces.length > 0 ? {
      blowablePieces: aiBlowablePieces,
      pieceColor: prevAiTurn,
      offeredTo: room.turn,
      ts: Date.now(),
      turnNumber: room.turnCount - 1,
      missedCapture: chosen
    } : null;

    const chk = recompute(room);
    io.to(room.code).emit("state", publicStateFor(room));

    if (room.pendingBlow && room.players[room.turn]?.sid) {
      io.to(room.players[room.turn].sid).emit("blowOffered", { code: room.code, blowablePieces: room.pendingBlow.blowablePieces });
    }

    if (chk.over) {
      io.to(room.code).emit("gameOver", chk);
    }
  }

  io.on("connection", (socket) => {
    const sess = socket.request.session;
    if (sess?.userId) {
      socket.data.userId = sess.userId;
      socket.data.username = sess.username;
      setPresenceStatus(sess.userId, sess.username, socket.id, "En lobby");
    }

    const announceResume = () => {
      if (socket.data.userId && userRoomMap.has(socket.data.userId)) {
        const ref = userRoomMap.get(socket.data.userId);
        const room = rooms.get(ref.code);
        if (room && !room.over) {
          socket.emit("resumePrompt", { code: room.code, name: room.name });
        } else {
          userRoomMap.delete(socket.data.userId);
        }
      }
    };

    socket.join(lobbyRoomName);
    socket.emit("lobbyRooms", lobbyList());
    socket.emit("globalChatHistory", globalMessages);
    socket.emit("presence:update", { users: getPresenceList() });
    announceResume();

    function ensureAuth() {
      if (!socket.data.userId) {
        socket.emit("err", { error: "no_auth" });
        return false;
      }
      return true;
    }

    function ensurePlayer(room) {
      const uid = socket.data.userId;
      if (!uid) return null;
      if (room.players.red?.id === uid) return "red";
      if (room.players.black?.id === uid) return "black";
      return null;
    }

    function sendState(room) {
      io.to(room.code).emit("state", publicStateFor(room));
    }

    socket.on("setUser", async ({ userId, username }) => {
      socket.data.userId = userId;
      socket.data.username = username;
      setPresenceStatus(userId, username, socket.id, "En lobby");
      socket.emit("userOk");
      socket.join(lobbyRoomName);
      socket.emit("lobbyRooms", lobbyList());
      announceResume();
    });

    socket.on("listRooms", () => socket.emit("lobbyRooms", lobbyList()));

    socket.on("newRoom", async ({ mode, name, difficulty }) => {
      if (!ensureAuth()) return;
      const userId = socket.data.userId;

      const active = await getActiveRoom(pool, userId);
      if (active) {
        if (rooms.has(active.room_code)) {
          return socket.emit("err", { error: "active_room_exists", message: "Ya tienes una sala activa. Finaliza o abandona la partida antes de crear otra." });
        }
        await clearActiveRoom(pool, userId);
      }

      const code = nanoid(6).toUpperCase();
      const hostUser = { id: socket.data.userId, username: socket.data.username, sid: socket.id };
      const hostPref = await nextColorPreference(userId, mode === "ai" ? "ai" : "pvp");
      const hostColor = hostPref.next;
      const opponentColor = flipColor(hostColor);
      const players = { red: null, black: null };
      players[hostColor] = hostUser;
      if (mode === "ai") {
        players[opponentColor] = { username: "AI" };
      }

      const room = makeRoomState({
        code,
        name,
        mode: mode === "ai" ? "ai" : "pvp",
        players,
        ai: mode === "ai",
        aiColor: mode === "ai" ? opponentColor : null,
        difficulty: mode === "ai" ? difficulty : null
      });
      if (mode === "pvp") {
        room.colorPlan = { hostPreferred: hostColor, hostId: userId };
      }

      rooms.set(code, room);
      socket.join(code);
      userRoomMap.set(hostUser.id, { code, color: hostColor });
      await setActiveRoom(pool, hostUser.id, code, room.mode);
      await persistColorPreference(hostUser.id, room.mode, hostColor);
      setPlayerActivity(room, hostColor, hostUser.id);
      updatePresenceForRoomPlayers(room);
      emitLobby();
      socket.emit("roomCreated", { code });
      sendState(room);
      if (room.ai && room.turn === room.aiColor) maybePlayAI(room);
    });

    socket.on("joinRoom", async ({ code }) => {
      if (!ensureAuth()) return;
      const roomCode = (code || "").toUpperCase();
      const room = rooms.get(roomCode);
      if (!room) return socket.emit("err", { error: "room_not_found" });

      if (room.mode !== "pvp" || room.ai) return socket.emit("err", { error: "room_not_joinable" });
      if (room.players.red?.id === socket.data.userId || room.players.black?.id === socket.data.userId) return socket.emit("err", { error: "same_user" });
      if (room.players.red && room.players.black) return socket.emit("err", { error: "room_full" });
      const active = await getActiveRoom(pool, socket.data.userId);
      if (active) {
        if (rooms.has(active.room_code)) {
          return socket.emit("err", { error: "active_room_exists", message: "Ya tienes una sala activa. Finaliza o abandona la partida antes de crear otra." });
        }
        await clearActiveRoom(pool, socket.data.userId);
      }

      const guestPref = await nextColorPreference(socket.data.userId, "pvp");
      const desiredColor = guestPref.next;
      const hostPref = room.colorPlan?.hostPreferred || (room.players.red ? "red" : "black");
      let joinColor = desiredColor;
      if (room.players[joinColor]) {
        joinColor = flipColor(joinColor);
      }
      if (room.players[joinColor]) return socket.emit("err", { error: "room_full" });

      room.players[joinColor] = { id: socket.data.userId, username: socket.data.username, sid: socket.id };

      socket.join(roomCode);
      userRoomMap.set(socket.data.userId, { code: roomCode, color: joinColor });
      await setActiveRoom(pool, socket.data.userId, roomCode, room.mode);
      await persistColorPreference(socket.data.userId, "pvp", joinColor);
      setPlayerActivity(room, joinColor, socket.data.userId);
      updatePresenceForRoomPlayers(room);
      emitLobby();
      sendState(room);
    });

    socket.on("observeRoom", ({ code }) => {
      const roomCode = (code || "").toUpperCase();
      const room = rooms.get(roomCode);
      if (!room) return socket.emit("err", { error: "room_not_found" });
      if (room.ai) return socket.emit("err", { error: "room_not_observable", message: "Las salas contra IA no aceptan observadores." });
      room.observers.set(socket.id, { username: socket.data.username || "Observador" });
      socket.join(roomCode);
      if (socket.data.userId) {
        setPresenceStatus(socket.data.userId, socket.data.username, socket.id, roomPresenceStatus(room, "observer"));
      }
      emitLobby();
      sendState(room);
    });

    socket.on("leaveRoom", ({ code }) => {
      const roomCode = (code || "").toUpperCase();
      const room = rooms.get(roomCode);
      if (!room) return;
      socket.leave(roomCode);
      if (room.observers.has(socket.id)) {
        room.observers.delete(socket.id);
        emitLobby();
      }
      if (socket.data.userId) {
        setPresenceStatus(socket.data.userId, socket.data.username, socket.id, "En lobby");
      }
      sendState(room);
    });

    socket.on("rejoinRoom", ({ code }) => {
      if (!ensureAuth()) return;
      const ref = userRoomMap.get(socket.data.userId);
      if (!ref || ref.code !== code) return socket.emit("err", { error: "no_active_room" });
      const room = rooms.get(code);
      if (!room) {
        userRoomMap.delete(socket.data.userId);
        return socket.emit("err", { error: "room_not_found" });
      }
      const color = ref.color;
      if (room.players[color]) room.players[color].sid = socket.id;
      socket.join(code);
      setPlayerActivity(room, color, socket.data.userId);
      updatePresenceForRoomPlayers(room);
      sendState(room);
    });

    async function handleResumeCancel(code) {
      if (!ensureAuth()) return;
      await cancelResume(socket.data.userId, code);
      socket.emit("resumeCancelled", { ok: true });
    }

    socket.on("declineResume", async ({ code }) => {
      await handleResumeCancel(code);
    });

    socket.on("resume:cancel", async ({ code }) => {
      await handleResumeCancel(code);
    });

    socket.on("room:close", async ({ code, reason }) => {
      if (!ensureAuth()) return;
      const room = rooms.get((code || "").toUpperCase());
      if (!room) return socket.emit("err", { error: "room_not_found" });
      const uid = socket.data.userId;
      const isPlayer = room.players.red?.id === uid || room.players.black?.id === uid;
      if (!isPlayer) return socket.emit("err", { error: "not_player" });
      const closureReason = reason || (room.ai ? "ai_exit" : "leave");
      await cleanupRoom(room, closureReason, uid);
    });

    socket.on("activity", ({ code }) => {
      const room = rooms.get((code || "").toUpperCase());
      if (!room || room.over) return;
      const userId = socket.data.userId;
      if (!userId) return;
      markActivity(room, userId);
    });

    socket.on("buzz:request", ({ roomId, targetPlayerId }) => {
      if (!ensureAuth()) return;
      const room = rooms.get((roomId || "").toUpperCase());
      if (!room || room.mode !== "pvp" || room.ai) {
        socket.emit("buzz:denied", { reason: "not_in_room" });
        console.warn("buzz denied: room missing or invalid", { roomId, by: socket.data.userId });
        return;
      }
      const senderId = socket.data.userId;
      const senderColor = ensurePlayer(room);
      if (!senderColor) {
        socket.emit("buzz:denied", { reason: "not_in_room" });
        console.warn("buzz denied: sender not player", { roomId, by: senderId });
        return;
      }
      const targetColor = room.players.red?.id === targetPlayerId ? "red" : room.players.black?.id === targetPlayerId ? "black" : null;
      if (!targetColor || targetColor === senderColor) {
        socket.emit("buzz:denied", { reason: "not_in_room" });
        console.warn("buzz denied: invalid target", { roomId, by: senderId, targetPlayerId });
        return;
      }
      const now = Date.now();
      const lastActivity = room.lastActivityAt?.[targetColor] || 0;
      if (now - lastActivity < INACTIVITY_MS) {
        socket.emit("buzz:denied", { reason: "target_active" });
        console.warn("buzz denied: target active", { roomId, by: senderId, targetPlayerId });
        return;
      }
      const lastBuzzAt = room.lastBuzzAt?.[targetColor] || 0;
      if (now - lastBuzzAt < BUZZ_COOLDOWN_MS) {
        socket.emit("buzz:denied", { reason: "cooldown" });
        console.warn("buzz denied: cooldown", { roomId, by: senderId, targetPlayerId });
        return;
      }
      room.lastBuzzAt[targetColor] = now;
      const targetSid = room.players[targetColor]?.sid;
      if (targetSid) {
        io.to(targetSid).emit("buzz:received", { fromPlayerId: senderId, roomId: room.code });
      }
      socket.emit("buzz:sent", { targetPlayerId, roomId: room.code, ts: now });
    });

    function normalizeMovePayload(raw) {
      if (!raw || !Array.isArray(raw.path) || raw.path.length < 2) return null;
      const path = raw.path.map((p) => ({
        r: Number(p.r ?? p[0]),
        c: Number(p.c ?? p[1])
      }));
      if (path.some((p) => Number.isNaN(p.r) || Number.isNaN(p.c))) return null;
      const captures = Array.isArray(raw.captures) ? raw.captures.map((c) => {
        const cr = Number(c.coord?.r ?? c.r ?? c[0]);
        const cc = Number(c.coord?.c ?? c.c ?? c[1]);
        if (Number.isNaN(cr) || Number.isNaN(cc)) return null;
        return {
          coord: { r: cr, c: cc },
          pieceType: c.pieceType === "king" ? "king" : "man",
          color: c.color === "black" ? "black" : "red"
        };
      }).filter(Boolean) : [];
      return {
        pieceFrom: path[0],
        pieceTo: path[path.length - 1],
        path,
        captures,
        isCapture: captures.length > 0,
        promotes: !!raw.promotes
      };
    }

    function normalizeCoord(raw) {
      if (!raw) return null;
      const r = Number(raw.r ?? raw[0]);
      const c = Number(raw.c ?? raw[1]);
      if (Number.isNaN(r) || Number.isNaN(c)) return null;
      return { r, c };
    }

    socket.on("move", async ({ code, move }) => {
      const room = rooms.get(code);
      if (!room) return;
      if (room.over) return;

      const userId = socket.data.userId;
      if (!userId) return socket.emit("err", { error: "no_auth" });
      if (!isUsersTurn(room, userId)) return socket.emit("err", { error: "not_your_turn" });

      const parsedMove = normalizeMovePayload(move);
      if (!parsedMove) return socket.emit("err", { error: "bad_move" });

      if (room.pendingBlow && room.turn === ensurePlayer(room)) {
        room.pendingBlow = null;
        room.missedCapture = null;
      }

      const generated = computeMoves(room.board, room.turn);
      const legalMoves = generated.moves;
      const match = legalMoves.find((m) => moveSignature(m) === moveSignature(parsedMove));
      if (!match) return socket.emit("err", { error: "illegal_move" });

      markActivity(room, userId);

      const piecesWithCapture = generated.piecesWithCapture || [];
      const skippedCapture = piecesWithCapture.length > 0 && !match.isCapture;

      room.board = applyMove(room.board, match);
      recordLastMove(room, room.turn, match);
      if (skippedCapture) room.lastMove.missedCapture = true;
      const prevTurn = room.turn;

      // Update draw counters
      if (match.isCapture || match.promotes) {
        room.halfMoveClock = 0;
      } else {
        room.halfMoveClock += 1;
      }
      // Record move in history
      room.moveHistory.push({
        color: room.turn,
        from: match.pieceFrom,
        to: match.pieceTo,
        capture: match.isCapture,
        promoted: !!match.promotes,
        turnCount: room.turnCount
      });
      const blowablePieces = skippedCapture ? piecesWithCapture.map((p) => {
        const movedThisPiece = coordKey(p) === coordKey(match.pieceFrom);
        const currentPos = movedThisPiece ? match.pieceTo : p;
        return currentPos;
      }).filter((pos) => {
        const piece = room.board[pos.r]?.[pos.c];
        return piece && colorOf(piece) === prevTurn;
      }) : [];
      room.missedCapture = skippedCapture ? {
        byPlayer: room.players[prevTurn]?.id || null,
        byColor: prevTurn,
        blowablePieces,
        turnNumber: room.turnCount,
        ts: Date.now()
      } : null;

      room.turn = flipColor(room.turn);
      room.turnCount += 1;
      room.pendingBlow = skippedCapture && blowablePieces.length > 0 ? {
        blowablePieces,
        pieceColor: prevTurn,
        offeredTo: room.turn,
        ts: Date.now(),
        turnNumber: room.turnCount - 1,
        missedCapture: room.missedCapture
      } : null;
      room.pendingDraw = null; // limpiar solicitudes viejas al mover

      const chk = recompute(room);
      sendState(room);

      if (room.pendingBlow && room.players[room.turn]?.sid) {
        io.to(room.players[room.turn].sid).emit("blowOffered", { code: room.code, blowablePieces: room.pendingBlow.blowablePieces });
      }

      if (chk.over) {
        const winnerColor = chk.winner === "red" || chk.winner === "black" ? chk.winner : null;
        io.to(code).emit("gameOver", chk);
        await finalizeRatedGame(room, winnerColor);
        await cleanupRoom(room, "finished");
      } else {
        // si es IA, juega
        if (room.ai) {
          await maybePlayAI(room);
        }
      }
    });

    socket.on("blowPiece", async ({ code, target }) => {
      const room = rooms.get(code);
      if (!room || !room.pendingBlow) return;
      const color = ensurePlayer(room);
      if (!color) return socket.emit("err", { error: "not_player" });
      if (color !== room.turn) return socket.emit("err", { error: "not_your_turn" });
      if (room.pendingBlow.offeredTo && room.pendingBlow.offeredTo !== color) return socket.emit("err", { error: "not_allowed" });

      const blowable = room.pendingBlow.blowablePieces || [];
      const chosen = normalizeCoord(target) || (blowable.length === 1 ? blowable[0] : null);
      if (!chosen) return socket.emit("err", { error: "invalid_blow_target" });

      const isAllowed = blowable.some((p) => p.r === chosen.r && p.c === chosen.c);
      if (!isAllowed) return socket.emit("err", { error: "invalid_blow_target" });

      markActivity(room, socket.data.userId);

      const piece = room.board[chosen.r]?.[chosen.c];
      if (piece && colorOf(piece) === room.pendingBlow.pieceColor) {
        room.board[chosen.r][chosen.c] = 0;
      }
      room.pendingBlow = null;
      room.missedCapture = null;
      const chk = recompute(room);
      sendState(room);
      if (chk.over) {
        const winnerColor = chk.winner === "red" || chk.winner === "black" ? chk.winner : null;
        io.to(code).emit("gameOver", { ...chk, reason: chk.reason || "blown" });
        await finalizeRatedGame(room, winnerColor);
        await cleanupRoom(room, "finished");
      }
    });

    socket.on("chatMessage", ({ code, text }) => {
      const room = rooms.get(code);
      if (!room) return;

      const userId = socket.data.userId;
      const username = socket.data.username || "Jugador";
      if (!userId) return socket.emit("err", { error: "no_auth" });
      const color = ensurePlayer(room);
      if (!color || room.over) return socket.emit("err", { error: "not_allowed" });

      const msgText = (text || "").toString().trim().slice(0, 240);
      if (!msgText) return;

      markActivity(room, userId);

      const msg = pushChatMessage(room, { userId, username, text: msgText });
      if (msg) {
        io.to(code).emit("chatMessage", { id: msg.id, user: msg.username, text: msg.text, ts: msg.ts });
      }
    });

    socket.on("globalMessage", ({ text }) => {
      if (!ensureAuth()) return;
      const msgText = (text || "").toString().trim().slice(0, 240);
      if (!msgText) return;
      const msg = {
        id: nanoid(8),
        userId: socket.data.userId,
        username: socket.data.username || "Usuario",
        text: msgText,
        ts: Date.now()
      };
      globalMessages.push(msg);
      if (globalMessages.length > MAX_GLOBAL_MSGS) {
        globalMessages.splice(0, globalMessages.length - MAX_GLOBAL_MSGS);
      }
      io.to(lobbyRoomName).emit("globalChat", msg);
    });

    socket.on("requestDraw", ({ code }) => {
      const room = rooms.get(code);
      if (!room || room.over) return;
      const color = ensurePlayer(room);
      if (!color) return socket.emit("err", { error: "not_player" });
      if (room.pendingDraw) return socket.emit("err", { error: "draw_pending" });

      markActivity(room, socket.data.userId);

      room.pendingDraw = { by: color, ts: Date.now() };
      sendState(room);
      const opp = color === "red" ? room.players.black : room.players.red;
      if (opp?.sid) io.to(opp.sid).emit("drawOffer", { code });
    });

    socket.on("respondDraw", async ({ code, accept }) => {
      const room = rooms.get(code);
      if (!room || room.over) return;
      const color = ensurePlayer(room);
      if (!color) return socket.emit("err", { error: "not_player" });
      if (!room.pendingDraw) return;
      if (room.pendingDraw.by === color) return socket.emit("err", { error: "cannot_answer_own" });

      markActivity(room, socket.data.userId);

      if (accept) {
        room.over = true;
        sendState(room);
        const result = { over: true, winner: null, reason: "draw" };
        io.to(code).emit("gameOver", result);
        await finalizeRatedGame(room, null);
        await cleanupRoom(room, "finished");
      } else {
        room.pendingDraw = null;
        sendState(room);
      }
    });

    socket.on("resign", async ({ code }) => {
      const room = rooms.get(code);
      if (!room || room.over) return;
      const color = ensurePlayer(room);
      if (!color) return socket.emit("err", { error: "not_player" });
      markActivity(room, socket.data.userId);
      const winner = color === "red" ? "black" : "red";
      room.over = true;
      sendState(room);
      io.to(code).emit("gameOver", { over: true, winner, reason: "resign" });
      await finalizeRatedGame(room, winner);
      await cleanupRoom(room, "surrender");
    });

    socket.on("requestHint", ({ code }) => {
      if (!ensureAuth()) return;
      const room = rooms.get((code || "").toUpperCase());
      if (!room || room.over) return;
      const color = ensurePlayer(room);
      if (!color) return socket.emit("err", { error: "not_player" });

      // Compute best move at medium difficulty for hints
      const { move } = pickLegalAIMove(room.board, color, { difficulty: "medium" });
      if (!move) return;
      socket.emit("hint", { from: move.pieceFrom, to: move.pieceTo, path: move.path });
    });

    socket.on("disconnect", () => {
      // Quitar de observadores
      for (const room of rooms.values()) {
        if (room.observers.has(socket.id)) {
          room.observers.delete(socket.id);
        }
      }
      removePresenceSocket(socket.id);
      emitLobby();
    });
  });

  const port = process.env.PORT || 3000;
  console.log(`Starting Damas8x8 ${VERSION}`);
  server.listen(port, () => console.log(`Damas web ${VERSION} listo en :${port}`));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
