import { io, Socket } from 'socket.io-client';
import { useUserStore } from '@/stores/user';
import { useEcontractNotificationStore } from '@/stores/econtractNotification';

let socket: Socket | null = null;

export function connectSocket() {
  const userStore = useUserStore();
  if (!userStore.token) return null;
  if (socket?.connected) return socket;

  // 旧实例存在但未连上（连接中/半开）时先释放，避免泄漏与监听重复注册
  socket?.disconnect();
  const baseURL = (import.meta as any).env?.VITE_API_BASE_URL || '';
  socket = io(`${baseURL}/events`, {
    auth: { token: `Bearer ${userStore.token}` },
    transports: ['websocket', 'polling'],
  });

  socket.on('connect', () => {
    console.log('websocket connected');
  });

  socket.on('disconnect', () => {
    console.log('websocket disconnected');
  });

  socket.on('dashboard:update', (payload) => {
    console.log('dashboard update', payload);
  });

  socket.on('status:change', (payload) => {
    console.log('status change', payload);
  });

  // 电子合同站内通知（需规 05 FR-P3-02）：推送即顶栏徽标 +1，复用本连接不新建
  socket.on('econtract:notification', () => {
    useEcontractNotificationStore().bump(1);
  });

  return socket;
}

export function disconnectSocket() {
  socket?.disconnect();
  socket = null;
}

export function getSocket() {
  return socket;
}
