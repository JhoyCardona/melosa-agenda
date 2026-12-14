-- AlterTable
ALTER TABLE "ProductDesign" ADD COLUMN     "printImageTypes" "PrintImageType"[] DEFAULT ARRAY['NON_EDIBLE', 'EDIBLE']::"PrintImageType"[];
