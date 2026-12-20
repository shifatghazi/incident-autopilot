import type { Metadata } from 'next';
import Link from 'next/link';
import './globals.css';

export const metadata: Metadata = {
  title: 'Incident Autopilot',
  description: 'An AI agent that diagnoses and fixes failing microservices, benchmarked against injected faults.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <header className="topbar">
          <div className="topbar-inner">
            <Link href="/" className="brand">
              <span className="brand-mark" aria-hidden="true" />
              Incident Autopilot
            </Link>
            <nav className="nav">
              <Link href="/">Benchmark</Link>
              <Link href="/replay">Replay</Link>
              <Link href="/incidents">Incidents</Link>
              <Link href="/scenarios">Scenarios</Link>
              {/* The live console only works next to a running agent (local), so it is hidden on the hosted site. */}
              {process.env.NEXT_PUBLIC_AGENT_URL && <Link href="/live">Live</Link>}
              <Link href="/architecture">How it works</Link>
            </nav>
            <span className="nav-right">AI SRE agent · fault-injection benchmark</span>
          </div>
        </header>
        <main className="shell">{children}</main>
      </body>
    </html>
  );
}
