-- Repairs the foreign-key relations required by PostgREST for the public catalog.
-- Safe to run more than once: it adds a relation only when that exact column has none.
-- It changes no rows, inventory quantities, prices, sales, or images.
DO $$
DECLARE
  item record;
BEGIN
  FOR item IN
    SELECT *
    FROM (VALUES
      ('productos', 'category_id', 'categorias', 'productos_category_id_catalog_fkey', 'SET NULL'),
      ('imagenes_producto', 'product_id', 'productos', 'imagenes_producto_product_id_catalog_fkey', 'CASCADE'),
      ('variantes_producto', 'product_id', 'productos', 'variantes_producto_product_id_catalog_fkey', 'CASCADE'),
      ('variantes_producto', 'color_id', 'colores', 'variantes_producto_color_id_catalog_fkey', 'SET NULL'),
      ('variantes_producto', 'size_id', 'tallas', 'variantes_producto_size_id_catalog_fkey', 'SET NULL'),
      ('variantes_producto', 'sleeve_type_id', 'tipos_manga', 'variantes_producto_sleeve_type_id_catalog_fkey', 'SET NULL'),
      ('imagenes_variante', 'variant_id', 'variantes_producto', 'imagenes_variante_variant_id_catalog_fkey', 'CASCADE')
    ) AS required_relation(source_table, source_column, target_table, constraint_name, delete_action)
  LOOP
    IF NOT EXISTS (
      SELECT 1
      FROM pg_constraint constraint_row
      JOIN pg_attribute attribute_row
        ON attribute_row.attrelid = constraint_row.conrelid
       AND attribute_row.attnum = constraint_row.conkey[1]
      WHERE constraint_row.contype = 'f'
        AND constraint_row.conrelid = format('public.%I', item.source_table)::regclass
        AND constraint_row.confrelid = format('public.%I', item.target_table)::regclass
        AND attribute_row.attname = item.source_column
    ) THEN
      EXECUTE format(
        'ALTER TABLE public.%I ADD CONSTRAINT %I FOREIGN KEY (%I) REFERENCES public.%I(id) ON DELETE %s',
        item.source_table,
        item.constraint_name,
        item.source_column,
        item.target_table,
        item.delete_action
      );
    END IF;
  END LOOP;
END $$;

-- Makes PostgREST/Supabase recognize the new relationships immediately.
NOTIFY pgrst, 'reload schema';
