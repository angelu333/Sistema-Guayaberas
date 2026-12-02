import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";

// Read only. Credentials stay in process memory and are never printed.
const env={...process.env,...parseEnv(readFileSync(
  process.argv[2]||new URL("../.env.local",import.meta.url),"utf8"))};
const url=(env.NEXT_PUBLIC_SUPABASE_URL||"").replace(/\/rest\/v1\/?$/,"").replace(/\/+$/,"");
const key=env.SUPABASE_SERVICE_ROLE_KEY;
if(!url||!key)throw new Error("Falta la configuracion de Supabase (URL="+Boolean(url)+", clave="+Boolean(key)+").");
try{
  const response=await fetch(url+"/rest/v1/tenants?select=id,slug,is_active",{
    headers:{apikey:key,Authorization:"Bearer "+key},signal:AbortSignal.timeout(12000),
  });
  if(!response.ok)throw new Error("No se pudo comprobar la base (HTTP "+response.status+").");
  const rows=await response.json();
  const real=rows.find((row)=>row.id==="98cb8d7c-202e-4cf0-857f-601abfe6b5ac"&&row.slug==="guayaberas-betel");
  const checks=[
    ["user_profiles","id,tenant_id,location_id,role,is_active"],
    ["variantes_producto","id,tenant_id,product_id,sale_price,is_active"],
    ["ubicaciones","id,tenant_id,is_active"],
    ["existencias","id,tenant_id,variant_id,location_id,quantity"],
    ["ventas","id,tenant_id,ticket_number,location_id,subtotal,discount_amount,total,status,notes"],
    ["detalle_ventas","id,tenant_id,sale_id,variant_id,quantity,unit_price,discount_pct,subtotal"],
    ["pagos_venta","id,tenant_id,sale_id,method,amount"],
    ["movimientos_inventario","id,tenant_id,variant_id,location_id,type,quantity,quantity_before,quantity_after,reason"],
  ];
  const schemaChecks=[];
  if(real){
    for(const [table,columns] of checks){
      const check=await fetch(url+"/rest/v1/"+table+"?select="+columns+"&limit=0",{
        headers:{apikey:key,Authorization:"Bearer "+key},signal:AbortSignal.timeout(12000),
      });
      schemaChecks.push({table,compatible:check.ok});
    }
  }
  console.log(JSON.stringify({
    project:new URL(url).hostname,
    expectedBetelFound:Boolean(real),
    testStoreExists:rows.some((row)=>row.id==="11111111-1111-4111-8111-11111111be7e"),
    tenantCount:rows.length,
    schemaChecks,
  },null,2));
}catch(error){
  console.error(error.message);
  process.exitCode=1;
}
