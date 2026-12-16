'use strict';

const express = require('express');
const request = require('supertest');

jest.mock('express-openid-connect', () => ({
    requiresAuth: () => (req, res, next) => next()
}));
jest.mock('../templateEngine', () => jest.fn(() => ({render: jest.fn(() => 'signed in')})));
jest.mock('../questionnaire/questionnaire-service');

const createQuestionnaireService = require('../questionnaire/questionnaire-service');
const createTemplateEngineService = require('../templateEngine');
const accountRouter = require('./routes');
const questionnaireRouter = require('../questionnaire/routes');

describe('One Login sign-in', () => {
    let service;
    let oidc;
    let app;
    let session;
    let logError;

    beforeEach(() => {
        createQuestionnaireService.mockClear();
        service = {
            getQuestionnaireMetadata: jest.fn().mockResolvedValue({
                statusCode: 200,
                body: {
                    data: [
                        {
                            attributes: {
                                expires: '2027-01-01',
                                'one-login-email-eligible': true
                            }
                        }
                    ]
                }
            }),
            postSection: jest.fn().mockResolvedValue({statusCode: 201}),
            createQuestionnaire: jest.fn().mockResolvedValue({
                body: {data: {attributes: {id: 'new-application', routes: {initial: 'p-first'}}}}
            }),
            getCurrentSection: jest.fn().mockResolvedValue({
                body: {
                    data: [
                        {
                            attributes: {sectionId: 'p-next'},
                            relationships: {section: {data: {id: 'p-next'}}}
                        }
                    ]
                }
            })
        };
        createQuestionnaireService.mockReturnValue(service);
        oidc = {
            isAuthenticated: () => true,
            user: {sub: 'one-login-owner'},
            fetchUserInfo: jest.fn().mockResolvedValue({
                email: 'person@example.com',
                email_verified: true
            })
        };
        app = express();
        session = {questionnaireId: 'application-id', ownerId: 'anonymous-owner'};
        logError = jest.fn();
        app.use((req, res, next) => {
            req.session = session;
            req.oidc = oidc;
            req.cookies = {};
            req.log = {error: logError};
            res.oidc = {login: options => res.json(options)};
            res.render = view => res.send(view);
            next();
        });
        app.use('/account', accountRouter);
        app.use('/apply', questionnaireRouter);
    });

    it('captures verified userinfo while transferring a new application', async () => {
        const response = await request(app).get('/account/sign-in/success');
        expect(response.status).toBe(200);
        expect(oidc.fetchUserInfo).toHaveBeenCalledTimes(1);
        expect(service.postSection).toHaveBeenCalledWith('application-id', 'owner', {
            'owner-id': 'one-login-owner',
            'is-authenticated': true,
            'one-login-verified-email': 'person@example.com'
        });
        expect(createQuestionnaireService).toHaveBeenNthCalledWith(1, {ownerId: 'anonymous-owner'});
        expect(createQuestionnaireService).toHaveBeenNthCalledWith(2, {ownerId: 'one-login-owner'});
    });

    it('redirects to the dashboard without requesting metadata when no application is in the session', async () => {
        delete session.questionnaireId;
        const response = await request(app).get('/account/sign-in/success');
        expect(response.status).toBe(302);
        expect(response.headers.location).toBe('/account/dashboard');
        expect(createQuestionnaireService).not.toHaveBeenCalled();
    });

    it('logs and renders an error once if the sign-in success page fails', async () => {
        const error = new Error('Metadata unavailable');
        service.getQuestionnaireMetadata.mockResolvedValueOnce({
            statusCode: 200,
            body: {data: [{attributes: {}}]}
        });
        service.getQuestionnaireMetadata.mockRejectedValueOnce(error);
        const errorHandler = jest.fn((err, req, res, next) => next(err));
        app.use(errorHandler);
        const response = await request(app).get('/account/sign-in/success');
        expect(response.status).toBe(404);
        expect(response.text).toBe('404.njk');
        expect(logError).toHaveBeenCalledWith({err: error}, 'Unable to complete sign-in');
        expect(errorHandler).not.toHaveBeenCalled();
    });

    it('takes users with a previous text or post preference to their contact page', async () => {
        const render = jest.fn(() => 'signed in');
        createTemplateEngineService.mockReturnValue({render});
        service.postSection.mockResolvedValue({
            statusCode: 201,
            body: {meta: {contactPreferenceReview: 'p-mainapplicant-contact-preference'}}
        });
        const response = await request(app).get('/account/sign-in/success');
        expect(response.status).toBe(200);
        expect(render).toHaveBeenCalledWith(
            'authentication-success.njk',
            expect.objectContaining({
                nextPageUrl: '/apply/mainapplicant-contact-preference',
                contactPreferenceChanged: true
            })
        );
    });

    it('does not say the preference changed when no verified email is available', async () => {
        const render = jest.fn(() => 'signed in');
        createTemplateEngineService.mockReturnValue({render});
        oidc.fetchUserInfo.mockResolvedValue({email_verified: false});
        service.postSection.mockResolvedValue({
            statusCode: 201,
            body: {meta: {contactPreferenceReview: 'p-applicant-contact-preference'}}
        });
        const response = await request(app).get('/account/sign-in/success');
        expect(response.status).toBe(200);
        expect(render).toHaveBeenCalledWith(
            'authentication-success.njk',
            expect.objectContaining({
                nextPageUrl: '/apply/applicant-contact-preference',
                contactPreferenceChanged: false
            })
        );
    });

    it('rejects an invalid contact review destination', async () => {
        service.postSection.mockResolvedValue({
            statusCode: 201,
            body: {meta: {contactPreferenceReview: 'p-unexpected'}}
        });
        app.use((err, req, res, next) => {
            if (res.headersSent) {
                return next(err);
            }
            return res.status(500).send(err.name);
        });
        const response = await request(app).get('/account/sign-in/success');
        expect(response.status).toBe(500);
        expect(response.text).toBe('OneLoginEmailError');
    });

    it('leaves in-flight applications on their existing journey', async () => {
        service.getQuestionnaireMetadata.mockResolvedValue({
            statusCode: 200,
            body: {data: [{attributes: {expires: '2027-01-01'}}]}
        });
        const response = await request(app).get('/account/sign-in/success');
        expect(response.status).toBe(200);
        expect(oidc.fetchUserInfo).not.toHaveBeenCalled();
        expect(service.postSection).toHaveBeenCalledWith('application-id', 'owner', {
            'owner-id': 'one-login-owner',
            'is-authenticated': true
        });
    });

    it('does not capture an unverified email', async () => {
        oidc.fetchUserInfo.mockResolvedValue({email: 'person@example.com', email_verified: false});
        const response = await request(app).get('/account/sign-in/success');
        expect(response.status).toBe(200);
        expect(service.postSection).toHaveBeenCalledWith('application-id', 'owner', {
            'owner-id': 'one-login-owner',
            'is-authenticated': true
        });
    });

    it.each([
        ['/apply/start', 'new-application'],
        ['/apply/resume/resumed-application', 'resumed-application']
    ])(
        'updates and redirects for contact review after reauthentication from %s',
        async (url, id) => {
            oidc.accessToken = {
                isExpired: jest
                    .fn()
                    .mockReturnValueOnce(true)
                    .mockReturnValue(false)
            };
            service.postSection.mockResolvedValue({
                statusCode: 201,
                body: {meta: {contactPreferenceReview: 'p-applicant-contact-preference'}}
            });
            const firstResponse = await request(app).get(url);
            expect(firstResponse.headers.location).toBe('/account/auth');
            expect(session.questionnaireId).toBe(id);
            const authResponse = await request(app).get('/account/auth');
            expect(authResponse.body.returnTo).toBe('/account/sign-in/success');

            const render = jest.fn(() => 'signed in');
            createTemplateEngineService.mockReturnValue({render});
            const successResponse = await request(app).get(authResponse.body.returnTo);
            expect(successResponse.status).toBe(200);
            expect(service.postSection).toHaveBeenCalledWith(id, 'owner', {
                'owner-id': 'one-login-owner',
                'is-authenticated': true,
                'one-login-verified-email': 'person@example.com'
            });
            expect(render).toHaveBeenCalledWith(
                'authentication-success.njk',
                expect.objectContaining({
                    nextPageUrl: '/apply/applicant-contact-preference',
                    contactPreferenceChanged: true
                })
            );
        }
    );
});
