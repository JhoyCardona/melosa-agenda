import { useEffect, useMemo, useRef, useState } from 'react';
import api, { getWithRetry } from '../api';
import type { DeliveryPreview, PublicCakeCatalog } from '../types';
import { AnnouncementBar, SiteFooter, SiteHeader } from '../components/SiteChrome';
import { waLink, BUSINESS } from '../config';
import { MAX_CLIENT_NAME, earliestDeliveryDateString, formatDeliveryDate } from '../bookingShared';
import './BookingPage.css';
import './CustomOrderPage.css';

// "Pedido personalizado": the client already pitched their idea by WhatsApp
// and Melosa said yes, so she sent them this link (it's not in the site menu).
// The order is booked with no price — Melosa sets it from the agenda, and the
// client pays once she sends it.

// Mirrors the backend (customOrderController.ts).
const CUSTOM_ORDER_PREP_MINUTES = 30;
const MAX_PORTIONS = 300;
const MAX_FLAVOR = 80;
const MAX_NOTES = 1000;
const OTHER = '__otro__';

interface CustomOrderResult {
  ticketNumber: number;
  deliveryDate: string;
  deliveryTimeLabel: string;
}

// A select of the flavors Melosa has active in the catalog, plus "Otro" that
// opens a free-text box (a custom cake may use a flavor that isn't listed).
function FlavorPicker(props: {
  label: string;
  options: string[];
  value: string;
  onChange: (v: string) => void;
}) {
  const { label, options, value, onChange } = props;
  const [choice, setChoice] = useState('');
  // No active flavors loaded (or the catalog failed): plain text box.
  const freeText = options.length === 0 || choice === OTHER;
  return (
    <>
      <label className="field-label">{label}</label>
      {options.length > 0 && (
        <select
          value={choice}
          onChange={(e) => {
            setChoice(e.target.value);
            onChange(e.target.value === OTHER ? '' : e.target.value);
          }}
        >
          <option value="" disabled>
            Elige una opción
          </option>
          {options.map((o) => (
            <option key={o} value={o}>
              {o}
            </option>
          ))}
          <option value={OTHER}>Otro (lo escribo yo)</option>
        </select>
      )}
      {freeText && (
        <input
          type="text"
          maxLength={MAX_FLAVOR}
          placeholder="Escribe el sabor"
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
      )}
    </>
  );
}

export default function CustomOrderPage() {
  const earliestDate = earliestDeliveryDateString();

  const [bizcochos, setBizcochos] = useState<string[]>([]);
  const [rellenos, setRellenos] = useState<string[]>([]);
  useEffect(() => {
    getWithRetry<PublicCakeCatalog>('/public-orders/cake-catalog')
      .then((c) => {
        const names = (kind: string) =>
          Array.from(new Set(c.flavors.filter((f) => f.kind === kind).map((f) => f.name))).sort((a, b) =>
            a.localeCompare(b, 'es'),
          );
        setBizcochos(names('BIZCOCHO'));
        setRellenos(names('RELLENO'));
      })
      .catch(() => {
        // Falls back to free-text flavor boxes.
      });
  }, []);

  // ---- Reference photo (uploaded as soon as it's picked) ----
  const [photoPreview, setPhotoPreview] = useState<string | null>(null);
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [photoError, setPhotoError] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  async function handlePhoto(file: File | undefined) {
    setPhotoError('');
    setPhotoUrl(null);
    if (!file) {
      setPhotoPreview(null);
      return;
    }
    setPhotoPreview(URL.createObjectURL(file));
    setUploading(true);
    try {
      const form = new FormData();
      form.append('image', file);
      const res = await api.post<{ imageUrl: string }>('/public-orders/custom/upload-image', form, { timeout: 60000 });
      setPhotoUrl(res.data.imageUrl);
    } catch (error) {
      setPhotoError(
        (error as { response?: { data?: { error?: string } } })?.response?.data?.error ??
          'No se pudo subir la foto. Revisa tu conexión e intenta de nuevo.',
      );
    } finally {
      setUploading(false);
    }
  }

  // ---- Fields ----
  const [portions, setPortions] = useState('');
  const [bizcocho, setBizcocho] = useState('');
  const [relleno, setRelleno] = useState('');
  const [notes, setNotes] = useState('');
  const [deliveryDate, setDeliveryDate] = useState('');
  const [clientName, setClientName] = useState('');
  const [clientPhone, setClientPhone] = useState('');

  const portionsNumber = Number(portions);
  const portionsValid = Number.isInteger(portionsNumber) && portionsNumber >= 1 && portionsNumber <= MAX_PORTIONS;

  // ---- Pickup-time preview for the chosen date ----
  const [preview, setPreview] = useState<DeliveryPreview | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);
  useEffect(() => {
    if (!deliveryDate) {
      setPreview(null);
      return;
    }
    setLoadingPreview(true);
    api
      .get<DeliveryPreview>('/public-orders/availability', {
        params: { date: deliveryDate, minutes: CUSTOM_ORDER_PREP_MINUTES },
      })
      .then((res) => setPreview(res.data))
      .catch(() => setPreview(null))
      .finally(() => setLoadingPreview(false));
  }, [deliveryDate]);
  const dateTooSoon = !!deliveryDate && deliveryDate < earliestDate;
  const dateOk = !!deliveryDate && !dateTooSoon && !!preview?.isBusinessDay && !preview.isBlocked && !!preview.fits;

  // What's still missing, listed above the button so the client knows why it's off.
  const missing = useMemo(() => {
    const m: string[] = [];
    if (!photoUrl) m.push('la foto de referencia');
    if (!portionsValid) m.push('las porciones');
    if (!bizcocho.trim()) m.push('el sabor del bizcocho');
    if (!relleno.trim()) m.push('el sabor del relleno');
    if (!dateOk) m.push('una fecha disponible');
    if (!clientName.trim()) m.push('tu nombre');
    if (clientPhone.replace(/\D/g, '').length < 7) m.push('tu teléfono');
    return m;
  }, [photoUrl, portionsValid, bizcocho, relleno, dateOk, clientName, clientPhone]);

  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [sent, setSent] = useState<{ ticketNumber: number; waHref: string } | null>(null);

  async function handleSubmit() {
    setErrorMessage('');
    setSubmitting(true);
    try {
      const name = clientName.trim();
      const phone = clientPhone.replace(/[^\d+]/g, '');
      const res = await api.post<CustomOrderResult>('/public-orders/custom', {
        clientName: name,
        clientPhone: phone,
        deliveryDate,
        portions: portionsNumber,
        bizcocho: bizcocho.trim(),
        relleno: relleno.trim(),
        notes: notes.trim(),
        referenceImageUrl: photoUrl,
      });
      const waHref = waLink(
        `${name}\n` +
          `Tel: ${phone}\n\n` +
          `Pedido personalizado — Ticket #${res.data.ticketNumber}\n\n` +
          `Porciones: ${portionsNumber}\n` +
          `Bizcocho: ${bizcocho.trim()}\n` +
          `Relleno: ${relleno.trim()}\n\n` +
          `Día: ${formatDeliveryDate(deliveryDate)}\n` +
          `Hora: ${res.data.deliveryTimeLabel} (hora mínima de entrega)\n\n` +
          `Ya agendé mi pedido personalizado, quedo pendiente del precio para hacer el pago.`,
      );
      setSent({ ticketNumber: res.data.ticketNumber, waHref });
      window.scrollTo({ top: 0, behavior: 'smooth' });
      window.location.href = waHref;
    } catch (error) {
      setErrorMessage(
        (error as { response?: { data?: { error?: string } } })?.response?.data?.error ??
          'No se pudo enviar el pedido. Revisa tu conexión e intenta de nuevo.',
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="booking-page custom-order-page">
      <AnnouncementBar />
      <SiteHeader />

      <main className="booking-main">
        {sent ? (
          <section className="booking-block booking-sent">
            <h2>¡Tu pedido personalizado quedó agendado!</h2>
            <p>
              Tu número de ticket es <strong>#{sent.ticketNumber}</strong>. Envíanos el resumen por WhatsApp: Melosa
              revisa tu pedido y te responde con el precio.
            </p>
            <p className="field-hint">No hagas ningún pago hasta recibir el precio de tu pedido.</p>
            <a className="btn btn-primary" href={sent.waHref}>
              Abrir WhatsApp
            </a>
          </section>
        ) : (
          <>
            <h1>Pedido personalizado</h1>
            <p className="muted cart-intro">
              Cuéntanos tu idea con todos los detalles. Al enviarlo te damos un número de ticket y Melosa te
              responde por WhatsApp con el precio. Aquí no pagas nada todavía.
            </p>

            {/* ---------- Foto ---------- */}
            <section className="booking-block">
              <h2>1. Foto de referencia</h2>
              <p className="field-hint">Una foto de algo parecido a lo que quieres (de Instagram, Pinterest, etc.).</p>
              <button
                type="button"
                className={`custom-photo-drop${photoPreview ? ' has-photo' : ''}`}
                onClick={() => fileRef.current?.click()}
              >
                {photoPreview ? (
                  <img src={photoPreview} alt="Tu foto de referencia" />
                ) : (
                  <span>
                    <strong>Toca para subir tu foto</strong>
                    <br />
                    JPG o PNG, hasta 8 MB
                  </span>
                )}
              </button>
              <input
                ref={fileRef}
                type="file"
                accept="image/*"
                hidden
                onChange={(e) => handlePhoto(e.target.files?.[0])}
              />
              {uploading && <p className="slot-hint">Subiendo foto...</p>}
              {photoUrl && !uploading && (
                <p className="custom-photo-ok">
                  Foto lista ✓{' '}
                  <button type="button" className="link-button" onClick={() => fileRef.current?.click()}>
                    Cambiar foto
                  </button>
                </p>
              )}
              {photoError && <p className="warning">{photoError}</p>}
            </section>

            {/* ---------- Torta ---------- */}
            <section className="booking-block">
              <h2>2. Tu torta</h2>
              <label className="field-label">Cantidad de porciones</label>
              <input
                type="number"
                inputMode="numeric"
                min={1}
                max={MAX_PORTIONS}
                placeholder="Ej: 20"
                value={portions}
                onChange={(e) => setPortions(e.target.value)}
              />
              {portions && !portionsValid && (
                <p className="warning">Escribe un número de porciones entre 1 y {MAX_PORTIONS}.</p>
              )}

              <FlavorPicker label="Sabor del bizcocho" options={bizcochos} value={bizcocho} onChange={setBizcocho} />
              <FlavorPicker label="Sabor del relleno" options={rellenos} value={relleno} onChange={setRelleno} />

              <label className="field-label">Notas</label>
              <textarea
                maxLength={MAX_NOTES}
                rows={5}
                placeholder="Ej: dos pisos, tonos lila y dorado, que diga 'Feliz cumple Sofi', con mariposas..."
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
              <p className="field-hint">
                Todos los detalles que nos ayuden a hacerla como la imaginas: colores, texto, tema, decoración.{' '}
                {notes.length}/{MAX_NOTES}
              </p>
            </section>

            {/* ---------- Fecha ---------- */}
            <section className="booking-block">
              <h2>3. Fecha de entrega</h2>
              <input
                type="date"
                min={earliestDate}
                value={deliveryDate}
                onChange={(e) => setDeliveryDate(e.target.value)}
              />
              <p className="field-hint">Necesitamos al menos 2 días de anticipación.</p>
              {dateTooSoon && (
                <p className="warning">Esa fecha es muy pronto. Elige una a partir del {formatDeliveryDate(earliestDate)}.</p>
              )}
              {deliveryDate && !dateTooSoon && (
                <div className="slot-box">
                  {loadingPreview && <p className="slot-hint">Revisando ese día...</p>}
                  {!loadingPreview && preview && !preview.isBusinessDay && (
                    <p className="warning">Ese día no agendamos (domingo o festivo). Elige otra fecha.</p>
                  )}
                  {!loadingPreview && preview?.isBusinessDay && preview.isBlocked && (
                    <p className="warning">Ese día no está disponible. Elige otra fecha.</p>
                  )}
                  {!loadingPreview && preview?.isBusinessDay && !preview.isBlocked && !preview.fits && (
                    <p className="warning">Ese día ya está lleno. Elige otra fecha.</p>
                  )}
                  {!loadingPreview && dateOk && (
                    <>
                      <p className="slot-label">Tu pedido estaría listo</p>
                      <p className="slot-time">a partir de las {preview!.deliveryTimeLabel}</p>
                      <p className="slot-sub">Puedes recogerlo a esa hora o más tarde, hasta las {preview!.closesAtLabel}</p>
                    </>
                  )}
                </div>
              )}
            </section>

            {/* ---------- Datos ---------- */}
            <section className="booking-block">
              <h2>4. Tus datos</h2>
              <label className="field-label">Nombre completo</label>
              <input
                type="text"
                maxLength={MAX_CLIENT_NAME}
                value={clientName}
                onChange={(e) => setClientName(e.target.value)}
              />
              <label className="field-label">Teléfono (WhatsApp)</label>
              <input type="tel" value={clientPhone} onChange={(e) => setClientPhone(e.target.value)} />
            </section>

            <section className="booking-block booking-pickup">
              <h2>Todos los pedidos son para recoger en el local</h2>
              <p className="booking-pickup-address">{BUSINESS.addressLine}</p>
              <p className="booking-pickup-sub">
                {BUSINESS.city} · Estación de metro más cercana: {BUSINESS.nearestMetro}
              </p>
            </section>

            <section className="booking-block custom-submit">
              {missing.length > 0 && <p className="field-hint">Te falta: {missing.join(', ')}.</p>}
              <button
                type="button"
                className="btn btn-primary"
                disabled={missing.length > 0 || submitting || uploading}
                onClick={handleSubmit}
              >
                {submitting ? 'Enviando...' : 'Agendar y enviar por WhatsApp'}
              </button>
              {errorMessage && <p className="warning">{errorMessage}</p>}
            </section>
          </>
        )}
      </main>

      <SiteFooter />
    </div>
  );
}
