ALTER TYPE "AccountType" ADD VALUE 'FX_ADJUSTMENT';

ALTER TABLE "payments" ADD COLUMN "stablecoinRate" INTEGER;

CREATE TABLE "stablecoin_rates" (
    "currency" TEXT NOT NULL,
    "currentRate" INTEGER NOT NULL DEFAULT 1400 CHECK ("currentRate" > 0),
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "stablecoin_rates_pkey" PRIMARY KEY ("currency")
);
