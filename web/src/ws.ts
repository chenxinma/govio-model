/**
 * `/ws` 客户端：ws(s)://location.host/ws（dev 由 vite 插件 attach 到同源 httpServer）。
 * onopen 发 hello；send/onMessage 是 store 与组件的唯一通道。
 * 消息契约单一来源：shared/ws-protocol.ts。
 */
import type { WSClientMessage, WSServerMessage } from "../../shared/ws-protocol.ts";

const RECONNECT_DELAY_MS = 1000;

let socket: WebSocket | null = null;
let reconnectTimer: number | undefined;
const messageHandlers = new Set<(msg: WSServerMessage) => void>();
const statusHandlers = new Set<(connected: boolean) => void>();

function wsUrl(): string {
  const proto = location.protocol === "https:" ? "wss" : "ws";
  return `${proto}://${location.host}/ws`;
}

/** 断连后退避重连；同一时刻最多一个定时器 */
function scheduleReconnect(): void {
  if (reconnectTimer !== undefined) return;
  reconnectTimer = window.setTimeout(() => {
    reconnectTimer = undefined;
    connect();
  }, RECONNECT_DELAY_MS);
}

/** 建连（幂等）：重复调用不会开第二条连接 */
export function connect(): void {
  if (socket) return;
  const ws = new WebSocket(wsUrl());
  socket = ws;
  ws.onopen = () => {
    if (reconnectTimer !== undefined) {
      window.clearTimeout(reconnectTimer);
      reconnectTimer = undefined;
    }
    send({ type: "hello" });
    for (const cb of statusHandlers) cb(true);
  };
  ws.onmessage = (ev: MessageEvent<string>) => {
    let msg: WSServerMessage;
    try {
      msg = JSON.parse(ev.data) as WSServerMessage;
    } catch {
      return; // 容忍坏帧：协议纪律是客户端不崩
    }
    for (const cb of messageHandlers) cb(msg);
  };
  ws.onclose = () => {
    if (socket === ws) socket = null;
    for (const cb of statusHandlers) cb(false);
    scheduleReconnect();
  };
  ws.onerror = () => {
    ws.close();
  };
}

export function send(msg: WSClientMessage): void {
  if (socket && socket.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify(msg));
  }
}

/** 订阅服务端消息，返回退订函数 */
export function onMessage(cb: (msg: WSServerMessage) => void): () => void {
  messageHandlers.add(cb);
  return () => messageHandlers.delete(cb);
}

/** 订阅连接状态，返回退订函数 */
export function onStatus(cb: (connected: boolean) => void): () => void {
  statusHandlers.add(cb);
  return () => statusHandlers.delete(cb);
}