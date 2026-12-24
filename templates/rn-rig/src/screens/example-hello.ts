import type { RouteDef, ScreenContext, Screen, UiNode } from "../protocol";

/** Proves the rig end to end: state, a handler, the generated client. Not part of any real app. */
function createHello(ctx: ScreenContext): Screen {
  let greeting: string | null = null;
  return {
    view(): UiNode[] {
      return [
        { role: "heading", name: "Hello" },
        {
          role: "button",
          name: "Greet",
          onTap: () =>
            ctx.track(
              (async () => {
                const me = await ctx.api.getMyProfile();
                greeting = `Hi, ${me.first_name} ${me.last_name}`;
              })(),
            ),
        },
        ...(greeting ? [{ role: "paragraph", name: greeting }] : []),
      ];
    },
  };
}

export const helloRoute: RouteDef = { pattern: "/hello", create: createHello };
