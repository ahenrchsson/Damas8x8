# 🎮 Guía de juego

> ¿Prefieres aprender jugando? Abre la landing (`/`) y usa el **tutorial interactivo de 6 lecciones**.

## Lo básico

- Tablero 8×8, fichas solo sobre casillas oscuras. Cada jugador tiene 12 fichas.
- **Rojas** abajo (empiezan), **negras** arriba.
- Pulsa una ficha → se marcan sus destinos → pulsa el destino.

## Reglas

| # | Regla | Descripción |
|---|---|---|
| 1 | **Movimiento** | Los peones avanzan 1 casilla en diagonal hacia el rival |
| 2 | **Captura** | Salta sobre una ficha rival adyacente si la casilla de detrás está libre. Los peones **solo capturan hacia adelante** |
| 3 | **Encadenadas** | Si tras saltar puedes seguir capturando, la jugada continúa. Se recomienda la ruta con **más capturas** y, a igualdad, la que captura **más damas** (ley de cantidad y calidad) |
| 4 | **Dama** | Un peón que llega a la última fila se corona (♛) y termina su turno |
| 5 | **Dama voladora** | Se mueve cualquier distancia en diagonal, captura hacia atrás y aterriza en cualquier casilla libre tras la pieza capturada |
| 6 | **Soplar ficha** | Las capturas no son obligatorias, pero si omites una, tu rival puede **retirar** la ficha que debía capturar |
| 7 | **Fin** | Gana quien deja al rival sin fichas o sin movimientos |

### Soplar ficha, en detalle

1. Tienes una captura disponible y haces otro movimiento.
2. El rival recibe una opción inmediata: **soplar** una de tus fichas con captura pendiente (aparece resaltada).
3. Si el rival mueve sin soplar, la oportunidad se pierde.
4. Contra la IA: si omites una captura, la IA sopla; si la IA omite una, **tú** decides.

### Tablas

- 🤝 Por acuerdo (solicita y el rival acepta).
- ♻️ Triple repetición de posición.
- ⏱️ 40 jugadas sin captura ni coronación.
- 🏳️ Rendición: victoria del rival.

## Interfaz de partida

| Zona | Para qué sirve |
|---|---|
| **Lobby** | Tu Elo y estadísticas, Top 5, crear sala PvP, jugar vs IA, unirse por código, salas abiertas, usuarios conectados y chat global |
| **Controles de partida** | Sala, jugadores, tema visual, animaciones, tablas, rendirse, **pista**, soplar, salir |
| **Tablero** | Resaltados: ficha movible (azul), captura recomendada (dorado), destino (verde), último movimiento |
| **Panel de movimientos** | Rutas completas de captura numeradas; elige, modifica o cancela antes de **Confirmar** |
| **Pestañas inferiores** | Partida · Historial · Chat de sala · Chat global · Salas y usuarios |
| **Ranking Global** | Drawer con el top 50 por Elo |
| **❓ Guía** | Guía rápida dentro del juego |

Si el rival se queda inactivo (30 s) aparece **«Avisar al rival»**. Si recargas la página, el juego te ofrece **reanudar**.

## Niveles de IA

| Nivel | Profundidad | Técnicas | Carácter |
|---|:---:|---|---|
| Fácil | 3 | Alfa-beta | Comete errores a propósito |
| Media | 5 | + quietud | Algo de azar |
| Difícil | 8 | + iterativa + transposición | Sin azar |
| Extremo | 11 | igual, hasta 1.2 s/jugada | Para retar |

## Ranking Elo

Todos empiezan en **1200**. Cada partida PvP puntuada actualiza el rating con factor K = 32. Se registran victorias, derrotas, tablas y partidas.

## Consejos

- Controla el centro y mantén tus fichas agrupadas.
- Antes de omitir una captura, comprueba que no te soplen algo valioso.
- Una dama en una diagonal larga domina el tablero; busca coronar primero.
- Usa **Pedir pista** para aprender qué ve la IA.
