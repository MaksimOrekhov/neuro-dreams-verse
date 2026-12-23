<script setup lang="ts">
import {
  Phone,
  Compass,
  Music,
  MessageCircle,
  Camera,
  Flashlight,
  Wifi,
  BatteryFull,
  Signal,
} from '@lucide/vue'
defineProps<{ mode: string }>()
</script>
<template>
  <div v-if="mode !== 'Clean'" aria-hidden="true" class="screen">
    <div class="status">
      <span>{{ mode === 'Home' ? '9:41' : '' }}</span><Signal /><Wifi /><BatteryFull />
    </div>
    <template v-if="mode === 'Lock'">
      <small>Monday, June 9</small><time>9:41</time>
      <div class="shortcuts"><Flashlight /><Camera /></div>
    </template>
    <template v-else>
      <div class="dots">● ○ ○</div>
      <div class="dock"><Phone /><Compass /><MessageCircle /><Music /></div>
    </template>
    <i />
  </div>
</template>
<style scoped>
.screen {
  position: absolute;
  inset: 0;
  pointer-events: none;
  color: white;
  text-shadow: 0 1px 6px #0007;
  text-align: center;
  background: linear-gradient(#08051170, transparent 35%, transparent 73%, #08051155);
}
.status,
.dock,
.shortcuts {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.status {
  margin: 5% 9% 0;
  gap: 1cqw;
  font-size: 4cqw;
  font-weight: 650;
}
.status span {
  margin-right: auto;
}
.status svg {
  width: 5cqw;
  height: 5cqw;
}
small,
time {
  position: absolute;
  top: 8%;
  left: 0;
  width: 100%;
  font-size: 5cqw;
  font-weight: 550;
  line-height: 1.1;
}
time {
  top: 11%;
  font-size: var(--clock, 20cqw);
  letter-spacing: -0.055em;
}
.shortcuts,
.dock,
.dots {
  position: absolute;
  bottom: 8cqw;
  left: 8%;
  right: 8%;
}
.shortcuts svg,
.dock svg {
  width: 13cqw;
  height: 13cqw;
  padding: 3cqw;
  border-radius: 50%;
  background: #08051166;
  backdrop-filter: blur(8px);
}
.dock {
  left: 4%;
  right: 4%;
  padding: 4%;
  border-radius: 8cqw;
  background: #ffffff42;
  backdrop-filter: blur(12px);
}
.dock svg {
  width: 17cqw;
  height: 17cqw;
  border-radius: 4cqw;
  background: linear-gradient(#72e889, #16aa54);
}
.dock svg:nth-child(2) {
  background: linear-gradient(#73dcff, #1766ea);
}
.dock svg:last-child {
  background: linear-gradient(#ff89a5, #e82855);
}
.dots {
  bottom: 36cqw;
  font-size: 3cqw;
}
i {
  position: absolute;
  bottom: 2cqw;
  left: 32%;
  width: 36%;
  height: 1.3cqw;
  border-radius: 10px;
  background: white;
}
</style>
