<script lang="ts">
  import ActionMenuItem from '#lib/components/ActionMenuItem.svelte';
  import UserPageLayout from '#lib/components/layouts/UserPageLayout.svelte';
  import ButtonContextMenu from '#lib/components/shared-components/context-menu/ButtonContextMenu.svelte';
  import AssetSelectControlBar from '#lib/components/timeline/AssetSelectControlBar.svelte';
  import Timeline from '#lib/components/timeline/Timeline.svelte';
  import DeleteAssetsAction from '#lib/components/timeline/actions/DeleteAssetsAction.svelte';
  import DownloadAction from '#lib/components/timeline/actions/DownloadAction.svelte';
  import SelectAllAction from '#lib/components/timeline/actions/SelectAllAction.svelte';
  import { assetMultiSelectManager } from '#lib/managers/asset-multi-select-manager.svelte.ts';
  import { TimelineManager } from '#lib/managers/timeline-manager/timeline-manager.svelte.ts';
  import { Route } from '#lib/route.ts';
  import { getAssetBulkActions } from '#lib/services/asset.service.ts';
  import { lang, locale } from '#lib/stores/preferences.store.ts';
  import { ActionButton, Button, CommandPaletteDefaultProvider } from '@immich/ui';
  import { mdiArrowLeft, mdiDotsVertical } from '@mdi/js';
  import { t } from 'svelte-i18n';
  import { formatVisitDate, placeName } from '../../../footprints';
  import type { PageData } from './$types';

  let { data }: { data: PageData } = $props();

  let timelineManager = $state<TimelineManager>() as TimelineManager;
  const options = $derived({ regionId: data.region.id });

  const parents = $derived(
    [
      data.region.province && data.region.province.id !== data.region.id ? data.region.province : undefined,
      data.region.country,
    ]
      .filter((place) => place !== undefined)
      .map((place) => placeName(place, $lang))
      .join(' · '),
  );
</script>

<UserPageLayout
  title={placeName(data.region, $lang)}
  description={`${parents} · ${$t('footprints_first_visit')} ${formatVisitDate(data.region.firstVisitAt, $locale)}`}
>
  {#snippet buttons()}
    <Button href={Route.footprints()} size="small" variant="ghost" color="secondary" leadingIcon={mdiArrowLeft}>
      {$t('footprints')}
    </Button>
  {/snippet}

  <Timeline enableRouting={true} bind:timelineManager {options} assetInteraction={assetMultiSelectManager} />
</UserPageLayout>

<section>
  {#if assetMultiSelectManager.selectionActive}
    <div class="fixed inset-s-0 top-0 w-full">
      <AssetSelectControlBar>
        {const Actions = $derived(getAssetBulkActions($t))}
        <CommandPaletteDefaultProvider name={$t('assets')} actions={Object.values(Actions)} />
        <ActionButton action={Actions.CreateSharedLink} />
        <SelectAllAction {timelineManager} assetInteraction={assetMultiSelectManager} />
        <ActionButton action={Actions.AddToAlbum} />
        <ActionButton action={Actions.Favorite} />
        <ActionButton action={Actions.Unfavorite} />
        <ButtonContextMenu icon={mdiDotsVertical} title={$t('menu')}>
          <DownloadAction menuItem />
          <ActionMenuItem action={Actions.ChangeDate} />
          <ActionMenuItem action={Actions.ChangeDescription} />
          <ActionMenuItem action={Actions.ChangeLocation} />
          <ActionMenuItem action={Actions.Archive} />
          <DeleteAssetsAction
            menuItem
            onAssetDelete={(assetIds) => timelineManager.removeAssets(assetIds)}
            onUndoDelete={(assets) => timelineManager.upsertAssets(assets)}
          />
        </ButtonContextMenu>
      </AssetSelectControlBar>
    </div>
  {/if}
</section>
