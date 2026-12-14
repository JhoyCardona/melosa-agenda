import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import api, { getWithRetry } from '../api';
import type { CakeCartItem, PrintImageType, PublicCakeCatalog, PublicCakeColor } from '../types';
import { isCakeItem } from '../types';
import { useOrderDraft } from '../context/OrderDraft';
import { AnnouncementBar, SiteFooter, SiteHeader } from '../components/SiteChrome';
import AddedToCart from '../components/AddedToCart';
import AlfajorBoxConfigurator from '../components/AlfajorBoxConfigurator';
import { CART_HREF } from '../components/CartButton';
import { cakeItemStillValid, cakeLinePrice, linePrintImagePrices } from '../cartValidation';
import EditBanner from '../components/EditBanner';
import {
  MAX_ALFAJORES,
  MAX_ITEMS,
  PRINT_TYPE_LABELS,
  PRINT_TYPE_HINT,
  allowedPrintTypes,
  alfajorCount,
  manageHref,
  newKey,
  pesos,
} from '../bookingShared';
import { waLink, ALFAJOR_QUOTE_MESSAGE } from '../config';
import { CATALOG_LINES } from '../catalogLines';
import './BookingPage.css';

// Booking page for a catalog v2 cake or alfajor cake: pick color → size → bizcocho → relleno →
// shape (+ text / print images when the design allows; adding images costs a
// per-cake surcharge by print type), with the live price. Date, customer data
// and submit live on the cart page. The server re-validates and re-prices
// everything.
//
// Small alfajores (ALFAJOR_UNIT) share the address but get their own
// configurator (AlfajorBoxConfigurator): a design is a flavor, and the client
// picks quantity, size, shape and box.
//
// Cupcakes (CUPCAKE) too: the size is the box (x3, x6, x12), there's no shape,
// the relleno includes "Sin relleno", and the client may upload one image per
// cupcake (or just one, repeated on all of them) for one per-box surcharge.

// Where an unknown design falls back to. Known designs go back to their own
// line's catalog (cakes or alfajor cakes).
const DEFAULT_CATALOG_HREF = '/catalogo';

export default function CakeBookingPage() {
  const { designId } = useParams();
  const navigate = useNavigate();
  const draft = useOrderDraft();
  // ?editar=<cart key>: "Cambiar" on a line of the order being modified — the
  // configurator opens with that line's picks and saving replaces it.
  const [searchParams] = useSearchParams();
  const editKey = searchParams.get('editar');
  const editingItem = draft.items.find((i): i is CakeCartItem => i.key === editKey && isCakeItem(i));

  const [catalog, setCatalog] = useState<PublicCakeCatalog | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [slow, setSlow] = useState(false);
  const [cartWasStale, setCartWasStale] = useState(false);

  // The client's picks. Each is resolved against what the current color offers
  // (see below), so switching color never leaves an invalid pick behind.
  // ?color=<id> preselects the color whose photo the client tapped (home
  // Favoritos). An unknown id falls back to the first color, like any pick.
  const [colorId, setColorId] = useState(() => searchParams.get('color') ?? '');
  const [sizeId, setSizeId] = useState('');
  const [bizcochoId, setBizcochoId] = useState('');
  const [rellenoId, setRellenoId] = useState('');
  const [shapeId, setShapeId] = useState('');
  const [customText, setCustomText] = useState('');
  const [customImages, setCustomImages] = useState<string[]>([]);
  // Every added image starts as non-edible; the client can switch to edible.
  const [printType, setPrintType] = useState<PrintImageType>('NON_EDIBLE');
  // "No quiero imágenes", only offered on designs whose image is optional.
  const [noImages, setNoImages] = useState(false);
  const [uploadingImage, setUploadingImage] = useState(false);
  const [imageError, setImageError] = useState('');
  const [justAdded, setJustAdded] = useState(false);

  useEffect(() => {
    // Every line: the cart may mix cakes and alfajor cakes, and it's validated here.
    getWithRetry<PublicCakeCatalog>('/public-orders/cake-catalog', {
      onSlow: () => setSlow(true),
      config: { params: { category: 'ALL' } },
    })
      .then((data) => {
        setCatalog(data);
        // Drop saved cake lines that no longer match the live catalog (design,
        // color, size or flavor gone, or price changed) instead of letting the
        // order fail on submit. Other kinds of lines are left to their own page.
        // Lines kept from an order being modified keep their booked price, so
        // they're not checked against today's catalog.
        const kept = draft.items.filter((i) => !isCakeItem(i) || !!i.keepItemId || cakeItemStillValid(data, i));
        if (kept.length !== draft.items.length) {
          draft.patch({ items: kept });
          setCartWasStale(true);
        }
      })
      .catch((err) => console.error('Error cargando catálogo de tortas:', err))
      .finally(() => {
        setLoaded(true);
        setSlow(false);
      });
    // Runs once on mount, validating the cart as loaded from storage.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const design = catalog?.designs.find((d) => d.id === designId);
  const boxes = design?.category === 'ALFAJOR_UNIT';
  const cupcakes = design?.category === 'CUPCAKE';
  // What one line of this page is, in the copy ("Precio de esta caja").
  const noun = boxes || cupcakes ? 'caja' : 'torta';
  const catalogHref = design ? CATALOG_LINES[design.category].catalogHref : DEFAULT_CATALOG_HREF;

  // Load the line being changed into the configurator, once. Kept lines only
  // know names (the order stores names, not ids), so match by either.
  const prefilled = useRef(false);
  useEffect(() => {
    if (prefilled.current || !catalog || !design || !editingItem) return;
    prefilled.current = true;
    const it = editingItem;
    const c = design.colors.find((x) => x.id === it.colorId) ?? design.colors.find((x) => x.colorName === it.color);
    if (!c) return;
    // Only this color's flavors: another product line may have one with the same name.
    const offered = catalog.flavors.filter((f) => c.bizcochoIds.includes(f.id) || c.rellenoIds.includes(f.id));
    const flavorId = (id: string, name: string, kind: 'BIZCOCHO' | 'RELLENO') =>
      offered.find((f) => f.id === id)?.id ?? offered.find((f) => f.kind === kind && f.name === name)?.id ?? '';
    setColorId(c.id);
    setSizeId((c.sizes.find((x) => x.sizeId === it.sizeId) ?? c.sizes.find((x) => x.label === it.sizeLabel))?.sizeId ?? '');
    setBizcochoId(flavorId(it.bizcochoId, it.bizcochoName, 'BIZCOCHO'));
    setRellenoId(flavorId(it.rellenoId, it.rellenoName, 'RELLENO'));
    setShapeId((c.shapes.find((x) => x.id === it.shapeId) ?? c.shapes.find((x) => x.name === it.shapeName))?.id ?? '');
    setCustomText(it.customText ?? '');
    setCustomImages(it.customImageUrls ?? []);
    setPrintType(it.printImageType ?? 'NON_EDIBLE');
    // A kept line with no images on an optional-image design: the client had
    // chosen "no quiero imágenes" (or booked before that checkbox existed).
    setNoImages(
      !!it.withoutImages ||
        (!!it.keepItemId && !it.customImageUrls?.length && design.allowsCustomImage && !design.requiresCustomImage)
    );
  }, [catalog, design, editingItem]);

  // Unknown or no-longer-bookable design → back to the catalog.
  useEffect(() => {
    if (loaded && !design) navigate(DEFAULT_CATALOG_HREF, { replace: true });
  }, [loaded, design, navigate]);

  // Effective selection: the pick if this color offers it, else a default.
  const color: PublicCakeColor | undefined = design?.colors.find((c) => c.id === colorId) ?? design?.colors[0];
  const size = color?.sizes.find((s) => s.sizeId === sizeId) ?? color?.sizes[0];
  const bizcochos = useMemo(
    () => (catalog && color ? catalog.flavors.filter((f) => color.bizcochoIds.includes(f.id)) : []),
    [catalog, color]
  );
  const rellenos = useMemo(
    () => (catalog && color ? catalog.flavors.filter((f) => color.rellenoIds.includes(f.id)) : []),
    [catalog, color]
  );
  const bizcocho = bizcochos.find((f) => f.id === bizcochoId) ?? bizcochos[0];
  const relleno = rellenos.find((f) => f.id === rellenoId) ?? rellenos[0];
  const shape = color?.shapes.find((s) => s.id === shapeId) ?? color?.shapes[0];
  // Lines without shapes (cupcakes) don't need one to be added.
  const shapeOk = !!shape || !!cupcakes;

  const maxImages = design && size ? design.imageLimits[size.sizeId] ?? 1 : 1;
  // A smaller size can lower the cap; extra images beyond it are just not sent.
  const images = customImages.slice(0, maxImages);
  // An optional image is NOT a skippable uploader: clients skim past those and
  // then send the photo by WhatsApp. They must either upload or explicitly tick
  // "No quiero imágenes" (e.g. they bring their own printed toppers).
  const imageOptional = !!design?.allowsCustomImage && !design.requiresCustomImage;
  const skipImages = imageOptional && noImages;
  // Print materials this design offers; a pick it doesn't offer (the default
  // non-edible on an edible-only design) falls back to the first one offered.
  const printTypes = design ? allowedPrintTypes(design) : [];
  const effectivePrintType = printTypes.includes(printType) ? printType : printTypes[0];
  // The surcharge only applies once there's at least one image.
  const linePrintType =
    design?.allowsCustomImage && !skipImages && images.length > 0 ? effectivePrintType : undefined;

  const price =
    catalog && design && size && bizcocho && relleno
      ? cakeLinePrice(catalog, design.category, size, bizcocho.id, relleno.id, linePrintType)
      : null;
  const printPrices = catalog && design ? linePrintImagePrices(catalog, design.category) : null;
  // Replacing a line being changed never grows the cart.
  const cartFull = draft.items.length >= MAX_ITEMS && !editingItem;
  // Alfajores already in the cart (minus the box being changed) + this box.
  const boxUnits = boxes ? design?.unitsPerBox ?? 0 : 0;
  const alfajoresAfter =
    alfajorCount(draft.items.filter((i) => i.key !== editingItem?.key)) + boxUnits;
  const tooManyAlfajores = boxes && alfajoresAfter > MAX_ALFAJORES;
  const needsImage = !!design?.allowsCustomImage && !skipImages && images.length === 0;

  function surchargeLabel(flavorId: string): string {
    const extra = size ? catalog?.flavors.find((f) => f.id === flavorId)?.surcharges[size.sizeId] ?? 0 : 0;
    return extra > 0 ? ` (+${pesos(extra)})` : '';
  }

  async function handleImageChange(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    e.target.value = ''; // lets picking the exact same file again re-trigger onChange
    if (files.length === 0 || !design) return;
    const toUpload = files.slice(0, Math.max(0, maxImages - images.length));
    if (toUpload.length === 0) return;
    setImageError('');
    setUploadingImage(true);
    try {
      const uploaded: string[] = [];
      for (const file of toUpload) {
        const formData = new FormData();
        formData.append('image', file);
        formData.append('productDesignId', design.id);
        const response = await api.post<{ imageUrl: string }>('/public-orders/upload-image', formData, {
          headers: { 'Content-Type': 'multipart/form-data' },
        });
        uploaded.push(response.data.imageUrl);
      }
      setCustomImages([...images, ...uploaded]);
    } catch (error) {
      setImageError(
        (error as { response?: { data?: { error?: string } } })?.response?.data?.error ??
          'No se pudo subir la imagen. Prueba con otra foto.'
      );
    } finally {
      setUploadingImage(false);
    }
  }

  function handleAddItem() {
    if (!design || !color || !size || !bizcocho || !relleno || !shapeOk || price === null) return;
    if (cartFull || needsImage || tooManyAlfajores) return;
    const item: CakeCartItem = {
      kind: 'cake',
      key: newKey(),
      designId: design.id,
      designName: design.name,
      designImageUrl: color.imageUrl,
      colorId: color.id,
      color: color.colorName,
      sizeId: size.sizeId,
      sizeLabel: size.label,
      portions: size.portions,
      bizcochoId: bizcocho.id,
      bizcochoName: bizcocho.name,
      rellenoId: relleno.id,
      rellenoName: relleno.name,
      shapeId: shape?.id ?? '',
      shapeName: shape?.name ?? '',
      price,
      prepMinutes: size.prepMinutes,
      unitsPerBox: boxUnits || undefined,
      line: design.category,
      customText: design.allowsCustomText ? customText.trim() || undefined : undefined,
      customImageUrls: linePrintType ? images : undefined,
      printImageType: linePrintType,
      withoutImages: skipImages || undefined,
    };
    // Modifying an order: save into it and go back to the order page.
    if (draft.edit) {
      if (editingItem) draft.replaceItem(editingItem.key, { ...item, wasEdited: true });
      else draft.addItem(item);
      navigate(manageHref(draft.edit.token));
      return;
    }
    // "Cambiar" from the cart: replace the line and go back there.
    if (editingItem) {
      draft.replaceItem(editingItem.key, item);
      navigate(CART_HREF);
      return;
    }
    draft.addItem(item);
    setCustomText('');
    setCustomImages([]);
    setPrintType('NON_EDIBLE');
    setNoImages(false);
    setImageError('');
    setJustAdded(true);
  }

  if (loaded && catalog && design && boxes && design.colors.length > 0) {
    return (
      <div className="booking-page">
        <AnnouncementBar />
        <SiteHeader />
        <AlfajorBoxConfigurator
          catalog={catalog}
          design={design}
          editingItem={editingItem}
          catalogHref={catalogHref}
          cartWasStale={cartWasStale}
        />
        <SiteFooter />
      </div>
    );
  }

  if (!loaded || !design || !color) {
    return (
      <div className="booking-page">
        <AnnouncementBar />
        <SiteHeader />
        <main className="booking-main">
          <p className="muted">
            {slow ? 'Estamos despertando el servidor, esto puede tardar unos segundos la primera vez...' : 'Cargando...'}
          </p>
        </main>
      </div>
    );
  }

  return (
    <div className="booking-page">
      <AnnouncementBar />
      <SiteHeader />

      <main className="booking-main product-main">
        <EditBanner />
        {/* "Cambiar" from the cart goes back there; otherwise to the catalog. */}
        <Link to={editingItem && !draft.edit ? CART_HREF : catalogHref} className="booking-back">
          {editingItem && !draft.edit ? '← Volver a tu pedido' : '← Volver al catálogo'}
        </Link>

        {cartWasStale && (
          <p className="warning">
            Quitamos uno o más productos de tu pedido porque el catálogo cambió. Revísalo y vuelve a agregarlos
            si los necesitas.
          </p>
        )}

        {/* Store-style product page: big photo (left column on desktop), then
            name, live price and the options. */}
        <div className="product-layout">
          <div className="product-media">
            <img
              src={color.imageUrl}
              alt={`${design.name}, ${boxes ? 'empaque' : 'color'} ${color.colorName}`}
            />
          </div>

          <section className="booking-block product-config">
            <p className="eyebrow">
              {boxes || cupcakes
                ? editingItem
                  ? 'Cambia tu caja'
                  : `Arma tu caja de ${boxes ? 'alfajores' : 'cupcakes'}`
                : editingItem
                  ? 'Cambia tu torta'
                  : 'Personaliza tu torta'}
            </p>
            <h1 className="product-name">{design.name}</h1>
            {design.description && <p className="product-description">{design.description}</p>}
            {price !== null && <p className="product-price">{pesos(price)}</p>}
            {boxes && boxUnits > 0 && <p className="field-hint">Caja de {boxUnits} alfajores.</p>}

            {design.colors.length > 1 && (
              <>
                <label className="field-label">{boxes ? 'Empaque' : 'Color'}</label>
                <div className="pills">
                  {design.colors.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      className={`pill ${c.id === color.id ? 'pill-active' : ''}`}
                      onClick={() => setColorId(c.id)}
                    >
                      {c.colorName}
                    </button>
                  ))}
                </div>
              </>
            )}

            <label className="field-label">
              {boxes ? 'Tamaño de los alfajores' : cupcakes ? 'Cupcakes por caja' : 'Tamaño'}
            </label>
            <div className="pills">
              {color.sizes.map((s) => (
                <button
                  key={s.sizeId}
                  type="button"
                  className={`pill ${s.sizeId === size?.sizeId ? 'pill-active' : ''}`}
                  onClick={() => setSizeId(s.sizeId)}
                >
                  {s.label} — {pesos(s.price)}
                </button>
              ))}
            </div>

            {boxes && bizcochos.length <= 1 && rellenos.length <= 1 ? (
              <>
                <label className="field-label">Sabor</label>
                <p className="field-hint">
                  {bizcocho?.name} con {relleno?.name.toLowerCase()}
                </p>
              </>
            ) : (
              <>
            <label className="field-label">
              {boxes ? 'Sabor del alfajor' : cupcakes ? 'Sabor del cupcake' : 'Sabor del bizcocho'}
            </label>
            {cupcakes && <p className="field-hint">Todos los cupcakes de la caja van del mismo sabor.</p>}
            <div className="pills">
              {bizcochos.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  className={`pill ${f.id === bizcocho?.id ? 'pill-active' : ''}`}
                  onClick={() => setBizcochoId(f.id)}
                >
                  {f.name}
                  {surchargeLabel(f.id)}
                </button>
              ))}
            </div>

            <label className="field-label">{boxes || cupcakes ? 'Relleno' : 'Sabor del relleno'}</label>
            <div className="pills">
              {rellenos.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  className={`pill ${f.id === relleno?.id ? 'pill-active' : ''}`}
                  onClick={() => setRellenoId(f.id)}
                >
                  {f.name}
                  {surchargeLabel(f.id)}
                </button>
              ))}
            </div>
              </>
            )}

            {color.shapes.length > 0 && (
              <>
            <label className="field-label">Forma</label>
            <div className="pills">
              {color.shapes.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  className={`pill ${s.id === shape?.id ? 'pill-active' : ''}`}
                  onClick={() => setShapeId(s.id)}
                >
                  {s.name}
                </button>
              ))}
            </div>
              </>
            )}

            {design.allowsCustomText && (
              <>
                <label className="field-label">Texto personalizado (opcional)</label>
                <input
                  type="text"
                  maxLength={design.customTextMaxLength}
                  placeholder="Ej: Feliz cumple Ana"
                  value={customText}
                  onChange={(e) => setCustomText(e.target.value.slice(0, design.customTextMaxLength))}
                />
                <p className="field-hint">
                  Máximo {design.customTextMaxLength} letras ({customText.length}/{design.customTextMaxLength}).
                </p>
              </>
            )}

            {design.allowsCustomImage && printPrices && (
              <>
                <label className="field-label">
                  {maxImages > 1 ? `Tus imágenes (hasta ${maxImages})` : 'Tu imagen'}
                </label>
                <p className="field-hint">
                  {cupcakes
                    ? `Puedes subir una imagen por cupcake (hasta ${maxImages}), o solo una y la repetimos en todos. Súbelas aquí, no las envíes por WhatsApp. Desde +`
                    : 'Esta torta lleva imagen impresa: súbela aquí, no la envíes por WhatsApp. Desde +'}
                  {pesos(Math.min(...printTypes.map((t) => printPrices[t])))} por {noun}
                  {maxImages > 1 ? ', sin importar cuántas imágenes subas' : ''}.
                </p>
                {imageOptional && (
                  <label className="check-row">
                    <input type="checkbox" checked={noImages} onChange={(e) => setNoImages(e.target.checked)} />
                    No quiero {maxImages > 1 ? 'imágenes' : 'imagen'} (la hacemos con la misma decoración, sin
                    imprimir nada)
                  </label>
                )}
                {!skipImages && (
                  <>
                    <p className="field-hint">
                      No editamos ni diseñamos la imagen: súbela lista para imprimir tal como la quieres en{' '}
                      {cupcakes ? 'los cupcakes' : 'la torta'}.
                    </p>
                    <input
                      type="file"
                      accept="image/*"
                      multiple={maxImages > 1}
                      onChange={handleImageChange}
                      disabled={uploadingImage || images.length >= maxImages}
                    />
                    {maxImages > 1 && (
                      <p className="field-hint">
                        {images.length}/{maxImages} imágenes.
                      </p>
                    )}
                    {uploadingImage && <p className="muted">Subiendo imagen...</p>}
                    {imageError && <p className="warning">{imageError}</p>}
                    {images.length > 0 && (
                      <div className={maxImages > 1 ? 'custom-images-grid' : 'custom-image-single'}>
                        {images.map((url, i) => (
                          <div key={url} className="custom-image-thumb">
                            <img src={url} alt={maxImages > 1 ? `Imagen ${i + 1}` : 'Imagen personalizada'} />
                            <button
                              type="button"
                              className="custom-image-remove"
                              aria-label="Quitar imagen"
                              onClick={() => setCustomImages(images.filter((_, j) => j !== i))}
                            >
                              ✕
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                    {images.length > 0 && (
                      <>
                        <label className="field-label">Tipo de imagen</label>
                        {printTypes.length > 1 ? (
                          <>
                            <div className="pills">
                              {printTypes.map((t) => (
                                <button
                                  key={t}
                                  type="button"
                                  className={`pill ${t === effectivePrintType ? 'pill-active' : ''}`}
                                  onClick={() => setPrintType(t)}
                                >
                                  {PRINT_TYPE_LABELS[t]} (+{pesos(printPrices[t])})
                                </button>
                              ))}
                            </div>
                            <p className="field-hint">{PRINT_TYPE_HINT}</p>
                          </>
                        ) : (
                          // Only one material for this design: nothing to pick, just say which.
                          <p className="field-hint">
                            Este diseño solo lleva imagen{' '}
                            {effectivePrintType === 'EDIBLE'
                              ? 'comestible (impresa en papel de azúcar, se puede comer)'
                              : 'no comestible (impresa en papel, se retira antes de comer)'}
                            : +{pesos(printPrices[effectivePrintType])}.
                          </p>
                        )}
                  </>
                )}
                  </>
                )}
              </>
            )}

            {price !== null && (
              <p className="cake-line-price">
                Precio de esta {noun}: <strong>{pesos(price)}</strong>
              </p>
            )}

            <button
              type="button"
              className="btn btn-primary"
              onClick={handleAddItem}
              disabled={price === null || uploadingImage || cartFull || needsImage || tooManyAlfajores}
            >
              {editingItem
                ? `Guardar cambios de esta ${noun}`
                : draft.edit
                  ? 'Agregar a mi pedido'
                  : 'Agregar al pedido'}
            </button>
            {tooManyAlfajores && (
              <div className="warning">
                <p>
                  Con esta caja tu pedido tendría {alfajoresAfter} alfajores. Por la web puedes pedir hasta{' '}
                  {MAX_ALFAJORES}; para más te cotizamos por WhatsApp.
                </p>
                <a className="btn btn-ghost" href={waLink(ALFAJOR_QUOTE_MESSAGE)} target="_blank" rel="noreferrer">
                  Cotizar +{MAX_ALFAJORES} alfajores por WhatsApp
                </a>
              </div>
            )}
            {needsImage && (
              <p className="field-hint">
                {imageOptional
                  ? `Sube tu imagen, o marca "No quiero ${maxImages > 1 ? 'imágenes' : 'imagen'}", para poder agregar este producto.`
                  : 'Sube tu imagen para poder agregar este producto.'}
              </p>
            )}
            {cartFull && (
              <p className="warning">
                Un pedido web admite hasta {MAX_ITEMS} productos. Para más, escríbenos por WhatsApp.
              </p>
            )}
            {justAdded && <AddedToCart catalogHref={catalogHref} noun={noun} />}
          </section>
        </div>
      </main>

      <SiteFooter />
    </div>
  );
}
