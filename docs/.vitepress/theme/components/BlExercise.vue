<script setup lang="ts">
// <BlExercise src="tutorials/camera/1-follow">task, hint and solution</BlExercise>: a live example
// in the page whose code dialog carries the check, the task, the hint and the solution (the slot)
// in the panel under the preview. When the tutorial's checks.ts has a check for it, its status line
// turns to "Done" once the running example passes.
import { computed, ref } from 'vue';
import { checkOf } from '../exercises';
import LiveExample from './LiveExample.vue';

const props = defineProps<{ src: string }>();
const check = computed(() => checkOf(props.src));
const done = ref(false);
</script>

<template>
  <section class="bl-exercise" :data-exercise="src" :data-done="check ? String(done) : undefined">
    <LiveExample
      :src="src"
      :solution="`${src}.solution`"
      :check="check"
      label="Open exercise"
      @done="done = $event"
    >
      <template #aside>
        <p v-if="check" class="bl-exercise__status" :class="{ 'is-done': done }" role="status">
          <span class="ms bl-exercise__mark" :class="{ filled: done }" aria-hidden="true">{{
            done ? 'check_circle' : 'schedule'
          }}</span>
          <strong>{{ done ? 'Done' : 'Checking' }}</strong>
          <span class="bl-exercise__goal">{{ check.goal }}</span>
        </p>
        <slot />
      </template>
    </LiveExample>
  </section>
</template>

<style scoped>
.bl-exercise {
  margin: 24px 0 40px;
}
/* A tile on the panel: the check's state, then what it waits for. */
.bl-exercise__status {
  display: flex;
  align-items: center;
  gap: 10px;
  margin: 0 0 16px;
  padding: 10px 14px;
  border-radius: 12px;
  background: var(--sch);
  color: var(--on-sv);
  font-size: 13px;
  line-height: 1.45;
  transition:
    background-color 0.2s var(--ease),
    color 0.2s var(--ease);
}
.bl-exercise__status strong {
  flex: none;
  color: var(--on-surface);
  font-weight: 600;
}
.bl-exercise__mark {
  font-size: 20px;
  color: var(--on-sv);
}
.bl-exercise__status.is-done {
  background: var(--pc);
  color: var(--on-pc);
}
.bl-exercise__status.is-done strong,
.bl-exercise__status.is-done .bl-exercise__mark {
  color: var(--on-pc);
}
</style>
