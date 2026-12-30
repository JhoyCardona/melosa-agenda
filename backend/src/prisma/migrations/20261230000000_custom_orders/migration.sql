-- Pedidos personalizados (Dec 2026). Additive only: a new OrderSource value and
-- a nullable column — existing orders are untouched.
ALTER TYPE "OrderSource" ADD VALUE 'WEB_CUSTOM';

ALTER TABLE "Order" ADD COLUMN "clientNotes" TEXT;
