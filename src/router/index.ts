import { createRouter, createWebHistory } from 'vue-router';

const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes: [
    {
      path: '/',
      name: 'overview',
      component: () => import('@/views/RegionOverview.vue'),
      meta: { title: '中国行政区划查询 · 全景展示平台' },
    },
    {
      path: '/map',
      name: 'region-map',
      component: () => import('@/views/RegionMapView.vue'),
      meta: { title: '行政区划地图 · 中国行政区划查询' },
    },
    {
      path: '/versions',
      name: 'version-admin',
      component: () => import('@/views/VersionAdmin.vue'),
      meta: { title: '版本管理 · 中国行政区划查询' },
    },
    {
      path: '/compare',
      name: 'version-compare',
      component: () => import('@/views/VersionCompare.vue'),
      meta: { title: '历史版本比较 · 中国行政区划查询' },
    },
    {
      path: '/quality',
      name: 'data-quality',
      component: () => import('@/views/DataQuality.vue'),
      meta: { title: '数据说明与质量报告 · 中国行政区划查询' },
    },
    {
      path: '/:pathMatch(.*)*',
      redirect: '/',
    },
  ],
});

router.afterEach((to) => {
  const title = to.meta.title as string | undefined;
  if (title) document.title = title;
});

export default router;
