-- CreateTable
CREATE TABLE "CadastroIrt" (
    "login" TEXT NOT NULL,
    "nomes" TEXT[],
    "emails" TEXT[],
    "telefones" TEXT[],
    "documentos" TEXT[],
    "atualizadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CadastroIrt_pkey" PRIMARY KEY ("login")
);

-- Sem política: só o servidor lê (contém CPF).
ALTER TABLE "CadastroIrt" ENABLE ROW LEVEL SECURITY;
