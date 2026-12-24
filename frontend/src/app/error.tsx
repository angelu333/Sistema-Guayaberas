"use client";

import { useEffect } from "react";
import Link from "next/link";
import { AlertTriangle, RotateCcw } from "lucide-react";

export default function AppError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error("[AppError]", error);
  }, [error]);

  return (
    <div className="min-h-screen bg-[#FAF7F2] text-[#26302B] flex items-center justify-center p-6">
      <div className="max-w-md w-full bg-white rounded-2xl border border-[#EDE7DA] shadow-sm p-8 text-center space-y-4">
        <div className="w-14 h-14 mx-auto rounded-2xl bg-[#FAEAEA] border border-[#B85450]/20 text-[#B85450] flex items-center justify-center">
          <AlertTriangle className="w-7 h-7" />
        </div>
        <h1 className="text-xl font-bold font-[Outfit]">Ocurrió un problema inesperado</h1>
        <p className="text-sm text-[#6B7A71] leading-relaxed">
          No pudimos mostrar esta pantalla en este momento. Puedes intentar recargar la vista o
          regresar al inicio.
        </p>
        <div className="pt-2 flex flex-wrap items-center justify-center gap-2.5">
          <button
            type="button"
            onClick={reset}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#556B5D] hover:bg-[#44564A] text-white text-xs font-bold transition-colors cursor-pointer"
          >
            <RotateCcw className="w-4 h-4" />
            Reintentar
          </button>
          <Link
            href="/login"
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#FAF7F2] hover:bg-[#EDE7DA] text-[#26302B] border border-[#DDD9D0] text-xs font-semibold transition-colors"
          >
            Ir al inicio
          </Link>
        </div>
      </div>
    </div>
  );
}
