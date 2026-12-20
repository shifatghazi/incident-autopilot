import { HttpError, traceOf, type ServiceContext, type ShopServiceName } from '@autopilot/common';

/**
 * Business logic of the six shop services. Deliberately small: the interesting
 * part is how failures propagate between them.
 *
 *   loadgen -> gateway -> checkout -> cart
 *                                  -> inventory
 *                                  -> payments -> bank (external)
 */

interface ServiceDef {
  /** Concurrent requests one replica can work on before requests queue. */
  slotsPerReplica?: number;
  register: (ctx: ServiceContext) => void;
}

interface OrderItem {
  sku: string;
  qty: number;
  price: number;
  discountCode?: string;
}

const PRODUCTS = [
  { sku: 'KB-001', name: 'Mechanical keyboard', price: 89 },
  { sku: 'MS-002', name: 'Wireless mouse', price: 39 },
  { sku: 'MN-003', name: '27in monitor', price: 279 },
  { sku: 'HD-004', name: 'USB-C hub', price: 45 },
  { sku: 'CM-005', name: 'Webcam', price: 69 },
];

const gateway: ServiceDef = {
  register(ctx) {
    ctx.router.get('/api/products', async (req) => ctx.call('inventory', '/products', { ctx: traceOf(req), timeoutMs: 1000 }));
    ctx.router.post('/api/checkout', async (req) => {
      const t = traceOf(req);
      const order = await ctx.call('checkout', '/checkout', { ctx: t, body: req.body, timeoutMs: 3000 });
      return { status: 201, body: order };
    });
  },
};

const checkout: ServiceDef = {
  slotsPerReplica: 2,
  register(ctx) {
    // Config value; the config-error scenario deploys a wrong one.
    const paymentsUrl = process.env.PAYMENTS_URL;
    ctx.router.post('/checkout', async (req) => {
      const t = traceOf(req);
      const userId: string = req.body?.userId ?? 'anon';
      await ctx.work(100); // pricing, tax, fraud rules...
      const cart = await ctx.call('cart', `/cart/${userId}`, { ctx: t, timeoutMs: 800 });
      await ctx.call('inventory', '/reserve', { ctx: t, body: { items: cart.items }, timeoutMs: 800 });
      const total = cart.items.reduce((s: number, i: OrderItem) => s + i.price * i.qty, 0);
      const payment = await ctx.call('payments', '/charge', {
        ctx: t,
        body: { userId, amount: total, items: cart.items },
        timeoutMs: 1500,
        baseUrl: paymentsUrl,
      });
      return { orderId: `ord_${Date.now().toString(36)}`, total, paymentId: payment.paymentId };
    });
  },
};

const cart: ServiceDef = {
  register(ctx) {
    ctx.router.get('/cart/:userId', async (req) => {
      const seed = [...req.params.userId].reduce((a, c) => a + c.charCodeAt(0), 0);
      const n = 1 + (seed % 3);
      const items: OrderItem[] = [];
      for (let i = 0; i < n; i++) {
        const p = PRODUCTS[(seed + i) % PRODUCTS.length];
        items.push({ sku: p.sku, qty: 1 + ((seed + i) % 2), price: p.price, ...((seed + i) % 5 < 2 ? { discountCode: 'WINTER10' } : {}) });
      }
      await new Promise((r) => setTimeout(r, 5));
      return { userId: req.params.userId, items };
    });
  },
};

const inventory: ServiceDef = {
  register(ctx) {
    if (ctx.version === '2.1.0') {
      // Bug shipped in 2.1.0: the new release expects a config key that was never added.
      setTimeout(() => {
        ctx.log('error', 'Error: missing required config INVENTORY_DB_SCHEMA_V2 — refusing to start (inventory 2.1.0)');
        setTimeout(() => process.exit(1), 300);
      }, 1500);
    }
    ctx.router.get('/products', () => PRODUCTS);
    ctx.router.post('/reserve', async (req) => {
      await new Promise((r) => setTimeout(r, 10));
      const items: OrderItem[] = req.body?.items ?? [];
      return { reserved: items.map((i) => i.sku) };
    });
  },
};

const payments: ServiceDef = {
  register(ctx) {
    ctx.router.post('/charge', async (req) => {
      const t = traceOf(req);
      const items: OrderItem[] = req.body?.items ?? [];
      let amount: number = req.body?.amount ?? 0;
      if (ctx.version === '1.4.0') {
        // Regression shipped in 1.4.0: new discount lookup assumes every code exists in a table that was never populated.
        const discounts: Record<string, { amount: number }> = {};
        for (const i of items) {
          if (i.discountCode) {
            try {
              amount -= (discounts[i.discountCode] as unknown as { amount: number }).amount;
            } catch {
              throw new HttpError(500, "TypeError: Cannot read properties of undefined (reading 'amount') at applyDiscount (payments/discounts.ts:42)");
            }
          }
        }
      } else {
        for (const i of items) if (i.discountCode) amount *= 0.9;
      }
      const auth = await ctx.call('bank', '/authorize', { ctx: t, body: { amount }, timeoutMs: 1000 }).catch((e: HttpError) => {
        if (/timeout/.test(e.message)) throw new HttpError(504, `upstream bank timeout: card authorization took longer than 1000ms`);
        throw e;
      });
      return { paymentId: auth.authId, amount };
    });
  },
};

const bank: ServiceDef = {
  register(ctx) {
    ctx.router.post('/authorize', async () => {
      await new Promise((r) => setTimeout(r, 30 + Math.random() * 40));
      return { authId: `auth_${Math.random().toString(36).slice(2, 10)}`, approved: true };
    });
  },
};

export const services: Record<ShopServiceName, ServiceDef> = { gateway, checkout, cart, inventory, payments, bank };
