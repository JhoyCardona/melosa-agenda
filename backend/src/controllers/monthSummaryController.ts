import { Response } from 'express';
import { PrismaClient, ItemCategory, OrderStatus, Prisma } from '@prisma/client';
import { AuthRequest } from '../middleware/authMiddleware';
import { minutesToLabel } from '../services/availability';

// "Resumen del mes" for the agenda: every number Melosa may want about one
// month, computed in one pass. A month = orders whose DELIVERY date falls in
// it (same rule as the month calendar), so it matches what she sees there.
//
// Money words used on the screen:
//  - vendido:  total of the confirmed orders (abono or full payment received).
//  - cobrado:  money actually received this month's orders (depositPaid),
//              including what she kept from cancelled orders.
//  - por cobrar: what confirmed orders still owe (total − paid).
//  - sin pagar: total of orders still waiting for any payment (or expired).
// Product, flavor and calendar stats use the month's live orders: every
// status except CANCELLED and EXPIRED (orders that won't be baked).

const prisma = new PrismaClient();

const ORDER_INCLUDE = {
  items: { include: { productDesign: { select: { name: true, category: true } }, variant: { select: { label: true } } } },
} satisfies Prisma.OrderInclude;
type FullOrder = Prisma.OrderGetPayload<{ include: typeof ORDER_INCLUDE }>;
type FullItem = FullOrder['items'][number];

const CONFIRMED = new Set<OrderStatus>([OrderStatus.DEPOSIT_PAID, OrderStatus.FULLY_PAID, OrderStatus.COMPLETED]);
const UNPAID = new Set<OrderStatus>([OrderStatus.AWAITING_PAYMENT, OrderStatus.PENDING_REVIEW, OrderStatus.EXPIRED]);
const NOT_BAKED = new Set<OrderStatus>([OrderStatus.CANCELLED, OrderStatus.EXPIRED]);

const STATUS_LABELS: Record<OrderStatus, string> = {
  PENDING_REVIEW: 'En revisión',
  AWAITING_PAYMENT: 'Esperando pago',
  DEPOSIT_PAID: 'Con abono',
  FULLY_PAID: 'Pagado completo',
  COMPLETED: 'Entregado',
  CANCELLED: 'Cancelado',
  EXPIRED: 'Vencido',
};
const SOURCE_LABELS: Record<string, string> = {
  WEB_PUBLIC: 'Página web (catálogo)',
  WEB_CUSTOM: 'Pedido personalizado (web)',
  MANUAL: 'Creado por Melosa',
};
const WEEKDAYS = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

const num = (d: Prisma.Decimal | number) => Number(d);
const phoneKey = (p: string) => p.replace(/\D/g, '').slice(-10);
const dateStr = (d: Date) => d.toISOString().slice(0, 10);

// Which product line an item belongs to, as shown on the screen.
function lineOf(item: FullItem, order: FullOrder): string {
  if (order.source === 'WEB_CUSTOM') return 'Pedidos personalizados';
  const category = item.productDesign?.category;
  if (!category) return 'Tortas hechas a mano (admin)';
  if (category === ItemCategory.CAKE) return 'Tortas';
  if (category === ItemCategory.ALFAJOR_CAKE) return 'Tortas de alfajor';
  if (category === ItemCategory.ALFAJOR_UNIT) return 'Alfajores en caja';
  if (category === ItemCategory.CUPCAKE) return 'Cupcakes';
  return 'Otros';
}

function sizeOf(item: FullItem): string | null {
  return item.variant?.label ?? item.customSize ?? null;
}

// Tally helper: label → { count, amount }.
class Tally {
  private map = new Map<string, { count: number; amount: number }>();
  add(label: string | null | undefined, count = 1, amount = 0) {
    const key = (label ?? '').trim();
    if (!key) return;
    const prev = this.map.get(key) ?? { count: 0, amount: 0 };
    this.map.set(key, { count: prev.count + count, amount: prev.amount + amount });
  }
  list(limit?: number) {
    const rows = [...this.map.entries()]
      .map(([label, v]) => ({ label, ...v }))
      .sort((a, b) => b.count - a.count || b.amount - a.amount || a.label.localeCompare(b.label, 'es'));
    return limit ? rows.slice(0, limit) : rows;
  }
}

function monthRange(year: number, month: number) {
  return { gte: new Date(Date.UTC(year, month - 1, 1)), lt: new Date(Date.UTC(year, month, 1)) };
}

function percentChange(now: number, before: number): number | null {
  if (before === 0) return null;
  return Math.round(((now - before) / before) * 100);
}

// Headline numbers of a set of orders (also used for the previous month).
function headline(orders: FullOrder[]) {
  const live = orders.filter((o) => o.status !== OrderStatus.CANCELLED);
  const confirmed = orders.filter((o) => CONFIRMED.has(o.status));
  return {
    orders: live.length,
    confirmedOrders: confirmed.length,
    sold: confirmed.reduce((s, o) => s + num(o.totalPrice), 0),
    collected: orders.reduce((s, o) => s + num(o.depositPaid), 0),
  };
}

// GET /orders/month-summary?month=12&year=2026
export async function getMonthSummary(req: AuthRequest, res: Response) {
  const month = Number(req.query.month);
  const year = Number(req.query.year);
  if (!Number.isInteger(month) || month < 1 || month > 12 || !Number.isInteger(year) || year < 2020 || year > 2100) {
    return res.status(400).json({ error: 'month y year son requeridos' });
  }
  const prevMonth = month === 1 ? 12 : month - 1;
  const prevYear = month === 1 ? year - 1 : year;

  try {
    const range = monthRange(year, month);
    // Credit movements dated in this month, Colombia time (UTC-5).
    const creditRange = {
      gte: new Date(range.gte.getTime() + 5 * 3600 * 1000),
      lt: new Date(range.lt.getTime() + 5 * 3600 * 1000),
    };
    const [orders, prevOrders, credits] = await Promise.all([
      prisma.order.findMany({
        where: { deliveryDate: range },
        include: ORDER_INCLUDE,
        orderBy: [{ deliveryDate: 'asc' }, { deliveryStartMinutes: 'asc' }],
      }),
      prisma.order.findMany({ where: { deliveryDate: monthRange(prevYear, prevMonth) }, include: ORDER_INCLUDE }),
      prisma.clientCredit.findMany({ where: { createdAt: creditRange } }),
    ]);

    // Phones that had any order delivered before this month → "clientes que vuelven".
    const phones = [...new Set(orders.map((o) => o.clientPhone))];
    const earlier = phones.length
      ? await prisma.order.findMany({
          where: { deliveryDate: { lt: range.gte }, status: { not: OrderStatus.CANCELLED } },
          select: { clientPhone: true },
        })
      : [];
    const knownBefore = new Set(earlier.map((o) => phoneKey(o.clientPhone)));

    const live = orders.filter((o) => !NOT_BAKED.has(o.status));
    const confirmed = orders.filter((o) => CONFIRMED.has(o.status));
    const now = headline(orders);
    const before = headline(prevOrders);

    // ---------- Money ----------
    const owed = confirmed.reduce((s, o) => s + Math.max(0, num(o.totalPrice) - num(o.depositPaid)), 0);
    const unpaidOrders = orders.filter((o) => UNPAID.has(o.status));
    const unpaidTotal = unpaidOrders.reduce((s, o) => s + num(o.totalPrice), 0);
    const cancelled = orders.filter((o) => o.status === OrderStatus.CANCELLED);
    const keptFromCancelled = cancelled.reduce((s, o) => s + num(o.depositPaid), 0);
    const creditGiven = credits.filter((c) => num(c.amount) > 0).reduce((s, c) => s + num(c.amount), 0);
    const creditUsed = credits.filter((c) => num(c.amount) < 0).reduce((s, c) => s - num(c.amount), 0);

    // ---------- Orders ----------
    const byStatus = new Tally();
    orders.forEach((o) => byStatus.add(STATUS_LABELS[o.status], 1, num(o.totalPrice)));
    const bySource = new Tally();
    orders
      .filter((o) => o.status !== OrderStatus.CANCELLED)
      .forEach((o) => bySource.add(SOURCE_LABELS[o.source] ?? o.source, 1, num(o.totalPrice)));

    // ---------- Products (live orders) ----------
    const byLine = new Tally();
    const byDesign = new Tally();
    const bySize = new Tally();
    const byBizcocho = new Tally();
    const byRelleno = new Tally();
    const byShape = new Tally();
    const byColor = new Tally();
    const byPrint = new Tally();
    let items = 0;
    let withText = 0;
    let alfajores = 0;
    for (const o of live) {
      for (const it of o.items) {
        items++;
        const price = num(it.priceAtOrder);
        const line = lineOf(it, o);
        byLine.add(line, 1, price);
        // Many minicake designs are nameless on purpose (the $28.000 catalog):
        // tell them apart by their color instead of dropping them.
        const designName =
          it.productDesign?.name?.trim() ||
          (it.productDesign ? `Minicake sin nombre${it.color ? ` (${it.color})` : ''}` : it.customName);
        byDesign.add(designName, 1, price);
        const size = sizeOf(it);
        if (size) bySize.add(line === 'Tortas' ? size : `${line} · ${size}`, 1, price);
        byBizcocho.add(it.flavor ? it.flavor.charAt(0) + it.flavor.slice(1).toLowerCase() : it.customFlavor);
        if (it.relleno && !/^sin relleno$/i.test(it.relleno)) byRelleno.add(it.relleno);
        byShape.add(it.shape);
        byColor.add(it.color);
        const images = it.customImageUrls.length || (it.customImageUrl ? 1 : 0);
        if (images > 0) {
          byPrint.add(
            it.printImageType === 'EDIBLE' ? 'Comestible' : it.printImageType === 'NON_EDIBLE' ? 'No comestible' : 'Sin tipo',
            images,
          );
        }
        if (it.customText) withText++;
        if (it.unitsAtOrder) alfajores += it.unitsAtOrder;
      }
    }

    // ---------- Calendar (live orders) ----------
    const byDay = new Map<string, { orders: number; amount: number }>();
    const byWeekday = new Tally();
    const byHour = new Map<number, number>();
    for (const o of live) {
      const d = dateStr(o.deliveryDate);
      const prev = byDay.get(d) ?? { orders: 0, amount: 0 };
      byDay.set(d, { orders: prev.orders + 1, amount: prev.amount + num(o.totalPrice) });
      byWeekday.add(WEEKDAYS[o.deliveryDate.getUTCDay()], 1, num(o.totalPrice));
      const pickup = o.deliveryStartMinutes + o.deliveryDurationMin;
      const hour = Math.floor(pickup / 60);
      byHour.set(hour, (byHour.get(hour) ?? 0) + 1);
    }
    const busiestDays = [...byDay.entries()]
      .map(([date, v]) => {
        const d = new Date(`${date}T12:00:00Z`);
        return { date, label: `${WEEKDAYS[d.getUTCDay()]} ${d.getUTCDate()}`, ...v };
      })
      .sort((a, b) => b.orders - a.orders || b.amount - a.amount)
      .slice(0, 5);
    const weekdays = WEEKDAYS.slice(1)
      .concat(WEEKDAYS[0])
      .map((label) => byWeekday.list().find((r) => r.label === label) ?? { label, count: 0, amount: 0 })
      .filter((r) => r.label !== 'Domingo' || r.count > 0);
    const hours = [...byHour.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([h, count]) => ({ label: `${minutesToLabel(h * 60)} – ${minutesToLabel(h * 60 + 59)}`, count, amount: 0 }));
    const leadDays = live
      .map((o) => {
        const created = new Date(o.createdAt.getTime() - 5 * 3600 * 1000);
        return (o.deliveryDate.getTime() - Date.UTC(created.getUTCFullYear(), created.getUTCMonth(), created.getUTCDate())) / 86400000;
      })
      .filter((d) => d >= 0);

    // ---------- Clients ----------
    const clients = new Map<string, { name: string; phone: string; orders: number; amount: number }>();
    for (const o of orders.filter((x) => x.status !== OrderStatus.CANCELLED)) {
      const key = phoneKey(o.clientPhone);
      const prev = clients.get(key) ?? { name: o.clientName, phone: o.clientPhone, orders: 0, amount: 0 };
      clients.set(key, { ...prev, orders: prev.orders + 1, amount: prev.amount + num(o.totalPrice) });
    }
    const clientList = [...clients.entries()];
    const topClients = clientList
      .map(([, c]) => c)
      .sort((a, b) => b.amount - a.amount || b.orders - a.orders)
      .slice(0, 5);

    // ---------- To review ----------
    const ref = (o: FullOrder) => ({
      ticket: o.ticketNumber,
      client: o.clientName,
      date: dateStr(o.deliveryDate),
      total: num(o.totalPrice),
      paid: num(o.depositPaid),
    });
    const owing = confirmed
      .filter((o) => o.status === OrderStatus.DEPOSIT_PAID && num(o.totalPrice) > num(o.depositPaid))
      .map(ref);
    const noPrice = orders
      .filter((o) => o.source === 'WEB_CUSTOM' && num(o.totalPrice) === 0 && o.status !== OrderStatus.CANCELLED)
      .map(ref);
    const expired = orders.filter((o) => o.status === OrderStatus.EXPIRED).map(ref);
    const waiting = orders.filter((o) => o.status === OrderStatus.AWAITING_PAYMENT).map(ref);

    res.json({
      month,
      year,
      monthLabel: `${MONTHS[month - 1]} ${year}`,
      previousMonthLabel: `${MONTHS[prevMonth - 1]} ${prevYear}`,
      headline: {
        ...now,
        averageTicket: now.confirmedOrders ? Math.round(now.sold / now.confirmedOrders) : 0,
        cancelledOrders: cancelled.length,
        itemsCount: items,
        itemsPerOrder: live.length ? Math.round((items / live.length) * 10) / 10 : 0,
      },
      comparison: {
        orders: { now: now.orders, before: before.orders, change: percentChange(now.orders, before.orders) },
        sold: { now: now.sold, before: before.sold, change: percentChange(now.sold, before.sold) },
        collected: { now: now.collected, before: before.collected, change: percentChange(now.collected, before.collected) },
      },
      money: {
        sold: now.sold,
        collected: now.collected,
        owed,
        unpaidTotal,
        unpaidOrders: unpaidOrders.length,
        keptFromCancelled,
        creditGiven,
        creditUsed,
      },
      orders: {
        byStatus: byStatus.list(),
        bySource: bySource.list(),
        modifiedByClient: orders.filter((o) => o.modifiedByClientAt).length,
        customOrders: orders.filter((o) => o.source === 'WEB_CUSTOM' && o.status !== OrderStatus.CANCELLED).length,
      },
      products: {
        byLine: byLine.list(),
        topDesigns: byDesign.list(10),
        sizes: bySize.list(10),
        bizcochos: byBizcocho.list(10),
        rellenos: byRelleno.list(10),
        shapes: byShape.list(),
        colors: byColor.list(8),
        printImages: byPrint.list(),
        withText,
        alfajores,
      },
      calendar: {
        busiestDays,
        weekdays,
        hours,
        daysWithOrders: byDay.size,
        averageLeadDays: leadDays.length ? Math.round((leadDays.reduce((s, d) => s + d, 0) / leadDays.length) * 10) / 10 : 0,
      },
      clients: {
        total: clientList.length,
        returning: clientList.filter(([key]) => knownBefore.has(key)).length,
        repeatedThisMonth: clientList.filter(([, c]) => c.orders > 1).length,
        top: topClients,
      },
      review: { owing, noPrice, expired, waiting },
    });
  } catch (error) {
    console.error('Error calculando el resumen del mes:', error);
    res.status(500).json({ error: 'No se pudo calcular el resumen del mes' });
  }
}
