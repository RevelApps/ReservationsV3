import type { IconName } from '../ui/Icon';

/**
 * The other Guestit products at the bottom of the rail ("Go to", prototype
 * v48 `gbSwitchLinks`; FEAT-024 P1, register DR-161). The addresses come from
 * the build (`VITE_GUESTIT_CONTROL_URL`, `VITE_GUESTIT_TEAMS_URL`); without
 * them the prototype's own addresses are used. An empty value hides a link.
 */
export interface ProductLink {
  key: 'control' | 'teams';
  brand: string;
  label: string;
  url: string;
  icon: IconName;
}

const DEFAULTS = {
  control: 'https://guestitcms.netlify.app/',
  teams: 'https://guestit-teams.netlify.app/',
};

export function productLinks(): ProductLink[] {
  const env = import.meta.env as Record<string, string | undefined>;
  const control = env.VITE_GUESTIT_CONTROL_URL ?? DEFAULTS.control;
  const teams = env.VITE_GUESTIT_TEAMS_URL ?? DEFAULTS.teams;
  const links: ProductLink[] = [];
  if (control)
    links.push({ key: 'control', brand: 'Guestit Control', label: 'Control', url: control, icon: 'control' });
  if (teams) links.push({ key: 'teams', brand: 'Guestit Teams', label: 'Teams', url: teams, icon: 'teams' });
  return links;
}
