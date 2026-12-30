// ALFAJOR isn't a pickable option next to Vainilla/Chocolate — it's the fixed
// flavor the ALFAJOR_CAKE design always locks to (no flavor picker shown).
export type Flavor = 'VAINILLA' | 'CHOCOLATE' | 'ALFAJOR';

export interface ProductVariant {
  id: string;
  label: string;
  price: string;
  points: number;
  // Minutes this variant occupies on the delivery-day timeline.
  prepMinutes: number;
  // Portion count (5/10/15/20...), null when not sold by portions. Drives the
  // premium-relleno surcharge — set explicitly per variant, never parsed from
  // `label`.
  portions: number | null;
  enPromocion: boolean;
  // How many print images this size can carry. 1 for the ordinary case (a
  // single upload); a design like the memory cake sets this higher per size.
  maxCustomImages: number;
  // Client-facing choice that changes price + photo but isn't a color (gatitos
  // minicake: "1 gato" / "3 gatos"). Null for an ordinary variant.
  optionLabel: string | null;
  // Photo shown while this variant is selected; null falls back to the design's.
  imageUrl: string | null;
}

// One photo of a design in a given color. `colorName` is freeform text set by
// however the catalog was loaded (folder/file naming, not a master list).
export interface ProductDesignImage {
  id: string;
  colorName: string;
  imageUrl: string;
}

export interface ProductDesign {
  id: string;
  name: string;
  category: string;
  shape: string | null;
  imageUrl: string | null;
  allowsCustomImage: boolean;
  // True when the client MUST upload a print-ready image for this design
  // (Melosa doesn't edit/design the print herself). Meaningless unless
  // allowsCustomImage is also true.
  requiresCustomImage: boolean;
  allowsCustomText: boolean;
  // Per-design cap on the custom phrase/number length (20 by default; some
  // designs — smaller print area — cap it lower).
  customTextMaxLength: number;
  // Heading for the option picker ("Cantidad de gatos"); null = no picker.
  optionTitle: string | null;
  variants: ProductVariant[];
  images: ProductDesignImage[];
}

// Shape is a client pick on BookingPage (color-picker rework), not a fixed
// ProductDesign field. "Redonda" is the default.
export type CakeShape = 'Redonda' | 'Corazón';
export const CAKE_SHAPES: CakeShape[] = ['Redonda', 'Corazón'];

// Response of GET /public-orders/availability?date=&minutes=
export interface DeliveryPreview {
  isBusinessDay: boolean;
  isBlocked?: boolean;
  deliveryStartMinutes?: number;
  deliveryDurationMin?: number;
  deliveryEndMinutes?: number;
  deliveryTimeLabel?: string;
  closesAtLabel?: string;
  fits?: boolean;
}

export type ItemCategory = 'CAKE' | 'ALFAJOR_CAKE' | 'ALFAJOR_UNIT' | 'CUPCAKE' | 'DESSERT';
// Product lines on the catalog v2 machinery (see catalogLines.ts).
export type CatalogCategory = 'CAKE' | 'ALFAJOR_CAKE' | 'ALFAJOR_UNIT' | 'CUPCAKE';

// One configured product line in the in-progress order. Carries a snapshot so
// the cart can render without re-fetching the catalog. Two shapes:
//  - LegacyCartItem: the variant-based catalog (today only the alfajor
//    minicake). No `kind` — carts saved before catalog v2 have none.
//  - CakeCartItem: a catalog v2 cake (color + size + flavors + shape ids).
export interface LegacyCartItem {
  kind?: 'legacy';
  key: string;
  designId: string;
  designName: string;
  designImageUrl: string | null;
  variantId: string;
  variantLabel: string;
  price: number;
  points: number;
  prepMinutes: number;
  flavor: Flavor;
  relleno: string;
  shape: CakeShape;
  color?: string;
  customText?: string;
  customImageUrl?: string;
  // Extra print images beyond the single-image case above, for a design whose
  // variant allows more than one (memory cake and similar).
  customImageUrls?: string[];
  // Client's WhatsApp reference photo ("quiero algo así"). Separate from
  // customImageUrl, which is edible-print artwork.
  referenceImageUrl?: string;
  // Set only when the line has print image(s); its surcharge is inside `price`.
  printImageType?: PrintImageType;
  // Client ticked "No quiero imágenes" on a design whose image is optional.
  withoutImages?: boolean;
  // Set on a line of an order being modified that the client hasn't touched:
  // it's sent back as { keepItemId } and the server keeps it exactly as booked.
  // Editing the line replaces it with a fresh one (no keepItemId, wasEdited).
  keepItemId?: string;
  wasEdited?: boolean;
}

export interface CakeCartItem {
  kind: 'cake';
  key: string;
  designId: string;
  designName: string;
  designImageUrl: string | null;
  colorId: string;
  color: string;
  sizeId: string;
  sizeLabel: string;
  portions: number;
  bizcochoId: string;
  bizcochoName: string;
  rellenoId: string;
  rellenoName: string;
  shapeId: string;
  shapeName: string;
  // Snapshot of the price/minutes shown when added; the server re-prices.
  price: number;
  prepMinutes: number;
  // Small alfajores: how many alfajores this line is (the quantity picked).
  // Absent on cakes.
  unitsPerBox?: number;
  // Small alfajores only: the quantity and box picked (ids for the order, the
  // box name/photo for the cart). bizcochoId/rellenoId are '' on these lines.
  quantityId?: string;
  boxId?: string;
  boxName?: string;
  boxImageUrl?: string | null;
  // Price of the box alone, already inside `price` (shown to the client).
  boxPrice?: number;
  // Product line, for labels ("Cupcakes x6"). Absent on lines added before it
  // existed and on lines kept from an order being modified.
  line?: CatalogCategory;
  customText?: string;
  customImageUrls?: string[];
  // Set only when customImageUrls has at least one image; its surcharge is
  // already inside `price`.
  printImageType?: PrintImageType;
  // Client ticked "No quiero imágenes" on a design whose image is optional.
  withoutImages?: boolean;
  // Set on a line of an order being modified that the client hasn't touched:
  // it's sent back as { keepItemId } and the server keeps it exactly as booked.
  // Editing the line replaces it with a fresh one (no keepItemId, wasEdited).
  keepItemId?: string;
  wasEdited?: boolean;
}

export type CartItem = LegacyCartItem | CakeCartItem;

// ─── "Modificar mi pedido" (POST /public-orders/manage/*) ───

export interface ManagedOrderItem {
  id: string;
  kind: 'cake' | 'legacy';
  productDesignId: string | null;
  variantId: string | null;
  designName: string;
  designImageUrl: string | null;
  sizeLabel: string | null;
  color: string | null;
  flavor: Flavor | null;
  // Catalog v2 lines: bizcocho / relleno names as booked.
  bizcocho: string | null;
  relleno: string | null;
  shape: string | null;
  customText: string | null;
  customImageUrls: string[];
  printImageType: PrintImageType | null;
  price: number;
  prepMinutes: number;
  // Alfajores in a small-alfajor line (the quantity picked), else null.
  unitsPerBox: number | null;
}

export interface ManagedOrderView {
  ticketNumber: number;
  clientName: string;
  deliveryDate: string;
  deliveryTimeLabel: string;
  status: string;
  totalPrice: number;
  depositPaid: number;
  // Why it can't be changed anymore (cancelled, < 48h…), or null.
  lockedReason: string | null;
  items: ManagedOrderItem[];
}

// What a proposed change does (preview) or did (modify → `change`).
export interface OrderChangeSummary {
  deliveryDate: string;
  deliveryTimeLabel: string;
  previousTimeLabel: string;
  previousTotal: number;
  totalPrice: number;
  paid: number;
  owed: number;
  credit: number;
}

export function isCakeItem(item: CartItem): item is CakeCartItem {
  return item.kind === 'cake';
}

// ─── Catalog v2: public cake catalog (GET /public-orders/cake-catalog) ───

export type PrintImageType = 'NON_EDIBLE' | 'EDIBLE';

export interface PublicCakeSize {
  sizeId: string;
  label: string;
  portions: number;
  prepMinutes: number;
  price: number;
}

export interface PublicCakeColor {
  id: string;
  colorName: string;
  imageUrl: string;
  // Small alfajores: `price` is the price of ONE alfajor of that size.
  sizes: PublicCakeSize[];
  bizcochoIds: string[];
  rellenoIds: string[];
  shapes: { id: string; name: string }[];
}

export interface PublicCakeDesign {
  id: string;
  name: string;
  // Product line: cakes, alfajor cakes and small-alfajor boxes share this
  // catalog shape.
  category: CatalogCategory;
  allowsCustomImage: boolean;
  requiresCustomImage: boolean;
  // Print materials the client may pick (one or both). Older servers may not
  // send it: treat a missing list as both.
  printImageTypes?: PrintImageType[];
  allowsCustomText: boolean;
  customTextMaxLength: number;
  // Plain text shown under the name on the product page (null = none).
  description: string | null;
  // Legacy (old alfajor box designs); always null now.
  unitsPerBox: number | null;
  imageLimits: Record<string, number>;
  colors: PublicCakeColor[];
}

export interface PublicCakeFlavor {
  id: string;
  name: string;
  kind: FlavorKind;
  surcharges: Record<string, number>;
}

export interface PublicCakeCatalog {
  designs: PublicCakeDesign[];
  // Home page "Favoritos" picked by Melosa in the admin, in display order
  // (cake catalog only). colorId null = the design's first color. Missing on
  // an older backend.
  featured?: { designId: string; colorId: string | null }[];
  flavors: PublicCakeFlavor[];
  // Per-cake surcharge for adding print image(s), by print type (cake prices).
  printImagePrices: Record<PrintImageType, number>;
  // The same, per product line (cupcakes charge their own, once per box).
  // Missing on an older backend — read it through linePrintImagePrices().
  printImagePricesByLine?: Partial<Record<CatalogCategory, Record<PrintImageType, number>>>;
  // Small alfajores: quantities and boxes every flavor shares. Null/missing
  // when the request didn't include ALFAJOR_UNIT.
  alfajorBoxes?: PublicAlfajorBoxes | null;
}

export interface PublicAlfajorQuantity {
  id: string;
  units: number;
  prepMinutes: number;
}

export interface PublicAlfajorBox {
  id: string;
  name: string;
  imageUrl: string | null;
  // { quantityId: { sizeId: box price } } — a missing entry isn't offered.
  prices: Record<string, Record<string, number>>;
}

export interface PublicAlfajorBoxes {
  quantities: PublicAlfajorQuantity[];
  boxes: PublicAlfajorBox[];
}

// ─── Small alfajores: admin "Cajas y cantidades" (GET /alfajor-boxes) ───

export interface AlfajorQuantitySetting {
  id: string;
  units: number;
  prepMinutes: number;
  active: boolean;
}

export interface AlfajorBoxSetting {
  id: string;
  name: string;
  imageUrl: string | null;
  active: boolean;
  prices: Record<string, Record<string, number>>;
}

export interface AlfajorBoxSettings {
  quantities: AlfajorQuantitySetting[];
  boxes: AlfajorBoxSetting[];
  sizes: { id: string; label: string; active: boolean }[];
}

// ─── Catalog v2: global cake settings (GET /cake-settings, admin only) ───
// `usedByColors` = how many design colors reference the row, so the UI can
// warn before a delete wipes it from all of them. Named *Setting to stay clear
// of the legacy CakeShape string union above (still used by the booking page).

export interface CakeSizeSetting {
  id: string;
  label: string;
  portions: number;
  prepMinutes: number;
  requiresFullPayment: boolean;
  active: boolean;
  usedByColors: number;
}

export type FlavorKind = 'BIZCOCHO' | 'RELLENO';

export interface CakeFlavorSetting {
  id: string;
  name: string;
  kind: FlavorKind;
  active: boolean;
  usedByColors: number;
  // { sizeId: surcharge in pesos } — a size missing from the map costs 0 extra.
  surcharges: Record<string, number>;
}

export interface CakeShapeSetting {
  id: string;
  name: string;
  active: boolean;
  usedByColors: number;
}

export interface CakeSettings {
  sizes: CakeSizeSetting[];
  bizcochos: CakeFlavorSetting[];
  rellenos: CakeFlavorSetting[];
  shapes: CakeShapeSetting[];
}

// ─── Catalog v2: designs (GET /cake-designs, admin only) ───

export interface DesignColorConfig {
  id: string;
  colorName: string;
  imageUrl: string;
  flavorIds: string[];
  shapeIds: string[];
  // { sizeId: price } — a size missing from the map isn't offered in this color.
  sizePrices: Record<string, number>;
}

export interface CakeDesignV2 {
  id: string;
  name: string;
  imageUrl: string | null;
  allowsCustomImage: boolean;
  requiresCustomImage: boolean;
  printImageTypes: PrintImageType[];
  allowsCustomText: boolean;
  customTextMaxLength: number;
  // Small-alfajor boxes: alfajores per box, and the box's own minutes on the
  // timeline (null = the size's). Null on cakes.
  unitsPerBox: number | null;
  prepMinutes: number | null;
  // Plain text shown under the name on the public product page (cakes only).
  description: string | null;
  // { sizeId: max print images } — a size missing from the map allows 1.
  imageLimits: Record<string, number>;
  colors: DesignColorConfig[];
}
