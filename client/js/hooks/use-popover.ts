import {computed, onBeforeUnmount, onMounted, ref, watch, type Ref} from "vue";
import {hasVirtualKeyboard} from "../helpers/device";
import {useStore} from "../store";

/** Gap between a popover and its anchor, and the margin it keeps off screen edges. */
export const GAP = 6;
export const EDGE = 8;

type Root = Ref<HTMLElement | null | undefined>;
type Anchor = () => HTMLElement | null;

/**
 * What every popover hung off a button does: a press outside closes it (the
 * button is left to its own click, which toggles), and when it goes the
 * keyboard returns to the button.
 */
export function usePopover(root: Root, anchor: Anchor, close: () => void): void {
	const onPress = (event: MouseEvent) => {
		const target = event.target as Node;

		if (root.value && !root.value.contains(target) && !anchor()?.contains(target)) {
			close();
		}
	};

	// Capture: the Mac app's window-drag script (Tauri's drag region,
	// helpers/shell.ts macDragRegion) stops a press on the header from
	// bubbling, and that press must still close the popover.
	onMounted(() => document.addEventListener("mousedown", onPress, true));
	onBeforeUnmount(() => {
		document.removeEventListener("mousedown", onPress, true);

		if (root.value?.contains(document.activeElement)) {
			anchor()?.focus();
		}
	});
}

/**
 * A popover that is a sheet along the chat pane's bottom edge on a
 * touch-primary device or in a window as narrow as the phone layout.
 * `place` gives its style beside the anchor; `reposition` applies it.
 */
export function useSheetPopover(
	root: Root,
	anchor: Anchor,
	close: () => void,
	place: (rect: DOMRect, el: HTMLElement) => Record<string, string>
) {
	const store = useStore();
	const narrowQuery = window.matchMedia("(max-width: 479px)");
	const narrow = ref(narrowQuery.matches);
	const phone = computed(() => hasVirtualKeyboard() || narrow.value);
	const style = ref<Record<string, string>>({});

	const onNarrow = () => {
		narrow.value = narrowQuery.matches;
	};

	const reposition = () => {
		if (phone.value) {
			// Docked to the chat pane, not the screen: on a tablet the
			// sidebar beside the chat stays clear of it.
			const pane = document.getElementById("chat")?.getBoundingClientRect();
			style.value = pane
				? {
						left: `${Math.round(Math.max(0, pane.left))}px`,
						right: `${Math.round(Math.max(0, window.innerWidth - pane.right))}px`,
				  }
				: {};
			return;
		}

		const rect = anchor()?.getBoundingClientRect();

		if (root.value && rect) {
			style.value = place(rect, root.value);
		}
	};

	usePopover(root, anchor, close);
	// The sidebar opening (a swipe, the menu button) is somewhere else to
	// be: the sheet would otherwise stay over it.
	watch(
		() => store.state.sidebarOpen,
		(open) => open && close()
	);
	onMounted(() => {
		window.addEventListener("resize", reposition);
		narrowQuery.addEventListener("change", onNarrow);
	});
	onBeforeUnmount(() => {
		window.removeEventListener("resize", reposition);
		narrowQuery.removeEventListener("change", onNarrow);
	});

	return {phone, style, reposition};
}

/** `left` kept on screen, and the edge next to the anchor: its top when `over`. */
export function besideAnchor(rect: DOMRect, el: HTMLElement, left: number, over: boolean) {
	const max = Math.max(EDGE, window.innerWidth - el.offsetWidth - EDGE);

	return {
		left: `${Math.round(Math.min(Math.max(left, EDGE), max))}px`,
		...(over
			? {bottom: `${Math.round(window.innerHeight - rect.top + GAP)}px`}
			: {top: `${Math.round(rect.bottom + GAP)}px`}),
	};
}
