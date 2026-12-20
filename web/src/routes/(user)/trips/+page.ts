import { authenticate } from '#lib/utils/auth.ts';
import { getFormatter } from '#lib/utils/i18n.ts';
import { getTrips } from '@immich/sdk';
import type { PageLoad } from './$types';

export const load = (async ({ url }) => {
  await authenticate(url);
  const trips = await getTrips({});
  const $t = await getFormatter();

  return {
    trips: [...trips].sort((a, b) => b.startAt.localeCompare(a.startAt)),
    meta: {
      title: $t('trips'),
    },
  };
}) satisfies PageLoad;
