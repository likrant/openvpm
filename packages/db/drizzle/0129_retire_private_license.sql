-- The old field may already be absent if an operator retired it manually.
-- Preserve every old Pro grant before dropping it. Do not rewrite 0128: it may
-- already exist in a deployed database's migration ledger.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_schema = 'public' AND table_name = 'practices'
               AND column_name = 'private_license_tier') THEN
    UPDATE public.practices SET subscription_tier = 'enterprise'
      WHERE private_license_tier = 1;
    ALTER TABLE public.practices DROP COLUMN private_license_tier;
  END IF;
END $$;
