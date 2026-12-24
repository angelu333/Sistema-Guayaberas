import type { Metadata } from "next";
import Link from "next/link";
import { PLATFORM_LEGAL } from "@/lib/legal/platform-legal";

export const metadata: Metadata = {
  title: "Acceso — Guayabera Manager",
  description: "Sistema de gestion integral para negocios de guayaberas",
};

export default function AuthLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <div className="min-h-screen bg-[#F8F6F1] flex flex-col justify-between p-4 sm:p-6 md:p-8">
      <header className="w-full max-w-6xl mx-auto flex items-center justify-between py-4">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-lg bg-[#556B5D] flex items-center justify-center text-white font-bold font-[Outfit] text-lg">
            G
          </div>
          <div>
            <span className="font-[Outfit] font-bold text-lg text-[#26302B] tracking-tight">
              Guayabera Manager
            </span>
            <span className="block text-xs text-[#8FA393] font-medium -mt-1">
              Sistema de Gestión
            </span>
          </div>
        </div>
      </header>

      <main className="w-full max-w-md mx-auto my-auto py-8">
        {children}
      </main>

      <footer className="w-full max-w-6xl mx-auto text-center py-4 text-xs text-[#6B7A71] space-y-1.5">
        <div className="flex items-center justify-center gap-4">
          <Link href="/privacidad" className="hover:text-[#26302B] hover:underline">
            Aviso de Privacidad
          </Link>
          <span aria-hidden="true">·</span>
          <Link href="/terminos" className="hover:text-[#26302B] hover:underline">
            Términos y Condiciones
          </Link>
        </div>
        <p>
          {PLATFORM_LEGAL.productName} &mdash; Operado por {PLATFORM_LEGAL.companyName}
        </p>
      </footer>
    </div>
  );
}
