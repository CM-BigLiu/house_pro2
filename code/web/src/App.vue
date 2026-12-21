<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import AppSidebar from './components/Layout/AppSidebar.vue';
import AppHeader from './components/Layout/AppHeader.vue';

const route = useRoute();
/** 登录页与 meta.public 公开页（如 H5 签署页）不套管理端布局 */
const isStandalone = computed(() => route.path === '/login' || !!route.meta.public);
const sidebarOpen = ref(false);

watch(() => route.fullPath, () => {
  sidebarOpen.value = false;
});
</script>

<template>
  <div class="app">
    <template v-if="!isStandalone">
      <a class="skip-link" href="#main-content">跳到主内容</a>
      <AppSidebar :open="sidebarOpen" @close="sidebarOpen = false" />
      <button
        v-if="sidebarOpen"
        type="button"
        class="sidebar-backdrop"
        aria-label="关闭导航菜单"
        @click="sidebarOpen = false"
      />
      <div class="main">
        <AppHeader @toggle-sidebar="sidebarOpen = !sidebarOpen" />
        <main id="main-content" class="content" tabindex="-1">
          <router-view v-slot="{ Component }">
            <component :is="Component" :key="route.fullPath" />
          </router-view>
        </main>
      </div>
    </template>
    <!-- 修复 R3-3：standalone 分支补 key，同路由不同 token（如换签署链接）时组件重挂载，
         避免 H5 签署页停留在上一个 token 的失败态 -->
    <router-view v-else :key="route.fullPath" />
  </div>
</template>

<style scoped lang="scss">
.app {
  display: flex;
  min-height: 100vh;
}
.main {
  flex: 1;
  min-width: 0;
  margin-left: var(--sidebar-width);
  display: flex;
  flex-direction: column;
  min-height: 100vh;
}
.content {
  flex: 1;
  padding: 22px 24px 40px;
  overflow: auto;
}
.skip-link {
  position: fixed;
  top: 8px;
  left: 8px;
  z-index: 1000;
  padding: 8px 12px;
  border-radius: var(--radius-sm);
  background: #fff;
  color: var(--primary);
  box-shadow: var(--shadow-md);
  transform: translateY(-160%);
  transition: transform 0.15s;
}
.skip-link:focus { transform: translateY(0); }
.sidebar-backdrop { display: none; }

@media (max-width: 768px) {
  .main { margin-left: 0; }
  .sidebar-backdrop {
    display: block;
    position: fixed;
    inset: 0;
    z-index: 45;
    width: 100%;
    height: 100%;
    padding: 0;
    background: rgba(15, 23, 42, 0.5);
    backdrop-filter: blur(2px);
  }
}
</style>
