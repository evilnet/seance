<template>
	<li :aria-label="labelText" role="tab" :aria-selected="isActiveRoute" aria-controls="settings">
		<router-link v-slot:default="{navigate, isExactActive}" :to="'/settings/' + to" custom>
			<button
				:class="['icon', className, {active: isExactActive || isActiveRoute}]"
				:aria-label="labelText"
				:title="labelText"
				@click="navigate"
			>
				<span class="tab-label">{{ labelText }}</span>
			</button>
		</router-link>
	</li>
</template>

<script setup lang="ts">
import {computed} from "vue";
import {useRoute} from "vue-router";
import {settingsTabFor} from "../../js/helpers/settingsTabs";

const props = defineProps({
	name: {
		type: String,
		required: true,
	},
	/** The tab's display label (aria-label and title too). Defaults to
	 * `name`, which stays the route identity the active state is
	 * computed from — translation must never overload identity. */
	label: {
		type: String,
		default: undefined,
	},
	className: {
		type: String,
		required: true,
	},
	to: {
		type: String,
		required: true,
	},
});

const route = useRoute();
const isActiveRoute = computed(() => settingsTabFor(route) === props.name);
const labelText = computed(() => props.label ?? props.name);
</script>
