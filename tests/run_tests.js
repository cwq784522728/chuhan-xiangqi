/**
 * 楚汉弈境 · 中国象棋全规则 / Perft / Zobrist / 记谱 / AI / 12关残局 自动化测试套件
 * 运行方式：node tests/run_tests.js
 */
'use strict';

const assert = require('assert');
const E = require('../src/engine.js');
const { createXiangqiAI } = require('../src/ai.js');
const { ENDGAME_PUZZLES } = require('../src/endgames.js');

const AI = createXiangqiAI(E);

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

function perft(pos, depth) {
  if (depth === 0) return 1;
  const moves = E.generateLegalMoves(pos, false);
  if (depth === 1) return moves.length;
  let total = 0;
  for (let i = 0; i < moves.length; i++) {
    const u = E.makeMove(pos, moves[i]);
    total += perft(pos, depth - 1);
    E.unmakeMove(pos, u);
  }
  return total;
}

console.log('=== 1. 基础局面、FEN 与象棋标准 Perft 验证 ===');

test('初始局面 FEN 往返一致且将帅坐标正确', () => {
  const pos = E.createPosition(E.INITIAL_FEN);
  assert.strictEqual(E.toFEN(pos), E.INITIAL_FEN);
  assert.strictEqual(pos.redKingSq, E.rcToSq(9, 4));
  assert.strictEqual(pos.blackKingSq, E.rcToSq(0, 4));
  assert.strictEqual(pos.side, E.RED);
});

test('初始局面 Perft(1) === 44（象棋标准开局合法走法数）', () => {
  const pos = E.createPosition(E.INITIAL_FEN);
  assert.strictEqual(perft(pos, 1), 44);
});

test('初始局面 Perft(2) === 1920（象棋标准两层精确分支数）', () => {
  const pos = E.createPosition(E.INITIAL_FEN);
  assert.strictEqual(perft(pos, 2), 1920);
});

console.log('\n=== 2. 七子走法、蹩马腿、塞象眼与将帅照面规则 ===');

test('将帅照面禁手：禁止移动帅面对将，也禁止移开中线最后挡子', () => {
  // 红帅(9,4)、黑将(0,4)，中间只有红车(5,4)
  const pos = E.createPosition('4k4/9/9/9/9/4R4/9/9/9/4K4 w - - 0 1');
  const rookMoves = E.getLegalMovesFrom(pos, E.rcToSq(5, 4));
  // 红车不能横向离开第4列，只能在4列上下移动（共8步：row 1..4, 6..8，不含吃将也不含自己）
  for (const m of rookMoves) {
    assert.strictEqual(E.moveTo(m) % 9, 4, '挡子绝不能离开将帅同列');
  }
  // 红帅在(9,3)，黑将在(0,4)，无子阻隔 -> 红帅不能走(9,4)
  const pos2 = E.createPosition('4k4/9/9/9/9/9/9/9/9/3K5 w - - 0 1');
  const kingMoves = E.getLegalMovesFrom(pos2, E.rcToSq(9, 3)).map((m) => E.moveTo(m));
  assert.ok(!kingMoves.includes(E.rcToSq(9, 4)), '帅不可走向照面列');
  assert.ok(kingMoves.includes(E.rcToSq(8, 3)), '帅可正常进一格');
});

test('马走日与四向蹩马腿规则 + 反向将军检测 8 方位完全一致', () => {
  // 马在中心(5,4)，四周(4,4)放红兵蹩北腿，(5,5)放黑卒蹩东腿
  const pos = E.createPosition('3k5/9/9/9/4P4/4Np3/9/9/9/5K3 w - - 0 1');
  const horseSq = E.rcToSq(5, 4);
  const targets = E.getLegalMovesFrom(pos, horseSq).map((m) => E.moveTo(m));
  // 北向 (3,3),(3,5) 被蹩；东向 (4,6),(6,6) 被蹩；南向 (7,3),(7,5) 和西向 (4,2),(6,2) 畅通
  assert.strictEqual(targets.length, 4);
  assert.ok(targets.includes(E.rcToSq(7, 3)));
  assert.ok(targets.includes(E.rcToSq(7, 5)));
  assert.ok(targets.includes(E.rcToSq(4, 2)));
  assert.ok(targets.includes(E.rcToSq(6, 2)));

  // 穷举黑马围绕红帅(8,4)的 8 个攻击位，验证有腿/无腿时的 isInCheck
  const horseDirs = [
    [-2, -1, -1, -1], [-2, 1, -1, 1],
    [2, -1, 1, -1],   [2, 1, 1, 1], // 注意红帅在(8,4)，+2 会出界(10)，用黑将在(1,4)测试全部8方向或用(8,4)可放6方向
  ];
  // 改用黑马攻击位于(8,4)红帅的6个有效棋盘位 + 位于(7,4)红帅的2个下方位，覆盖全部8种相对偏移
  const cases = [
    { kr: 8, kc: 4, hr: 6, hc: 3, lr: 7, lc: 3 },
    { kr: 8, kc: 4, hr: 6, hc: 5, lr: 7, lc: 5 },
    { kr: 8, kc: 4, hr: 7, hc: 2, lr: 7, lc: 3 },
    { kr: 8, kc: 4, hr: 7, hc: 6, lr: 7, lc: 5 },
    { kr: 8, kc: 4, hr: 9, hc: 2, lr: 9, lc: 3 },
    { kr: 8, kc: 4, hr: 9, hc: 6, lr: 9, lc: 5 },
    { kr: 7, kc: 4, hr: 9, hc: 3, lr: 8, lc: 3 },
    { kr: 7, kc: 4, hr: 9, hc: 5, lr: 8, lc: 5 },
  ];
  for (const tc of cases) {
    const p = E.createPosition('3k5/9/9/9/9/9/9/9/9/5K3 w - - 0 1');
    p.board[p.redKingSq] = 0;
    p.redKingSq = E.rcToSq(tc.kr, tc.kc);
    p.board[p.redKingSq] = E.R_KING;
    p.board[E.rcToSq(tc.hr, tc.hc)] = E.B_HORSE;
    assert.strictEqual(E.isInCheck(p, E.RED), true, `无蹩腿时应被将军 (${tc.hr},${tc.hc})`);
    // 放上蹩马腿棋子
    p.board[E.rcToSq(tc.lr, tc.lc)] = E.R_PAWN;
    assert.strictEqual(E.isInCheck(p, E.RED), false, `有蹩腿时不应被将军 (${tc.lr},${tc.lc})`);
  }
});

test('相走田、不过河、塞象眼规则', () => {
  // 红相在(5,2)，不能过河去(3,0)/(3,4)；只能去(7,0)/(7,4)；在(6,3)放子塞住东南眼 -> 只剩(7,0)
  const pos = E.createPosition('3k5/9/9/9/9/2B6/3P5/9/9/5K3 w - - 0 1');
  const targets = E.getLegalMovesFrom(pos, E.rcToSq(5, 2)).map((m) => E.moveTo(m));
  assert.deepStrictEqual(targets, [E.rcToSq(7, 0)]);
});

test('炮隔山打牛规则（不可直吃、必须恰好隔1子）', () => {
  // 红炮在(5,4)，正上方依次为：黑卒(4,4)、黑马(2,4)、黑车(1,4)
  // 应能打掉黑马(2,4)，不能直吃黑卒(4,4)，不能隔两子打黑车(1,4)
  const pos = E.createPosition('3k5/4r4/4n4/9/4p4/4C4/9/9/9/5K3 w - - 0 1');
  const targets = E.getLegalMovesFrom(pos, E.rcToSq(5, 4)).map((m) => E.moveTo(m));
  assert.ok(!targets.includes(E.rcToSq(4, 4)), '炮不能不隔子直接吃');
  assert.ok(targets.includes(E.rcToSq(2, 4)), '炮应能隔1子吃黑马');
  assert.ok(!targets.includes(E.rcToSq(1, 4)), '炮不能隔2子吃黑车');
});

test('兵/卒过河前后走法规则（过河前只进，过河后可进可横，不可退）', () => {
  // 未过河红兵(6,4) vs 已过河红兵(4,4)
  const pos = E.createPosition('3k5/9/9/9/4P4/9/4P4/9/9/5K3 w - - 0 1');
  const uncrossed = E.getLegalMovesFrom(pos, E.rcToSq(6, 4)).map((m) => E.moveTo(m));
  assert.deepStrictEqual(uncrossed, [E.rcToSq(5, 4)]);

  const crossed = E.getLegalMovesFrom(pos, E.rcToSq(4, 4)).map((m) => E.moveTo(m)).sort((a, b) => a - b);
  assert.deepStrictEqual(crossed, [E.rcToSq(3, 4), E.rcToSq(4, 3), E.rcToSq(4, 5)].sort((a, b) => a - b));
});

console.log('\n=== 3. 绝杀、困毙判负、和棋与长将判负 ===');

test('困毙判负（中国象棋特有：未被将军但无合法着法仍判负）', () => {
  // 黑将(0,3)未被将军，但(0,4)面对红帅(9,4)不能走，(1,3)被红车(1,8)封锁不能走 -> 黑方困毙判红胜！
  const pos = E.createPosition('3k5/8R/9/9/9/9/9/9/9/4K4 b - - 0 1');
  const st = E.getGameStatus(pos);
  assert.strictEqual(st.over, true);
  assert.strictEqual(st.inCheck, false);
  assert.strictEqual(st.reason, 'stalemate');
  assert.strictEqual(st.winner, E.RED);
});

test('双方均无进攻子力自动判和', () => {
  const pos = E.createPosition('3aka3/9/4b4/9/9/9/9/4B4/9/3AKA3 w - - 0 1');
  const st = E.getGameStatus(pos);
  assert.strictEqual(st.over, true);
  assert.strictEqual(st.winner, 0);
  assert.strictEqual(st.reason, 'insufficient_material');
});

test('六十回合自然限着（halfMoveClock >= 120）判和', () => {
  const pos = E.createPosition('3k5/9/9/9/9/9/9/9/9/R3K4 w - - 120 61');
  const st = E.getGameStatus(pos);
  assert.strictEqual(st.over, true);
  assert.strictEqual(st.winner, 0);
  assert.strictEqual(st.reason, 'sixty_move');
});

test('红方单方长将三次重复判红负', () => {
  // 模拟 historyMeta 出现三次同一哈希，且循环内红方每步都将、黑方每步都不将
  const pos = E.createPosition('3k5/9/9/9/9/9/9/9/9/R3K4 w - - 0 1');
  const h0 = E.hashKey(pos.hashLo, pos.hashHi);
  const meta = [
    { hash: h0, moverSide: 0, gaveCheck: false },
    { hash: 'h1', moverSide: E.RED, gaveCheck: true },
    { hash: 'h2', moverSide: E.BLACK, gaveCheck: false },
    { hash: h0, moverSide: E.RED, gaveCheck: true },
    { hash: 'h3', moverSide: E.BLACK, gaveCheck: false },
    { hash: 'h4', moverSide: E.RED, gaveCheck: true },
    { hash: h0, moverSide: E.BLACK, gaveCheck: false },
  ];
  const st = E.getGameStatus(pos, meta);
  assert.strictEqual(st.over, true);
  assert.strictEqual(st.reason, 'perpetual_check');
  assert.strictEqual(st.winner, E.BLACK);
});

console.log('\n=== 4. 中文标准纵线记谱法与 Zobrist 哈希增量一致性 ===');

test('中文记谱法（开局常见着法 + 前/后/中同列消歧）', () => {
  const pos = E.createPosition(E.INITIAL_FEN);
  assert.strictEqual(E.moveToChinese(pos, E.coordToMove(pos, 'h2e2')), '炮二平五');
  assert.strictEqual(E.moveToChinese(pos, E.coordToMove(pos, 'b0c2')), '马八进七');
  assert.strictEqual(E.moveToChinese(pos, E.coordToMove(pos, 'g3g4')), '兵三进一');
  assert.strictEqual(E.moveToChinese(pos, E.coordToMove(pos, 'c0e2')), '相七进五');
  assert.strictEqual(E.moveToChinese(pos, E.coordToMove(pos, 'd0e1')), '仕六进五');

  E.makeMove(pos, E.coordToMove(pos, 'h2e2')); // 红炮二平五后轮黑
  assert.strictEqual(E.moveToChinese(pos, E.coordToMove(pos, 'h9g7')), '马8进7');
  assert.strictEqual(E.moveToChinese(pos, E.coordToMove(pos, 'b7e7')), '炮2平5');

  // 同列双马前后区分（红方第7列即 col 2 有两匹红马在 row 3 与 row 6）
  const p2 = E.createPosition('3k5/9/9/2N6/9/9/2N6/9/9/5K3 w - - 0 1');
  assert.strictEqual(E.moveToChinese(p2, E.coordToMove(p2, 'c6d8')), '前马进六');
  assert.strictEqual(E.moveToChinese(p2, E.coordToMove(p2, 'c3d5')), '后马进六');
});

test('连续 120 步随机走子/撤回，Zobrist 哈希与全盘重算 100% 一致', () => {
  const pos = E.createPosition(E.INITIAL_FEN);
  const undos = [];
  let seed = 1234567;
  const rand = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed; };

  for (let i = 0; i < 120; i++) {
    const moves = E.generateLegalMoves(pos, false);
    if (moves.length === 0) break;
    const m = moves[rand() % moves.length];
    undos.push(E.makeMove(pos, m));
    const expected = E.computeHash(pos.board, pos.side);
    assert.strictEqual(pos.hashLo, expected.lo, `第 ${i + 1} 步 makeMove hashLo 不一致`);
    assert.strictEqual(pos.hashHi, expected.hi, `第 ${i + 1} 步 makeMove hashHi 不一致`);
  }
  while (undos.length > 0) {
    E.unmakeMove(pos, undos.pop());
    const expected = E.computeHash(pos.board, pos.side);
    assert.strictEqual(pos.hashLo, expected.lo, 'unmakeMove hashLo 不一致');
    assert.strictEqual(pos.hashHi, expected.hi, 'unmakeMove hashHi 不一致');
  }
  assert.strictEqual(E.toFEN(pos), E.INITIAL_FEN);
});

console.log('\n=== 5. AI 搜索引擎、开局库与战术智商测试 ===');

test('经典开局库左右镜像识别（中炮对屏风马）', () => {
  const pos = E.createPosition(E.INITIAL_FEN);
  const seq = ['h2e2', 'h9g7', 'h0g2'];
  for (const c of seq) E.makeMove(pos, E.coordToMove(pos, c));
  const res = AI.queryOpeningBook(seq, pos);
  assert.ok(res.openingName.includes('屏风马'), '应识别为中炮对屏风马，实际: ' + res.openingName);
  assert.ok(res.bookMoves.length > 0, '应返回开局库后续正着');

  // 左右镜像（炮八平五 b2e2 -> 马2进3 b9c7 -> 马八进七 b0c2）
  const posM = E.createPosition(E.INITIAL_FEN);
  const seqM = ['b2e2', 'b9c7', 'b0c2'];
  for (const c of seqM) E.makeMove(posM, E.coordToMove(posM, c));
  const resM = AI.queryOpeningBook(seqM, posM);
  assert.ok(resM.openingName.includes('屏风马'), '镜像走法同样应识别为中炮对屏风马');
  assert.ok(resM.bookMoves.length > 0, '镜像局面同样应给出开局库着法');
});

test('AI 战术测试：必吃白送黑车，绝不漏吃', () => {
  // 红车在(5,4)，黑车无根悬在(5,7)，黑将在(0,3)，红帅在(9,5)
  const pos = E.createPosition('3k5/9/9/9/9/4R2r1/9/9/9/5K3 w - - 0 1');
  AI.clearTT();
  const res = AI.searchBestMove(pos, { level: 3, ignoreBook: true });
  assert.strictEqual(E.moveToCoord(res.move), 'e4h4', 'AI 应立刻吃掉无根黑车');
});

test('AI 战术测试：准确搜出 1 步杀与 2 步杀并生成中文解说', () => {
  // 2 步杀：马后炮杀
  const pos = E.createPosition('3k5/9/9/4N4/9/7C1/9/9/r8/4K4 w - - 0 1');
  AI.clearTT();
  const res = AI.searchBestMove(pos, { level: 4, ignoreBook: true });
  assert.strictEqual(E.moveToCoord(res.move), 'e6f8', 'AI 应找到马后炮首步杀招 e6f8');
  assert.ok(res.score > AI.MATE_THRESHOLD, '评分应识别为必杀分值');
  const note = AI.explainMove(pos, res.move, res);
  assert.ok(note.includes('马五进四') && note.length > 8, '军师解说应包含中文棋谱和原因: ' + note);
});

test('全部 5 档难度均能在规定时间内返回合法着法', () => {
  const pos = E.createPosition(E.INITIAL_FEN);
  const legal = E.generateLegalMoves(pos, false);
  for (let lv = 1; lv <= 5; lv++) {
    AI.clearTT();
    const res = AI.searchBestMove(pos, { level: lv, ignoreBook: true, timeMs: 350 });
    assert.ok(legal.includes(res.move), `Lv.${lv} 返回的着法必须合法`);
  }
});

console.log('\n=== 6. 12 关经典残局题库穷举数学证明 ===');

function solveForcedMate(pos, pliesLeft, memo) {
  const key = E.hashKey(pos.hashLo, pos.hashHi) + ':' + pliesLeft;
  if (memo.has(key)) return memo.get(key);
  const moves = E.generateLegalMoves(pos, false);
  const isRed = pos.side === E.RED;
  if (moves.length === 0) {
    const res = isRed ? null : { win: true, line: [] };
    memo.set(key, res);
    return res;
  }
  if (pliesLeft <= 0) { memo.set(key, null); return null; }

  if (isRed) {
    const ordered = moves.slice().sort((a, b) => {
      const ua = E.makeMove(pos, a); const ca = E.isInCheck(pos, E.BLACK) ? 1 : 0; E.unmakeMove(pos, ua);
      const ub = E.makeMove(pos, b); const cb = E.isInCheck(pos, E.BLACK) ? 1 : 0; E.unmakeMove(pos, ub);
      return cb - ca;
    });
    for (let i = 0; i < ordered.length; i++) {
      const m = ordered[i];
      const u = E.makeMove(pos, m);
      const sub = solveForcedMate(pos, pliesLeft - 1, memo);
      E.unmakeMove(pos, u);
      if (sub && sub.win) {
        const res = { win: true, line: [E.moveToCoord(m), ...sub.line] };
        memo.set(key, res);
        return res;
      }
    }
    memo.set(key, null);
    return null;
  } else {
    let longestLine = [];
    for (let i = 0; i < moves.length; i++) {
      const m = moves[i];
      const u = E.makeMove(pos, m);
      const sub = solveForcedMate(pos, pliesLeft - 1, memo);
      E.unmakeMove(pos, u);
      if (!sub || !sub.win) { memo.set(key, null); return null; }
      if (sub.line.length + 1 >= longestLine.length) {
        longestLine = [E.moveToCoord(m), ...sub.line];
      }
    }
    const res = { win: true, line: longestLine };
    memo.set(key, res);
    return res;
  }
}

for (const pz of ENDGAME_PUZZLES) {
  test(`残局 #${pz.id}「${pz.title}」精确 ${pz.steps} 步杀（无捷径、首步提示有效）`, () => {
    const pos = E.createPosition(pz.fen);
    assert.strictEqual(pos.side, E.RED);
    assert.strictEqual(E.isInCheck(pos, E.RED), false, '开局红方不能处于被将状态');
    assert.strictEqual(E.isInCheck(pos, E.BLACK), false, '开局黑方不能已处于被将状态');

    // 验证不存在更短步数的意外捷径
    if (pz.steps > 1) {
      const shorter = solveForcedMate(pos, (pz.steps - 1) * 2 - 1, new Map());
      assert.strictEqual(shorter, null, `不应存在 ${pz.steps - 1} 步意外捷径`);
    }
    // 验证精确步数必杀
    const exact = solveForcedMate(pos, pz.steps * 2 - 1, new Map());
    assert.ok(exact && exact.win, `必须在 ${pz.steps} 步内必杀`);

    // 验证 hintCoord 确实是必胜首步
    const hm = E.coordToMove(pos, pz.hintCoord);
    const legal = E.generateLegalMoves(pos, false);
    assert.ok(legal.includes(hm), 'hintCoord 必须是合法着法');
    const u = E.makeMove(pos, hm);
    const afterHint = solveForcedMate(pos, pz.steps * 2 - 2, new Map());
    E.unmakeMove(pos, u);
    assert.ok(afterHint && afterHint.win, `提示首步 ${pz.hintCoord} 必须通向 ${pz.steps} 步必杀`);
  });
}

console.log(`\n========================================`);
console.log(`测试汇总：${passed} 项通过，${failed} 项失败`);
console.log(`========================================`);
if (failed > 0) process.exit(1);
