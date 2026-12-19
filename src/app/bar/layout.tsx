import type { Metadata, Viewport } from 'next';
import '../bar.css';

export const metadata: Metadata = {
  title: { default: 'Bar', template: '%s · Silvio Neyra' },
  description: 'My home bar: what to make with what is on the shelf.',
  robots: { index: false, follow: false },
};

export const viewport: Viewport = { width: 'device-width', initialScale: 1 };

/* No SiteHeader: the bar is used mid-party with a bottom tab row, and `/` sends to the gym anyway.
 * The way between the two apps is the link pair in each app's own header row. */
export default function BarLayout({ children }: { children: React.ReactNode }) {
  return <div className="bar">{children}</div>;
}
