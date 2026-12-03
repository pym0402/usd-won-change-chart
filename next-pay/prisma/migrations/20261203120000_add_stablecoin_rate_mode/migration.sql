CREATE TYPE "StablecoinRateMode" AS ENUM ('LIVE', 'SIMULATION');
ALTER TABLE "stablecoin_rates" ADD COLUMN "mode" "StablecoinRateMode" NOT NULL DEFAULT 'LIVE';
