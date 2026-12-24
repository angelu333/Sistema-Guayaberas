import Link from "next/link";
import { ArrowLeft, SearchX } from "lucide-react";

export default function NotFound() {
  return (
    <div className="min-h-screen bg-[#FAF7F2] text-[#26302B] flex items-center justify-center p-6">
      <div className="max-w-md w-full bg-white rounded-2xl border border-[#EDE7DA] shadow-sm p-8 text-center space-y-4">
        <div className="w-14 h-14 mx-auto rounded-2xl bg-[#F5EFE3] border border-[#E4DDD1] text-[#C49A5A] flex items-center justify-center">
          <SearchX className="w-7 h-7" />
        </div>
        <h1 className="text-2xl font-bold font-[Outfit]">Página no encontrada</h1>
        <p className="text-sm text-[#6B7A71] leading-relaxed">
          El enlace que buscas no existe o ya no está disponible. Verifica la dirección o vuelve al
          inicio.
        </p>
        <div className="pt-2 flex justify-center">
          <Link
            href="/login"
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#556B5D] hover:bg-[#44564A] text-white text-xs font-bold transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
            Volver al inicio
          </Link>
        </div>
      </div>
    </div>
  );
}
