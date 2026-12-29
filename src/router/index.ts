import { createRouter, createWebHistory } from 'vue-router';
import RegionOverview from '@/views/RegionOverview.vue';

const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes: [
    {
      path: '/',
      name: 'overview',
      component: RegionOverview,
      meta: { title: '中国行政区划查询 · 全景展示平台' },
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