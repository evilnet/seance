<template>
	<span class="preview-size">({{ previewSize }})</span>
</template>

<script setup lang="ts">
import friendlysize from "../js/helpers/friendlysize";

const props = defineProps({
	size: {type: Number, required: true},
});

const previewSize = friendlysize(props.size);
</script>
