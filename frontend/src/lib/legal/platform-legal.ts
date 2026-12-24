export const PLATFORM_LEGAL = {
  companyName:
    process.env.NEXT_PUBLIC_PLATFORM_COMPANY_NAME?.trim() ||
    "Kaivo Ingenieria & Software",
  productName: "Guayabera Manager",
  contactEmail:
    process.env.NEXT_PUBLIC_PLATFORM_CONTACT_EMAIL?.trim() ||
    "grupokaivo@gmail.com",
  country: "México",
  lastUpdated: "24 de diciembre de 2026",
} as const;
