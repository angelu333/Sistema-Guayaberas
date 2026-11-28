import { createClient } from "./server";

export async function canReadInternalTenant(tenantId: string) {
  const client = await createClient();
  const { data: { user }, error } = await client.auth.getUser();
  if (error || !user) return false;
  const { data } = await client.from("user_profiles").select("tenant_id,role,is_active")
    .eq("id", user.id).maybeSingle();
  return Boolean(data?.is_active && data.tenant_id === tenantId && data.role !== "buyer");
}
