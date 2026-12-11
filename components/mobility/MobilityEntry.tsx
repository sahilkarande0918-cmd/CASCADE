'use client';

import dynamic from 'next/dynamic';

// Reads its scenario from the URL hash and local storage, so it renders on the client alone.
const Mobility = dynamic(() => import('./Mobility'), {
  ssr: false,
  loading: () => <p className="grid min-h-dvh place-items-center text-muted">Loading the mobility simulator…</p>,
});

export default function MobilityEntry() {
  return <Mobility />;
}
