import { createClient } from "./server";
import type { UserRole } from "@/types/domain.types";

export interface InternalUserContext {
  userId: string;
  tenantId: string;
  role: UserRole;
}

/**
 * Verifica que exista una sesión activa perteneciente a un usuario interno
 * (no `buyer`) y, si se indica `expectedTenantId`, que coincida con su tenant.
 */
export async function requireInternalUser(
  expectedTenantId?: string | null
): Promise<InternalUserContext | null> {
  const client = await createClient();
  const {
    data: { user },
    error,
  } = await client.auth.getUser();
  if (error || !user) return null;

  const { data } = await client
    .from("user_profiles")
    .select("tenant_id,role,is_active")
    .eq("id", user.id)
    .maybeSingle();

  if (!data?.is_active || !data.tenant_id || data.role === "buyer") {
    return null;
  }

  if (expectedTenantId && data.tenant_id !== expectedTenantId) {
    return null;
  }

  return {
    userId: user.id,
    tenantId: data.tenant_id as string,
    role: data.role as UserRole,
  };
}

export async function canReadInternalTenant(tenantId: string) {
  return Boolean(await requireInternalUser(tenantId));
}
