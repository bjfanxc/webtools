<script setup lang="ts">
import zhCn from 'element-plus/es/locale/lang/zh-cn';
import AppHeader from '@/components/layout/AppHeader.vue';
import AppFooter from '@/components/layout/AppFooter.vue';
import RegionDetail from '@/components/region/RegionDetail.vue';
</script>

<template>
  <el-config-provider :locale="zhCn">
    <div class="app-shell">
      <AppHeader />
      <main class="app-main">
        <router-view />
      </main>
      <AppFooter />
      <RegionDetail />
    </div>
  </el-config-provider>
</template>
