import type { RouteDef, ScreenContext, Screen, UiNode } from "../protocol";

type Price = { id: string; productId: string; unitAmount: number | null; interval: string | null; trialPeriodDays: number | null };
type Product = { id: string; name: string };

function createPricing(ctx: ScreenContext): Screen {
  let loaded = false;
  let busy = false;
  let prices: Price[] = [];
  let products: Product[] = [];

  const card = (
    fallbackName: string,
    fallbackPrice: number,
    features: string[],
  ): UiNode[] => {
    const plan = products.find((p) => p.name === fallbackName);
    const price = prices.find((p) => p.productId === plan?.id);
    const name = plan?.name || fallbackName;
    const amount = price?.unitAmount || fallbackPrice;
    const interval = price?.interval || "month";
    const trialDays = price?.trialPeriodDays || 7;
    const priceId = price?.id;
    return [
      { role: "heading", name },
      { role: "paragraph", name: `with ${trialDays} day free trial` },
      { role: "paragraph", name: `$${amount / 100} per user / ${interval}` },
      { role: "list", children: features.map((f) => ({ role: "listitem", name: f })) },
      {
        role: "button",
        name: busy ? "Loading..." : "Get Started",
        onTap: () => {
          if (busy || !priceId) return;
          busy = true;
          return ctx.track(
            (async () => {
              try {
                const res = await ctx.api.startCheckout({ priceId });
                ctx.navigate(res.url);
              } finally {
                busy = false;
              }
            })(),
          );
        },
      },
    ];
  };

  return {
    async load() {
      await ctx.track(
        (async () => {
          try {
            const [p, pr] = await Promise.all([ctx.api.listPrices(), ctx.api.listProducts()]);
            prices = p.prices;
            products = pr.products;
          } catch {
            // The web page would fail to render; the phone shows the web's own default plans instead.
          }
          loaded = true;
        })(),
      );
    },
    view(): UiNode[] {
      if (!loaded) return [];
      return [
        ...card("Base", 800, ["Unlimited Usage", "Unlimited Workspace Members", "Email Support"]),
        ...card("Plus", 1200, ["Everything in Base, and:", "Early Access to New Features", "24/7 Support + Slack Access"]),
      ];
    },
  };
}

export const pricingRoute: RouteDef = { pattern: "/pricing", create: createPricing };
