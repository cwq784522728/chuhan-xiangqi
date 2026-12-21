/**
 * 弈境棋院 · 五子棋 / 围棋 / 国际象棋 自动化测试套件
 * 运行方式：node tests/run_extra_games_test.js
 */
'use strict';

const assert = require('assert');
const { GomokuEngine, GomokuAI } = require('../src/gomoku.js');
const { GoEngine, GoAI } = require('../src/go.js');
const ChessEngine = require('../src/chess.js');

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
  const win = GomokuEngine.checkWin(b, 7, 5, 1);
  assert.ok(win, '横向连续 5 颗黑子应判胜');
});

test('五子棋斜向五连判胜', () => {
  const b = GomokuEngine.createBoard ? GomokuEngine.createBoard() : new Int8Array(15 * 15);
  for (let i = 0; i < 5; i++) b[(2 + i) * 15 + (2 + i)] = -1;
  const win = GomokuEngine.checkWin(b, 4, 4, -1);
  assert.ok(win, '斜向连续 5 颗白子应判胜');
});

test('五子棋 AI 能挡住对手四连或直接成五', () => {
  const b = GomokuEngine.createBoard ? GomokuEngine.createBoard() : new Int8Array(15 * 15);
  for (let c = 4; c < 8; c++) b[7 * 15 + c] = 1; // 黑棋四连：4,5,6,7
  const mv = GomokuAI.findBestMove(b, -1, 2, false);
  assert.ok(mv && mv.r === 7 && (mv.c === 3 || mv.c === 8), `AI 应防守 (7,3) 或 (7,8)，实际: (${mv && mv.r},${mv && mv.c})`);
});

console.log('\n=== 2. 围棋 (GoEngine / GoAI) ===');

test('围棋 9×9 初始状态与提子规则', () => {
  let s = GoEngine.createState(9);
  // 白子放在 (0,0)，黑子在 (0,1) 和 (1,0) 围死提子
  s = GoEngine.tryPlay(s, 0, 1).nextState; // 黑
  s = GoEngine.tryPlay(s, 0, 0).nextState; // 白
  const res = GoEngine.tryPlay(s, 1, 0); // 黑提掉白子
  assert.strictEqual(res.ok, true, '合法提子应成功');
  assert.strictEqual(res.nextState.board[0], 0, '(0,0) 白子应被提掉');
  assert.strictEqual(res.nextState.capturesBlack, 1, '黑方应提掉 1 子');
});

test('围棋禁止自杀（无气且未提子）', () => {
  let s = GoEngine.createState(9);
  s = GoEngine.tryPlay(s, 0, 1).nextState; // 黑
  s.turn = 1;
  s = GoEngine.tryPlay(s, 1, 0).nextState; // 黑
  // 轮到白方下 (0,0) 应为自杀
  const suicide = GoEngine.tryPlay(s, 0, 0);
  assert.strictEqual(suicide.ok, false, '白方在 (0,0) 无气且未提子应被禁止');
});

test('围棋中国数子法与 AI 合法落子', () => {
  const s = GoEngine.createState(9);
  const sc = GoEngine.scoreChinese(s.board, 9, s.komi);
  assert.ok(typeof sc.diff === 'number', '数子法应返回数值分差');
  const mv = GoAI.findBestMove(s, 2, { fast: true });
  assert.ok(mv && (mv.pass || (mv.r >= 0 && mv.r < 9 && mv.c >= 0 && mv.c < 9)), 'AI 应返回合法着法或停一手');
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

console.log('\n========================================');
console.log(`测试汇总：${passed} 项通过，${failed} 项失败`);
console.log('========================================');
if (failed > 0) process.exit(1);
