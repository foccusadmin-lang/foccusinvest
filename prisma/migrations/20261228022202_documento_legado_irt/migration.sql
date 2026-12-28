-- CreateTable
CREATE TABLE "DocumentoLegado" (
    "id" TEXT NOT NULL,
    "userId" TEXT,
    "nomeReferencia" TEXT NOT NULL,
    "loginIrt" TEXT,
    "periodoInicio" TIMESTAMP(3),
    "periodoFim" TIMESTAMP(3),
    "totalRegistros" INTEGER,
    "formato" TEXT NOT NULL,
    "arquivo" BYTEA NOT NULL,
    "arquivoNome" TEXT NOT NULL,
    "hash" TEXT NOT NULL,
    "publicado" BOOLEAN NOT NULL DEFAULT false,
    "enviadoPorId" TEXT NOT NULL,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "publicadoEm" TIMESTAMP(3),

    CONSTRAINT "DocumentoLegado_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "DocumentoLegado_hash_key" ON "DocumentoLegado"("hash");

-- CreateIndex
CREATE INDEX "DocumentoLegado_userId_idx" ON "DocumentoLegado"("userId");

-- AddForeignKey
ALTER TABLE "DocumentoLegado" ADD CONSTRAINT "DocumentoLegado_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
