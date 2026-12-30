import { Request, Response } from 'express';
import { PrismaClient, OrderSource, OrderStatus } from '@prisma/client';
import { AuthRequest } from '../middleware/authMiddleware';
import { isBusinessDay } from '../utils/colombianHolidays';
import { computePaymentDueDate, earliestPublicDeliveryDate, isValidIsoDate } from '../utils/colombiaTime';
import { minutesToLabel, isDateBlocked, openMinuteFor, CLOSE_MINUTE } from '../services/availability';
import { computeRequiredPaymentPercent } from '../services/pricing';
import { MAX_CLIENT_NAME_LENGTH } from '../services/limits';
import cloudinary from '../config/cloudinary';

// "Pedido personalizado": the client pitches an idea by WhatsApp, and if Melosa
// can make it she sends them the /pedido-personalizado link. The order is born
// with no price (totalPrice 0) — Melosa finds it by ticket in the agenda and
// sets the price there (setCustomOrderPrice). The client is told to wait for
// that price before paying.

const prisma = new PrismaClient();

// The client picks the pickup time themselves, in steps of this many minutes,
// within the day's delivery window. A custom order does NOT take room on the
// day's timeline (no reserveDeliverySlot, cursor untouched) — same as an admin
// order with a fixed clock time.
export const CUSTOM_PICKUP_STEP_MINUTES = 30;

export const MAX_CUSTOM_PORTIONS = 300;
export const MAX_FLAVOR_LENGTH = 80;
export const MAX_CLIENT_NOTES_LENGTH = 1000;

// The reference photo must be one we uploaded ourselves (uploadCustomReferenceImage),
// not an arbitrary URL someone posts straight to the public endpoint.
const OWN_UPLOAD_PREFIX = 'https://res.cloudinary.com/';

// Public, no-auth upload of the client's reference photo ("quiero algo así").
export async function uploadCustomReferenceImage(req: Request, res: Response) {
  if (!req.file) {
    return res.status(400).json({ error: 'No se envió ninguna imagen' });
  }
  try {
    const base64Image = `data:${req.file.mimetype};base64,${req.file.buffer.toString('base64')}`;
    const result = await cloudinary.uploader.upload(base64Image, {
      folder: 'melosa-agenda/pedidos-personalizados',
      transformation: [{ width: 1200, crop: 'limit' }, { quality: 'auto' }, { fetch_format: 'auto' }],
    });
    res.status(201).json({ imageUrl: result.secure_url });
  } catch (error) {
    console.error('Error subiendo foto de referencia:', error);
    res.status(500).json({ error: 'Error al subir la imagen' });
  }
}

function trimmed(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

export async function createCustomOrder(req: Request, res: Response) {
  const clientName = trimmed(req.body.clientName);
  const clientPhone = trimmed(req.body.clientPhone);
  const deliveryDate = trimmed(req.body.deliveryDate);
  const bizcocho = trimmed(req.body.bizcocho);
  const relleno = trimmed(req.body.relleno);
  const clientNotes = trimmed(req.body.notes);
  const referenceImageUrl = trimmed(req.body.referenceImageUrl);
  const portions = Number(req.body.portions);
  const pickupMinutes = Number(req.body.pickupMinutes);

  if (!clientName || !clientPhone || !deliveryDate) {
    return res.status(400).json({ error: 'Nombre, teléfono y fecha de entrega son obligatorios.' });
  }
  if (clientName.length > MAX_CLIENT_NAME_LENGTH) {
    return res.status(400).json({ error: `El nombre no puede pasar de ${MAX_CLIENT_NAME_LENGTH} caracteres.` });
  }
  if (!referenceImageUrl || !referenceImageUrl.startsWith(OWN_UPLOAD_PREFIX)) {
    return res.status(400).json({ error: 'Sube una foto de referencia de lo que quieres.' });
  }
  if (!Number.isInteger(portions) || portions < 1 || portions > MAX_CUSTOM_PORTIONS) {
    return res.status(400).json({ error: `Las porciones deben ser un número entre 1 y ${MAX_CUSTOM_PORTIONS}.` });
  }
  if (!bizcocho || !relleno) {
    return res.status(400).json({ error: 'Escribe el sabor del bizcocho y del relleno.' });
  }
  if (bizcocho.length > MAX_FLAVOR_LENGTH || relleno.length > MAX_FLAVOR_LENGTH) {
    return res.status(400).json({ error: `El sabor no puede pasar de ${MAX_FLAVOR_LENGTH} caracteres.` });
  }
  if (clientNotes.length > MAX_CLIENT_NOTES_LENGTH) {
    return res.status(400).json({ error: `Las notas no pueden pasar de ${MAX_CLIENT_NOTES_LENGTH} caracteres.` });
  }

  // Same date rules as a catalog booking (createPublicOrder).
  if (!isValidIsoDate(deliveryDate)) {
    return res.status(400).json({ error: 'La fecha de entrega no es válida.' });
  }
  const earliest = earliestPublicDeliveryDate();
  if (deliveryDate < earliest) {
    return res.status(400).json({
      error: `Necesitamos al menos 2 días de anticipación. Elige una fecha a partir del ${earliest}.`,
    });
  }
  if (!isBusinessDay(deliveryDate)) {
    return res.status(400).json({ error: 'No se agenda ese día (domingo o festivo)' });
  }
  if (await isDateBlocked(deliveryDate)) {
    return res.status(400).json({ error: 'Ese día no está disponible. Elige otra fecha.' });
  }

  const openMinute = openMinuteFor(deliveryDate);
  if (
    !Number.isInteger(pickupMinutes) ||
    pickupMinutes < openMinute ||
    pickupMinutes > CLOSE_MINUTE ||
    (pickupMinutes - openMinute) % CUSTOM_PICKUP_STEP_MINUTES !== 0
  ) {
    return res.status(400).json({
      error: `Elige una hora de entrega entre las ${minutesToLabel(openMinute)} y las ${minutesToLabel(CLOSE_MINUTE)}`,
    });
  }

  const normalizedPhone = clientPhone.replace(/[^\d+]/g, '');
  if (normalizedPhone.replace(/\D/g, '').length < 7) {
    return res.status(400).json({
      error: 'El teléfono no parece válido. Escríbelo con el indicativo del país si es del exterior.',
    });
  }

  try {
    const order = await prisma.order.create({
        data: {
          clientName,
          clientPhone: normalizedPhone,
          deliveryDate: new Date(deliveryDate),
          // Client-chosen clock time, off the timeline: duration 0 so the
          // agenda's "recoge desde" (start + duration) is exactly that time.
          deliveryStartMinutes: pickupMinutes,
          deliveryDurationMin: 0,
          source: OrderSource.WEB_CUSTOM,
          status: OrderStatus.AWAITING_PAYMENT,
          paymentDueDate: computePaymentDueDate(deliveryDate, pickupMinutes),
          // Recomputed when Melosa sets the price.
          requiredPaymentPercent: 50,
          totalPrice: 0,
          clientNotes: clientNotes || null,
          // No "modificar mi pedido" link: that flow only understands catalog
          // lines. Changes to a custom order go through WhatsApp.
          accessToken: null,
          items: {
            create: [
              {
                customName: 'Pedido personalizado',
                customSize: `${portions} ${portions === 1 ? 'porción' : 'porciones'}`,
                customFlavor: bizcocho,
                relleno,
                referenceImageUrl,
                priceAtOrder: 0,
                pointsAtOrder: 0,
                prepMinutesAtOrder: 0,
              },
            ],
          },
        },
      });

    res.status(201).json({
      ticketNumber: order.ticketNumber,
      deliveryDate,
      deliveryTimeLabel: minutesToLabel(order.deliveryStartMinutes + order.deliveryDurationMin),
    });
  } catch (error) {
    console.error('Error creando pedido personalizado:', error);
    res.status(500).json({ error: 'Error al crear el pedido' });
  }
}

// Melosa sets (or corrects) the price of a custom order from the agenda.
// PATCH /orders/:orderId/custom-price { price }
export async function setCustomOrderPrice(req: AuthRequest, res: Response) {
  const orderId = req.params.orderId as string;
  const price = Number(req.body.price);
  if (!Number.isInteger(price) || price <= 0) {
    return res.status(400).json({ error: 'El precio debe ser un número mayor a 0' });
  }

  try {
    const order = await prisma.order.findUnique({ where: { id: orderId }, include: { items: true } });
    if (!order) return res.status(404).json({ error: 'Pedido no encontrado' });
    if (order.source !== OrderSource.WEB_CUSTOM || order.items.length !== 1) {
      return res.status(409).json({ error: 'Solo se le pone precio así a un pedido personalizado' });
    }
    const closed: OrderStatus[] = [OrderStatus.CANCELLED, OrderStatus.COMPLETED, OrderStatus.FULLY_PAID];
    if (closed.includes(order.status)) {
      return res.status(409).json({ error: 'Este pedido ya está pagado, entregado o cancelado: no se le cambia el precio' });
    }
    // Lowering the price below what the client already paid would leave money
    // unaccounted for — that case is handled by hand (saldo a favor).
    if (price < Number(order.depositPaid)) {
      return res.status(409).json({
        error: `El cliente ya abonó $${Number(order.depositPaid).toLocaleString('es-CO')}. El precio no puede ser menor.`,
      });
    }

    const updated = await prisma.$transaction(async (tx) => {
      await tx.orderItem.update({ where: { id: order.items[0].id }, data: { priceAtOrder: price } });
      return tx.order.update({
        where: { id: orderId },
        data: {
          totalPrice: price,
          requiredPaymentPercent: computeRequiredPaymentPercent([{ fullPaymentIfAlone: false }], price),
          // Deposit already covers the whole new price → it's fully paid.
          ...(Number(order.depositPaid) >= price && { status: OrderStatus.FULLY_PAID }),
        },
      });
    });
    res.json(updated);
  } catch (error) {
    console.error('Error poniendo precio al pedido personalizado:', error);
    res.status(500).json({ error: 'Error al guardar el precio' });
  }
}
