import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import { beforeEach, vitest } from 'vitest';
import { mapAsset } from 'src/dtos/asset-response.dto.js';
import { SearchSuggestionType } from 'src/dtos/search.dto.js';
import { AssetOrder, AssetVisibility, SearchModel, SearchOrderField, UserMetadataKey } from 'src/enum.js';
import { SearchService } from 'src/services/search.service.js';
import { AssetFactory } from 'test/factories/asset.factory.js';
import { AuthFactory } from 'test/factories/auth.factory.js';
import { authStub } from 'test/fixtures/auth.stub.js';
import { getForAsset } from 'test/mappers.js';
import { newUuid } from 'test/small.factory.js';
import { ServiceMocks, newTestService } from 'test/utils.js';

vitest.useFakeTimers();

describe(SearchService.name, () => {
  let sut: SearchService;
  let mocks: ServiceMocks;

  beforeEach(() => {
    ({ sut, mocks } = newTestService(SearchService));
    mocks.partner.getAll.mockResolvedValue([]);
  });

  it('should work', () => {
    expect(sut).toBeDefined();
  });

  describe('searchPerson', () => {
    it('should pass options to search', async () => {
      const auth = AuthFactory.create();
      const name = 'foo';

      mocks.person.getByName.mockResolvedValue([]);

      await sut.searchPerson(auth, { name, withHidden: false });

      expect(mocks.person.getByName).toHaveBeenCalledWith(auth.user.id, name, { withHidden: false });

      await sut.searchPerson(auth, { name, withHidden: true });

      expect(mocks.person.getByName).toHaveBeenCalledWith(auth.user.id, name, { withHidden: true });
    });
  });

  describe('searchPlaces', () => {
    it('should search places', async () => {
      mocks.search.searchPlaces.mockResolvedValue([
        {
          id: 42,
          name: 'my place',
          latitude: 420,
          longitude: 69,
          admin1Code: null,
          admin1Name: null,
          admin2Code: null,
          admin2Name: null,
          alternateNames: null,
          countryCode: 'US',
          modificationDate: new Date(),
        },
      ]);

      await sut.searchPlaces(AuthFactory.create(), { name: 'place' });
      expect(mocks.search.searchPlaces).toHaveBeenCalledWith('place');
      expect(mocks.amap.searchText).not.toHaveBeenCalled();
    });

    it('should name places in Chinese when GeoNames has a Chinese name', async () => {
      mocks.search.searchPlaces.mockResolvedValue([
        {
          id: 42,
          name: 'Hangzhou',
          latitude: 30.29,
          longitude: 120.16,
          admin1Code: null,
          admin1Name: 'Zhejiang',
          admin2Code: null,
          admin2Name: 'Hangzhou Shi',
          alternateNames: 'Hangzhou,杭州,杭州市',
          countryCode: 'CN',
          modificationDate: new Date(),
        },
      ]);

      await expect(sut.searchPlaces(AuthFactory.create(), { name: '杭州' })).resolves.toEqual([
        expect.objectContaining({ name: '杭州', admin1name: 'Zhejiang' }),
      ]);
    });

    it('should put Amap places near home first, converted to WGS-84', async () => {
      mocks.search.searchPlaces.mockResolvedValue([]);
      mocks.amap.isEnabled.mockReturnValue(true);
      mocks.user.getMetadata.mockResolvedValue([
        {
          key: UserMetadataKey.Preferences,
          value: { trips: { homes: [{ name: 'Home', latitude: 31.1, longitude: 121.5, radiusKm: 50 }] } },
        },
      ]);
      mocks.amap.searchAround.mockResolvedValue([
        { name: '上海世纪公园', location: '121.552563,31.215725', cityname: '上海市', adname: '浦东新区' },
      ]);

      const [place] = await sut.searchPlaces(AuthFactory.create(), { name: '世纪公园' });

      expect(mocks.amap.searchAround).toHaveBeenCalledWith('世纪公园', expect.any(Object), 50_000);
      expect(mocks.amap.searchText).not.toHaveBeenCalled();
      expect(place).toEqual(
        expect.objectContaining({ name: '上海世纪公园', admin1name: '上海市', admin2name: '浦东新区' }),
      );
      // GCJ-02 sits a few hundred metres north-east of WGS-84 in Shanghai
      expect(place.latitude).toBeCloseTo(31.2177, 3);
      expect(place.longitude).toBeCloseTo(121.5482, 3);
    });

    it('should put a town named exactly as searched before Amap places', async () => {
      mocks.search.searchPlaces.mockResolvedValue([
        {
          id: 42,
          name: 'Hangzhou',
          latitude: 30.29,
          longitude: 120.16,
          admin1Code: null,
          admin1Name: 'Zhejiang',
          admin2Code: null,
          admin2Name: 'Hangzhou Shi',
          alternateNames: 'Hangzhou,杭州,杭州市',
          countryCode: 'CN',
          modificationDate: new Date(),
        },
      ]);
      mocks.amap.isEnabled.mockReturnValue(true);
      mocks.user.getMetadata.mockResolvedValue([]);
      mocks.amap.searchText.mockResolvedValue([{ name: '杭州银行', location: '121.5,31.18', cityname: '上海市' }]);

      const places = await sut.searchPlaces(AuthFactory.create(), { name: '杭州市' });

      expect(places.map(({ name }) => name)).toEqual(['杭州', '杭州银行']);
    });

    it('should search the whole country when nothing is near home', async () => {
      mocks.search.searchPlaces.mockResolvedValue([]);
      mocks.amap.isEnabled.mockReturnValue(true);
      mocks.user.getMetadata.mockResolvedValue([]);
      mocks.amap.searchText.mockResolvedValue([{ name: '西湖', location: '120.1445,30.2463', pname: '浙江省' }]);

      await expect(sut.searchPlaces(AuthFactory.create(), { name: '西湖' })).resolves.toEqual([
        expect.objectContaining({ name: '西湖', admin1name: '浙江省' }),
      ]);
      expect(mocks.amap.searchAround).not.toHaveBeenCalled();
    });
  });

  describe('getExploreData', () => {
    it('should get recent assets and assets by city and tag', async () => {
      const auth = AuthFactory.create();
      const asset = AssetFactory.from()
        .exif({ latitude: 42, longitude: 69, city: 'city', state: 'state', country: 'country' })
        .build();
      mocks.asset.getAssetIdByCity.mockResolvedValue({
        fieldName: 'exifInfo.city',
        items: [{ value: 'city', data: asset.id }],
      });
      mocks.asset.getRecentlyCreatedAssetIds.mockResolvedValue({
        fieldName: 'createdAt',
        items: [{ value: asset.createdAt, data: asset.id }],
      });
      mocks.asset.getByIdsWithAllRelationsButStacks.mockResolvedValue([asset as never]);
      const expectedResponse = [
        { fieldName: 'exifInfo.city', items: [{ value: 'city', data: mapAsset(getForAsset(asset)) }] },
        {
          fieldName: 'createdAt',
          items: [{ value: asset.createdAt.toISOString(), data: mapAsset(getForAsset(asset)) }],
        },
      ];

      const result = await sut.getExploreData(auth);

      expect(result).toEqual(expectedResponse);
    });
  });

  describe('getSearchSuggestions', () => {
    it('should return search suggestions for country', async () => {
      mocks.search.getCountries.mockResolvedValue(['USA']);
      mocks.partner.getAll.mockResolvedValue([]);

      await expect(
        sut.getSearchSuggestions(authStub.user1, { includeNull: false, type: SearchSuggestionType.COUNTRY }),
      ).resolves.toEqual(['USA']);
      expect(mocks.search.getCountries).toHaveBeenCalledWith([authStub.user1.user.id]);
    });

    it('should return search suggestions for country (including null)', async () => {
      mocks.search.getCountries.mockResolvedValue(['USA']);
      mocks.partner.getAll.mockResolvedValue([]);

      await expect(
        sut.getSearchSuggestions(authStub.user1, { includeNull: true, type: SearchSuggestionType.COUNTRY }),
      ).resolves.toEqual(['USA', null]);
      expect(mocks.search.getCountries).toHaveBeenCalledWith([authStub.user1.user.id]);
    });

    it('should return search suggestions for state', async () => {
      mocks.search.getStates.mockResolvedValue(['California']);
      mocks.partner.getAll.mockResolvedValue([]);

      await expect(
        sut.getSearchSuggestions(authStub.user1, { includeNull: false, type: SearchSuggestionType.STATE }),
      ).resolves.toEqual(['California']);
      expect(mocks.search.getStates).toHaveBeenCalledWith([authStub.user1.user.id], expect.anything());
    });

    it('should return search suggestions for state (including null)', async () => {
      mocks.search.getStates.mockResolvedValue(['California']);
      mocks.partner.getAll.mockResolvedValue([]);

      await expect(
        sut.getSearchSuggestions(authStub.user1, { includeNull: true, type: SearchSuggestionType.STATE }),
      ).resolves.toEqual(['California', null]);
      expect(mocks.search.getStates).toHaveBeenCalledWith([authStub.user1.user.id], expect.anything());
    });

    it('should return search suggestions for city', async () => {
      mocks.search.getCities.mockResolvedValue(['Denver']);
      mocks.partner.getAll.mockResolvedValue([]);

      await expect(
        sut.getSearchSuggestions(authStub.user1, { includeNull: false, type: SearchSuggestionType.CITY }),
      ).resolves.toEqual(['Denver']);
      expect(mocks.search.getCities).toHaveBeenCalledWith([authStub.user1.user.id], expect.anything());
    });

    it('should return search suggestions for city (including null)', async () => {
      mocks.search.getCities.mockResolvedValue(['Denver']);
      mocks.partner.getAll.mockResolvedValue([]);

      await expect(
        sut.getSearchSuggestions(authStub.user1, { includeNull: true, type: SearchSuggestionType.CITY }),
      ).resolves.toEqual(['Denver', null]);
      expect(mocks.search.getCities).toHaveBeenCalledWith([authStub.user1.user.id], expect.anything());
    });

    it('should return search suggestions for camera make', async () => {
      mocks.search.getCameraMakes.mockResolvedValue(['Nikon']);
      mocks.partner.getAll.mockResolvedValue([]);

      await expect(
        sut.getSearchSuggestions(authStub.user1, { includeNull: false, type: SearchSuggestionType.CAMERA_MAKE }),
      ).resolves.toEqual(['Nikon']);
      expect(mocks.search.getCameraMakes).toHaveBeenCalledWith([authStub.user1.user.id], expect.anything());
    });

    it('should return search suggestions for camera make (including null)', async () => {
      mocks.search.getCameraMakes.mockResolvedValue(['Nikon']);
      mocks.partner.getAll.mockResolvedValue([]);

      await expect(
        sut.getSearchSuggestions(authStub.user1, { includeNull: true, type: SearchSuggestionType.CAMERA_MAKE }),
      ).resolves.toEqual(['Nikon', null]);
      expect(mocks.search.getCameraMakes).toHaveBeenCalledWith([authStub.user1.user.id], expect.anything());
    });

    it('should return search suggestions for camera model', async () => {
      mocks.search.getCameraModels.mockResolvedValue(['Fujifilm X100VI']);
      mocks.partner.getAll.mockResolvedValue([]);

      await expect(
        sut.getSearchSuggestions(authStub.user1, { includeNull: false, type: SearchSuggestionType.CAMERA_MODEL }),
      ).resolves.toEqual(['Fujifilm X100VI']);
      expect(mocks.search.getCameraModels).toHaveBeenCalledWith([authStub.user1.user.id], expect.anything());
    });

    it('should return search suggestions for camera model (including null)', async () => {
      mocks.search.getCameraModels.mockResolvedValue(['Fujifilm X100VI']);
      mocks.partner.getAll.mockResolvedValue([]);

      await expect(
        sut.getSearchSuggestions(authStub.user1, { includeNull: true, type: SearchSuggestionType.CAMERA_MODEL }),
      ).resolves.toEqual(['Fujifilm X100VI', null]);
      expect(mocks.search.getCameraModels).toHaveBeenCalledWith([authStub.user1.user.id], expect.anything());
    });

    it('should return search suggestions for camera lens model', async () => {
      mocks.search.getCameraLensModels.mockResolvedValue(['10-24mm']);
      mocks.partner.getAll.mockResolvedValue([]);

      await expect(
        sut.getSearchSuggestions(authStub.user1, { includeNull: false, type: SearchSuggestionType.CAMERA_LENS_MODEL }),
      ).resolves.toEqual(['10-24mm']);
      expect(mocks.search.getCameraLensModels).toHaveBeenCalledWith([authStub.user1.user.id], expect.anything());
    });

    it('should return search suggestions for camera lens model (including null)', async () => {
      mocks.search.getCameraLensModels.mockResolvedValue(['10-24mm']);
      mocks.partner.getAll.mockResolvedValue([]);

      await expect(
        sut.getSearchSuggestions(authStub.user1, { includeNull: true, type: SearchSuggestionType.CAMERA_LENS_MODEL }),
      ).resolves.toEqual(['10-24mm', null]);
      expect(mocks.search.getCameraLensModels).toHaveBeenCalledWith([authStub.user1.user.id], expect.anything());
    });
  });

  describe('new shape routing', () => {
    it('should route a filter request to the V3 search and a flat request to the legacy search', async () => {
      const auth = AuthFactory.create();

      mocks.search.searchMetadataV3.mockResolvedValue({ hasNextPage: false, items: [] });
      await sut.searchMetadata(auth, { size: 250, filter: {} });
      expect(mocks.search.searchMetadataV3).toHaveBeenCalled();
      expect(mocks.search.searchMetadata).not.toHaveBeenCalled();

      mocks.search.searchMetadata.mockResolvedValue({ hasNextPage: false, items: [] });
      await sut.searchMetadata(auth, { size: 250, city: 'Oslo' });
      expect(mocks.search.searchMetadata).toHaveBeenCalled();
    });

    it('should route statistics, random, and smart filter requests to their V3 search', async () => {
      const auth = AuthFactory.create();

      mocks.search.searchStatisticsV3.mockResolvedValue({ total: 0 });
      await expect(sut.searchStatistics(auth, { filter: {} })).resolves.toEqual({ total: 0 });

      mocks.search.searchRandomV3.mockResolvedValue([]);
      await expect(sut.searchRandom(auth, { size: 250, filter: {} })).resolves.toEqual([]);

      mocks.search.searchSmartV3.mockResolvedValue({ hasNextPage: false, items: [] });
      mocks.machineLearning.encodeText.mockResolvedValue('[1, 2, 3]');
      await sut.searchSmart(auth, { size: 100, filter: {}, query: 'test' });
      expect(mocks.search.searchSmartV3).toHaveBeenCalledWith(
        { take: 100, cursor: undefined },
        expect.objectContaining({ embedding: '[1, 2, 3]' }),
        expect.objectContaining({ lockedOwnerId: expect.any(String) }),
      );
    });

    it('should paginate metadata search with a cursor at the last row', async () => {
      const auth = AuthFactory.create();
      const asset = AssetFactory.create();

      mocks.search.searchMetadataV3.mockResolvedValue({
        hasNextPage: true,
        items: [{ ...getForAsset(asset), fileSizeInByte: null, rating: null }] as never,
      });
      const firstPage = await sut.searchMetadata(auth, { size: 1, filter: {} });
      expect(firstPage.assets.nextPage).toBeNull();
      expect(firstPage.assets.nextCursor).toEqual(expect.any(String));

      mocks.search.searchMetadataV3.mockResolvedValue({ hasNextPage: false, items: [] });
      const secondPage = await sut.searchMetadata(auth, { size: 1, cursor: firstPage.assets.nextCursor! });
      expect(mocks.search.searchMetadataV3).toHaveBeenLastCalledWith(
        {
          take: 1,
          cursor: {
            field: SearchOrderField.FileCreatedAt,
            direction: AssetOrder.Desc,
            value: asset.fileCreatedAt,
            id: asset.id,
          },
        },
        expect.anything(),
        expect.anything(),
      );
      expect(secondPage.assets.nextCursor).toBeNull();
    });

    it('should reject a metadata cursor for a different order field', async () => {
      mocks.search.searchMetadataV3.mockResolvedValue({
        hasNextPage: true,
        items: [{ ...getForAsset(AssetFactory.create()), fileSizeInByte: null, rating: null }] as never,
      });
      const { assets } = await sut.searchMetadata(AuthFactory.create(), { size: 1, filter: {} });

      await expect(
        sut.searchMetadata(AuthFactory.create(), {
          size: 1,
          cursor: assets.nextCursor!,
          orderBy: { field: SearchOrderField.Rating, direction: AssetOrder.Desc },
        }),
      ).rejects.toThrowError(new BadRequestException('Cursor is for ordering by fileCreatedAt desc, not rating desc'));
    });

    it("should paginate smart search from the last asset's distance", async () => {
      const auth = AuthFactory.create();
      const asset = AssetFactory.create();
      mocks.machineLearning.encodeText.mockResolvedValue('[1, 2, 3]');

      mocks.search.searchSmartV3.mockResolvedValue({
        hasNextPage: true,
        items: [{ ...getForAsset(asset), distance: 0.25 }] as never,
      });
      const firstPage = await sut.searchSmart(auth, { size: 1, filter: {}, query: 'test' });
      expect(firstPage.assets.nextPage).toBeNull();
      expect(firstPage.assets.nextCursor).toEqual(expect.any(String));

      mocks.search.searchSmartV3.mockResolvedValue({ hasNextPage: false, items: [] });
      const secondPage = await sut.searchSmart(auth, { size: 1, query: 'test', cursor: firstPage.assets.nextCursor! });
      expect(mocks.search.searchSmartV3).toHaveBeenLastCalledWith(
        { take: 1, cursor: { distance: 0.25 } },
        expect.anything(),
        expect.anything(),
      );
      expect(secondPage.assets.nextCursor).toBeNull();
    });

    it('should reject an invalid cursor', async () => {
      await expect(sut.searchMetadata(AuthFactory.create(), { size: 250, cursor: '???' })).rejects.toThrowError(
        new BadRequestException('Invalid cursor'),
      );
    });

    it('should reject an unelevated session whose filter could match locked assets', async () => {
      const filter = { visibility: { in: [AssetVisibility.Locked, AssetVisibility.Timeline] } };
      await expect(sut.searchMetadata(AuthFactory.create(), { size: 250, filter })).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
    });

    it('should reject a shared link whose filter is not confined to albums everywhere', async () => {
      const auth = AuthFactory.from().sharedLink().build();
      const albumId = newUuid();

      await expect(sut.searchMetadata(auth, { size: 250, filter: {} })).rejects.toThrowError(
        new BadRequestException('Shared link access is only allowed in combination with an albumIds filter'),
      );

      await expect(
        sut.searchMetadata(auth, {
          size: 250,
          filter: { or: [{ albumIds: { any: [albumId] } }, { city: { eq: 'Oslo' } }] },
        }),
      ).rejects.toThrowError(
        new BadRequestException('Shared link access is only allowed in combination with an albumIds filter'),
      );
    });

    it('should allow a shared link when every branch is confined to a covered album', async () => {
      const auth = AuthFactory.from().sharedLink().build();
      const albumId = newUuid();

      mocks.access.album.checkSharedLinkAccess.mockResolvedValue(new Set([albumId]));
      mocks.search.searchMetadataV3.mockResolvedValue({ hasNextPage: false, items: [] });

      await expect(
        sut.searchMetadata(auth, { size: 250, filter: { or: [{ albumIds: { any: [albumId] } }] } }),
      ).resolves.toBeDefined();
      expect(mocks.search.searchMetadataV3).toHaveBeenCalled();
    });
  });

  describe('searchSmart', () => {
    beforeEach(() => {
      mocks.search.searchSmart.mockResolvedValue({ hasNextPage: false, items: [] });
      mocks.machineLearning.encodeText.mockResolvedValue('[1, 2, 3]');
    });

    it('should raise a BadRequestException if machine learning is disabled', async () => {
      mocks.systemMetadata.get.mockResolvedValue({
        machineLearning: { enabled: false },
      });

      await expect(sut.searchSmart(authStub.user1, { size: 100, query: 'test' })).rejects.toThrowError(
        new BadRequestException('Smart search is not enabled'),
      );
    });

    it('should raise a BadRequestException if smart search is disabled', async () => {
      mocks.systemMetadata.get.mockResolvedValue({
        machineLearning: { clip: { enabled: false } },
      });

      await expect(sut.searchSmart(authStub.user1, { size: 100, query: 'test' })).rejects.toThrowError(
        new BadRequestException('Smart search is not enabled'),
      );
    });

    it('should work', async () => {
      await sut.searchSmart(authStub.user1, { size: 100, query: 'test' });

      expect(mocks.machineLearning.encodeText).toHaveBeenCalledWith(
        'test',
        expect.objectContaining({ modelName: expect.any(String) }),
      );
      expect(mocks.search.searchSmart).toHaveBeenCalledWith(
        { page: 1, size: 100 },
        {
          query: 'test',
          size: 100,
          embedding: '[1, 2, 3]',
          userIds: [authStub.user1.user.id],
          viewingUserId: authStub.user1.user.id,
          visibility: 'not-locked',
        },
      );
    });

    it('should consider page and size parameters', async () => {
      await sut.searchSmart(authStub.user1, { query: 'test', page: 2, size: 50 });

      expect(mocks.machineLearning.encodeText).toHaveBeenCalledWith(
        'test',
        expect.objectContaining({ modelName: expect.any(String) }),
      );
      expect(mocks.search.searchSmart).toHaveBeenCalledWith(
        { page: 2, size: 50 },
        expect.objectContaining({ query: 'test', embedding: '[1, 2, 3]', userIds: [authStub.user1.user.id] }),
      );
    });

    it('should use clip model specified in config', async () => {
      mocks.systemMetadata.get.mockResolvedValue({
        machineLearning: { clip: { modelName: 'ViT-B-16-SigLIP__webli' } },
      });

      await sut.searchSmart(authStub.user1, { size: 100, query: 'test' });

      expect(mocks.machineLearning.encodeText).toHaveBeenCalledWith(
        'test',
        expect.objectContaining({ modelName: 'ViT-B-16-SigLIP__webli' }),
      );
    });

    it('should use language specified in request', async () => {
      await sut.searchSmart(authStub.user1, { size: 100, query: 'test', language: 'de' });

      expect(mocks.machineLearning.encodeText).toHaveBeenCalledWith(
        'test',
        expect.objectContaining({ language: 'de' }),
      );
    });

    describe('with the Gemma model', () => {
      beforeEach(() => {
        mocks.machineLearning.isGemmaEnabled.mockReturnValue(true);
        mocks.machineLearning.encodeTextGemma.mockResolvedValue('[4, 5, 6]');
      });

      it('should raise a BadRequestException if the Gemma service is not configured', async () => {
        mocks.machineLearning.isGemmaEnabled.mockReturnValue(false);

        await expect(
          sut.searchSmart(authStub.user1, { size: 100, query: 'test', searchModel: SearchModel.Gemma }),
        ).rejects.toThrowError(new BadRequestException('The Gemma search model is not enabled'));
      });

      it('should encode the query with Gemma and compare it with the Gemma embeddings', async () => {
        await sut.searchSmart(authStub.user1, { size: 100, query: 'test', searchModel: SearchModel.Gemma });

        expect(mocks.machineLearning.encodeTextGemma).toHaveBeenCalledWith('test');
        expect(mocks.machineLearning.encodeText).not.toHaveBeenCalled();
        expect(mocks.search.searchSmart).toHaveBeenCalledWith(
          { page: 1, size: 100 },
          expect.objectContaining({ embedding: '[4, 5, 6]', searchModel: SearchModel.Gemma }),
        );
      });

      it('should not answer a query with the embedding the other model gave for it', async () => {
        await sut.searchSmart(authStub.user1, { size: 100, query: 'test' });
        await sut.searchSmart(authStub.user1, { size: 100, query: 'test', searchModel: SearchModel.Gemma });

        expect(mocks.search.searchSmart).toHaveBeenLastCalledWith(
          expect.anything(),
          expect.objectContaining({ embedding: '[4, 5, 6]' }),
        );
      });

      it('should take the Gemma embedding of the asset to find similar ones', async () => {
        const assetId = newUuid();
        mocks.access.asset.checkOwnerAccess.mockResolvedValue(new Set([assetId]));
        mocks.search.getEmbedding.mockResolvedValue({ assetId, embedding: '[7, 8, 9]' });

        await sut.searchSmart(authStub.user1, { size: 100, queryAssetId: assetId, searchModel: SearchModel.Gemma });

        expect(mocks.search.getEmbedding).toHaveBeenCalledWith(assetId, SearchModel.Gemma);
        expect(mocks.search.searchSmart).toHaveBeenCalledWith(
          expect.anything(),
          expect.objectContaining({ embedding: '[7, 8, 9]', searchModel: SearchModel.Gemma }),
        );
      });

      it('should pass the model on with the structured filter', async () => {
        mocks.search.searchSmartV3.mockResolvedValue({ hasNextPage: false, items: [] });

        await sut.searchSmart(authStub.user1, {
          size: 100,
          query: 'test',
          filter: {},
          searchModel: SearchModel.Gemma,
        });

        expect(mocks.search.searchSmartV3).toHaveBeenCalledWith(
          { take: 100 },
          expect.objectContaining({ embedding: '[4, 5, 6]', searchModel: SearchModel.Gemma }),
          expect.anything(),
        );
      });
    });
  });
});
