'use strict';

const addressServiceMethodsMock = {lookupPostcode: jest.fn()};
jest.doMock('../address-finder-service', () => () => addressServiceMethodsMock);

// eslint-disable-next-line global-require

const request = require('supertest');
const express = require('express');
const pinoHttp = require('pino-http');
const {Writable} = require('stream');
const createQuestionnaire = require('../../test/test-fixtures/res/get_questionnaire.json');
const getSectionValid = require('../../test/test-fixtures/res/get_schema_valid');
const getKeepAlive = require('../../test/test-fixtures/res/get_keep_alive');
const getAddressCollectionResponse = require('./fixtures/validAddressCollectionResponse.json');

let app;

beforeEach(() => {
    // set up for session context, otherwise we will get a redirect 302
    jest.resetModules();
    addressServiceMethodsMock.lookupPostcode.mockReset();
    const initial = 'p-applicant-declaration';
    // jest.resetModules();
    jest.doMock('../../questionnaire/questionnaire-service', () =>
        jest.fn(() => ({
            getSection: () => getSectionValid,
            createQuestionnaire: () => createQuestionnaire,
            keepAlive: () => getKeepAlive
        }))
    );
    jest.doMock('../../questionnaire/form-helper', () => ({
        removeSectionIdPrefix: () => initial
    }));
});
describe('Address finder route proxy endpoint address-finder/postcode', () => {
    describe('200', () => {
        it('Should respond with a success status', async () => {
            addressServiceMethodsMock.lookupPostcode.mockResolvedValueOnce(
                getAddressCollectionResponse
            );

            // eslint-disable-next-line global-require
            app = require('../../app');
            const currentAgent = request.agent(app);
            return currentAgent.get('/apply/').then(() =>
                currentAgent
                    .get('/address-finder/postcode?postcode=CF645UL')
                    .set(
                        'Cookie',
                        'session=te3AFsfQozY49T4FIL8lEA.K2YvZ_eUm0YcCg2IA_qtCorcS2T17Td11LC0WmYuTaWc5PQuHcoCTHPuOPQoWVy_R5tUX4vzV4_pENOBxk1xPg0obdlP4suxaGK2YdqxjAE.1565864591496.900000.NwyQHlNP62CAiD-sk2GuuJvLzAQEZjX364hfnLp06yA'
                    )
                    .then(response => {
                        expect(response.statusCode).toBe(200);
                        expect(response.body).toEqual(getAddressCollectionResponse.body);
                    })
            );
        });
    });
    describe('Error thrown when calling the external api', () => {
        it('logs the original error while returning a sanitized response', async () => {
            const entries = [];
            const stream = new Writable({
                write(chunk, encoding, callback) {
                    entries.push(JSON.parse(chunk.toString()));
                    callback();
                }
            });
            const error = new Error('address lookup failed');
            addressServiceMethodsMock.lookupPostcode.mockRejectedValueOnce(error);
            // eslint-disable-next-line global-require
            const router = require('../routes');
            const response = await request(
                express()
                    .use(pinoHttp({}, stream))
                    .use('/address-finder', router)
            ).get('/address-finder/postcode?postcode=CF645UL');

            expect(response.statusCode).toBe(502);
            expect(response.body).toEqual({error: 'Address lookup unavailable'});
            expect(entries[0].err.message).toBe(error.message);
            expect(entries[0].err.stack).toBe(error.stack);
        });

        it('Should fail gracefully if there is an unexpected error', async () => {
            addressServiceMethodsMock.lookupPostcode.mockRejectedValueOnce(new Error('API Error'));
            // eslint-disable-next-line global-require
            app = require('../../app');

            const currentAgent = request.agent(app);
            return currentAgent.get('/apply/').then(() =>
                currentAgent
                    .get('/address-finder/postcode?postcode=CF645UL')
                    .set(
                        'Cookie',
                        'session=te3AFsfQozY49T4FIL8lEA.K2YvZ_eUm0YcCg2IA_qtCorcS2T17Td11LC0WmYuTaWc5PQuHcoCTHPuOPQoWVy_R5tUX4vzV4_pENOBxk1xPg0obdlP4suxaGK2YdqxjAE.1565864591496.900000.NwyQHlNP62CAiD-sk2GuuJvLzAQEZjX364hfnLp06yA'
                    )
                    .then(response => {
                        expect(response.statusCode).toBe(502);
                    })
            );
        });
    });
    describe('Invalid postcode', () => {
        it('logs the upstream status while returning a sanitized response', async () => {
            const entries = [];
            const stream = new Writable({
                write(chunk, encoding, callback) {
                    entries.push(JSON.parse(chunk.toString()));
                    callback();
                }
            });
            addressServiceMethodsMock.lookupPostcode.mockResolvedValueOnce({
                statusCode: 429,
                body: {details: 'upstream response'}
            });
            // eslint-disable-next-line global-require
            const router = require('../routes');
            const response = await request(
                express()
                    .use(pinoHttp({}, stream))
                    .use('/address-finder', router)
            ).get('/address-finder/postcode');

            expect(response.statusCode).toBe(502);
            expect(response.body).toEqual({error: 'Address lookup unavailable'});
            expect(entries[0].err.message).toBe('Address lookup failed with upstream status 429');
            expect(JSON.stringify(entries)).not.toContain('upstream response');
        });

        it.each([
            [400, 502, 'Address lookup unavailable'],
            [500, 502, 'Address lookup unavailable']
        ])('maps upstream status %i to %i', async (upstreamStatus, expectedStatus, error) => {
            addressServiceMethodsMock.lookupPostcode.mockResolvedValueOnce({
                statusCode: upstreamStatus,
                body: {details: 'upstream response'}
            });
            // eslint-disable-next-line global-require
            const router = require('../routes');
            const response = await request(express().use('/address-finder', router)).get(
                '/address-finder/postcode?postcode=AB1C2DE'
            );

            expect(response.statusCode).toBe(expectedStatus);
            expect(response.body).toEqual({error});
        });

        it('Should return 400 for invalid postcode', async () => {
            const err = new Error('Invalid postcode');
            err.name = 'InvalidPostcode';
            addressServiceMethodsMock.lookupPostcode.mockRejectedValueOnce(err);

            // eslint-disable-next-line global-require
            app = require('../../app');

            const currentAgent = request.agent(app);
            return currentAgent.get('/apply/').then(() =>
                currentAgent
                    .get('/address-finder/postcode?postcode=INVALID')
                    .set(
                        'Cookie',
                        'session=te3AFsfQozY49T4FIL8lEA.K2YvZ_eUm0YcCg2IA_qtCorcS2T17Td11LC0WmYuTaWc5PQuHcoCTHPuOPQoWVy_R5tUX4vzV4_pENOBxk1xPg0obdlP4suxaGK2YdqxjAE.1565864591496.900000.NwyQHlNP62CAiD-sk2GuuJvLzAQEZjX364hfnLp06yA'
                    )
                    .then(response => {
                        expect(response.statusCode).toBe(400);
                        expect(response.body.error).toBe('Invalid postcode');
                    })
            );
        });
    });
});
