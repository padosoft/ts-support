import { memo } from "react";

/**
 * `React.memo` that keeps the wrapped component's own call signature.
 *
 * `memo()` returns `NamedExoticComponent<ComponentProps<C>>`, and
 * `ComponentProps` collapses a generic component's type parameters (a
 * `<T extends FieldValues>(props: Props<T>) => ...` becomes `Props<FieldValues>`),
 * which makes invariant props such as react-hook-form's `Control<T>` fail to
 * type-check at the call site. Returning `Component & NamedExoticComponent`
 * keeps the original (generic) signature first, so inference still works.
 */
export const genericMemo = <
	// biome-ignore lint/suspicious/noExplicitAny: required for HOC type inference — no other solution without losing prop assignability
	Component extends React.FunctionComponent<any>,
	Props = React.ComponentProps<Component>,
>(
	component: Component,
	propsAreEqual?: (
		prevProps: React.PropsWithChildren<Props>,
		nextProps: React.PropsWithChildren<Props>,
	) => boolean,
): Component & React.NamedExoticComponent<Props> =>
	// Structural cast to a concrete target type: `memo` always returns an exotic
	// component that is callable with the same props as the wrapped one.
	memo(component, propsAreEqual) as unknown as Component &
		React.NamedExoticComponent<Props>;
