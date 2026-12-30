import { useCallback, useEffect, useState } from 'react';
import { View, Text, ScrollView, StyleSheet, ActivityIndicator, TouchableOpacity, RefreshControl } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import api from '../../../src/config/api';
import ErrorRetry from '../../../src/components/ErrorRetry';

// "Resumen del mes": everything about one month on a single scrollable screen,
// from GET /orders/month-summary. Opened from the month calendar.

interface Row {
  label: string;
  count: number;
  amount: number;
}
interface OrderRef {
  ticket: number;
  client: string;
  date: string;
  total: number;
  paid: number;
}
interface Change {
  now: number;
  before: number;
  change: number | null;
}
interface Summary {
  monthLabel: string;
  previousMonthLabel: string;
  headline: {
    orders: number;
    confirmedOrders: number;
    sold: number;
    collected: number;
    averageTicket: number;
    cancelledOrders: number;
    itemsCount: number;
    itemsPerOrder: number;
  };
  comparison: { orders: Change; sold: Change; collected: Change };
  money: {
    sold: number;
    collected: number;
    owed: number;
    unpaidTotal: number;
    unpaidOrders: number;
    keptFromCancelled: number;
    creditGiven: number;
    creditUsed: number;
  };
  orders: { byStatus: Row[]; bySource: Row[]; modifiedByClient: number; customOrders: number };
  products: {
    byLine: Row[];
    topDesigns: Row[];
    sizes: Row[];
    bizcochos: Row[];
    rellenos: Row[];
    shapes: Row[];
    colors: Row[];
    printImages: Row[];
    withText: number;
    alfajores: number;
  };
  calendar: {
    busiestDays: { date: string; label: string; orders: number; amount: number }[];
    weekdays: Row[];
    hours: Row[];
    daysWithOrders: number;
    averageLeadDays: number;
  };
  clients: {
    total: number;
    returning: number;
    repeatedThisMonth: number;
    top: { name: string; phone: string; orders: number; amount: number }[];
  };
  review: { owing: OrderRef[]; noPrice: OrderRef[]; expired: OrderRef[]; waiting: OrderRef[] };
}

// "$1.250.000" — dots like Colombians write it (Hermes' toLocaleString
// ignores the es-CO locale on Android).
function money(n: number): string {
  return `$${Math.round(n)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, '.')}`;
}

function shortDate(iso: string): string {
  const d = new Date(`${iso}T12:00:00Z`);
  const months = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
  return `${d.getUTCDate()} ${months[d.getUTCMonth()]}`;
}

function Section({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <View style={styles.section}>
      <Text style={styles.sectionTitle}>{title}</Text>
      {hint ? <Text style={styles.sectionHint}>{hint}</Text> : null}
      {children}
    </View>
  );
}

function Tile({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: 'red' | 'green' | 'blue' }) {
  return (
    <View style={[styles.tile, tone && styles[`tile_${tone}`]]}>
      <Text style={[styles.tileValue, tone && styles.tileValueLight]} numberOfLines={1} adjustsFontSizeToFit>
        {value}
      </Text>
      <Text style={[styles.tileLabel, tone && styles.tileLabelLight]}>{label}</Text>
      {sub ? <Text style={[styles.tileSub, tone && styles.tileLabelLight]}>{sub}</Text> : null}
    </View>
  );
}

function MoneyLine({ label, value, hint, strong }: { label: string; value: number; hint?: string; strong?: boolean }) {
  return (
    <View style={styles.moneyLine}>
      <View style={{ flex: 1 }}>
        <Text style={[styles.moneyLabel, strong && styles.bold]}>{label}</Text>
        {hint ? <Text style={styles.moneyHint}>{hint}</Text> : null}
      </View>
      <Text style={[styles.moneyValue, strong && styles.bold]}>{money(value)}</Text>
    </View>
  );
}

// Horizontal bars, longest = the biggest count.
function Bars({ rows, showAmount, empty = 'Sin datos este mes' }: { rows: Row[]; showAmount?: boolean; empty?: string }) {
  if (rows.length === 0) return <Text style={styles.empty}>{empty}</Text>;
  const max = Math.max(...rows.map((r) => r.count), 1);
  return (
    <View>
      {rows.map((r) => (
        <View key={r.label} style={styles.barRow}>
          <View style={styles.barHead}>
            <Text style={styles.barLabel} numberOfLines={2}>
              {r.label}
            </Text>
            <Text style={styles.barCount}>
              {r.count}
              {showAmount ? <Text style={styles.barAmount}>  ·  {money(r.amount)}</Text> : null}
            </Text>
          </View>
          <View style={styles.barTrack}>
            <View style={[styles.barFill, { width: `${Math.max(4, (r.count / max) * 100)}%` }]} />
          </View>
        </View>
      ))}
    </View>
  );
}

function ChangeLine({ label, c, isMoney }: { label: string; c: Change; isMoney?: boolean }) {
  const fmt = (n: number) => (isMoney ? money(n) : String(n));
  const up = (c.change ?? 0) >= 0;
  return (
    <View style={styles.changeLine}>
      <Text style={styles.changeLabel}>{label}</Text>
      <Text style={styles.changeValues}>
        {fmt(c.before)} → <Text style={styles.bold}>{fmt(c.now)}</Text>
      </Text>
      {c.change === null ? (
        <Text style={styles.changeBadgeNeutral}>nuevo</Text>
      ) : (
        <Text style={[styles.changeBadge, up ? styles.changeUp : styles.changeDown]}>
          {up ? '▲' : '▼'} {Math.abs(c.change)}%
        </Text>
      )}
    </View>
  );
}

function OrderList({ rows, mode }: { rows: OrderRef[]; mode: 'owed' | 'total' }) {
  const [open, setOpen] = useState(false);
  if (rows.length === 0) return <Text style={styles.empty}>Ninguno 🎉</Text>;
  const shown = open ? rows : rows.slice(0, 5);
  return (
    <View>
      {shown.map((o) => (
        <View key={o.ticket} style={styles.refRow}>
          <Text style={styles.refTicket}>#{o.ticket}</Text>
          <Text style={styles.refClient} numberOfLines={1}>
            {o.client} · {shortDate(o.date)}
          </Text>
          <Text style={styles.refAmount}>{mode === 'owed' ? money(o.total - o.paid) : money(o.total)}</Text>
        </View>
      ))}
      {rows.length > 5 && (
        <TouchableOpacity onPress={() => setOpen(!open)}>
          <Text style={styles.more}>{open ? 'Ver menos' : `Ver los ${rows.length}`}</Text>
        </TouchableOpacity>
      )}
    </View>
  );
}

export default function MonthSummaryScreen() {
  const params = useLocalSearchParams<{ month: string; year: string }>();
  const month = Number(params.month);
  const year = Number(params.year);
  const [data, setData] = useState<Summary | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState(false);

  const load = useCallback(
    async (mode: 'initial' | 'refresh' = 'initial') => {
      if (mode === 'refresh') setRefreshing(true);
      else setLoading(true);
      setError(false);
      try {
        const res = await api.get<Summary>('/orders/month-summary', { params: { month, year } });
        setData(res.data);
      } catch {
        setError(true);
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [month, year],
  );
  useEffect(() => {
    load();
  }, [load]);

  if (loading) return <ActivityIndicator color="#C82333" style={{ marginTop: 60 }} />;
  if (error || !data)
    return (
      <View style={styles.container}>
        <ErrorRetry onRetry={() => load()} message="No se pudo cargar el resumen del mes." />
      </View>
    );

  const { headline: h, money: m, orders: o, products: p, calendar: cal, clients: cl, review: r } = data;
  const reviewCount = r.owing.length + r.noPrice.length + r.expired.length + r.waiting.length;

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load('refresh')} colors={['#C82333']} />}
    >
      <Text style={styles.title}>Resumen de {data.monthLabel}</Text>
      <Text style={styles.subtitle}>Pedidos con fecha de entrega en este mes</Text>

      {/* ---------- Lo principal ---------- */}
      <View style={styles.tiles}>
        <Tile label="Vendido" value={money(h.sold)} sub={`${h.confirmedOrders} pedidos con pago`} tone="red" />
        <Tile label="Cobrado" value={money(h.collected)} sub="plata que ya entró" tone="green" />
        <Tile label="Pedidos" value={String(h.orders)} sub={`${h.cancelledOrders} cancelados aparte`} />
        <Tile label="Ticket promedio" value={money(h.averageTicket)} sub="por pedido pagado" />
      </View>

      {reviewCount > 0 && (
        <View style={styles.alert}>
          <Text style={styles.alertText}>
            Tienes {reviewCount} {reviewCount === 1 ? 'pedido' : 'pedidos'} para revisar (al final de esta pantalla).
          </Text>
        </View>
      )}

      {/* ---------- Dinero ---------- */}
      <Section title="💰 Dinero">
        <MoneyLine label="Vendido" value={m.sold} hint="Total de los pedidos que ya tienen abono o pago completo" strong />
        <MoneyLine label="Cobrado" value={m.collected} hint="Lo que de verdad te han transferido (incluye abonos de cancelados)" strong />
        <MoneyLine label="Por cobrar" value={m.owed} hint="Saldos que te deben los pedidos con abono" />
        <MoneyLine label="Sin pagar todavía" value={m.unpaidTotal} hint={`${m.unpaidOrders} pedidos esperando pago o vencidos`} />
        <MoneyLine label="Te quedaste de cancelados" value={m.keptFromCancelled} hint="Abonos de pedidos cancelados" />
        <MoneyLine label="Saldo a favor entregado" value={m.creditGiven} hint="A clientes, este mes" />
        <MoneyLine label="Saldo a favor usado" value={m.creditUsed} hint="Clientes que lo usaron para pagar" />
      </Section>

      {/* ---------- Comparación ---------- */}
      <Section title={`📈 Comparado con ${data.previousMonthLabel}`}>
        <ChangeLine label="Pedidos" c={data.comparison.orders} />
        <ChangeLine label="Vendido" c={data.comparison.sold} isMoney />
        <ChangeLine label="Cobrado" c={data.comparison.collected} isMoney />
      </Section>

      {/* ---------- Pedidos ---------- */}
      <Section title="📋 Pedidos por estado">
        <Bars rows={o.byStatus} showAmount />
      </Section>
      <Section title="📲 ¿De dónde llegaron?" hint="Sin contar cancelados">
        <Bars rows={o.bySource} showAmount />
        <Text style={styles.note}>
          {o.customOrders} personalizados · {o.modifiedByClient} modificados por el cliente
        </Text>
      </Section>

      {/* ---------- Productos ---------- */}
      <Section
        title="🎂 Productos"
        hint={`${h.itemsCount} productos en total (${h.itemsPerOrder} por pedido). Sin contar cancelados ni vencidos.`}
      >
        <Bars rows={p.byLine} showAmount />
        {p.alfajores > 0 && <Text style={styles.note}>{p.alfajores} alfajores en cajas</Text>}
      </Section>
      <Section title="⭐ Diseños más pedidos">
        <Bars rows={p.topDesigns} showAmount />
      </Section>
      <Section title="📏 Tamaños">
        <Bars rows={p.sizes} />
      </Section>
      <Section title="🍰 Sabores de bizcocho">
        <Bars rows={p.bizcochos} />
      </Section>
      <Section title="🍓 Rellenos">
        <Bars rows={p.rellenos} />
      </Section>
      <Section title="❤️ Formas">
        <Bars rows={p.shapes} />
      </Section>
      <Section title="🎨 Colores más pedidos">
        <Bars rows={p.colors} />
      </Section>
      <Section title="🖼️ Imágenes impresas">
        <Bars rows={p.printImages} empty="Ninguna imagen impresa este mes" />
        <Text style={styles.note}>{p.withText} con texto personalizado</Text>
      </Section>

      {/* ---------- Calendario ---------- */}
      <Section
        title="📅 Días más ocupados"
        hint={`${cal.daysWithOrders} días con pedidos · los clientes agendan con ${cal.averageLeadDays} días de anticipación en promedio`}
      >
        {cal.busiestDays.length === 0 ? (
          <Text style={styles.empty}>Sin datos este mes</Text>
        ) : (
          cal.busiestDays.map((d, i) => (
            <View key={d.date} style={styles.refRow}>
              <Text style={styles.refTicket}>{i + 1}.</Text>
              <Text style={styles.refClient}>
                {d.label} · {d.orders} pedidos
              </Text>
              <Text style={styles.refAmount}>{money(d.amount)}</Text>
            </View>
          ))
        )}
      </Section>
      <Section title="🗓️ Días de la semana">
        <Bars rows={cal.weekdays} />
      </Section>
      <Section title="🕐 Horas de recogida">
        <Bars rows={cal.hours} />
      </Section>

      {/* ---------- Clientes ---------- */}
      <Section title="👥 Clientes">
        <View style={styles.tiles}>
          <Tile label="Clientes" value={String(cl.total)} />
          <Tile label="Nuevos" value={String(cl.total - cl.returning)} sub="primer pedido" />
          <Tile label="Volvieron" value={String(cl.returning)} sub="ya habían pedido antes" />
          <Tile label="Repitieron" value={String(cl.repeatedThisMonth)} sub="2+ pedidos este mes" />
        </View>
        <Text style={styles.subHeading}>Los que más compraron</Text>
        {cl.top.length === 0 ? (
          <Text style={styles.empty}>Sin datos este mes</Text>
        ) : (
          cl.top.map((c, i) => (
            <View key={c.phone} style={styles.refRow}>
              <Text style={styles.refTicket}>{i + 1}.</Text>
              <Text style={styles.refClient} numberOfLines={1}>
                {c.name} · {c.orders} {c.orders === 1 ? 'pedido' : 'pedidos'}
              </Text>
              <Text style={styles.refAmount}>{money(c.amount)}</Text>
            </View>
          ))
        )}
      </Section>

      {/* ---------- Para revisar ---------- */}
      <Section title="⚠️ Para revisar">
        <Text style={styles.subHeading}>Te deben saldo ({r.owing.length})</Text>
        <OrderList rows={r.owing} mode="owed" />
        <Text style={styles.subHeading}>Personalizados sin precio ({r.noPrice.length})</Text>
        <OrderList rows={r.noPrice} mode="total" />
        <Text style={styles.subHeading}>Esperando pago ({r.waiting.length})</Text>
        <OrderList rows={r.waiting} mode="total" />
        <Text style={styles.subHeading}>Vencidos ({r.expired.length})</Text>
        <OrderList rows={r.expired} mode="total" />
      </Section>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F5EBE0' },
  content: { padding: 16, paddingBottom: 40 },
  title: { fontSize: 20, fontWeight: '800', color: '#C82333' },
  subtitle: { fontSize: 12, color: '#8a7a72', marginBottom: 12 },
  bold: { fontWeight: '800' },

  tiles: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: 8, marginBottom: 4 },
  tile: { width: '48.5%', backgroundColor: '#fff', borderRadius: 10, padding: 12, borderWidth: 1, borderColor: '#F4DCD6' },
  tile_red: { backgroundColor: '#C82333', borderColor: '#C82333' },
  tile_green: { backgroundColor: '#2E7D32', borderColor: '#2E7D32' },
  tile_blue: { backgroundColor: '#1565C0', borderColor: '#1565C0' },
  tileValue: { fontSize: 20, fontWeight: '800', color: '#3E2723' },
  tileValueLight: { color: '#fff' },
  tileLabel: { fontSize: 12, fontWeight: '700', color: '#C82333', textTransform: 'uppercase', marginTop: 2 },
  tileLabelLight: { color: '#fff' },
  tileSub: { fontSize: 11, color: '#8a7a72', marginTop: 2 },

  alert: { backgroundColor: '#FCE9B0', borderRadius: 8, padding: 10, marginTop: 8 },
  alertText: { color: '#7A5A00', fontWeight: '700', fontSize: 13 },

  section: { backgroundColor: '#fff', borderRadius: 10, padding: 14, marginTop: 12, borderWidth: 1, borderColor: '#F4DCD6' },
  sectionTitle: { fontSize: 15, fontWeight: '800', color: '#3E2723', marginBottom: 4 },
  sectionHint: { fontSize: 11, color: '#8a7a72', marginBottom: 8 },
  subHeading: { fontSize: 12, fontWeight: '800', color: '#C82333', textTransform: 'uppercase', marginTop: 12, marginBottom: 4 },
  note: { fontSize: 12, color: '#3E2723', marginTop: 8 },
  empty: { fontSize: 12, color: '#999', fontStyle: 'italic', marginVertical: 4 },

  moneyLine: { flexDirection: 'row', alignItems: 'center', paddingVertical: 7, borderBottomWidth: 0.5, borderBottomColor: '#F4DCD6' },
  moneyLabel: { fontSize: 14, color: '#3E2723' },
  moneyHint: { fontSize: 11, color: '#8a7a72' },
  moneyValue: { fontSize: 14, color: '#3E2723', marginLeft: 8 },

  barRow: { marginVertical: 5 },
  barHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end', gap: 8 },
  barLabel: { flex: 1, fontSize: 13, color: '#3E2723' },
  barCount: { fontSize: 13, fontWeight: '800', color: '#3E2723' },
  barAmount: { fontSize: 12, fontWeight: '400', color: '#8a7a72' },
  barTrack: { height: 8, backgroundColor: '#F5EBE0', borderRadius: 4, marginTop: 3, overflow: 'hidden' },
  barFill: { height: 8, backgroundColor: '#C82333', borderRadius: 4 },

  changeLine: { flexDirection: 'row', alignItems: 'center', paddingVertical: 6 },
  changeLabel: { width: 70, fontSize: 13, color: '#3E2723', fontWeight: '700' },
  changeValues: { flex: 1, fontSize: 13, color: '#3E2723' },
  changeBadge: { fontSize: 12, fontWeight: '800', paddingHorizontal: 6, paddingVertical: 2, borderRadius: 4, overflow: 'hidden' },
  changeUp: { color: '#2E7D32', backgroundColor: '#E8F5E9' },
  changeDown: { color: '#C82333', backgroundColor: '#FDECEA' },
  changeBadgeNeutral: { fontSize: 12, color: '#8a7a72' },

  refRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 5, gap: 8 },
  refTicket: { fontSize: 13, fontWeight: '800', color: '#C82333', minWidth: 34 },
  refClient: { flex: 1, fontSize: 13, color: '#3E2723' },
  refAmount: { fontSize: 13, fontWeight: '700', color: '#3E2723' },
  more: { color: '#C82333', fontWeight: '700', fontSize: 13, marginTop: 4 },
});
