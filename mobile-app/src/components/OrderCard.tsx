import { useEffect, useRef, useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, Image, TextInput, Alert, ActivityIndicator, Platform } from 'react-native';
import { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import ImageViewerModal from './ImageViewerModal';

// Colombians type amounts as "20.000" or "20,000" for twenty thousand. Plain
// Number() turns "20.000" into 20 and "20,000" into NaN, so a $20.000 deposit
// gets recorded as $20 (or silently not at all). Strip everything but digits.
function parseAmount(raw: string): number {
  const digits = raw.replace(/\D/g, '');
  return digits ? Number(digits) : 0;
}

interface OrderItem {
  id: string;
  priceAtOrder: string;
  pointsAtOrder: number;
  // Catalog fields are null for a custom line entered from the web admin form.
  // ALFAJOR is the alfajor minicake's fixed flavor, never client-picked.
  flavor: 'VAINILLA' | 'CHOCOLATE' | 'ALFAJOR' | null;
  customName: string | null;
  customFlavor: string | null;
  customImageUrl: string | null;
  // Extra print images beyond the one above, for a design whose variant
  // allows more than one (the memory cake and similar).
  customImageUrls: string[];
  // Client's WhatsApp reference photo ("quiero algo así"). Not the same as
  // customImageUrl (edible-print artwork) — shown as its own block.
  referenceImageUrl: string | null;
  // What the print image(s) go on (web booking choice). Null on older orders
  // and on lines with no print image.
  printImageType?: 'NON_EDIBLE' | 'EDIBLE' | null;
  customText: string | null;
  shape: string | null;
  // The color the client picked (BookingPage's color picker), used to find the
  // matching photo among the design's per-color images.
  color: string | null;
  relleno: string | null;
  customSize: string | null;
  productDesign: {
    name: string;
    imageUrl: string | null;
    images: { colorName: string; imageUrl: string }[];
  } | null;
  variant: { label: string } | null;
}

// The cake's own photo: the color the client picked, if the design has one for
// it, else the design's cover photo. Never the print image (customImageUrl) —
// that's a separate block, always shown below this one.
function catalogPhotoUrl(item: OrderItem): string | null {
  const colorMatch = item.color
    ? item.productDesign?.images.find((img) => img.colorName === item.color)?.imageUrl
    : undefined;
  return colorMatch ?? item.productDesign?.imageUrl ?? null;
}

const flavorLabels: Record<string, string> = {
  VAINILLA: 'Vainilla',
  CHOCOLATE: 'Chocolate',
  ALFAJOR: 'Alfajor',
};

// "Torta Corazón - 10 porciones" from a catalog item, or the hand-typed name
// for a custom admin line.
function itemTitle(it: OrderItem): string {
  const name = it.productDesign?.name ?? it.customName ?? 'Personalizado';
  const size = it.variant?.label ?? it.customSize;
  return size ? `${name} - ${size}` : name;
}

function itemFlavor(it: OrderItem): string {
  if (it.flavor) return flavorLabels[it.flavor] ?? it.flavor;
  return it.customFlavor ?? '—';
}

interface Order {
  id: string;
  ticketNumber: number;
  clientName: string;
  clientPhone: string;
  deliveryAddress: string | null;
  deliveryDate: string;
  // Minutes-from-midnight on the delivery timeline. Pickup time = start + duration.
  deliveryStartMinutes: number;
  deliveryDurationMin: number;
  totalPrice: string;
  depositPaid: string;
  status: string;
  notes: string | null;
  // WEB_CUSTOM = booked from the "pedido personalizado" page: highlighted in
  // gold and born with totalPrice 0 until Melosa sets the price here.
  source?: 'WEB_PUBLIC' | 'MANUAL' | 'WEB_CUSTOM';
  // What the client wrote in "Notas" on that page (not Melosa's internal notes).
  clientNotes?: string | null;
  items: OrderItem[];
  // Set when the client changed or cancelled it from their private web link.
  modifiedByClientAt?: string | null;
  changes?: OrderChange[];
  // The client's saldo a favor (from cancelled orders / lowered totals), by phone.
  clientCreditBalance?: number;
}

// One "modificar mi pedido" action by the client, with the order before/after.
interface ChangeSnapshot {
  status: string;
  deliveryDate: string;
  pickup: string;
  totalPrice: number;
  depositPaid: number;
  items: { design: string | null; size: string | null; color: string | null }[];
}
interface OrderChange {
  id: string;
  kind: 'MODIFIED' | 'CANCELLED';
  createdAt: string;
  before: ChangeSnapshot;
  after: ChangeSnapshot;
}

function money(n: number | string): string {
  return `$${Number(n).toLocaleString()}`;
}

// "mié 28 oct · 3:30 p.m. · $75,000 · Memory Cake MiniCake (Blanco), …"
function snapshotLine(s: ChangeSnapshot): string {
  const date = new Date(`${s.deliveryDate}T12:00:00Z`);
  const days = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
  const months = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
  const day = `${days[date.getUTCDay()]} ${date.getUTCDate()} ${months[date.getUTCMonth()]}`;
  const items = s.items
    .map((it) => [it.design, it.size].filter(Boolean).join(' ') + (it.color ? ` (${it.color})` : ''))
    .join(', ');
  return `${day} · ${s.pickup} · ${money(s.totalPrice)} · ${items}`;
}

// When the change happened, in Colombia time: "22 oct, 3:40 p.m."
function changeWhen(iso: string): string {
  const d = new Date(new Date(iso).getTime() - 5 * 60 * 60 * 1000);
  const months = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
  const h = d.getUTCHours();
  return `${d.getUTCDate()} ${months[d.getUTCMonth()]}, ${h % 12 || 12}:${String(d.getUTCMinutes()).padStart(2, '0')} ${h >= 12 ? 'p.m.' : 'a.m.'}`;
}

// Payment status dot: red = no ha pagado nada, azul = abono, verde = pago completo.
// This is about the transfer/payment, not the order's lifecycle status.
function paymentDotColor(status: string): string {
  if (status === 'FULLY_PAID' || status === 'COMPLETED') return '#2E7D32';
  if (status === 'DEPOSIT_PAID') return '#1565C0';
  return '#C82333';
}

interface OrderCardProps {
  order: Order;
  actions?: { label: string; onPress: () => void | Promise<void>; destructive?: boolean }[];
  onPaymentUpdate?: (status: 'DEPOSIT_PAID' | 'FULLY_PAID', depositAmount?: number) => void | Promise<void>;
  // For orders past their payment deadline (vencidos): cancels the order but keeps
  // whatever amount the client actually transferred, since Melosa doesn't refund
  // partial payments (e.g. a minicake needs 100% but she got 20%, keeps it anyway).
  onCancelWithAmount?: (depositAmount: number) => void | Promise<void>;
  // Uses the client's saldo a favor to pay this order (as much as it covers).
  onApplyCredit?: () => void | Promise<void>;
  // Saves Melosa's internal notes (changes the client asked for by WhatsApp).
  // When given, the notes become editable; the client never sees them. Should
  // throw on failure so the typed text isn't lost.
  onSaveNotes?: (notes: string) => Promise<void>;
  // Sets the price of a pedido personalizado. Should throw on failure.
  onSetCustomPrice?: (price: number) => Promise<void>;
  // Moves the pickup time (minutes from midnight) to any time Melosa wants;
  // overlapping other orders is fine. Should throw on failure.
  onChangePickupTime?: (pickupMinutes: number) => Promise<void>;
}

// Same cap as the backend (MAX_NOTES_LENGTH).
const MAX_NOTES_LENGTH = 500;

function formatDeliveryDateTime(isoString: string): string {
  const date = new Date(isoString);
  const days = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
  const months = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

  const weekday = days[date.getUTCDay()];
  const day = date.getUTCDate();
  const month = months[date.getUTCMonth()];
  const hours24 = date.getUTCHours();
  const minutes = date.getUTCMinutes();

  const dateLabel = `${weekday}, ${day} de ${month}`;

  if (hours24 === 0 && minutes === 0) {
    return dateLabel;
  }

  const period = hours24 >= 12 ? 'PM' : 'AM';
  const hours12 = hours24 % 12 || 12;
  const minutesStr = String(minutes).padStart(2, '0');

  return `${dateLabel} · ${hours12}:${minutesStr} ${period}`;
}

// minutes-from-midnight -> "3:40 p.m."
function minutesToLabel(minutesFromMidnight: number): string {
  let hour = Math.floor(minutesFromMidnight / 60);
  const minute = minutesFromMidnight % 60;
  const meridiem = hour >= 12 ? 'p.m.' : 'a.m.';
  hour = hour % 12 || 12;
  return `${hour}:${String(minute).padStart(2, '0')} ${meridiem}`;
}

export default function OrderCard({
  order,
  actions = [],
  onPaymentUpdate,
  onCancelWithAmount,
  onApplyCredit,
  onSaveNotes,
  onSetCustomPrice,
  onChangePickupTime,
}: OrderCardProps) {
  const [expanded, setExpanded] = useState(false);
  const [viewingImage, setViewingImage] = useState<string | null>(null);
  const [depositInput, setDepositInput] = useState('');
  const [busy, setBusy] = useState(false);
  // Notes being typed; re-synced whenever the saved notes change.
  const [notesDraft, setNotesDraft] = useState(order.notes ?? '');
  const [notesSavedFlash, setNotesSavedFlash] = useState(false);
  useEffect(() => {
    setNotesDraft(order.notes ?? '');
  }, [order.notes]);
  const notesDirty = notesDraft.trim() !== (order.notes ?? '').trim();
  const firstItem = order.items[0];

  // A payment/cancel/delete round-trips to the API and then the parent reloads
  // (often unmounting this card). Block re-taps while it's in flight and don't
  // touch state after unmount. busyRef is the synchronous guard (state lags a
  // render, so two taps in the same frame would both pass a `busy` check).
  const mountedRef = useRef(true);
  const busyRef = useRef(false);
  useEffect(() => () => { mountedRef.current = false; }, []);

  async function runAction(fn: () => void | Promise<void>) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      await fn();
    } finally {
      busyRef.current = false;
      if (mountedRef.current) setBusy(false);
    }
  }

  function handleConfirmDeposit() {
    const amount = parseAmount(depositInput);
    if (amount <= 0) {
      Alert.alert('Monto inválido', 'Escribí cuánto abonó en números. Ej: 20000');
      return;
    }
    runAction(async () => {
      await onPaymentUpdate!('DEPOSIT_PAID', amount);
      if (mountedRef.current) setDepositInput('');
    });
  }

  function handleSaveNotes() {
    runAction(async () => {
      try {
        await onSaveNotes!(notesDraft.trim());
        if (mountedRef.current) setNotesSavedFlash(true);
      } catch (error: any) {
        Alert.alert('Error', error?.response?.data?.error ?? 'No se pudieron guardar las notas. Revisa tu internet.');
      }
    });
  }

  function handleCancelWithAmount() {
    const amount = parseAmount(depositInput);
    runAction(async () => {
      await onCancelWithAmount!(amount);
      if (mountedRef.current) setDepositInput('');
    });
  }

  const showMarkDeposit = onPaymentUpdate && !(order.source === 'WEB_CUSTOM' && Number(order.totalPrice) === 0) && order.status !== 'DEPOSIT_PAID' && order.status !== 'FULLY_PAID' && order.status !== 'COMPLETED' && order.status !== 'CANCELLED';
  const showMarkFull = onPaymentUpdate && !(order.source === 'WEB_CUSTOM' && Number(order.totalPrice) === 0) && order.status !== 'FULLY_PAID' && order.status !== 'COMPLETED' && order.status !== 'CANCELLED';
  const showCancelWithAmount = onCancelWithAmount && order.status !== 'CANCELLED' && order.status !== 'COMPLETED';
  const creditBalance = order.clientCreditBalance ?? 0;
  const owed = Number(order.totalPrice) - Number(order.depositPaid);
  const showApplyCredit =
    onApplyCredit &&
    creditBalance > 0 &&
    owed > 0 &&
    ['AWAITING_PAYMENT', 'DEPOSIT_PAID', 'EXPIRED'].includes(order.status);
  const changedByClient = !!order.modifiedByClientAt;
  const isCustom = order.source === 'WEB_CUSTOM';
  const needsPrice = isCustom && Number(order.totalPrice) === 0;
  const canSetPrice =
    isCustom && !!onSetCustomPrice && !['FULLY_PAID', 'COMPLETED', 'CANCELLED'].includes(order.status);
  const [priceInput, setPriceInput] = useState('');

  const pickupMinutes =
    typeof order.deliveryStartMinutes === 'number'
      ? order.deliveryStartMinutes + (order.deliveryDurationMin ?? 0)
      : null;
  const canChangeTime =
    !!onChangePickupTime && pickupMinutes !== null && !['CANCELLED', 'COMPLETED'].includes(order.status);

  function saveNewTime(minutes: number) {
    if (minutes === pickupMinutes) return;
    Alert.alert('Cambiar hora', `¿Pasar el pedido #${order.ticketNumber} a las ${minutesToLabel(minutes)}?`, [
      { text: 'Cancelar', style: 'cancel' },
      {
        text: 'Sí, cambiar',
        onPress: () =>
          runAction(async () => {
            try {
              await onChangePickupTime!(minutes);
            } catch (error: any) {
              Alert.alert('Error', error?.response?.data?.error ?? 'No se pudo cambiar la hora. Revisa tu internet.');
            }
          }),
      },
    ]);
  }

  // Android's own clock dialog. The Date is only a carrier for hour/minute.
  function handleChangeTime() {
    if (Platform.OS !== 'android') {
      Alert.alert('Cambiar hora', 'Esta opción está disponible en el celular Android.');
      return;
    }
    const current = new Date();
    current.setHours(Math.floor((pickupMinutes ?? 960) / 60), (pickupMinutes ?? 960) % 60, 0, 0);
    DateTimePickerAndroid.open({
      value: current,
      mode: 'time',
      is24Hour: false,
      onChange: (event, date) => {
        if (event.type === 'set' && date) saveNewTime(date.getHours() * 60 + date.getMinutes());
      },
    });
  }

  function handleSetPrice() {
    const price = parseAmount(priceInput);
    if (price <= 0) {
      Alert.alert('Precio inválido', 'Escribe el precio en números. Ej: 180000');
      return;
    }
    Alert.alert('Poner precio', `¿El pedido #${order.ticketNumber} cuesta ${money(price)}?`, [
      { text: 'Cancelar', style: 'cancel' },
      {
        text: 'Sí, guardar',
        onPress: () =>
          runAction(async () => {
            try {
              await onSetCustomPrice!(price);
              if (mountedRef.current) setPriceInput('');
            } catch (error: any) {
              Alert.alert('Error', error?.response?.data?.error ?? 'No se pudo guardar el precio. Revisa tu internet.');
            }
          }),
      },
    ]);
  }

  return (
    <>
      <TouchableOpacity
        style={[styles.card, isCustom && styles.customCard]}
        onPress={() => setExpanded(!expanded)}
        activeOpacity={0.8}
      >
        <View style={styles.headerRow}>
          <Text style={styles.clientName} numberOfLines={1}>#{order.ticketNumber} · {order.clientName}</Text>
          {(order.status === 'AWAITING_PAYMENT' || order.status === 'EXPIRED') && (
            <View style={styles.unpaidBadge}>
              <Text style={styles.unpaidBadgeText}>NO PAGÓ</Text>
            </View>
          )}
          {order.status === 'COMPLETED' ? (
            <Text style={styles.completedCheck}>✓</Text>
          ) : (
            <View style={[styles.paymentDot, { backgroundColor: paymentDotColor(order.status) }]} />
          )}
        </View>
        {isCustom && (
          <View style={styles.customBadgeRow}>
            <View style={styles.customBadge}>
              <Text style={styles.customBadgeText}>★ PEDIDO PERSONALIZADO</Text>
            </View>
            {needsPrice && (
              <View style={styles.unpaidBadge}>
                <Text style={styles.unpaidBadgeText}>SIN PRECIO</Text>
              </View>
            )}
          </View>
        )}
        {changedByClient && (
          <View style={styles.clientChangeBadge}>
            <Text style={styles.clientChangeBadgeText}>
              {order.status === 'CANCELLED' ? 'CANCELADO POR EL CLIENTE' : 'MODIFICADO POR EL CLIENTE'}
            </Text>
          </View>
        )}
        <Text style={styles.category}>
          {firstItem ? itemTitle(firstItem) : ''}
          {order.items.length > 1 ? ` + ${order.items.length - 1} más` : ''}
        </Text>
        <Text style={[styles.price, needsPrice && styles.priceMissing]}>
          {needsPrice ? 'Total: falta ponerle precio' : `Total: $${Number(order.totalPrice).toLocaleString()}`}
        </Text>
        {!expanded && typeof order.deliveryStartMinutes === 'number' && (
          <Text style={styles.pickupLine}>
            Recoge desde las{' '}
            {minutesToLabel(order.deliveryStartMinutes + (order.deliveryDurationMin ?? 0))}
          </Text>
        )}

        {expanded && (
          <View style={styles.expandedSection}>
            <View style={styles.divider} />

            {isCustom && (
              <View style={styles.customBox}>
                <Text style={styles.customBoxLabel}>Lo que pidió el cliente</Text>
                <Text style={styles.detailLine}>
                  {order.clientNotes ? order.clientNotes : 'No escribió notas.'}
                </Text>
                {canSetPrice && (
                  <>
                    <Text style={[styles.customBoxLabel, { marginTop: 10 }]}>
                      {needsPrice ? 'Ponerle precio' : 'Cambiar precio'}
                    </Text>
                    <View style={styles.priceRow}>
                      <TextInput
                        style={styles.priceInput}
                        placeholder="Ej: 180000"
                        placeholderTextColor="rgba(62,39,35,0.4)"
                        keyboardType="numeric"
                        value={priceInput}
                        onChangeText={setPriceInput}
                        editable={!busy}
                      />
                      <TouchableOpacity
                        style={[styles.customPriceButton, (!priceInput || busy) && styles.buttonDisabled]}
                        onPress={handleSetPrice}
                        disabled={!priceInput || busy}
                      >
                        <Text style={styles.fullPaidText}>Guardar</Text>
                      </TouchableOpacity>
                    </View>
                    <Text style={styles.customHint}>
                      Después mándale el precio al cliente por WhatsApp para que haga el abono.
                    </Text>
                  </>
                )}
              </View>
            )}

            <Text style={styles.blockLabel}>Datos de contacto</Text>
            <Text style={styles.detailLine}>Entrega: {formatDeliveryDateTime(order.deliveryDate)}</Text>
            {pickupMinutes !== null && (
              <View style={styles.timeRow}>
                <Text style={[styles.detailLine, { flex: 1 }]}>Listo a partir de las {minutesToLabel(pickupMinutes)}</Text>
                {canChangeTime && (
                  <TouchableOpacity
                    style={[styles.timeButton, busy && styles.buttonDisabled]}
                    onPress={handleChangeTime}
                    disabled={busy}
                  >
                    <Text style={styles.timeButtonText}>Cambiar hora</Text>
                  </TouchableOpacity>
                )}
              </View>
            )}
            <Text style={styles.detailLine}>Teléfono: {order.clientPhone}</Text>
            {order.deliveryAddress ? (
              <Text style={styles.detailLine}>Dirección: {order.deliveryAddress}</Text>
            ) : null}
            <Text style={styles.detailLine}>Anticipo pagado: ${Number(order.depositPaid).toLocaleString()}</Text>
            {!onSaveNotes && order.notes ? <Text style={styles.detailLine}>Notas: {order.notes}</Text> : null}

            {onSaveNotes && (
              <View style={styles.notesBox}>
                <Text style={styles.blockLabel}>Notas internas (el cliente no las ve)</Text>
                <TextInput
                  style={styles.notesInput}
                  placeholder="Ej: pidió cambiar el texto a 'Feliz cumple Sofi'"
                  placeholderTextColor="rgba(62,39,35,0.4)"
                  multiline
                  maxLength={MAX_NOTES_LENGTH}
                  value={notesDraft}
                  onChangeText={(t) => {
                    setNotesDraft(t);
                    setNotesSavedFlash(false);
                  }}
                  editable={!busy}
                />
                <View style={styles.notesFooter}>
                  <Text style={styles.notesCounter}>
                    {notesSavedFlash && !notesDirty ? 'Notas guardadas ✓' : `${notesDraft.length}/${MAX_NOTES_LENGTH}`}
                  </Text>
                  {notesDirty && (
                    <TouchableOpacity
                      style={[styles.notesSaveButton, busy && styles.buttonDisabled]}
                      onPress={handleSaveNotes}
                      disabled={busy}
                    >
                      <Text style={styles.fullPaidText}>Guardar notas</Text>
                    </TouchableOpacity>
                  )}
                </View>
              </View>
            )}

            {creditBalance > 0 && (
              <View style={styles.creditBox}>
                <Text style={styles.creditText}>Este cliente tiene {money(creditBalance)} a favor</Text>
                {showApplyCredit && (
                  <TouchableOpacity
                    style={[styles.creditButton, busy && styles.buttonDisabled]}
                    disabled={busy}
                    onPress={() =>
                      Alert.alert(
                        'Usar saldo a favor',
                        `Se usarán ${money(Math.min(creditBalance, owed))} del saldo del cliente como pago de este pedido.`,
                        [
                          { text: 'Cancelar', style: 'cancel' },
                          { text: 'Usar saldo', onPress: () => runAction(onApplyCredit!) },
                        ]
                      )
                    }
                  >
                    <Text style={styles.fullPaidText}>Usar saldo a favor ({money(Math.min(creditBalance, owed))})</Text>
                  </TouchableOpacity>
                )}
              </View>
            )}

            {order.changes && order.changes.length > 0 && (
              <>
                <Text style={styles.blockLabel}>Cambios hechos por el cliente</Text>
                {order.changes.map((c) => (
                  <View key={c.id} style={styles.changeCard}>
                    <Text style={styles.changeTitle}>
                      {changeWhen(c.createdAt)} · {c.kind === 'CANCELLED' ? 'Canceló el pedido' : 'Modificó el pedido'}
                    </Text>
                    <Text style={styles.changeLine}>Antes: {snapshotLine(c.before)}</Text>
                    {c.kind === 'MODIFIED' && <Text style={styles.changeLine}>Ahora: {snapshotLine(c.after)}</Text>}
                  </View>
                ))}
              </>
            )}

            <Text style={styles.blockLabel}>Productos ({order.items.length})</Text>

            {order.items.map((item, index) => {
              // How the cake should look, ALWAYS the big photo: the client's
              // WhatsApp reference photo (admin-entered orders), or the
              // catalog design's photo in the color the client picked. Never
              // the edible-print image(s) — those are a row of small
              // thumbnails below, since a design says nothing about what goes
              // on the print (and soon an order can carry several of them).
              const referencePhotoUrl = item.referenceImageUrl ?? catalogPhotoUrl(item) ?? null;
              // customImageUrls covers a design whose variant allows more
              // than one print image (the memory cake's 5/10 toppers);
              // customImageUrl alone covers the ordinary single-image case.
              const printImageUrls =
                item.customImageUrls.length > 0
                  ? item.customImageUrls
                  : item.customImageUrl
                    ? [item.customImageUrl]
                    : [];
              return (
              <View key={item.id} style={styles.itemDetailCard}>
                <Text style={styles.itemDetailTitle}>
                  {index + 1}. {itemTitle(item)}
                </Text>
                <Text style={styles.detailLine}>Sabor: {itemFlavor(item)}</Text>
                {item.shape ? <Text style={styles.detailLine}>Forma: {item.shape}</Text> : null}
                {item.relleno ? <Text style={styles.detailLine}>Relleno: {item.relleno}</Text> : null}

                {referencePhotoUrl && (
                  <>
                    <Text style={styles.detailLine}>
                      {item.referenceImageUrl ? 'Foto de referencia del cliente:' : 'Diseño del catálogo:'}
                    </Text>
                    <TouchableOpacity onPress={() => setViewingImage(referencePhotoUrl)}>
                      <Image source={{ uri: referencePhotoUrl }} style={styles.itemImage} />
                    </TouchableOpacity>
                  </>
                )}

                {printImageUrls.length > 0 && (
                  <>
                    <Text style={styles.detailLine}>
                      {printImageUrls.length > 1 ? 'Imágenes para imprimir' : 'Imagen para imprimir'}
                      {item.printImageType === 'EDIBLE'
                        ? ' (COMESTIBLE):'
                        : item.printImageType === 'NON_EDIBLE'
                          ? ' (no comestible):'
                          : ':'}
                    </Text>
                    <View style={styles.printThumbRow}>
                      {printImageUrls.map((url, i) => (
                        <TouchableOpacity key={i} onPress={() => setViewingImage(url)}>
                          <Image source={{ uri: url }} style={styles.printThumb} />
                        </TouchableOpacity>
                      ))}
                    </View>
                  </>
                )}

                {item.customText ? (
                  <Text style={styles.detailLine}>Texto personalizado: {item.customText}</Text>
                ) : null}

                <Text style={styles.itemDetailPrice}>Precio: ${Number(item.priceAtOrder).toLocaleString()}</Text>
              </View>
              );
            })}

            {(showMarkDeposit || showMarkFull || showCancelWithAmount) && (
              <View style={styles.depositForm}>
                {(showMarkDeposit || showCancelWithAmount) && (
                  <TextInput
                    style={styles.depositInputFull}
                    placeholder="¿Cuánto abonó? Ej: 20000 (vacío = nada)"
                    placeholderTextColor="rgba(62,39,35,0.4)"
                    keyboardType="numeric"
                    value={depositInput}
                    onChangeText={setDepositInput}
                    editable={!busy}
                  />
                )}
                <View style={styles.actionsRow}>
                  {showMarkDeposit && (
                    <TouchableOpacity
                      style={[styles.depositButton, (!depositInput || busy) && styles.buttonDisabled]}
                      onPress={handleConfirmDeposit}
                      disabled={!depositInput || busy}
                    >
                      <Text style={styles.fullPaidText}>Marcar abono pagado</Text>
                    </TouchableOpacity>
                  )}
                  {showMarkFull && (
                    <TouchableOpacity
                      style={[styles.fullPaidButton, busy && styles.buttonDisabled]}
                      onPress={() => runAction(() => onPaymentUpdate!('FULLY_PAID'))}
                      disabled={busy}
                    >
                      <Text style={styles.fullPaidText}>Marcar pago completo</Text>
                    </TouchableOpacity>
                  )}
                </View>
                {showCancelWithAmount && (
                  <TouchableOpacity
                    style={[styles.deleteButton, busy && styles.buttonDisabled]}
                    onPress={handleCancelWithAmount}
                    disabled={busy}
                  >
                    <Text style={styles.deleteText}>
                      {depositInput
                        ? `Cancelar (se queda con $${parseAmount(depositInput).toLocaleString()})`
                        : 'Cancelar (no pagó nada)'}
                    </Text>
                  </TouchableOpacity>
                )}
              </View>
            )}

            {actions.length > 0 && (
              <View style={styles.actionsRow}>
                {actions.map((action, index) => (
                  <TouchableOpacity
                    key={index}
                    style={[
                      action.destructive ? styles.deleteButton : styles.actionButton,
                      busy && styles.buttonDisabled,
                    ]}
                    onPress={() => runAction(action.onPress)}
                    disabled={busy}
                  >
                    <Text style={action.destructive ? styles.deleteText : styles.actionText}>
                      {action.label}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            )}

            {busy && <ActivityIndicator color="#C82333" style={{ marginTop: 10 }} />}
          </View>
        )}
      </TouchableOpacity>
      <ImageViewerModal
      visible={!!viewingImage}
      imageUrl={viewingImage}
      onClose={() => setViewingImage(null)}
      />
    </>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: '#fff',
    borderRadius: 8,
    borderWidth: 0.5,
    borderColor: '#F4DCD6',
    padding: 14,
    marginBottom: 10,
  },
  headerRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  clientName: { fontSize: 15, fontWeight: '600', color: '#3E2723', flex: 1 },
  paymentDot: { width: 12, height: 12, borderRadius: 6, marginLeft: 8 },
  completedCheck: { color: '#2E7D32', fontSize: 18, fontWeight: '800', marginLeft: 8 },
  unpaidBadge: { backgroundColor: '#C82333', borderRadius: 4, paddingHorizontal: 6, paddingVertical: 2, marginLeft: 8 },
  unpaidBadgeText: { color: '#fff', fontSize: 10, fontWeight: '800', letterSpacing: 0.5 },
  category: { fontSize: 13, color: '#C82333', marginTop: 2 },
  price: { fontSize: 13, color: '#999', marginTop: 2 },
  pickupLine: { fontSize: 12, color: '#3E2723', marginTop: 2 },
  expandedSection: { marginTop: 4 },
  divider: { height: 1, backgroundColor: '#F4DCD6', marginVertical: 12 },
  blockLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: '#C82333',
    textTransform: 'uppercase',
    marginTop: 10,
    marginBottom: 6,
  },
  detailLine: { fontSize: 13, color: '#3E2723', marginBottom: 2 },
  itemDetailCard: { backgroundColor: '#F5EBE0', borderRadius: 6, padding: 10, marginBottom: 8 },
  itemDetailTitle: { fontSize: 14, fontWeight: '700', color: '#3E2723', marginBottom: 4 },
  itemImage: { width: '100%', height: 120, borderRadius: 6, marginBottom: 6 },
  printThumbRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 6 },
  printThumb: { width: 56, height: 56, borderRadius: 6 },
  itemDetailPrice: { fontSize: 13, fontWeight: '600', color: '#C82333', marginTop: 4 },
  actionsRow: { flexDirection: 'row', gap: 8, marginTop: 12 },
  actionButton: { flex: 1, backgroundColor: '#F4DCD6', borderRadius: 6, paddingVertical: 10, alignItems: 'center' },
  actionText: { color: '#3E2723', fontSize: 13, fontWeight: '600' },
  deleteButton: { flex: 1, backgroundColor: '#C82333', borderRadius: 6, paddingVertical: 10, alignItems: 'center' },
  deleteText: { color: '#F5EBE0', fontSize: 13, fontWeight: '600' },
  depositButton: { flex: 1, backgroundColor: '#1565C0', borderRadius: 6, paddingVertical: 10, alignItems: 'center' },
  depositForm: { marginTop: 12 },
  depositInputFull: {
    borderWidth: 1,
    borderColor: '#F4DCD6',
    borderRadius: 6,
    paddingHorizontal: 10,
    paddingVertical: 8,
    backgroundColor: '#F5EBE0',
    color: '#3E2723',
    marginBottom: 8,
  },
  buttonDisabled: { opacity: 0.5 },
  fullPaidButton: { flex: 1, backgroundColor: '#2E7D32', borderRadius: 6, paddingVertical: 10, alignItems: 'center' },
  fullPaidText: { color: '#fff', fontSize: 13, fontWeight: '600' },
  clientChangeBadge: {
    alignSelf: 'flex-start',
    backgroundColor: '#F4DCD6',
    borderRadius: 4,
    paddingHorizontal: 6,
    paddingVertical: 2,
    marginTop: 4,
  },
  clientChangeBadgeText: { color: '#C82333', fontSize: 10, fontWeight: '800', letterSpacing: 0.5 },
  creditBox: { backgroundColor: '#E8F5E9', borderRadius: 6, padding: 10, marginTop: 8 },
  creditText: { fontSize: 13, fontWeight: '700', color: '#2E7D32' },
  creditButton: { backgroundColor: '#2E7D32', borderRadius: 6, paddingVertical: 10, alignItems: 'center', marginTop: 8 },
  notesBox: { marginTop: 6 },
  notesInput: {
    borderWidth: 1,
    borderColor: '#F4DCD6',
    borderRadius: 6,
    paddingHorizontal: 10,
    paddingVertical: 8,
    backgroundColor: '#F5EBE0',
    color: '#3E2723',
    minHeight: 70,
    textAlignVertical: 'top',
  },
  notesFooter: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 6 },
  notesCounter: { fontSize: 11, color: '#999' },
  notesSaveButton: { backgroundColor: '#C82333', borderRadius: 6, paddingVertical: 8, paddingHorizontal: 14 },
  changeCard: { borderLeftWidth: 3, borderLeftColor: '#C82333', paddingLeft: 8, marginBottom: 8 },
  changeTitle: { fontSize: 13, fontWeight: '700', color: '#3E2723', marginBottom: 2 },
  changeLine: { fontSize: 12, color: '#3E2723', marginBottom: 2 },
  // Pedido personalizado: gold card so it never blends in with catalog orders.
  customCard: { backgroundColor: '#FFF6DC', borderColor: '#D4A017', borderWidth: 2, borderLeftWidth: 8 },
  customBadgeRow: { flexDirection: 'row', alignItems: 'center', marginTop: 4, marginLeft: -8 },
  customBadge: { backgroundColor: '#D4A017', borderRadius: 4, paddingHorizontal: 6, paddingVertical: 2, marginLeft: 8 },
  customBadgeText: { color: '#3E2723', fontSize: 10, fontWeight: '800', letterSpacing: 0.5 },
  priceMissing: { color: '#C82333', fontWeight: '700' },
  customBox: { backgroundColor: '#FCE9B0', borderRadius: 6, padding: 10, marginBottom: 4 },
  customBoxLabel: { fontSize: 12, fontWeight: '800', color: '#7A5A00', textTransform: 'uppercase', marginBottom: 4 },
  priceRow: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  priceInput: {
    flex: 1,
    minWidth: 0,
    borderWidth: 1,
    borderColor: '#D4A017',
    borderRadius: 6,
    paddingHorizontal: 10,
    paddingVertical: 8,
    backgroundColor: '#fff',
    color: '#3E2723',
  },
  customPriceButton: { backgroundColor: '#C82333', borderRadius: 6, paddingVertical: 10, paddingHorizontal: 12, flexShrink: 0 },
  timeRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 2 },
  timeButton: { borderWidth: 1, borderColor: '#C82333', borderRadius: 6, paddingVertical: 4, paddingHorizontal: 10 },
  timeButtonText: { color: '#C82333', fontSize: 12, fontWeight: '700' },
  customHint: { fontSize: 11, color: '#7A5A00', marginTop: 6 },
});