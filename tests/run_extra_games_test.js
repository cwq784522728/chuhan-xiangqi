/**
 * 弈境棋院 · 五子棋 / 围棋 / 国际象棋 / 暗棋 / 飞行棋 / VFX 自动化测试套件
 * 运行方式：node tests/run_extra_games_test.js
 */
'use strict';

const assert = require('assert');
const { GomokuEngine, GomokuAI } = require('../src/gomoku.js');
const { GoEngine, GoAI } = require('../src/go.js');
const ChessEngine = require('../src/chess.js');
const DarkChessEngine = require('../src/darkchess.js');
const LudoEngine = require('../src/ludo.js');
const { BoardVFX, BoardHubTheme } = require('../src/vfx.js');

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  [PASS] ${name}`);
  } catch (err) {
    failed++;
    console.error(`  [FAIL] ${name}`);
    console.error('         ', err && err.stack ? err.stack : err);
  }
}

console.log('=== 1. 五子棋 (GomokuEngine / GomokuAI) ===');

test('五子棋初始空盘 15×15 与横向五连判胜', () => {
  const b = GomokuEngine.createBoard ? GomokuEngine.createBoard() : new Int8Array(15 * 15);
  for (let c = 3; c < 8; c++) b[7 * 15 + c] = 1;
  assert.ok(GomokuEngine.checkWin(b, 7, 5, 1));
});

test('五子棋斜向五连判胜', () => {
  const b = GomokuEngine.createBoard ? GomokuEngine.createBoard() : new Int8Array(15 * 15);
  for (let i = 0; i < 5; i++) b[(2 + i) * 15 + (2 + i)] = -1;
  assert.ok(GomokuEngine.checkWin(b, 4, 4, -1));
});

test('五子棋 AI 能挡住对手四连或直接成五', () => {
  const b = GomokuEngine.createBoard ? GomokuEngine.createBoard() : new Int8Array(15 * 15);
  for (let c = 4; c < 8; c++) b[7 * 15 + c] = 1;
  const mv = GomokuAI.findBestMove(b, -1, 2, false);
  assert.ok(mv && mv.r === 7 && (mv.c === 3 || mv.c === 8));
});

console.log('\n=== 2. 围棋 (GoEngine / GoAI) ===');

test('围棋 9×9 初始状态与提子规则', () => {
  let s = GoEngine.createState(9);
  s = GoEngine.tryPlay(s, 0, 1).nextState;
  s = GoEngine.tryPlay(s, 0, 0).nextState;
  const res = GoEngine.tryPlay(s, 1, 0);
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.nextState.board[0], 0);
  assert.strictEqual(res.nextState.capturesBlack, 1);
});

test('围棋禁止自杀（无气且未提子）', () => {
  let s = GoEngine.createState(9);
  s = GoEngine.tryPlay(s, 0, 1).nextState;
  s.turn = 1;
  s = GoEngine.tryPlay(s, 1, 0).nextState;
  assert.strictEqual(GoEngine.tryPlay(s, 0, 0).ok, false);
});

test('围棋中国数子法与 AI 合法落子', () => {
  const s = GoEngine.createState(9);
  assert.strictEqual(typeof GoEngine.scoreChinese(s.board, 9, s.komi).diff, 'number');
  const mv = GoAI.findBestMove(s, 2, { fast: true });
  assert.ok(mv && (mv.pass || (mv.r >= 0 && mv.r < 9 && mv.c >= 0 && mv.c < 9)));
});

console.log('\n=== 3. 国际象棋 (ChessEngine) ===');

test('国际象棋初始 20 步与 Perft(2) === 400', () => {
  const s0 = ChessEngine.createInitialState();
  const m1 = ChessEngine.generateLegalMoves(s0);
  assert.strictEqual(m1.length, 20);
  let p2 = 0;
  for (const m of m1) p2 += ChessEngine.generateLegalMoves(ChessEngine.makeMove(s0, m)).length;
  assert.strictEqual(p2, 400);
});

test('国际象棋傻瓜将杀 (Fool\'s Mate) 判黑胜', () => {
  let s = ChessEngine.createInitialState();
  const mv = (f, t) => ChessEngine.generateLegalMoves(s).find((x) => ChessEngine.sqName(x.from) === f && ChessEngine.sqName(x.to) === t);
  s = ChessEngine.makeMove(s, mv('f2', 'f3'));
  s = ChessEngine.makeMove(s, mv('e7', 'e5'));
  s = ChessEngine.makeMove(s, mv('g2', 'g4'));
  s = ChessEngine.makeMove(s, mv('d8', 'h4'));
  const res = ChessEngine.getGameResult(s);
  assert.strictEqual(res.over, true);
  assert.strictEqual(res.reason, 'checkmate');
  assert.strictEqual(res.winner, ChessEngine.BLACK);
});

console.log('\n=== 4. 暗棋翻翻棋 (DarkChessEngine) ===');

test('暗棋 32 格初始化、首翻定色、兵吃帅与帅不吃兵', () => {
  const s0 = DarkChessEngine.createInitialState();
  assert.strictEqual(s0.board.length, 32);
  assert.strictEqual(DarkChessEngine.countPieces(s0, DarkChessEngine.RED), 16);
  const r1 = DarkChessEngine.applyAction(s0, { type: 'flip', from: 0, to: 0 });
  assert.strictEqual(r1.state.playerColors[0], r1.state.board[0].side);
  assert.strictEqual(DarkChessEngine.canCapture({ side: 1, rank: 1, revealed: true }, { side: -1, rank: 7, revealed: true }), true);
  assert.strictEqual(DarkChessEngine.canCapture({ side: 1, rank: 7, revealed: true }, { side: -1, rank: 1, revealed: true }), false);
});

test('暗棋单炮困死角落自动判负', () => {
  const s = { board: Array(32).fill(null), turn: 1, playerColors: [-1, 1], cannonCanEatDark: false, noCapturePlies: 0 };
  s.board[6] = { side: -1, rank: 6, name: '士', revealed: true };
  s.board[7] = { side: 1, rank: 2, name: '炮', revealed: true };
  s.board[15] = { side: -1, rank: 7, name: '将', revealed: true };
  const res = DarkChessEngine.getGameResult(s);
  assert.strictEqual(res.over, true);
  assert.strictEqual(res.winner, 0);
});

console.log('\n=== 5. 中国经典飞行棋 (LudoEngine) ===');

test('飞行棋 5/6 起飞、同色跳+4、超级飞跃+12 击落交叉点敌机与终点弹回', () => {
  const s = LudoEngine.createState(4, { takeoff56: true });
  assert.strictEqual(LudoEngine.applyMove(s, 3, 0, 5).nextPos, 0);
  s.turnIdx = 0;
  const rJump = LudoEngine.applyMove(s, 3, 0, 2);
  assert.strictEqual(rJump.jumped, true);
  assert.strictEqual(rJump.nextPos, 6);

  s.planes[3][0] = 15;
  s.planes[1][0] = 53;
  const rFly = LudoEngine.applyMove(s, 3, 0, 3);
  assert.strictEqual(rFly.shortcut, true);
  assert.strictEqual(rFly.nextPos, 34);
  assert.strictEqual(s.planes[1][0], -1);

  s.planes[3][0] = 54;
  assert.strictEqual(LudoEngine.applyMove(s, 3, 0, 4).nextPos, 54);
  assert.strictEqual(LudoEngine.applyMove(s, 3, 0, 2).nextPos, 56);
});

console.log('\n=== 6. 公共特效与主题模块 (BoardVFX / BoardHubTheme) ===');

test('BoardVFX 粒子与冲击波发射正常，BoardHubTheme 兜底正常', () => {
  const fx = new BoardVFX();
  fx.emitBurst(100, 100, '#facc15', 10);
  fx.emitShockwave(100, 100, '#ef4444', 40);
  assert.strictEqual(fx.hasActive(), true);
  assert.strictEqual(BoardHubTheme.get('night'), 'night');
});

console.log('\n========================================');
console.log(`测试汇总：${passed} 项通过，${failed} 项失败`);
console.log('========================================');
if (failed > 0) process.exit(1);
