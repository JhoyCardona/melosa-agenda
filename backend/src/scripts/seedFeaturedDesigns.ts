import 'dotenv/config';
import { PrismaClient, ItemCategory } from '@prisma/client';

// Copies the home page's hardcoded "Favoritos" (HomePage.tsx before Dec 2026)
// into the FeaturedDesign table, so the home looks the same the day the
// editable version goes live. Matched by name/color ignoring case and accents;
// a name that isn't found is reported and skipped.
//
// Only runs on an EMPTY table (never overwrites what Melosa already picked).
// Dry run by default; --apply writes. Prints the database host first.
//   npx ts-node src/scripts/seedFeaturedDesigns.ts            (production, .env)
//   DATABASE_URL=postgresql://postgres@localhost:5499/melosa npx ts-node src/scripts/seedFeaturedDesigns.ts --apply

const apply = process.argv.includes('--apply');
const prisma = new PrismaClient();

const FEATURED: { design: string; color?: string }[] = [
  { design: 'Encanto Coquette', color: 'Rosado' },
  { design: 'Lago Encantado', color: 'Verde Pastel' },
  { design: 'Fantasía Lambeth' },
  { design: 'Gota de cereza' },
  { design: 'Listón de Seda' },
  { design: 'Marea Dulce', color: 'Azul Pastel' },
];

const normalize = (text: string) =>
  text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();

async function main() {
  const host = (process.env.DATABASE_URL ?? '').split('@')[1]?.split('/')[0] ?? '(sin DATABASE_URL)';
  console.log(`Base de datos: ${host}${apply ? '' : '  (dry run, usa --apply para escribir)'}`);

  const existing = await prisma.featuredDesign.count();
  if (existing > 0) {
    console.log(`La tabla ya tiene ${existing} favoritos. No se cambia nada.`);
    return;
  }

  const designs = await prisma.productDesign.findMany({
    where: { category: ItemCategory.CAKE, archivedAt: null },
    include: { images: { orderBy: { createdAt: 'asc' } } },
  });

  const rows: { position: number; productDesignId: string; colorId: string | null }[] = [];
  for (const f of FEATURED) {
    const design = designs.find((d) => normalize(d.name) === normalize(f.design));
    if (!design) {
      console.log(`  ✗ no encontrado: ${f.design}`);
      continue;
    }
    const color = f.color ? design.images.find((c) => normalize(c.colorName) === normalize(f.color!)) : undefined;
    rows.push({ position: rows.length + 1, productDesignId: design.id, colorId: color?.id ?? null });
    console.log(`  ✓ ${rows.length}. ${design.name}${color ? ` (${color.colorName})` : ' (primer color)'}`);
  }

  if (apply) {
    await prisma.featuredDesign.createMany({ data: rows });
    console.log(`Guardados ${rows.length} favoritos.`);
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
