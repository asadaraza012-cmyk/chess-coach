# Chess Coach

An interactive **Chess Coach** web app featuring live coaching, a **Coach Portrait** commentary banner, **Talk to Coach** chat, deep **PGN Game Analysis** (with evaluation graph, time usage chart, and estimated game rating), and a **SWOT Report** across 10–50 recent games.

## Live Demo (GitHub Pages)

https://asadaraza012-cmyk.github.io/chess-coach/

> On GitHub Pages, the app runs completely in your browser using the built-in JavaScript engine (iterative deepening, transposition table, PVS, null-move pruning, LMR, quiescence search, and GM opening book) with zero external CDN dependencies.

## Features

- **Play vs Coach**: Complete rules-compliant board with SVG Staunton pieces, castling, en passant, promotion picker, live evaluation bar, animated Coach Portrait banner above the board, and controls directly below (`Hint`, `Undo`, `Best Line`, `Threat`, `Flip`, `Resign`).
- **Expanded Elo Levels**: Beginner (~700), Casual (~1100), Club (~1600), Candidate Master (2000), FIDE Master (2300), International Master (2450), Grandmaster (2600), Super GM (2700), and Engine Max (3000 Elo).
- **Rich Move Grading**: `Brilliant !!`, `Great !`, `Best ★`, `Excellent ✓`, `Good`, `Inaccuracy ?!`, `Miss ✕`, `Mistake ?`, and `Blunder ??`, with concrete problem explanations, refutation arrows, and follow-up PV lines.
- **Interactive Talk to Coach**: Discuss any candidate move (e.g. `"Should I play Nf3?"`) or strategic plan (e.g. `"I want to attack the king"`, `"What is my opponent threatening?"`) during both live play and game analysis.
- **Analyze Game (PGN & Username)**: Paste any PGN (supports `[%clk H:MM:SS]` clock tags) or fetch a player's latest game from Chess.com / Lichess. Includes estimated game rating, ACPL, phase breakdown, Evaluation Swing Graph, and Time Usage bar chart.
- **SWOT Report (10–50 Games)**: Reviews recent games from Chess.com, Lichess, or pasted multi-game PGN to produce a data-backed SWOT analysis, Move Quality Distribution bar, Playing Style profile, Comebacks vs Blown Leads, Biggest Turning Points, and a practical step-by-step improvement plan.

## Run Locally with Stockfish 16 (NNUE, 3500+ Elo)

GitHub Pages only serves static files, so if you want **native C++ Stockfish 16 NNUE** strength locally:

```bash
# 1. Install Stockfish (Ubuntu/Debian example)
sudo apt-get install stockfish

# 2. Place index.html and tailwindcss.min.js inside ./public
mkdir -p public && cp index.html tailwindcss.min.js public/

# 3. Start the zero-dependency Node.js server
node server.js
```

Then open `http://localhost:8787`. The header badge automatically switches to **● Stockfish 16 · NNUE LIVE**.
