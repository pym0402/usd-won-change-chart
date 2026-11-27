ALTER TABLE "payments" ADD COLUMN "pointsDebited" BOOLEAN NOT NULL DEFAULT false;

UPDATE "payments" AS payment
SET "pointsDebited" = true
WHERE payment."pointAmount" > 0
  AND payment."status" <> 'REFUNDED'
  AND EXISTS (
    SELECT 1
    FROM "point_transactions" AS entry
    JOIN "wallets" AS wallet ON wallet."id" = entry."walletId"
    WHERE wallet."userId" = payment."customerId"
      AND entry."referenceId" = payment."id"
      AND entry."type" = 'USE'
      AND entry."description" = '결제 포인트 사용'
  )
  AND NOT EXISTS (
    SELECT 1
    FROM "point_transactions" AS entry
    JOIN "wallets" AS wallet ON wallet."id" = entry."walletId"
    WHERE wallet."userId" = payment."customerId"
      AND entry."referenceId" = payment."id"
      AND entry."type" = 'CHARGE'
      AND entry."description" IN ('결제 실패로 인한 포인트 복구', '결제 취소로 인한 포인트 복구')
  );
