import type { Metadata } from 'next';
import '../prep.css';

export const metadata: Metadata = {
  title: { default: 'Prep', template: '%s · Silvio Neyra' },
  robots: { index: false, follow: false },
};

export default function PrepLayout({ children }: { children: React.ReactNode }) {
  return <div className="prep">{children}</div>;
}
