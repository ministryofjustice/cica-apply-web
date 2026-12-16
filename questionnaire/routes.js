'use strict';

const express = require('express');
const crypto = require('crypto');
const formHelper = require('./form-helper');
const createQuestionnaireService = require('./questionnaire-service');
const getFormSubmitButtonText = require('./utils/getFormSubmitButtonText');
const getQuestionnaireIdInSession = require('./utils/getQuestionnaireIdInSession');
const createAccountService = require('../account/account-service');
const getRedirectionUrl = require('./utils/getRedirectionUrl');
const createTemplateEngineService = require('../templateEngine');
const getOwnerOrigin = require('./utils/getOwnerOrigin');
const isValidExternalId = require('./utils/isValidExternalId');
const getFeatureFlagsOptionsFromCookies = require('./utils/getFeatureFlagsOptions');
const {updateApplicationEmail} = require('../account/utils/oneLoginEmail');

async function syncOneLoginEmail(req, questionnaireService, questionnaireId) {
    // Account authentication can include non-One Login sessions without OIDC userinfo.
    if (req.oidc?.isAuthenticated()) {
        return updateApplicationEmail(req.oidc, questionnaireService, questionnaireId, req.session);
    }
    return undefined;
}

function handleStartOrResumeError(err, req, res, next, resumeAfterSignIn) {
    if (err.name === 'OneLoginEmailReauthenticationRequired') {
        Object.assign(req.session, resumeAfterSignIn);
        return res.redirect('/account/auth');
    }
    if (err.name === 'OneLoginEmailError') {
        return next(err);
    }
    return res.status(err.statusCode || 404).render('404.njk', {sectionId: 'page-not-found'});
}

const router = express.Router();

router.get('/', (req, res) => {
    try {
        const questionnaireId = getQuestionnaireIdInSession(req.session);
        if (questionnaireId) {
            if (req.session?.externalId) {
                return res.redirect(
                    `/apply/resume/${questionnaireId}?external_id=${req.session.externalId}`
                );
            }
            return res.redirect(`/apply/resume/${questionnaireId}`);
        }
        return res.redirect('/apply/start-or-resume');
    } catch (err) {
        return res.status(err.statusCode || 404).render('404.njk', {sectionId: 'page-not-found'});
    }
});

router.route('/start-or-resume').get((req, res) => {
    try {
        const templateEngineService = createTemplateEngineService();
        const {render} = templateEngineService;
        const html = render('start-or-resume.njk', {
            csrfToken: res.locals.csrfToken,
            submitButtonText: getFormSubmitButtonText('start'),
            cspNonce: res.locals.cspNonce,
            sectionId: 'start-or-resume'
        });
        return res.send(html);
    } catch (err) {
        return res.status(err.statusCode || 404).render('404.njk', {sectionId: 'page-not-found'});
    }
});

router.post('/start-or-resume', (req, res) => {
    try {
        const startType = req.body['start-or-resume'];

        if (startType === 'start') {
            return res.redirect('/apply/landing-page');
        }

        const redirectionUrl = getRedirectionUrl(
            startType,
            getQuestionnaireIdInSession(req.session)
        );

        if (redirectionUrl) {
            return res.redirect(redirectionUrl);
        }

        const templateEngineService = createTemplateEngineService();
        const {render} = templateEngineService;
        const html = render('start-or-resume.njk', {
            csrfToken: res.locals.csrfToken,
            submitButtonText: getFormSubmitButtonText('start'),
            cspNonce: res.locals.cspNonce,
            error: {
                text: 'Select what you would like to do'
            }
        });
        return res.send(html);
    } catch (err) {
        return res.status(err.statusCode || 404).render('404.njk', {sectionId: 'page-not-found'});
    }
});

router
    .route('/landing-page')
    .get((req, res) => {
        try {
            const templateEngineService = createTemplateEngineService();
            const {render} = templateEngineService;
            const html = render('landing-page.njk', {
                csrfToken: res.locals.csrfToken,
                buttonText: getFormSubmitButtonText('continue'),
                sectionId: 'landing-page',
                cspNonce: res.locals.cspNonce
            });
            return res.send(html);
        } catch (err) {
            return res
                .status(err.statusCode || 404)
                .render('404.njk', {sectionId: 'page-not-found'});
        }
    })
    .post((req, res) => {
        try {
            return res.redirect('/apply/start');
        } catch (err) {
            return res
                .status(err.statusCode || 404)
                .render('404.njk', {sectionId: 'page-not-found'});
        }
    });

router.route('/start').get(async (req, res, next) => {
    let returnToAfterSignIn;
    try {
        const accountService = createAccountService(req.session);
        const isAuthenticated = accountService.isAuthenticated(req);
        const origin = getOwnerOrigin(req, isAuthenticated);
        const externalId = `urn:uuid:${crypto.randomUUID()}`;
        const featureFlagsOptions = getFeatureFlagsOptionsFromCookies(req.cookies);

        const questionnaireService = createQuestionnaireService({
            ownerId: accountService.getOwnerId(),
            isAuthenticated,
            origin,
            externalId,
            featureFlags: featureFlagsOptions
        });
        const response = await questionnaireService.createQuestionnaire();
        const initialSection = formHelper.removeSectionIdPrefix(
            response.body.data.attributes.routes.initial
        );
        req.session.questionnaireId = response.body.data.attributes.id;
        req.session.externalId = externalId;
        returnToAfterSignIn = `/apply/${initialSection}`;
        await syncOneLoginEmail(req, questionnaireService, req.session.questionnaireId);
        return res.redirect(`${returnToAfterSignIn}?utm_source=${origin}`);
    } catch (err) {
        return handleStartOrResumeError(err, req, res, next, {referrer: returnToAfterSignIn});
    }
});

router.get('/resume/:questionnaireId', async (req, res, next) => {
    let resumeAfterSignIn;
    try {
        const accountService = createAccountService(req.session);
        const questionnaireService = createQuestionnaireService({
            ownerId: accountService.getOwnerId(),
            isAuthenticated: accountService.isAuthenticated(req)
        });
        let resumableQuestionnaireExternalId;

        const defaultRedirect = '/apply';
        let redirectUrl = defaultRedirect;

        const resumableQuestionnaireId = req.params.questionnaireId;
        const resumableQuestionnaireResponse = await questionnaireService.getCurrentSection(
            resumableQuestionnaireId
        );

        if ('external_id' in req.query && isValidExternalId(req.query.external_id)) {
            resumableQuestionnaireExternalId = req.query.external_id;
        }

        const resumableQuestionnaireProgressEntry =
            resumableQuestionnaireResponse?.body?.data?.[0]?.attributes;
        if (
            resumableQuestionnaireProgressEntry &&
            resumableQuestionnaireProgressEntry.sectionId === null &&
            resumableQuestionnaireProgressEntry.url === null
        ) {
            return res.render('incompatible.njk', {
                isAuthenticated: accountService.isAuthenticated(req),
                sectionId: 'incompatible'
            });
        }

        if (resumableQuestionnaireResponse.body?.errors) {
            const errorResponse = resumableQuestionnaireResponse.body?.errors[0];
            if (errorResponse.status === 404) {
                return res.redirect(redirectUrl);
            }
        }

        const resumableQuestionnaireCurrentSectionId =
            resumableQuestionnaireResponse.body?.data?.[0]?.relationships?.section?.data?.id;

        // switch session info and redirect if valid.
        if (resumableQuestionnaireCurrentSectionId) {
            resumeAfterSignIn = {
                questionnaireId: resumableQuestionnaireId,
                externalId: resumableQuestionnaireExternalId,
                referrer: `/apply/${formHelper.removeSectionIdPrefix(
                    resumableQuestionnaireCurrentSectionId
                )}`
            };
            const contactPreferenceReview = await syncOneLoginEmail(
                req,
                questionnaireService,
                resumableQuestionnaireId
            );
            req.session.questionnaireId = resumableQuestionnaireId;
            req.session.externalId = resumableQuestionnaireExternalId;
            redirectUrl = `${redirectUrl}/${formHelper.removeSectionIdPrefix(
                contactPreferenceReview || resumableQuestionnaireCurrentSectionId
            )}`;
        }
        return res.redirect(redirectUrl);
    } catch (err) {
        return handleStartOrResumeError(err, req, res, next, resumeAfterSignIn);
    }
});

router.route('/previous/:section').get(async (req, res) => {
    try {
        const accountService = createAccountService(req.session);
        const questionnaireService = createQuestionnaireService({
            ownerId: accountService.getOwnerId(),
            isAuthenticated: accountService.isAuthenticated(req)
        });
        const sectionId = formHelper.addPrefix(req.params.section);
        const response = await questionnaireService.getPrevious(
            req.session.questionnaireId,
            sectionId
        );

        const progressEntry = response?.body?.data?.[0]?.attributes;

        if (progressEntry && progressEntry.url !== null) {
            const overwriteId = progressEntry.url;
            return res.redirect(overwriteId);
        }
        if (progressEntry && progressEntry.sectionId === null && progressEntry.url === null) {
            return res.render('incompatible.njk', {
                isAuthenticated: accountService.isAuthenticated(req),
                sectionId: 'incompatible'
            });
        }
        const previousSectionId = formHelper.removeSectionIdPrefix(progressEntry.sectionId);
        return res.redirect(`${req.baseUrl}/${previousSectionId}`);
    } catch (err) {
        return res.status(err.statusCode || 404).render('404.njk', {sectionId: 'page-not-found'});
    }
});

router
    .route('/:section')
    .get(async (req, res, next) => {
        try {
            const accountService = createAccountService(req.session);
            const isAuthenticated = accountService.isAuthenticated(req);
            const questionnaireService = createQuestionnaireService({
                ownerId: accountService.getOwnerId(),
                isAuthenticated
            });
            const sectionId = formHelper.addPrefix(req.params.section);
            const response = await questionnaireService.getSection(
                req.session.questionnaireId,
                sectionId
            );

            const progressEntry = response?.body?.data?.[0]?.attributes;
            if (progressEntry && progressEntry.sectionId === null && progressEntry.url === null) {
                return res.render('incompatible.njk', {
                    isAuthenticated: accountService.isAuthenticated(req),
                    sectionId: 'incompatible'
                });
            }

            req.session.referrer = req.originalUrl;
            const html = formHelper.getSectionHtml(
                response.body,
                res.locals.csrfToken,
                res.locals.cspNonce,
                isAuthenticated,
                req.session.externalId
            );
            if (formHelper.getSectionContext(sectionId) === 'confirmation') {
                delete req.session.questionnaireId;
                delete req.session.externalId;
            }
            return res.send(html);
        } catch (err) {
            const pageNotFoundErr = new Error(err.message);
            pageNotFoundErr.name = 'PageNotFound';
            pageNotFoundErr.stack = err.stack;
            return next(pageNotFoundErr);
        }
    })
    .post(async (req, res, next) => {
        try {
            const accountService = createAccountService(req.session);
            const isAuthenticated = accountService.isAuthenticated(req);
            const questionnaireService = createQuestionnaireService({
                ownerId: accountService.getOwnerId(),
                isAuthenticated
            });
            const currentSectionProgressResponse = await questionnaireService.getCurrentSection(
                getQuestionnaireIdInSession(req.session)
            );
            const uiOptions = currentSectionProgressResponse.body.included[0]?.attributes?.options;
            const sectionId = formHelper.addPrefix(req.params.section);
            const body = formHelper.processRequest(req.body, req.params.section, uiOptions);
            // eslint-disable-next-line no-underscore-dangle
            const pageExternalId = body['_external-id'];
            if (
                isAuthenticated &&
                pageExternalId !== undefined &&
                req.session?.externalId !== undefined &&
                pageExternalId !== req.session?.externalId
            ) {
                if (!isValidExternalId(pageExternalId)) {
                    console.info(
                        `Malformed page external id received for questionnaire "${getQuestionnaireIdInSession(
                            req.session
                        )}". Redirecting to dashboard.`
                    );
                } else {
                    console.info(
                        `Session external id "${
                            req.session?.externalId
                        }" does not match on-page external id "${pageExternalId}" for questionnaire id "${getQuestionnaireIdInSession(
                            req.session
                        )}". Redirecting to dashboard.`
                    );
                }
                return res.redirect('/account/dashboard');
            }
            let nextSectionId;
            // delete the token from the body to allow AJV to validate the request.
            // eslint-disable-next-line no-underscore-dangle
            delete body._csrf;
            // eslint-disable-next-line no-underscore-dangle
            delete body['_external-id'];
            const response = await questionnaireService.postSection(
                getQuestionnaireIdInSession(req.session),
                sectionId,
                body
            );

            if (response.statusCode === 201) {
                // if the page is a submission
                const isApplicationSubmission =
                    response.body.data.pageContext === 'submission' ||
                    formHelper.getSectionContext(sectionId) === 'submission';
                if (isApplicationSubmission) {
                    try {
                        await questionnaireService.postSubmission(req.session.questionnaireId);
                        const submissionResponse = await questionnaireService.getSubmissionStatus(
                            req.session.questionnaireId,
                            Date.now()
                        );

                        if (submissionResponse.status === 'FAILED') {
                            const err = Error(`Unable to retrieve questionnaire submission status`);
                            err.name = 'CRNNotRetrieved';
                            err.statusCode = 500;
                            err.error = '500 Internal Server Error';
                            throw err;
                        }
                    } catch (err) {
                        return next(err);
                    }
                }

                if ('next' in req.query) {
                    const progressEntryResponse = await questionnaireService.getSection(
                        getQuestionnaireIdInSession(req.session),
                        formHelper.addPrefix(req.query.next)
                    );

                    if (progressEntryResponse.statusCode === 200) {
                        nextSectionId = formHelper.removeSectionIdPrefix(
                            progressEntryResponse.body.data[0].attributes.sectionId
                        );
                        return res.redirect(`${req.baseUrl}/${nextSectionId}`);
                    }
                }

                const progressEntryResponse = await questionnaireService.getCurrentSection(
                    getQuestionnaireIdInSession(req.session)
                );
                nextSectionId = formHelper.removeSectionIdPrefix(
                    progressEntryResponse.body.data[0].attributes.sectionId
                );

                const isRedirect = response.body.data.pageContext === 'authentication-redirect';
                if (isRedirect) {
                    const answer = Object.values(response.body.data.attributes);
                    if (answer.includes('redirect')) {
                        req.session.referrer = `/apply/${nextSectionId}`;
                        return res.redirect(`/account/sign-in`);
                    }
                }

                return res.redirect(`${req.baseUrl}/${nextSectionId}`);
            }

            const html = formHelper.getSectionHtmlWithErrors(
                response.body,
                sectionId,
                res.locals.csrfToken,
                res.locals.cspNonce,
                isAuthenticated,
                req.session.externalId
            );
            return res.send(html);
        } catch (err) {
            res.status(err.statusCode || 404).render('404.njk', {sectionId: 'page-not-found'});
            return next(err);
        }
    });

module.exports = router;
