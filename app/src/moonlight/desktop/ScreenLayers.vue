<script setup lang="ts">
import {
  Folder,
  Heart,
  Image,
  Mail,
  Music,
  Compass,
  MessageCircle,
  PanelsTopLeft,
  Grid2X2,
  Wifi,
  BatteryFull,
} from '@lucide/vue'
defineProps<{ mode: 'Windows 11' | 'macOS'; side: 'Left' | 'Right' | 'Off'; bar: boolean }>()
const icons = [Compass, Mail, Image, Heart, Music, MessageCircle, PanelsTopLeft]
</script>
<template>
  <div class="layers" aria-hidden="true" :class="{ mac: mode === 'macOS' }">
    <div v-if="mode === 'macOS'" class="menu">
      <b>◆&emsp; Finder</b>&emsp; File&emsp; Edit&emsp; View&emsp; Go&emsp; Window&emsp; Help
      <span><BatteryFull /><Wifi />10:24</span>
    </div>
    <div v-if="side !== 'Off'" class="folders" :class="{ right: side === 'Right' }">
      <div v-for="name in ['Projects', 'Photos', 'Music']" :key="name"><Folder />{{ name }}</div>
    </div>
    <div v-if="bar" class="apps">
      <Grid2X2 v-if="mode === 'Windows 11'" class="start" />
      <component :is="icon" v-for="(icon, i) in icons" :key="i" class="app" />
      <span v-if="mode === 'Windows 11'">⌃<Wifi /><BatteryFull />10:24</span>
    </div>
  </div>
</template>
<style scoped>
.layers {
  position: absolute;
  inset: 0;
  pointer-events: none;
  container-type: inline-size;
  color: white;
  font:
    500 1cqw/1.25 system-ui,
    sans-serif;
}
.menu,
.apps {
  display: flex;
  align-items: center;
  position: absolute;
  background: #101421bd;
  backdrop-filter: blur(8px);
  font-size: 1.04cqw;
}
.menu {
  inset: 0 0 auto;
  height: 2.55cqw;
  padding-inline: 1.4cqw;
  white-space: pre;
}
.layers span {
  display: flex;
  gap: 0.68cqw;
  align-items: center;
  position: absolute;
  right: 1.3cqw;
}
.layers span svg.lucide {
  width: 1.37cqw;
  height: 1.37cqw;
}
.folders {
  position: absolute;
  top: 4%;
  left: 1.8%;
  display: grid;
  gap: 1.8cqw;
  text-align: center;
  text-shadow:
    0 1px 3px #000,
    0 0 4px #000;
  font-size: 1.18cqw;
  font-weight: 600;
}
.mac .folders {
  top: 8%;
}
.folders.right {
  left: auto;
  right: 1.8%;
}
.folders svg.lucide {
  display: block;
  margin: auto;
  width: 4.1cqw;
  height: 4.1cqw;
  stroke: #ffe5a0;
  fill: #ffbd45;
  filter: drop-shadow(0 0.15cqw 0.15cqw #0006);
}
.mac .folders svg.lucide {
  stroke: #98e6ff;
  fill: #36b6ff;
}
.apps {
  inset: auto 0 0;
  justify-content: center;
  gap: 1.3cqw;
  height: 4.15cqw;
  box-shadow: inset 0 1px #ffffff20;
}
.apps svg.lucide {
  height: 2.35cqw;
  width: 2.35cqw;
}
.apps .start {
  color: #40bcff;
  fill: currentColor;
}
.app {
  padding: 0.28cqw;
  background: linear-gradient(#69d6ff, #0963f5);
  border-radius: 0.55cqw;
  box-shadow:
    inset 0 0.1cqw #fff7,
    0 0.2cqw 0.35cqw #0005;
}
.app:nth-child(3n) {
  background: linear-gradient(#ffce5d, #ec6826);
}
.app:nth-child(4n) {
  background: linear-gradient(#ff8194, #dc1239);
}
.app:nth-child(5n) {
  background: linear-gradient(#b794ff, #723dea);
}
.app:nth-child(7n) {
  background: linear-gradient(#96e658, #05ad65);
}
.mac .apps {
  inset: auto auto 1.5% 50%;
  transform: translateX(-50%);
  gap: 0.68cqw;
  height: auto;
  border: 1px solid #fff5;
  background: #9193a04d;
  padding: 0.7cqw;
  border-radius: 1.65cqw;
}
.mac .app.lucide {
  border-radius: 1.04cqw;
  width: 3.85cqw;
  height: 3.85cqw;
  padding: 0.61cqw;
}
</style>
