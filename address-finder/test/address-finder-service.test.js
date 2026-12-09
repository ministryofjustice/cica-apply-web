'use strict';

const requestServiceMethodsMock = {get: jest.fn()};
jest.doMock('../../questionnaire/request-service', () => () => requestServiceMethodsMock);

// eslint-disable-next-line global-require
const createAddressFinderService = require('../address-finder-service');

const addressFinderService = createAddressFinderService();
const getAddressCollectionResponse = require('./fixtures/validAddressCollectionResponse.json');

// see https://apidocs.os.uk/reference/os-places-postcode
describe('find Address by Postcode lookup', () => {
    beforeEach(() => {
        requestServiceMethodsMock.get.mockReset();
    });

    describe('200', () => {
        it('Should respond with status code 200 and return an Address collection response given a valid postcode', async () => {
            requestServiceMethodsMock.get.mockReturnValueOnce(getAddressCollectionResponse);

            const response = await addressFinderService.lookupPostcode('FO123BA');
            expect(response).toEqual(getAddressCollectionResponse);
        });
    });

    it.each([
        ['CF64  5UL', 'CF645UL'],
        ['  AB 1 C 2DE  ', 'AB1C2DE'],
        ['CF64\t5UL', 'CF645UL']
    ])('normalizes whitespace in %s before the lookup', async (postcode, normalizedPostcode) => {
        requestServiceMethodsMock.get.mockResolvedValueOnce(getAddressCollectionResponse);

        await addressFinderService.lookupPostcode(postcode);

        const {url} = requestServiceMethodsMock.get.mock.calls[0][0];
        expect(new URL(url).searchParams.get('postcode')).toBe(normalizedPostcode);
    });

    it('rejects invalid postcodes without making a lookup', async () => {
        await expect(
            addressFinderService.lookupPostcode('CF64 5UL&other=value')
        ).rejects.toMatchObject({
            name: 'InvalidPostcode'
        });
        expect(requestServiceMethodsMock.get).not.toHaveBeenCalled();
    });

    it('sends the API key in the Key header, not the URL', async () => {
        requestServiceMethodsMock.get.mockResolvedValueOnce(getAddressCollectionResponse);

        await addressFinderService.lookupPostcode('CF645UL');

        const {url, headers} = requestServiceMethodsMock.get.mock.calls[0][0];
        expect(headers).toEqual({Key: process.env.CW_OS_PLACES_API_KEY});
        expect(url).not.toContain(process.env.CW_OS_PLACES_API_KEY);
    });

    describe('when CW_OS_PLACES_API_KEY is not set', () => {
        const originalApiKey = process.env.CW_OS_PLACES_API_KEY;

        afterEach(() => {
            process.env.CW_OS_PLACES_API_KEY = originalApiKey;
        });

        it('throws when the service is created', () => {
            delete process.env.CW_OS_PLACES_API_KEY;

            expect(() => createAddressFinderService()).toThrow('CW_OS_PLACES_API_KEY is not set');
        });
    });
});
