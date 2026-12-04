import { useSyncExternalStore } from 'react';

const query = '(max-width: 1100px)';

function subscribe(onChange) {
  const media = window.matchMedia(query);
  media.addEventListener('change', onChange);
  return () => media.removeEventListener('change', onChange);
}

export default function useCompactFormation() {
  return useSyncExternalStore(subscribe, () => window.matchMedia(query).matches);
}
