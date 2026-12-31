<script setup lang="ts">
import zhCn from 'element-plus/es/locale/lang/zh-cn';
import AppHeader from '@/components/layout/AppHeader.vue';
import AppFooter from '@/components/layout/AppFooter.vue';
import BackToTop from '@/components/common/BackToTop.vue';
import RegionDetail from '@/components/region/RegionDetail.vue';
</script>

<template>
  <el-config-provider :locale="zhCn">
    <div class="app-shell">
      <AppHeader />
      <main class="app-main" tabindex="-1">
        <router-view />
      </main>
      <AppFooter />
      <BackToTop />
      <RegionDetail />
    </div>
  </el-config-provider>
</template>
