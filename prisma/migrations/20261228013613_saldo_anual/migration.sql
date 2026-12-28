-- CreateTable
CREATE TABLE "SaldoAnual" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "ano" INTEGER NOT NULL,
    "capital" DOUBLE PRECISION NOT NULL,
    "capitalUsdt" DOUBLE PRECISION NOT NULL,
    "rendimento" DOUBLE PRECISION NOT NULL,
    "bonus" DOUBLE PRECISION NOT NULL,
    "aReceber" DOUBLE PRECISION NOT NULL,
    "geradoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SaldoAnual_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SaldoAnual_userId_ano_key" ON "SaldoAnual"("userId", "ano");

-- AddForeignKey
ALTER TABLE "SaldoAnual" ADD CONSTRAINT "SaldoAnual_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
