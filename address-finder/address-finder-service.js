'use strict';

const {get} = require('../questionnaire/request-service')();

const POSTCODE_REGEX = /^[A-Z]{1,2}\d[A-Z\d]?\d[A-Z]{2}$/i;

const addressFinderEndpoint = 'https://api.os.uk/search/places/v1/postcode';

function addressFinderService() {
    const apikey = process.env.CW_OS_PLACES_API_KEY;

    if (!apikey) {
        throw new Error('CW_OS_PLACES_API_KEY is not set');
    }
    function lookupPostcode(postcode) {
        const normalizedPostcode =
            typeof postcode === 'string' ? postcode.replace(/\s/g, '') : postcode;
        if (typeof normalizedPostcode !== 'string' || !POSTCODE_REGEX.test(normalizedPostcode)) {
            const err = new Error('Invalid postcode');
            err.name = 'InvalidPostcode';
            return Promise.reject(err);
        }
        const url = new URL(addressFinderEndpoint);
        url.searchParams.set('postcode', normalizedPostcode);
        return get({url: url.toString(), headers: {Key: apikey}});
    }
    return Object.freeze({
        lookupPostcode
    });
}

module.exports = addressFinderService;
