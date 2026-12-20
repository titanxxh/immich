import { authenticate } from '#lib/utils/auth.ts';
import { getFormatter } from '#lib/utils/i18n.ts';
import { getFootprintShapes, getFootprints } from '@immich/sdk';
import type { PageLoad } from './$types';

export const load = (async ({ url }) => {
  await authenticate(url);
  const [footprints, shapes] = await Promise.all([getFootprints(), getFootprintShapes()]);
  const $t = await getFormatter();

  return {
    footprints,
    shapes,
    meta: {
      title: $t('footprints'),
    },
  };
}) satisfies PageLoad;
