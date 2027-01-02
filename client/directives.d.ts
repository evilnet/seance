import type {Directive} from "vue";

declare module "vue" {
	interface GlobalDirectives {
		vBackdrop: Directive;
		vSwitch: Directive;
	}
}
