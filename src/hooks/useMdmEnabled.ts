// Does this session's company use MDM? The one switch every MDM place in the app asks.
//
// Some companies do not use MDM at all (owner 2026-12-19). The backend says so in the
// `features` of login / refresh / my_capabilities (mig 2062); only an explicit `false`
// hides, a missing value means yes. What is hidden and what stays:
// .claude/mdm-guide.md, "Hiding MDM for a company".
//
// Visibility only. Ask it where a piece is MOUNTED, not inside the piece: an MDM
// component that is not mounted sends no MDM request either.
//
// Seeing the hidden state without switching a company off: on a dev host open any page with
// `?mdm=off`. It holds for that browser tab; `?mdm=on` (or closing the tab) undoes it.

import { useAuth } from '../contexts/AuthContext';
import { isLocalDev } from '../lib/devEnv';

const DEV_KEY = 'dev.mdm';

function readDevOff(): boolean {
  if (!isLocalDev()) return false;
  try {
    const asked = new URLSearchParams(window.location.search).get('mdm');
    if (asked === 'off' || asked === 'on') sessionStorage.setItem(DEV_KEY, asked);
    return sessionStorage.getItem(DEV_KEY) === 'off';
  } catch {
    return false;
  }
}

// Read once, at page load: the address loses the parameter on the first navigation.
const devOff = readDevOff();

export function useMdmEnabled(): boolean {
  const { user } = useAuth();
  return user?.features?.MDM !== false && !devOff;
}
