import type {Metadata} from "next";
import "./style.css";

export const metadata: Metadata = {
  title: "Restaurant | Raumplan",
  description: "Raumplan für das Restaurant"
};

export default function RootLayout({children}: Readonly<{children: React.ReactNode}>) {
  return (
    <html lang="de">
      <body>{children}</body>
    </html>
  );
}
