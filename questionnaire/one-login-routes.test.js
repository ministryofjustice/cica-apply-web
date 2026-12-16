'use strict';

const express = require('express');
const request = require('supertest');

jest.mock('./questionnaire-service');
const createQuestionnaireService = require('./questionnaire-service');
const questionnaireRouter = require('./routes');

describe('One Login email in the questionnaire journey', () => {
    let app;
    let service;
    let oidc;
    let metadata;
    let session;
    let legacyAuthenticated;

    beforeEach(() => {
        metadata = {
            'one-login-email-eligible': true,
            'one-login-verified-email': 'verified@example.com'
        };
        service = {
            createQuestionnaire: jest.fn().mockResolvedValue({
                body: {
                    data: {
                        attributes: {id: 'new-application', routes: {initial: 'p-first'}}
                    }
                }
            }),
            getQuestionnaireMetadata: jest.fn(async () => ({
                statusCode: 200,
                body: {data: [{attributes: metadata}]}
            })),
            getCurrentSection: jest.fn().mockResolvedValue({
                body: {
                    included: [
                        {
                            attributes: {
                                options: {
                                    properties: {
                                        'q-applicant-contact-preference': {
                                            options: {
                                                conditionalComponentMap: [
                                                    {
                                                        itemValue: 'E',
                                                        componentIds: [
                                                            'q-applicant-enter-your-email-address'
                                                        ]
                                                    },
                                                    {
                                                        itemValue: 'T',
                                                        componentIds: [
                                                            'q-applicant-enter-your-telephone-number'
                                                        ]
                                                    }
                                                ]
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    ],
                    data: [
                        {
                            attributes: {sectionId: 'p-next'},
                            relationships: {section: {data: {id: 'p-next'}}}
                        }
                    ]
                }
            }),
            postSection: jest.fn().mockResolvedValue({
                statusCode: 201,
                body: {data: {}}
            })
        };
        createQuestionnaireService.mockReturnValue(service);
        oidc = {
            isAuthenticated: () => true,
            user: {sub: 'owner'},
            fetchUserInfo: jest.fn().mockResolvedValue({
                email: 'new@example.com',
                email_verified: true
            })
        };
        app = express();
        session = {questionnaireId: 'application-id', ownerId: 'owner'};
        legacyAuthenticated = false;
        app.use(express.urlencoded({extended: true}));
        app.use((req, res, next) => {
            req.session = session;
            req.oidc = oidc;
            req.isAuthenticated = legacyAuthenticated;
            req.cookies = {};
            next();
        });
        app.use('/apply', questionnaireRouter);
    });

    it.each([
        [
            'applicant-contact-preference',
            'q-applicant-enter-your-email-address',
            'q-applicant-contact-preference'
        ],
        [
            'mainapplicant-contact-preference',
            'q-mainapplicant-enter-your-email-address',
            'q-mainapplicant-contact-preference'
        ],
        ['rep-contact-preference', 'q-rep-email-address', 'q-rep-contact-preference'],
        ['applicant-enter-your-email-address', 'q-applicant-enter-your-email-address', undefined],
        [
            'mainapplicant-enter-your-email-address',
            'q-mainapplicant-enter-your-email-address',
            undefined
        ],
        ['rep-email-address', 'q-rep-email-address', undefined]
    ])('passes %s answers to DCS without fetching metadata', async (section, email, preference) => {
        const answers = {[email]: 'forged@example.com'};
        if (preference) {
            answers[preference] = 'E';
        }
        const response = await request(app)
            .post(`/apply/${section}`)
            .type('form')
            .send(answers);
        expect(response.status).toBe(302);
        expect(service.postSection).toHaveBeenCalledWith('application-id', `p-${section}`, answers);
        expect(service.getQuestionnaireMetadata).not.toHaveBeenCalled();
    });

    it('refreshes an eligible application when it is resumed', async () => {
        let seen;
        service.getQuestionnaireMetadata.mockImplementation(async id => {
            seen = {id, sessionId: session.questionnaireId};
            return {statusCode: 200, body: {data: [{attributes: metadata}]}};
        });
        const response = await request(app).get('/apply/resume/resumed-application');
        expect(response.status).toBe(302);
        expect(seen).toEqual({id: 'resumed-application', sessionId: 'application-id'});
        expect(service.postSection).toHaveBeenCalledWith('resumed-application', 'owner', {
            'owner-id': 'owner',
            'is-authenticated': true,
            'one-login-verified-email': 'new@example.com'
        });
        expect(session.questionnaireId).toBe('resumed-application');
    });

    it('returns to the contact page if an email refresh changes the preference on resume', async () => {
        service.postSection.mockResolvedValue({
            statusCode: 201,
            body: {meta: {contactPreferenceReview: 'p-applicant-contact-preference'}}
        });
        const response = await request(app).get('/apply/resume/application-id');
        expect(response.status).toBe(302);
        expect(response.headers.location).toBe('/apply/applicant-contact-preference');
    });

    it('captures the verified email when starting while already signed in', async () => {
        const response = await request(app).get('/apply/start');
        expect(response.status).toBe(302);
        expect(service.postSection).toHaveBeenCalledWith('new-application', 'owner', {
            'owner-id': 'owner',
            'is-authenticated': true,
            'one-login-verified-email': 'new@example.com'
        });
    });

    it('does not request One Login userinfo for non-OIDC authenticated sessions', async () => {
        legacyAuthenticated = true;
        oidc.isAuthenticated = () => false;
        const response = await request(app).get('/apply/start');
        expect(response.status).toBe(302);
        expect(createQuestionnaireService).toHaveBeenLastCalledWith(
            expect.objectContaining({isAuthenticated: true})
        );
        expect(service.getQuestionnaireMetadata).not.toHaveBeenCalled();
        expect(oidc.fetchUserInfo).not.toHaveBeenCalled();
    });

    it('starts a new application with the session email after access-token expiry', async () => {
        oidc.accessToken = {isExpired: () => true};
        session.oneLoginUserInfo = {subject: 'owner', email: 'captured@example.com'};
        delete metadata['one-login-verified-email'];
        const response = await request(app).get('/apply/start');
        expect(response.status).toBe(302);
        expect(response.headers.location).toBe('/apply/first?utm_source=dashboard');
        expect(service.postSection).toHaveBeenCalledWith('new-application', 'owner', {
            'owner-id': 'owner',
            'is-authenticated': true,
            'one-login-verified-email': 'captured@example.com'
        });
        expect(oidc.fetchUserInfo).not.toHaveBeenCalled();
    });

    it('retains the new application and requests sign-in when an older session token expires', async () => {
        oidc.accessToken = {isExpired: () => true};
        const response = await request(app).get('/apply/start');
        expect(response.status).toBe(302);
        expect(response.headers.location).toBe('/account/auth');
        expect(session.questionnaireId).toBe('new-application');
        expect(session.referrer).toBe('/apply/first');
        expect(service.postSection).not.toHaveBeenCalled();
        expect(oidc.fetchUserInfo).not.toHaveBeenCalled();
    });

    it('retains the resume target when sign-in is needed to retrieve userinfo', async () => {
        oidc.accessToken = {isExpired: () => true};
        const response = await request(app).get('/apply/resume/resumed-application');
        expect(response.status).toBe(302);
        expect(response.headers.location).toBe('/account/auth');
        expect(session.questionnaireId).toBe('resumed-application');
        expect(session.referrer).toBe('/apply/next');
    });
});
