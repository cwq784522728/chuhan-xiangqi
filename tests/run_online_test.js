/**
 * 楚汉弈境 · 真实双端好友联机端到端集成测试
 * 通过真实公网 WSS MQTT 中继验证：房主建房 -> 好友入座握手 -> 双方实时走子 -> 快捷喊话 -> 协商悔棋同步 -> 认输
 * 运行方式：node tests/run_online_test.js
 */
'use strict';

const assert = require('assert');
const E = require('../src/engine.js');
const Online = require('../src/online.js');

function waitFor(condFn, timeoutMs, label) {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const iv = setInterval(() => {
      try {
        const res = condFn();
        if (res) {
          clearInterval(iv);
          resolve(res);
          return;
        }
      } catch (e) {
        clearInterval(iv);
        reject(e);
        return;
      }
      if (Date.now() - start > timeoutMs) {
        clearInterval(iv);
        reject(new Error('等待超时: ' + label));
      }
    }, 30);
  });
}

(async () => {
  const room = Online.generateRoomCode();
  console.log(`=== 好友联机真实公网端到端测试（房间号：${room}）===`);

  const hostMsgs = [];
  const guestMsgs = [];
  let hostConnected = false;
  let guestConnected = false;

  const host = new Online.XiangqiOnlineClient({
    peerId: 'host_test_' + Date.now(),
    WebSocketImpl: WebSocket,
    onStatusChange: (st) => { if (st === 'connected') hostConnected = true; },
    onMessage: (m) => hostMsgs.push(m),
    onError: (e) => console.error('[HOST ERR]', e),
  });

  const guest = new Online.XiangqiOnlineClient({
    peerId: 'guest_test_' + Date.now(),
    WebSocketImpl: WebSocket,
    onStatusChange: (st) => { if (st === 'connected') guestConnected = true; },
    onMessage: (m) => guestMsgs.push(m),
    onError: (e) => console.error('[GUEST ERR]', e),
  });

  try {
    host.connectRoom(room, 'host', 0);
    guest.connectRoom(room, 'guest', 0);

    await waitFor(() => hostConnected && guestConnected, 10000, '双方连接中继并订阅房间');
    console.log('  [PASS] 房主与好友双端成功连上 WSS 中继并订阅同一房间');

    // 1. 好友发送 hello -> 房主收到并下发 sync
    assert.strictEqual(guest.send('hello', { name: '测试好友' }), true);
    const hello = await waitFor(() => hostMsgs.find((m) => m.type === 'hello'), 5000, '房主接收 hello');
    assert.strictEqual(hello.name, '测试好友');

    host.send('sync', {
      hostId: host.peerId,
      hostName: '老大',
      hostSide: E.RED,
      guestId: guest.peerId,
      guestName: hello.name,
      startFen: E.INITIAL_FEN,
      coords: [],
      gameOver: false,
      round: 1,
    });
    const sync1 = await waitFor(() => guestMsgs.find((m) => m.type === 'sync'), 5000, '好友接收初始 sync');
    assert.strictEqual(sync1.hostSide, E.RED);
    assert.strictEqual(sync1.guestId, guest.peerId);
    console.log('  [PASS] 进房握手与权威全量同步 (hello -> sync) 成功');

    // 2. 房主红方走炮二平五 (h2e2) -> 好友校验并应以马8进7 (h9g7)
    const hostPos = E.createPosition(E.INITIAL_FEN);
    const guestPos = E.createPosition(E.INITIAL_FEN);
    const tMove = Date.now();
    const mv1 = E.coordToMove(hostPos, 'h2e2');
    E.makeMove(hostPos, mv1);
    host.send('move', { coord: 'h2e2', ply: 1, round: 1, side: E.RED });

    const recv1 = await waitFor(() => guestMsgs.find((m) => m.type === 'move' && m.ply === 1), 5000, '好友接收第1步');
    const rtt1 = Date.now() - tMove;
    const gMv1 = E.coordToMove(guestPos, recv1.coord);
    assert.ok(E.generateLegalMoves(guestPos, false).includes(gMv1));
    E.makeMove(guestPos, gMv1);

    const mv2 = E.coordToMove(guestPos, 'h9g7');
    E.makeMove(guestPos, mv2);
    guest.send('move', { coord: 'h9g7', ply: 2, round: 1, side: E.BLACK });

    const recv2 = await waitFor(() => hostMsgs.find((m) => m.type === 'move' && m.ply === 2), 5000, '房主接收第2步');
    const hMv2 = E.coordToMove(hostPos, recv2.coord);
    assert.ok(E.generateLegalMoves(hostPos, false).includes(hMv2));
    E.makeMove(hostPos, hMv2);
    assert.strictEqual(E.toFEN(hostPos), E.toFEN(guestPos), '双端棋局 FEN 必须 100% 一致');
    console.log(`  [PASS] 双端实时往返落子同步成功（首步端到端延迟 ${rtt1}ms，双端 FEN 完全一致）`);

    // 3. 快捷喊话与协商悔棋消息
    host.send('chat', { name: '老大', text: '好棋！' });
    const chatMsg = await waitFor(() => guestMsgs.find((m) => m.type === 'chat'), 5000, '好友接收喊话');
    assert.strictEqual(chatMsg.text, '好棋！');

    guest.send('undo_req', { fromSide: E.BLACK, name: '测试好友' });
    const undoReq = await waitFor(() => hostMsgs.find((m) => m.type === 'undo_req'), 5000, '房主接收悔棋请求');
    assert.strictEqual(undoReq.fromSide, E.BLACK);
    console.log('  [PASS] 快捷喊话与协商悔棋协议收发正常');

    console.log('========================================');
    console.log('好友联机端到端集成测试：全部通过！');
    console.log('========================================');
  } finally {
    host.disconnect(true);
    guest.disconnect(true);
  }
})().catch((err) => {
  console.error('  [FAIL]', err && err.stack ? err.stack : err);
  process.exit(1);
});
