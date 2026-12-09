import type { Metadata } from "next";
export const metadata: Metadata = { title: "Backend API", description: "API-only backend service" };
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (<html lang="en"><body>{children}</body></html>);
}
