import { createApp } from 'vue';
import { createPinia } from 'pinia';
// Element Plus 组件由 unplugin-vue-components 按需引入（模板中的 el-* 自动解析并带样式）；
// 仅需手动引入全局指令式调用的 ElMessage 样式与基础 CSS 变量。
import 'element-plus/theme-chalk/base.css';
import 'element-plus/theme-chalk/el-message.css';
import '@/assets/styles/index.scss';
import App from './App.vue';
import router from './router';

const app = createApp(App);

app.use(createPinia());
app.use(router);

app.mount('#app');
