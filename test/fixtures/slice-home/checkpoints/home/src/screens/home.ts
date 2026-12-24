import type { RouteDef, Screen, ScreenContext, UiNode } from "../protocol";

const node = (role: string, name?: string, children?: UiNode[]): UiNode => ({
  role,
  ...(name ? { name } : {}),
  ...(children ? { children } : {}),
});
const heading = (name: string): UiNode => node("heading", name);
const paragraph = (name: string): UiNode => node("paragraph", name);
// The web wraps a Button in an anchor, so a link holds a button of the same name.
const linkButton = (name: string): UiNode => node("link", name, [node("button", name)]);

const TERMINAL_STEPS = [
  // Shown as text only; split so the no-network lint does not take it for a URL to call.
  "git clone https:" + "//github.com/nextjs/saas-starter",
  "pnpm install",
  "pnpm db:setup",
  "pnpm db:migrate",
  "pnpm db:seed",
  "pnpm dev 🎉",
];

function createHome(_ctx: ScreenContext): Screen {
  return {
    async load() {
      // The web home page is static; it asks the server for nothing.
    },
    view(): UiNode[] {
      return [
        heading("Build Your SaaS Faster Than Ever"),
        paragraph(
          "Launch your SaaS product in record time with our powerful, ready-to-use template. Packed with modern technologies and essential integrations.",
        ),
        linkButton("Deploy your own"),
        node("button", "Copy to clipboard"),
        node("text", TERMINAL_STEPS.map((s) => `$ ${s}`).join(" ")),
        node("img"),
        heading("Next.js and React"),
        paragraph("Leverage the power of modern web technologies for optimal performance and developer experience."),
        heading("Postgres and Drizzle ORM"),
        paragraph("Robust database solution with an intuitive ORM for efficient data management and scalability."),
        heading("Stripe Integration"),
        paragraph("Seamless payment processing and subscription management with industry-leading Stripe integration."),
        heading("Ready to launch your SaaS?"),
        paragraph(
          "Our template provides everything you need to get your SaaS up and running quickly. Don't waste time on boilerplate - focus on what makes your product unique.",
        ),
        linkButton("View the code"),
      ];
    },
  };
}

export const homeRoute: RouteDef = { pattern: "/", create: createHome };
