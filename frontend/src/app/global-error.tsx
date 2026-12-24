"use client";

export default function GlobalError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <html lang="es">
      <body className="min-h-screen bg-[#FAF7F2] text-[#26302B] flex items-center justify-center p-6 font-sans">
        <div className="max-w-md w-full bg-white rounded-2xl border border-[#EDE7DA] shadow-sm p-8 text-center space-y-4">
          <h1 className="text-xl font-bold">Ocurrió un error inesperado</h1>
          <p className="text-sm text-[#6B7A71]">
            Intenta recargar la aplicación para continuar.
          </p>
          <button
            type="button"
            onClick={reset}
            className="px-5 py-2.5 rounded-xl bg-[#556B5D] text-white text-xs font-bold cursor-pointer"
          >
            Recargar
          </button>
        </div>
      </body>
    </html>
  );
}
