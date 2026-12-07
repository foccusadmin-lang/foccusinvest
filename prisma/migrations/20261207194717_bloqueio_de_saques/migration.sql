-- AlterTable
ALTER TABLE "ConfiguracaoSistema" ADD COLUMN     "bloquearSaqueCapital" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "bloquearSaqueRendimento" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "mensagemSaqueBloqueado" TEXT NOT NULL DEFAULT '';
