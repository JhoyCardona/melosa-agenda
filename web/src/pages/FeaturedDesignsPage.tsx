import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import api, { getWithRetry } from '../api';
import { useAdminAuth } from '../context/AdminAuth';
import type { PublicCakeCatalog, PublicCakeDesign } from '../types';
import { searchByName } from '../fuzzySearch';
import { catalogPhotoUrl } from '../bookingShared';
import './adminLegacy.css';
import './featuredDesigns.css';

// "Favoritos de la página principal": 6 numbered slots. Each one holds a cake
// (searched by name) and the color whose photo the home card shows. Slots can
// be moved up/down or emptied; "Guardar" replaces the whole list at once.

const SLOTS = 6;

interface Slot {
  designId: string;
  colorId: string | null;
}

// Search box + suggestions for an empty slot.
function DesignSearch(props: {
  designs: PublicCakeDesign[];
  takenIds: Set<string>;
  onPick: (design: PublicCakeDesign) => void;
}) {
  const { designs, takenIds, onPick } = props;
  const [query, setQuery] = useState('');
  const available = useMemo(() => designs.filter((d) => !takenIds.has(d.id)), [designs, takenIds]);
  const result = useMemo(() => searchByName(available, query, (d) => d.name), [available, query]);
  const shown = query.trim() ? result.matches.slice(0, 6) : [];
  return (
    <div className="fv-search">
      <input
        type="text"
        placeholder="Escribe el nombre de la torta…"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      {shown.length > 0 && (
        <ul className="fv-results">
          {shown.map((d) => (
            <li key={d.id}>
              <button type="button" onClick={() => onPick(d)}>
                {d.colors[0]?.imageUrl && <img src={catalogPhotoUrl(d.colors[0].imageUrl)} alt="" />}
                <span>{d.name}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {query.trim() && shown.length === 0 && (
        <p className="fv-hint">
          {result.suggestions.length > 0 ? (
            <>
              ¿Quisiste decir{' '}
              {result.suggestions.map((d, i) => (
                <span key={d.id}>
                  {i > 0 && ', '}
                  <button type="button" className="link-button" onClick={() => onPick(d)}>
                    {d.name}
                  </button>
                </span>
              ))}
              ?
            </>
          ) : (
            'No hay ninguna torta con ese nombre en el catálogo.'
          )}
        </p>
      )}
    </div>
  );
}

export default function FeaturedDesignsPage() {
  const navigate = useNavigate();
  const { isAdmin } = useAdminAuth();
  useEffect(() => {
    if (!isAdmin) navigate('/admin', { replace: true });
  }, [isAdmin, navigate]);

  const [designs, setDesigns] = useState<PublicCakeDesign[] | null>(null);
  const [slots, setSlots] = useState<(Slot | null)[]>(Array(SLOTS).fill(null));
  const [loadError, setLoadError] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    if (!isAdmin) return;
    Promise.all([
      getWithRetry<PublicCakeCatalog>('/public-orders/cake-catalog'),
      api.get<{ position: number; productDesignId: string; colorId: string | null }[]>('/featured-designs'),
    ])
      .then(([catalog, saved]) => {
        setDesigns(catalog.designs);
        const next: (Slot | null)[] = Array(SLOTS).fill(null);
        saved.data.forEach((row) => {
          // A saved cake that's no longer bookable just shows as an empty slot.
          if (row.position >= 1 && row.position <= SLOTS && catalog.designs.some((d) => d.id === row.productDesignId)) {
            next[row.position - 1] = { designId: row.productDesignId, colorId: row.colorId };
          }
        });
        setSlots(next);
      })
      .catch(() => setLoadError(true));
  }, [isAdmin]);

  const designById = useMemo(() => new Map((designs ?? []).map((d) => [d.id, d])), [designs]);
  const takenIds = useMemo(() => new Set(slots.flatMap((s) => (s ? [s.designId] : []))), [slots]);

  function update(next: (Slot | null)[]) {
    setSlots(next);
    setDirty(true);
    setMessage(null);
  }
  function setSlot(i: number, slot: Slot | null) {
    update(slots.map((s, j) => (j === i ? slot : s)));
  }
  function move(i: number, delta: number) {
    const j = i + delta;
    if (j < 0 || j >= SLOTS) return;
    const next = [...slots];
    [next[i], next[j]] = [next[j], next[i]];
    update(next);
  }

  async function save() {
    setSaving(true);
    setMessage(null);
    try {
      await api.put('/featured-designs', {
        slots: slots.map((s) => (s ? { productDesignId: s.designId, colorId: s.colorId } : null)),
      });
      setDirty(false);
      setMessage({ ok: true, text: 'Favoritos guardados. Ya se ven en la página principal.' });
    } catch (error) {
      setMessage({
        ok: false,
        text:
          (error as { response?: { data?: { error?: string } } })?.response?.data?.error ??
          'No se pudieron guardar. Revisa tu conexión e intenta de nuevo.',
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="admin-page fv-page">
      <Link to="/admin/tortas" className="admin-back">
        ← Atrás
      </Link>
      <h1>Favoritos de la página principal</h1>
      <p className="fv-intro">
        Elige hasta 6 tortas y el color de la foto. Se muestran en este orden en la sección "Favoritos". Los puestos
        vacíos no se muestran.
      </p>

      {loadError && <p className="fv-error">No se pudieron cargar los favoritos. Recarga la página.</p>}
      {!loadError && designs === null && <p>Cargando…</p>}

      {designs && (
        <>
          <ol className="fv-slots">
            {slots.map((slot, i) => {
              const design = slot ? designById.get(slot.designId) : undefined;
              const color = design?.colors.find((c) => c.id === slot?.colorId) ?? design?.colors[0];
              return (
                <li key={i} className={`fv-slot${design ? ' is-filled' : ''}`}>
                  <span className="fv-number">{i + 1}</span>
                  {design && slot ? (
                    <div className="fv-chosen">
                      {color?.imageUrl ? (
                        <img src={catalogPhotoUrl(color.imageUrl)} alt={design.name} />
                      ) : (
                        <div className="fv-noimg" />
                      )}
                      <div className="fv-chosen-body">
                        <p className="fv-name">{design.name}</p>
                        {design.colors.length > 1 && (
                          <label className="fv-color">
                            Color de la foto
                            <select
                              value={color?.id ?? ''}
                              onChange={(e) => setSlot(i, { designId: design.id, colorId: e.target.value })}
                            >
                              {design.colors.map((c) => (
                                <option key={c.id} value={c.id}>
                                  {c.colorName}
                                </option>
                              ))}
                            </select>
                          </label>
                        )}
                        <div className="fv-actions">
                          <button type="button" onClick={() => move(i, -1)} disabled={i === 0} aria-label="Subir">
                            ↑ Subir
                          </button>
                          <button
                            type="button"
                            onClick={() => move(i, 1)}
                            disabled={i === SLOTS - 1}
                            aria-label="Bajar"
                          >
                            ↓ Bajar
                          </button>
                          <button type="button" className="fv-remove" onClick={() => setSlot(i, null)}>
                            Quitar
                          </button>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <DesignSearch
                      designs={designs}
                      takenIds={takenIds}
                      onPick={(d) => setSlot(i, { designId: d.id, colorId: d.colors[0]?.id ?? null })}
                    />
                  )}
                </li>
              );
            })}
          </ol>

          <div className="fv-savebar">
            <button type="button" className="cta-button" onClick={save} disabled={!dirty || saving}>
              {saving ? 'Guardando…' : dirty ? 'Guardar cambios' : 'Sin cambios'}
            </button>
            {message && <p className={message.ok ? 'fv-ok' : 'fv-error'}>{message.text}</p>}
          </div>
        </>
      )}
    </div>
  );
}
