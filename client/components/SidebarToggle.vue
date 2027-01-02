<template>
	<button class="lt" :aria-label="label" @click="store.commit('toggleSidebar')" />
</template>

<script setup lang="ts">
import {computed} from "vue";
import {useStore} from "../js/store";
import {useI18n} from "../js/i18n";

const store = useStore();
const {t} = useI18n();
const label = computed(() => t("sidebar.toggle"));
</script>
