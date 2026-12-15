import type { Theme } from 'vitepress';
import DefaultTheme from 'vitepress/theme';
import LiveExample from './components/LiveExample.vue';
import BlPlayground from './components/BlPlayground.vue';
import BlExercise from './components/BlExercise.vue';
import BlFold from './components/BlFold.vue';
import { installTooltips, vTip } from './tooltip';
import './style.css';

export default {
  extends: DefaultTheme,
  enhanceApp({ app }) {
    app.component('LiveExample', LiveExample);
    app.component('BlPlayground', BlPlayground);
    app.component('BlExercise', BlExercise);
    app.component('BlFold', BlFold);
    app.directive('tip', vTip);
    if (typeof window !== 'undefined') installTooltips();
  },
} satisfies Theme;
