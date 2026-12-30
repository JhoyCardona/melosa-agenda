import { Response } from 'express';
import { PrismaClient, ItemCategory } from '@prisma/client';
import { AuthRequest } from '../middleware/authMiddleware';

// "Favoritos" of the public home page, edited from the web admin.
const prisma = new PrismaClient();

export const MAX_FEATURED = 6;

// GET /featured-designs → [{ position, productDesignId, colorId }]
export async function listFeaturedDesigns(req: AuthRequest, res: Response) {
  try {
    const rows = await prisma.featuredDesign.findMany({ orderBy: { position: 'asc' } });
    res.json(rows.map(({ position, productDesignId, colorId }) => ({ position, productDesignId, colorId })));
  } catch (error) {
    console.error('Error cargando favoritos:', error);
    res.status(500).json({ error: 'No se pudieron cargar los favoritos' });
  }
}

// PUT /featured-designs { slots: ({ productDesignId, colorId } | null)[] }
// Replaces the whole list. The array order is the display order; nulls are
// empty slots and are skipped (the remaining ones are renumbered 1..n).
export async function saveFeaturedDesigns(req: AuthRequest, res: Response) {
  const slots = req.body?.slots;
  if (!Array.isArray(slots) || slots.length > MAX_FEATURED) {
    return res.status(400).json({ error: `Puedes elegir hasta ${MAX_FEATURED} favoritos` });
  }
  const picked: { productDesignId: string; colorId: string | null }[] = [];
  for (const slot of slots) {
    if (slot === null) continue;
    if (typeof slot?.productDesignId !== 'string' || !slot.productDesignId) {
      return res.status(400).json({ error: 'Uno de los favoritos está incompleto' });
    }
    picked.push({
      productDesignId: slot.productDesignId,
      colorId: typeof slot.colorId === 'string' && slot.colorId ? slot.colorId : null,
    });
  }
  if (new Set(picked.map((p) => p.productDesignId)).size !== picked.length) {
    return res.status(400).json({ error: 'Hay una torta repetida en los favoritos' });
  }

  try {
    const designs = await prisma.productDesign.findMany({
      where: { id: { in: picked.map((p) => p.productDesignId) } },
      include: { images: { select: { id: true } } },
    });
    for (const p of picked) {
      const design = designs.find((d) => d.id === p.productDesignId);
      if (!design || design.archivedAt || design.category !== ItemCategory.CAKE) {
        return res.status(400).json({ error: 'Una de las tortas elegidas ya no está en el catálogo' });
      }
      if (p.colorId && !design.images.some((img) => img.id === p.colorId)) {
        return res.status(400).json({ error: `El color elegido no es de "${design.name}"` });
      }
    }

    await prisma.$transaction([
      prisma.featuredDesign.deleteMany({}),
      prisma.featuredDesign.createMany({
        data: picked.map((p, i) => ({ position: i + 1, ...p })),
      }),
    ]);
    res.json({ saved: picked.length });
  } catch (error) {
    console.error('Error guardando favoritos:', error);
    res.status(500).json({ error: 'No se pudieron guardar los favoritos' });
  }
}
