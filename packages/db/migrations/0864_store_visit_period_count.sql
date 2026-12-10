-- SP-0327: explicit visit count per week / two weeks / month.
-- Nullable additive fields leave existing cadence/count settings unchanged.
ALTER TABLE outlets ADD COLUMN visit_frequency_period text;
ALTER TABLE outlets ADD COLUMN visit_frequency_count integer;
ALTER TABLE outlets ADD CONSTRAINT outlets_visit_period_count_check CHECK (
  (visit_frequency_period IS NULL AND visit_frequency_count IS NULL) OR
  (visit_frequency_period IS NOT NULL AND visit_frequency_count IS NOT NULL
   AND visit_frequency_period IN ('weekly','biweekly','monthly')
   AND visit_frequency_count BETWEEN 1 AND 31
   AND visit_frequency_days IS NOT NULL
   AND visit_frequency_days = greatest(1,
     (CASE visit_frequency_period WHEN 'weekly' THEN 7 WHEN 'biweekly' THEN 14 ELSE 30 END) / visit_frequency_count)
   AND (CASE WHEN visit_frequency_period = 'monthly'
     THEN visit_frequency_per_month IS NOT NULL AND visit_frequency_per_month = visit_frequency_count
     ELSE visit_frequency_per_month IS NULL END))
);
