-- Editable "Favoritos" on the home page (Dec 2026). Additive: a new table only.
CREATE TABLE "FeaturedDesign" (
    "position" INTEGER NOT NULL,
    "productDesignId" TEXT NOT NULL,
    "colorId" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FeaturedDesign_pkey" PRIMARY KEY ("position")
);

ALTER TABLE "FeaturedDesign" ADD CONSTRAINT "FeaturedDesign_productDesignId_fkey" FOREIGN KEY ("productDesignId") REFERENCES "ProductDesign"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "FeaturedDesign" ADD CONSTRAINT "FeaturedDesign_colorId_fkey" FOREIGN KEY ("colorId") REFERENCES "ProductDesignImage"("id") ON DELETE SET NULL ON UPDATE CASCADE;
