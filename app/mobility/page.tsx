import type { Metadata } from 'next';
import MobilityEntry from '@/components/mobility/MobilityEntry';

export const metadata: Metadata = { title: 'Mobility · CASCADE' };

export default function Page() {
  return <MobilityEntry />;
}
