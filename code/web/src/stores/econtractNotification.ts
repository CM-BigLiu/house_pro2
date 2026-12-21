import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import { getUnreadNotificationCount } from '@/api/econtract';
import { getTodos } from '@/api/dashboard';
import { useUserStore } from '@/stores/user';

/**
 * 顶栏通知闭环（需规 05 §3 FR-P3-02）：
 * - unreadCount：电子合同未读数，socket 推送 `econtract:notification` 时 bump(+1)，已读后 refresh 校准
 * - todoCount：通用待办数（dashboard 无 todoCount 字段，登录时取 getTodos 全量长度作为基线）
 * - badgeTotal：Bell 徽标聚合值（待办数 + 电子合同未读数）
 */
export const useEcontractNotificationStore = defineStore('econtractNotification', () => {
  const unreadCount = ref(0);
  const todoCount = ref(0);
  const badgeTotal = computed(() => todoCount.value + unreadCount.value);

  /** 登录后取基线；已读/全部已读后校准（防多端与丢事件漂移）。两来源独立容错，失败保持原值。
   *  D3 修复：未登录不发请求（消除登录页/公开页 401 噪声），并复位计数 */
  async function refresh() {
    if (!useUserStore().isLoggedIn) {
      unreadCount.value = 0;
      todoCount.value = 0;
      return;
    }
    try {
      const res = await getUnreadNotificationCount();
      unreadCount.value = res.count;
    } catch {
      // 错误提示由响应拦截器统一处理
    }
    try {
      const todos = await getTodos({ all: true });
      todoCount.value = Array.isArray(todos) ? todos.length : 0;
    } catch {
      // 同上
    }
  }

  /** socket 推送通知时本地增减（下限 0） */
  function bump(delta: number) {
    unreadCount.value = Math.max(0, unreadCount.value + delta);
  }

  /** 登出 / 布局卸载时归零，避免跨账号残留 */
  function reset() {
    unreadCount.value = 0;
    todoCount.value = 0;
  }

  return { unreadCount, todoCount, badgeTotal, refresh, bump, reset };
});
