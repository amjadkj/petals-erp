-- AlterEnum
ALTER TYPE "AppModule" ADD VALUE IF NOT EXISTS 'PROFILE_PAYMENTS';
ALTER TYPE "AppModule" ADD VALUE IF NOT EXISTS 'FINANCIAL_CLIENT_PAYMENTS';

-- AlterTable
ALTER TABLE "branches" ADD COLUMN IF NOT EXISTS "assessment_fee" DECIMAL(12,2);

-- AlterTable
ALTER TABLE "invoices" ADD COLUMN IF NOT EXISTS "appointment_id" UUID;

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "invoices_appointment_id_key" ON "invoices"("appointment_id");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "invoices_appointment_id_idx" ON "invoices"("appointment_id");

-- AddForeignKey
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'invoices_appointment_id_fkey'
    ) THEN
        ALTER TABLE "invoices" ADD CONSTRAINT "invoices_appointment_id_fkey"
            FOREIGN KEY ("appointment_id") REFERENCES "appointments"("id")
            ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;
END $$;
