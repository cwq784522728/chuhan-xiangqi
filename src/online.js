/**
 * 楚汉弈境 · 零依赖纯前端好友联机引擎 (XiangqiOnline)
 * ------------------------------------------------------------------
 * 协议：纯原生 WebSocket + 精简 MQTT 3.1.1 客户端（零外部 CDN 依赖）
 * 特性：
 * - 实测可用的 WSS 公共中继节点（默认 wss://broker.emqx.io:8084/mqtt），兼容 HTTPS GitHub Pages、微信手机浏览器与本地访问
 * - 6 位易读房间号 + URL 一键邀请链接 (?room=XXXXXX) 自动入座
 * - 房主权威全量状态同步（防手机切后台丢消息，自动补齐残缺步数）
 * - 完整社交对弈交互：实时落子、协商悔棋、提议和棋、认输、换先再来一局、快捷棋桌喊话、第 3 人自动观战
 * - 自动心跳保活 + 断线指数退避重连
 */
(function (root) {
  'use strict';

  const RELAY_SERVERS = [
    'wss://broker.emqx.io:8084/mqtt',
    'wss://broker-cn.emqx.io:8084/mqtt',
    'wss://broker.hivemq.com:8884/mqtt',
  ];

  const TOPIC_PREFIX = 'chuhan-xiangqi-v1/room/';
  const ROOM_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

  const QUICK_PHRASES = [
    '好棋！',
    '这步妙啊！',
    '稍等，我琢磨一下~',
    '快落子，花儿都谢了',
    '手滑了，求悔一步',
    '承让承让，再来一局！',
  ];

  // --- UTF-8 编解码辅助（兼容浏览器与 Node.js） ---
  const textEncoder = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;
  const textDecoder = typeof TextDecoder !== 'undefined' ? new TextDecoder('utf-8') : null;

  function strToBytes(str) {
    if (textEncoder) return textEncoder.encode(str);
    const out = [];
    for (let i = 0; i < str.length; i++) {
      let c = str.charCodeAt(i);
      if (c < 0x80) out.push(c);
      else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
      else out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
    }
    return new Uint8Array(out);
  }

  function bytesToStr(bytes) {
    if (textDecoder) return textDecoder.decode(bytes);
    let s = '';
    for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    return s;
  }

  function concatBytes(parts) {
    let total = 0;
    for (let i = 0; i < parts.length; i++) total += parts[i].length;
    const out = new Uint8Array(total);
    let offset = 0;
    for (let i = 0; i < parts.length; i++) {
      out.set(parts[i], offset);
      offset += parts[i].length;
    }
    return out;
  }

  function encodeMqttStr(str) {
    const b = strToBytes(str);
    const hdr = new Uint8Array(2);
    hdr[0] = (b.length >> 8) & 0xff;
    hdr[1] = b.length & 0xff;
    return concatBytes([hdr, b]);
  }

  function encodeRemainingLength(len) {
    const out = [];
    do {
      let digit = len % 128;
      len = Math.floor(len / 128);
      if (len > 0) digit |= 128;
      out.push(digit);
    } while (len > 0);
    return new Uint8Array(out);
  }

  function buildConnectPacket(clientId, keepAliveSec) {
    const vh = concatBytes([
      encodeMqttStr('MQTT'),
      new Uint8Array([4, 2, (keepAliveSec >> 8) & 0xff, keepAliveSec & 0xff]), // MQTT 3.1.1, CleanSession=1
    ]);
    const payload = encodeMqttStr(clientId);
    return concatBytes([new Uint8Array([0x10]), encodeRemainingLength(vh.length + payload.length), vh, payload]);
  }

  function buildSubscribePacket(packetId, topic) {
    const vh = new Uint8Array([(packetId >> 8) & 0xff, packetId & 0xff]);
    const payload = concatBytes([encodeMqttStr(topic), new Uint8Array([0])]); // QoS 0
    return concatBytes([new Uint8Array([0x82]), encodeRemainingLength(vh.length + payload.length), vh, payload]);
  }

  function buildPublishPacket(topic, payloadStr) {
    const t = encodeMqttStr(topic);
    const p = strToBytes(payloadStr);
    return concatBytes([new Uint8Array([0x30]), encodeRemainingLength(t.length + p.length), t, p]);
  }

  function buildPingReqPacket() {
    return new Uint8Array([0xc0, 0x00]);
  }

  function buildDisconnectPacket() {
    return new Uint8Array([0xe0, 0x00]);
  }

  // 解析一帧内可能粘包的多个 MQTT 数据包
  function parseMqttFrames(buffer) {
    const packets = [];
    let offset = 0;
    const len = buffer.length;

    while (offset + 2 <= len) {
      const header = buffer[offset];
      let multiplier = 1;
      let remLen = 0;
      let idx = offset + 1;
      let complete = false;

      while (idx < len) {
        const encodedByte = buffer[idx];
        remLen += (encodedByte & 127) * multiplier;
        idx++;
        if ((encodedByte & 128) === 0) {
          complete = true;
          break;
        }
        multiplier *= 128;
        if (multiplier > 128 * 128 * 128) {
          // 非法包长度，清空防死循环
          return { packets, remaining: new Uint8Array(0) };
        }
      }

      if (!complete || idx + remLen > len) break;

      packets.push({
        type: header >> 4,
        flags: header & 0x0f,
        body: buffer.subarray(idx, idx + remLen),
      });
      offset = idx + remLen;
    }

    return {
      packets,
      remaining: offset < len ? buffer.subarray(offset) : new Uint8Array(0),
    };
  }

  function generateRoomCode() {
    let code = '';
    for (let i = 0; i < 6; i++) {
      code += ROOM_ALPHABET[(Math.random() * ROOM_ALPHABET.length) | 0];
    }
    return code;
  }

  function normalizeRoomCode(raw) {
    return String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);
  }

  function getOrCreatePeerId() {
    const key = 'xiangqi_peer_id_v1';
    try {
      if (typeof sessionStorage !== 'undefined') {
        let id = sessionStorage.getItem(key);
        if (!id) {
          id = 'p_' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
          sessionStorage.setItem(key, id);
        }
        return id;
      }
    } catch (e) {}
    return 'p_' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
  }

  // --- 精简可靠 MQTT-over-WSS 房间连接器 ---
  class XiangqiOnlineClient {
    constructor(options) {
      const opts = options || {};
      this.peerId = opts.peerId || getOrCreatePeerId();
      this.topicPrefix = opts.topicPrefix || TOPIC_PREFIX;
      this.serverIndex = opts.serverIndex || 0;
      this.wsImpl = opts.WebSocketImpl || (typeof WebSocket !== 'undefined' ? WebSocket : null);

      this.ws = null;
      this.roomCode = '';
      this.topic = '';
      this.role = ''; // 'host' | 'guest' | 'spectator'
      this.state = 'idle'; // 'idle' | 'connecting' | 'connected' | 'reconnecting'
      this.manualClose = false;

      this.rxBuffer = new Uint8Array(0);
      this.packetId = 1;
      this.msgCounter = 0;
      this.seenMsgIds = new Set();

      this.pingTimer = null;
      this.reconnectTimer = null;
      this.connectTimeoutTimer = null;
      this.reconnectAttempt = 0;
      this.lastPeerSeenAt = 0;

      // 回调钩子
      this.onStatusChange = opts.onStatusChange || (() => {});
      this.onMessage = opts.onMessage || (() => {});
      this.onError = opts.onError || (() => {});
    }

    getRelayUrl() {
      return RELAY_SERVERS[this.serverIndex % RELAY_SERVERS.length];
    }

    connectRoom(roomCode, role, serverIndex, lockServer) {
      this.disconnect(true);
      this.roomCode = normalizeRoomCode(roomCode);
      if (!this.roomCode || this.roomCode.length < 4) {
        this.onError('房间号至少需要 4 位字母或数字');
        return false;
      }
      this.lockedServer = !!lockServer;
      if (serverIndex !== undefined && serverIndex >= 0 && serverIndex < RELAY_SERVERS.length) {
        this.serverIndex = serverIndex;
      } else {
        this.serverIndex = 0;
      }
      this.role = role || 'guest';
      this.topic = this.topicPrefix + this.roomCode;
      this.manualClose = false;
      this.reconnectAttempt = 0;
      this.seenMsgIds.clear();
      this._openSocket();
      return true;
    }

    _openSocket() {
      if (!this.wsImpl) {
        this.onError('当前浏览器不支持 WebSocket，无法联机');
        return;
      }
      this._clearTimers();
      this._setState(this.reconnectAttempt === 0 ? 'connecting' : 'reconnecting');

      const url = this.getRelayUrl();
      let ws;
      try {
        ws = new this.wsImpl(url, 'mqtt');
      } catch (err) {
        this._scheduleReconnect('连接初始化失败: ' + err.message);
        return;
      }

      this.ws = ws;
      this.rxBuffer = new Uint8Array(0);
      ws.binaryType = 'arraybuffer';

      this.connectTimeoutTimer = setTimeout(() => {
        if (this.state !== 'connected') {
          try { ws.close(); } catch (e) {}
          // 连接超时时（无论房主或未指定节点的访客）自动切换下一个备用中继
          if (!this.lockedServer && RELAY_SERVERS.length > 1) {
            this.serverIndex = (this.serverIndex + 1) % RELAY_SERVERS.length;
          }
          this._scheduleReconnect('连接中继超时，正在切换线路重试…');
        }
      }, 5500);

      ws.onopen = () => {
        if (this.ws !== ws) return;
        const cid = 'xq_' + this.peerId.slice(0, 12) + '_' + Math.random().toString(36).slice(2, 6);
        ws.send(buildConnectPacket(cid, 30));
      };

      ws.onmessage = (ev) => {
        if (this.ws !== ws) return;
        const chunk = new Uint8Array(ev.data);
        const merged = this.rxBuffer.length > 0 ? concatBytes([this.rxBuffer, chunk]) : chunk;
        const parsed = parseMqttFrames(merged);
        this.rxBuffer = parsed.remaining;

        for (let i = 0; i < parsed.packets.length; i++) {
          this._handleMqttPacket(parsed.packets[i]);
        }
      };

      ws.onerror = () => {
        if (this.ws !== ws || this.manualClose) return;
        // onclose 会紧随其后统一处理重连
      };

      ws.onclose = () => {
        if (this.ws !== ws) return;
        this._clearTimers();
        if (this.manualClose) {
          this._setState('idle');
          return;
        }
        this._scheduleReconnect('联机通道断开，正在自动重连…');
      };
    }

    _handleMqttPacket(pkt) {
      if (pkt.type === 2) {
        // CONNACK
        const returnCode = pkt.body.length >= 2 ? pkt.body[1] : 1;
        if (returnCode !== 0) {
          this._scheduleReconnect('中继握手被拒绝 (code=' + returnCode + ')');
          return;
        }
        // 握手成功，立刻订阅房间主题
        this.packetId = (this.packetId % 65530) + 1;
        this.ws.send(buildSubscribePacket(this.packetId, this.topic));
      } else if (pkt.type === 9) {
        // SUBACK — 房间真正就绪！
        clearTimeout(this.connectTimeoutTimer);
        this.connectTimeoutTimer = null;
        this.reconnectAttempt = 0;
        this._setState('connected');
        this._startKeepAlive();
      } else if (pkt.type === 3) {
        // PUBLISH
        const body = pkt.body;
        if (body.length < 2) return;
        const topicLen = (body[0] << 8) | body[1];
        let pos = 2 + topicLen;
        const qos = (pkt.flags >> 1) & 0x03;
        if (qos > 0) pos += 2; // 跳过 QoS 1/2 的 Packet Identifier
        if (pos > body.length) return;

        const payloadText = bytesToStr(body.subarray(pos));
        let msg;
        try {
          msg = JSON.parse(payloadText);
        } catch (e) {
          return;
        }
        if (!msg || typeof msg !== 'object') return;
        // 忽略自己发出的回环消息
        if (msg.senderId === this.peerId) return;
        // 消息幂等去重
        if (msg.msgId) {
          const dedupKey = msg.senderId + ':' + msg.msgId;
          if (this.seenMsgIds.has(dedupKey)) return;
          this.seenMsgIds.add(dedupKey);
          if (this.seenMsgIds.size > 400) {
            const first = this.seenMsgIds.values().next().value;
            this.seenMsgIds.delete(first);
          }
        }
        this.lastPeerSeenAt = Date.now();
        this.onMessage(msg);
      }
      // type === 13 为 PINGRESP，静默接收即可
    }

    _startKeepAlive() {
      clearInterval(this.pingTimer);
      this.pingTimer = setInterval(() => {
        if (this.ws && this.ws.readyState === 1) {
          try { this.ws.send(buildPingReqPacket()); } catch (e) {}
        }
      }, 22000);
    }

    _scheduleReconnect(reason) {
      if (this.manualClose) return;
      this._clearTimers();
      this.reconnectAttempt++;
      this._setState('reconnecting', reason);
      const delay = Math.min(8000, 900 * Math.pow(1.4, Math.min(this.reconnectAttempt - 1, 6)));
      this.reconnectTimer = setTimeout(() => {
        if (!this.manualClose) this._openSocket();
      }, delay);
    }

    _clearTimers() {
      if (this.pingTimer) { clearInterval(this.pingTimer); this.pingTimer = null; }
      if (this.reconnectTimer) { clearTimeout(this.reconnectTimer); this.reconnectTimer = null; }
      if (this.connectTimeoutTimer) { clearTimeout(this.connectTimeoutTimer); this.connectTimeoutTimer = null; }
    }

    _setState(nextState, note) {
      this.state = nextState;
      this.onStatusChange(nextState, note || '');
    }

    send(type, payload) {
      if (!this.ws || this.ws.readyState !== 1 || this.state !== 'connected') {
        return false;
      }
      const msg = Object.assign({}, payload || {}, {
        type,
        senderId: this.peerId,
        room: this.roomCode,
        msgId: ++this.msgCounter,
        ts: Date.now(),
      });
      try {
        this.ws.send(buildPublishPacket(this.topic, JSON.stringify(msg)));
        return true;
      } catch (e) {
        return false;
      }
    }

    disconnect(silent) {
      this.manualClose = true;
      this._clearTimers();
      if (this.ws) {
        try {
          if (this.ws.readyState === 1) this.ws.send(buildDisconnectPacket());
          this.ws.close();
        } catch (e) {}
        this.ws = null;
      }
      this.roomCode = '';
      this.topic = '';
      if (!silent) {
        this._setState('idle');
      } else {
        this.state = 'idle';
      }
    }
  }

  const exported = {
    RELAY_SERVERS,
    QUICK_PHRASES,
    XiangqiOnlineClient,
    generateRoomCode,
    normalizeRoomCode,
    getOrCreatePeerId,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
  } else {
    root.XiangqiOnline = exported;
  }
})(typeof self !== 'undefined' ? self : this);
