import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Mounting Assembly | CAD Assembly Viewer",
  description: "Precision assembly inspection and exploded view.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className="h-full antialiased"
    >
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
