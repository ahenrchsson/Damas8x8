/* Landing + demo interactiva + tutorial.
   Usa window.DamasEngine (el mismo game.js que valida las partidas en el servidor). */
(function () {
  "use strict";
  const E = window.DamasEngine;
  const $ = (s, root = document) => root.querySelector(s);
  const $$ = (s, root = document) => Array.from(root.querySelectorAll(s));
  const key = (r, c) => `${r},${c}`;
  const sqName = (p) => "abcdefgh"[p.c] + (8 - p.r);

  /* ───────── utilidades de tablero ───────── */
  function parse(rows) {
    const map = { ".": 0, r: 1, R: 2, b: -1, B: -2 };
    return rows.map((row) => row.replace(/\s/g, "").split("").map((ch) => map[ch]));
  }
  const clone = (b) => b.map((r) => r.slice());
  const countPieces = (b, color) => b.flat().filter((v) => v && E.colorOf(v) === color).length;

  function renderBoard(el, board, cls = {}, files = true) {
    let html = "";
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        const dark = (r + c) % 2 === 1;
        const v = board[r][c];
        const extra = cls[key(r, c)] || "";
        let inner = "";
        if (files && c === 0) inner += `<span class="co r">${8 - r}</span>`;
        if (files && r === 7) inner += `<span class="co f">${"abcdefgh"[c]}</span>`;
        if (v) {
          const pop = extra.includes("pop") ? " pop" : "";
          inner += `<i class="pc ${v > 0 ? "red" : "black"}${Math.abs(v) === 2 ? " king" : ""}${pop}"></i>`;
        }
        html += `<div class="sq ${dark ? "d" : ""} ${extra}" data-r="${r}" data-c="${c}">${inner}</div>`;
      }
    }
    el.innerHTML = html;
  }

  /* ───────── navegación / efectos ───────── */
  const nav = $("#nav");
  const onScroll = () => nav.classList.toggle("scrolled", window.scrollY > 8);
  window.addEventListener("scroll", onScroll, { passive: true });
  onScroll();

  const burger = $("#burger"), navLinks = $("#navLinks");
  burger.addEventListener("click", () => {
    const open = navLinks.classList.toggle("open");
    burger.setAttribute("aria-expanded", String(open));
  });
  navLinks.addEventListener("click", (e) => {
    if (e.target.tagName === "A") { navLinks.classList.remove("open"); burger.setAttribute("aria-expanded", "false"); }
  });

  // Revelado al hacer scroll + barras de IA
  $$(".section-head, .feature, .rule, .level, .arch, .install li, .cta-card, .split > div").forEach((el) => el.classList.add("reveal"));
  const io = new IntersectionObserver((entries) => {
    entries.forEach((en) => {
      if (!en.isIntersecting) return;
      en.target.classList.add("in");
      if (en.target.classList.contains("levels") || en.target.closest(".levels")) $(".levels").classList.add("in");
      io.unobserve(en.target);
    });
  }, { threshold: 0.12 });
  $$(".reveal").forEach((el, i) => { el.style.transitionDelay = `${(i % 3) * 70}ms`; io.observe(el); });
  io.observe($(".levels"));

  // Enlace activo según sección visible
  const links = $$(".nav-links a");
  const sections = links.map((a) => $(a.getAttribute("href"))).filter(Boolean);
  const so = new IntersectionObserver((entries) => {
    entries.forEach((en) => {
      if (en.isIntersecting) links.forEach((a) => a.classList.toggle("active", a.getAttribute("href") === `#${en.target.id}`));
    });
  }, { rootMargin: "-45% 0px -50% 0px" });
  sections.forEach((s) => so.observe(s));

  // Versión real desde la API
  fetch("/api/version").then((r) => r.json()).then((d) => {
    if (d && d.version) $("#appVersion").textContent = String(d.version).replace(/^v/, "");
  }).catch(() => {});

  // Copiar bloques de código
  $$(".copy").forEach((btn) => btn.addEventListener("click", async () => {
    const text = $("pre", btn.parentElement).textContent;
    try { await navigator.clipboard.writeText(text); btn.textContent = "¡Copiado!"; btn.classList.add("ok"); }
    catch (_) { btn.textContent = "Ctrl+C"; }
    setTimeout(() => { btn.textContent = "Copiar"; btn.classList.remove("ok"); }, 1600);
  }));

  // Pestañas de instalación
  $$("[data-install]").forEach((btn) => btn.addEventListener("click", () => {
    $$("[data-install]").forEach((b) => b.classList.toggle("active", b === btn));
    $("#installDocker").hidden = btn.dataset.install !== "docker";
    $("#installLocal").hidden = btn.dataset.install !== "local";
  }));

  /* ───────── tableros decorativos ───────── */
  const heroLayout = parse([
    ". b . b . . . b",
    "b . . . b . b .",
    ". . . b . b . B",
    ". . r . . . . .",
    ". . . b . R . .",
    "r . r . . . . .",
    ". r . r . r . r",
    "r . . . r . . ."
  ]);
  const heroEl = $("#heroBoard");
  renderBoard(heroEl, heroLayout, { "3,2": "last", "4,3": "" });
  setInterval(() => {
    const pcs = $$(".pc", heroEl);
    const p = pcs[Math.floor(Math.random() * pcs.length)];
    if (p) { p.classList.remove("pop"); void p.offsetWidth; p.classList.add("pop"); }
  }, 1800);

  const miniDefs = {
    move: { p: [[5, 2, 1], [5, 4, 1], [2, 3, -1], [2, 5, -1]], from: [[5, 2]], to: [[4, 3]] },
    capture: { p: [[5, 2, 1], [4, 3, -1], [1, 6, -1], [6, 5, 1]], from: [[5, 2]], to: [[3, 4]], x: [[4, 3]] },
    multi: { p: [[6, 1, 1], [5, 2, -1], [3, 4, -1], [7, 6, 1]], from: [[6, 1]], to: [[4, 3], [2, 5]], x: [[5, 2], [3, 4]] },
    king: { p: [[7, 0, 2], [4, 3, -1], [1, 6, -1], [6, 5, 1]], from: [[7, 0]], to: [[3, 4], [2, 5]], x: [[4, 3]] },
    blow: { p: [[5, 2, 1], [4, 3, -1], [6, 5, 1], [2, 1, -1]], from: [], to: [], x: [[5, 2]] }
  };
  $$(".mini-board").forEach((el) => {
    const d = miniDefs[el.dataset.mini];
    const b = Array.from({ length: 8 }, () => Array(8).fill(0));
    d.p.forEach(([r, c, v]) => (b[r][c] = v));
    const cls = {};
    (d.from || []).forEach(([r, c]) => (cls[key(r, c)] = "mk-from"));
    (d.to || []).forEach(([r, c]) => (cls[key(r, c)] = "mk-to"));
    (d.x || []).forEach(([r, c]) => (cls[key(r, c)] = "mk-x"));
    renderBoard(el, b, cls, false);
  });

  /* ───────── demo interactiva ───────── */
  if (!E) { console.warn("DamasEngine no disponible"); return; }

  const lessons = [
    {
      title: "Tu primer movimiento",
      body: "Tú juegas con las fichas rojas, abajo. Cada peón avanza una casilla en diagonal hacia arriba, solo por casillas oscuras. Pulsa una ficha y luego la casilla verde de destino.",
      goal: "Mueve cualquier ficha",
      board: E.initialBoard(),
      check: () => ({ ok: true, msg: "¡Perfecto! Así se mueve un peón." })
    },
    {
      title: "Capturar fichas",
      body: "Si una ficha rival está en diagonal y la casilla de detrás está libre, puedes saltar sobre ella y capturarla. Las fichas con captura disponible se marcan con un borde dorado.",
      goal: "Captura la ficha negra",
      board: parse([
        ". . . . . . . .", ". . . . . . b .", ". . . . . . . .", ". . . . . . . .",
        ". . . b . . . .", ". . r . . . . .", ". . . . . . . .", ". . . . . . . ."
      ]),
      check: (m) => m.isCapture
        ? { ok: true, msg: "¡Capturada! La ficha rival sale del tablero." }
        : { ok: false, msg: "Omitiste la captura: en una partida real te soplarían la ficha. Inténtalo de nuevo." }
    },
    {
      title: "Capturas encadenadas",
      body: "Si después de saltar puedes seguir capturando, la jugada continúa en el mismo turno. Se recomienda la ruta que captura más piezas. Elige el destino final de la cadena.",
      goal: "Captura 2 fichas en un solo turno",
      board: parse([
        ". . . . . . . .", ". . . . . . . .", ". . . . . . . .", ". . . . b . . .",
        ". . . . . . . .", ". . b . . . . .", ". r . . . . . .", ". . r . . . . ."
      ]),
      check: (m) => m.captures.length >= 2
        ? { ok: true, msg: `¡Doble captura! Saltaste ${m.captures.length} fichas de una vez.` }
        : { ok: false, msg: "Esa ruta no encadena. Busca la ficha dorada: puede saltar dos veces." }
    },
    {
      title: "Coronación",
      body: "Un peón que llega a la última fila del rival se corona y se convierte en dama (♛). Su turno termina al coronar, aunque pudiera seguir capturando.",
      goal: "Lleva un peón a la fila 8",
      board: parse([
        ". . . . . . . .", ". . r . . . . .", ". . . . . . . .", ". . . . . . . .",
        ". . . . . r . .", ". . . . . . . .", ". . . . . . b .", ". . . . . . . ."
      ]),
      check: (m) => m.promotes
        ? { ok: true, msg: "¡Tienes una dama! Ahora se mueve en diagonal sin límite." }
        : { ok: false, msg: "Ese peón aún está lejos. Avanza el que está a un paso de la meta." }
    },
    {
      title: "La dama voladora",
      body: "La dama recorre cualquier distancia en diagonal, captura hacia atrás y puede aterrizar en cualquier casilla libre tras la ficha capturada. Aprovecha eso para encadenar.",
      goal: "Captura con la dama (bonus: 2 fichas)",
      board: parse([
        ". . . . . . . .", ". . . . . . b .", ". . . . . . . .", ". . . . . . . .",
        ". . . b . . . .", ". . . . . . . .", ". . . . . . . .", "R . . . . . . ."
      ]),
      check: (m, ctx) => {
        if (!m.isCapture) return { ok: false, msg: "Esa jugada no captura. Busca el destino dorado." };
        if (!ctx.wasKing) return { ok: false, msg: "Usa la dama (♛) para este reto." };
        return { ok: true, msg: m.captures.length >= 2 ? "¡Doble captura volando! Eso es una dama." : "¡Bien! Había una ruta que capturaba 2: la recomendada." };
      }
    },
    {
      title: "Soplar ficha",
      body: "La regla especial: las capturas no son obligatorias, pero si omites una, tu rival puede soplar (retirar) la ficha que debía capturar. Hoy lo verás en vivo.",
      goal: "Omite la captura a propósito",
      board: parse([
        ". . . . . . . .", ". . . . . . b .", ". . . . . . . .", ". . . . . . . .",
        ". . . b . . . .", ". . r . . . . .", ". . . . . r . .", ". . . . . . . ."
      ]),
      check: (m, ctx) => ctx.skipped
        ? { ok: true, blow: true, msg: "💨 ¡Soplada! Tu ficha desaparece por no capturar. Recuerda: ¡captura siempre que convenga!" }
        : { ok: false, msg: "Capturaste (¡lo correcto en un juego real!), pero aquí queremos ver el soplido: mueve otra ficha." }
    }
  ];

  const AI_HINTS = {
    easy: "Profundidad 3 · sin quietud · comete errores a propósito.",
    medium: "Profundidad 5 · con quietud · algo de azar.",
    hard: "Profundidad 8 · iterativa + transposición · sin azar.",
    extreme: "Profundidad 11 · hasta 1.2 s por jugada · sin piedad."
  };
  const AI_LABEL = { easy: "Fácil", medium: "Media", hard: "Difícil", extreme: "Extremo" };

  const boardEl = $("#demoBoard");
  const toastEl = $("#demoToast");
  const S = {
    mode: "tutorial", board: E.initialBoard(), turn: "red", sel: null, last: [], over: false,
    busy: false, history: [], capYou: 0, capCpu: 0, lesson: 0, done: false, diff: "medium",
    snaps: [], pendingBlow: null, hint: null
  };
  let toastTimer = null;
  function toast(msg, good) {
    toastEl.textContent = msg;
    toastEl.classList.toggle("good", !!good);
    toastEl.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove("show"), 2600);
  }

  const gen = () => E.computeMoves(S.board, S.turn);

  function draw() {
    const cls = {};
    const add = (r, c, k) => { const kk = key(r, c); cls[kk] = ((cls[kk] || "") + " " + k).trim(); };
    S.last.forEach((p) => add(p.r, p.c, "last"));
    if (S.hint) { add(S.hint.from.r, S.hint.from.c, "hint-a"); add(S.hint.to.r, S.hint.to.c, "hint-b"); }
    if (S.pendingBlow) S.pendingBlow.forEach((p) => add(p.r, p.c, "recommend can"));
    if (!S.over && !S.busy && S.turn === "red" && !S.done && !S.pendingBlow) {
      const g = gen();
      const movable = new Set(g.moves.map((m) => key(m.pieceFrom.r, m.pieceFrom.c)));
      const rec = new Set(g.captures.map((m) => key(m.pieceFrom.r, m.pieceFrom.c)));
      movable.forEach((k) => { const [r, c] = k.split(",").map(Number); add(r, c, rec.has(k) ? "can recommend" : "can"); });
      if (S.sel) {
        add(S.sel.r, S.sel.c, "sel");
        g.moves.filter((m) => key(m.pieceFrom.r, m.pieceFrom.c) === key(S.sel.r, S.sel.c))
          .forEach((m) => add(m.pieceTo.r, m.pieceTo.c, "tgt" + (m.isCapture ? " cap" : "")));
      }
    }
    renderBoard(boardEl, S.board, cls);
    $("#capYou").textContent = S.capYou;
    $("#capCpu").textContent = S.capCpu;
    renderHistory();
  }

  function renderHistory() {
    const ol = $("#history");
    $("#histCount").textContent = S.history.length;
    if (!S.history.length) { ol.innerHTML = '<li class="empty">Aún no hay movimientos.</li>'; return; }
    ol.innerHTML = S.history.map((h, i) =>
      `<li class="${h.color === "red" ? "r" : "b"}${h.cap ? " x" : ""}">${i + 1}. ${h.text}</li>`).join("");
    ol.scrollTop = ol.scrollHeight;
  }

  function setTurnPill(text, cls = "") {
    const p = $("#turnPill");
    p.textContent = text;
    p.className = "turn-pill " + cls;
  }

  function moveText(m) {
    const sep = m.isCapture ? "×" : "–";
    return `${sqName(m.pieceFrom)}${sep}${sqName(m.pieceTo)}${m.promotes ? " ♛" : ""}`;
  }

  function blowablePositions(g, m, color) {
    return (g.piecesWithCapture || []).map((p) => (key(p.r, p.c) === key(m.pieceFrom.r, m.pieceFrom.c) ? m.pieceTo : p))
      .filter((p) => S.board[p.r][p.c] && E.colorOf(S.board[p.r][p.c]) === color);
  }

  function applyAndLog(m, color) {
    S.board = E.applyMove(S.board, m);
    S.last = [m.pieceFrom, m.pieceTo];
    S.history.push({ color, text: moveText(m), cap: m.isCapture });
    if (color === "red") S.capYou += m.captures.length; else S.capCpu += m.captures.length;
  }

  function removePiece(p, byColor) {
    S.board[p.r][p.c] = 0;
    if (byColor === "red") S.capYou += 1; else S.capCpu += 1;
  }

  /* ----- entrada del jugador ----- */
  boardEl.addEventListener("click", (e) => {
    const sq = e.target.closest(".sq");
    if (!sq || S.busy || S.over || S.done || S.turn !== "red") return;
    const r = +sq.dataset.r, c = +sq.dataset.c;

    if (S.pendingBlow) {                       // soplar ficha del rival
      const target = S.pendingBlow.find((p) => p.r === r && p.c === c);
      if (target) {
        removePiece(target, "red");
        S.pendingBlow = null;
        toast("💨 ¡Soplaste su ficha!", true);
        statusFree("Soplaste la ficha de la IA. Continúa tu turno.");
        afterMove("red", { fromBlow: true });
      }
      return;
    }

    S.hint = null;
    const g = gen();
    const target = S.sel && g.moves.filter((m) => key(m.pieceFrom.r, m.pieceFrom.c) === key(S.sel.r, S.sel.c) && m.pieceTo.r === r && m.pieceTo.c === c);
    if (target && target.length) {
      const m = target.slice().sort((a, b) => b.captures.length - a.captures.length)[0];
      playHuman(m, g);
      return;
    }
    const v = S.board[r][c];
    S.sel = v && E.colorOf(v) === "red" && g.moves.some((m) => m.pieceFrom.r === r && m.pieceFrom.c === c) ? { r, c } : null;
    draw();
  });

  function playHuman(m, g) {
    const skipped = (g.piecesWithCapture || []).length > 0 && !m.isCapture;
    const wasKing = Math.abs(S.board[m.pieceFrom.r][m.pieceFrom.c]) === 2;
    if (S.mode === "free") S.snaps.push({ board: clone(S.board), capYou: S.capYou, capCpu: S.capCpu, history: S.history.slice(), last: S.last });
    const blowable = skipped ? blowablePositions(g, m, "red") : [];
    S.sel = null;
    applyAndLog(m, "red");
    S.pendingBlow = null;

    if (S.mode === "tutorial") {
      const res = lessons[S.lesson].check(m, { skipped, wasKing });
      draw();
      if (res.blow && blowable[0]) {
        const b = blowable[0];
        const cell = boardEl.querySelector(`[data-r="${b.r}"][data-c="${b.c}"]`);
        if (cell) cell.classList.add("blown");
        setTimeout(() => { S.board[b.r][b.c] = 0; draw(); }, 700);
      }
      lessonFeedback(res);
      return;
    }

    // modo libre
    if (skipped && blowable.length) {
      // la IA sopla automáticamente la primera ficha (igual que en el servidor)
      const b = blowable[0];
      S.busy = true;
      const cell = boardEl.querySelector(`[data-r="${b.r}"][data-c="${b.c}"]`);
      draw();
      const cell2 = boardEl.querySelector(`[data-r="${b.r}"][data-c="${b.c}"]`);
      if (cell2) cell2.classList.add("blown");
      toast("💨 Omitiste una captura: la IA sopló tu ficha.");
      setTimeout(() => { removePiece(b, "black"); afterMove("red", { blown: true }); }, 800);
      return;
    }
    afterMove("red");
  }

  /* ----- flujo de turnos (modo libre) ----- */
  function checkEnd(nextColor) {
    const loser = nextColor;
    if (!E.hasAnyPieces(S.board, loser) || E.computeMoves(S.board, loser).moves.length === 0) {
      S.over = true;
      const youWin = loser === "black";
      setTurnPill(youWin ? "¡Ganaste! 🎉" : "Derrota", youWin ? "" : "over");
      statusFree(youWin ? "¡Victoria! Pulsa «Nueva partida» para otra revancha." : "La IA gana esta vez. ¡Pide una pista o baja la dificultad!");
      toast(youWin ? "🏆 ¡Has ganado a la IA!" : "La IA te ha ganado", youWin);
      draw();
      return true;
    }
    return false;
  }

  function afterMove(color, info = {}) {
    S.busy = false;
    if (info.fromBlow) { draw(); return; }           // tras soplar, sigue el turno del humano
    S.turn = color === "red" ? "black" : "red";
    if (checkEnd(S.turn)) return;
    if (S.turn === "black") {
      S.busy = true;
      setTurnPill(`IA pensando… (${AI_LABEL[S.diff]})`, "wait");
      draw();
      setTimeout(aiMove, 120);
    } else {
      setTurnPill("Tu turno");
      draw();
    }
  }

  function aiMove() {
    const t0 = performance.now();
    const g = E.computeMoves(S.board, "black");
    const res = E.pickLegalAIMove(S.board, "black", { difficulty: S.diff });
    const m = res.move;
    const wait = Math.max(0, 450 - (performance.now() - t0));
    setTimeout(() => {
      if (!m) { checkEnd("black"); return; }
      const skipped = (g.piecesWithCapture || []).length > 0 && !m.isCapture;
      const blowable = skipped ? blowablePositions(g, m, "black") : [];
      applyAndLog(m, "black");
      S.busy = false;
      S.turn = "red";
      if (checkEnd("red")) return;
      setTurnPill("Tu turno");
      if (blowable.length) {
        S.pendingBlow = blowable;
        toast("🎯 La IA omitió una captura: ¡pulsa su ficha dorada para soplarla!", true);
        statusFree("¡Soplar ficha! Elige la ficha dorada de la IA, o mueve para ignorarlo.");
        // si el jugador mueve en vez de soplar, se descarta (como en el servidor)
        S.busy = false;
        draw();
        enableIgnoreBlow();
      } else {
        statusFree("Tu turno · juegas con las rojas.");
        draw();
      }
    }, wait);
  }

  // Si hay soplo pendiente y el jugador pulsa una ficha propia, se ignora el soplo.
  function enableIgnoreBlow() {
    const handler = (e) => {
      const sq = e.target.closest(".sq");
      if (!sq) return;
      const v = S.board[+sq.dataset.r][+sq.dataset.c];
      if (S.pendingBlow && v && E.colorOf(v) === "red") {
        S.pendingBlow = null;
        statusFree("Ignoraste el soplo. Tu turno.");
        draw();
        sq.click();
      }
      boardEl.removeEventListener("click", handler, true);
    };
    boardEl.addEventListener("click", handler, true);
  }

  function statusFree(t) { $("#freeStatus").textContent = t; }

  /* ----- tutorial ----- */
  const dots = $("#lessonDots");
  function loadLesson(i) {
    S.mode = "tutorial";
    S.lesson = Math.max(0, Math.min(lessons.length - 1, i));
    const L = lessons[S.lesson];
    S.board = clone(L.board); S.turn = "red"; S.sel = null; S.last = []; S.over = false; S.done = false;
    S.busy = false; S.history = []; S.capYou = 0; S.capCpu = 0; S.pendingBlow = null; S.hint = null;
    $("#lessonKicker").textContent = `Lección ${S.lesson + 1} de ${lessons.length}`;
    $("#lessonTitle").textContent = L.title;
    $("#lessonBody").textContent = L.body;
    $("#lessonGoal").textContent = L.goal;
    $("#lessonFeedback").hidden = true;
    $("#lessonNext").disabled = true;
    $("#lessonNext").textContent = S.lesson === lessons.length - 1 ? "Jugar vs IA →" : "Siguiente →";
    $("#lessonPrev").disabled = S.lesson === 0;
    $("#cpuLabel").textContent = "Rival · Negras";
    setTurnPill("Tu turno");
    dots.innerHTML = lessons.map((_, k) => `<i data-k="${k}" class="${k < S.lesson ? "done" : k === S.lesson ? "cur" : ""}" title="Lección ${k + 1}"></i>`).join("");
    draw();
  }
  function lessonFeedback(res) {
    const fb = $("#lessonFeedback");
    fb.hidden = false;
    fb.className = "lesson-feedback" + (res.ok ? "" : " warn");
    fb.textContent = res.msg;
    if (res.ok) {
      S.done = true;
      $("#lessonNext").disabled = false;
      $$("i", dots).forEach((d, k) => { if (k <= S.lesson) d.className = "done"; });
      setTurnPill("¡Lección superada! ✓");
      toast(res.msg, true);
      draw();
    } else {
      S.done = true; // bloquea hasta reiniciar
      setTimeout(() => loadLesson(S.lesson), 1700);
      toast(res.msg);
    }
  }
  dots.addEventListener("click", (e) => { const k = e.target.dataset.k; if (k !== undefined) loadLesson(+k); });
  $("#lessonReset").addEventListener("click", () => loadLesson(S.lesson));
  $("#lessonPrev").addEventListener("click", () => loadLesson(S.lesson - 1));
  $("#lessonNext").addEventListener("click", () => {
    if (S.lesson === lessons.length - 1) setMode("free"); else loadLesson(S.lesson + 1);
  });

  /* ----- partida libre ----- */
  function newFree() {
    S.mode = "free";
    S.board = E.initialBoard(); S.turn = "red"; S.sel = null; S.last = []; S.over = false; S.done = false;
    S.busy = false; S.history = []; S.capYou = 0; S.capCpu = 0; S.snaps = []; S.pendingBlow = null; S.hint = null;
    $("#cpuLabel").textContent = `IA · ${AI_LABEL[S.diff]}`;
    setTurnPill("Tu turno");
    statusFree("Mueves primero con las rojas. Las fichas con borde dorado tienen captura recomendada.");
    draw();
  }
  $("#freeNew").addEventListener("click", newFree);
  $("#freeUndo").addEventListener("click", () => {
    if (S.busy || !S.snaps.length || S.mode !== "free") return;
    const snap = S.snaps.pop();
    Object.assign(S, { board: snap.board, capYou: snap.capYou, capCpu: snap.capCpu, history: snap.history, last: snap.last, turn: "red", over: false, sel: null, pendingBlow: null, hint: null });
    setTurnPill("Tu turno");
    draw();
  });
  $("#freeHint").addEventListener("click", () => {
    if (S.busy || S.over || S.turn !== "red" || S.mode !== "free") return;
    S.busy = true;
    $("#freeHint").disabled = true;
    setTimeout(() => {
      const res = E.pickLegalAIMove(S.board, "red", { difficulty: "hard", timeLimitMs: 500 });
      S.busy = false;
      $("#freeHint").disabled = false;
      if (res.move) { S.hint = { from: res.move.pieceFrom, to: res.move.pieceTo }; draw(); toast("💡 Pista: " + moveText(res.move), true); }
    }, 60);
  });
  $$("#diffSeg button").forEach((b) => b.addEventListener("click", () => {
    $$("#diffSeg button").forEach((x) => x.classList.toggle("active", x === b));
    S.diff = b.dataset.diff;
    $("#diffHint").textContent = AI_HINTS[S.diff];
    $("#cpuLabel").textContent = `IA · ${AI_LABEL[S.diff]}`;
  }));

  /* ----- pestañas y temas ----- */
  function setMode(mode) {
    $$(".demo-tab[data-mode]").forEach((b) => {
      const on = b.dataset.mode === mode;
      b.classList.toggle("active", on);
      b.setAttribute("aria-selected", String(on));
    });
    $("#tutorialPanel").hidden = mode !== "tutorial";
    $("#freePanel").hidden = mode !== "free";
    if (mode === "tutorial") loadLesson(S.lesson); else newFree();
  }
  $$(".demo-tab[data-mode]").forEach((b) => b.addEventListener("click", () => setMode(b.dataset.mode)));

  $$("#themeSeg button").forEach((b) => b.addEventListener("click", () => {
    $$("#themeSeg button").forEach((x) => x.classList.toggle("active", x === b));
    boardEl.dataset.theme = b.dataset.theme;
    heroEl.dataset.theme = b.dataset.theme;
    try { localStorage.setItem("damasTheme", b.dataset.theme); } catch (_) {}
  }));
  try {
    const t = localStorage.getItem("damasTheme");
    const btn = t && $(`#themeSeg button[data-theme="${t}"]`);
    if (btn) btn.click();
  } catch (_) {}

  loadLesson(0);
})();
