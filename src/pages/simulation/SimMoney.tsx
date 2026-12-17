// A Simulation money figure: whole baht (§2b), the ฿ drawn by the app's <Baht> (small, quiet,
// on the digits' baseline). Replaces the page's own `.sim__cur` sign (Ton 12-17 → 12-18).
import { Baht } from '../../components/Baht';

export function Money({ n, muted }: { n: number | null | undefined; muted?: boolean }) {
  return <Baht value={Math.round(n ?? 0)} muted={muted} />;
}
