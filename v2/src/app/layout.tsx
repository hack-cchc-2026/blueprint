import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Dextraba v2 — Planificación, Checklist ERP y Automatizaciones',
  description:
    'Control de planificación a 3 semanas vinculado a Carta Gantt, monitoreo continuo de Cordillera ERP y automatizaciones editables por WhatsApp y Llamadas.',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="es">
      <body className="min-h-screen antialiased">{children}</body>
    </html>
  );
}
