-- AlterEnum
ALTER TYPE "TipoSaque" ADD VALUE 'TOTAL';

-- AlterTable
ALTER TABLE "SolicitacaoSaque" ADD COLUMN     "composicao" JSONB;
