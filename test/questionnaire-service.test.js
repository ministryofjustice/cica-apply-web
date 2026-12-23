'use strict';

const createQuestionnaire = require('./test-fixtures/res/get_questionnaire.json');
const getValidSection = require('./test-fixtures/res/get_schema_valid');
const getValidPreviousSection = require('./test-fixtures/res/get_previous_valid_sectionId');
const getValidSubmission = require('./test-fixtures/res/get_submission_not_started');
const getValidCompletedSubmission = require('./test-fixtures/res/get_submission_valid');
const getInvalidCompletedSubmission = require('./test-fixtures/res/get_submission_invalid');
const postValidSubmission = require('./test-fixtures/res/post_valid_submission');

const validPostResponse = {valid: true};

describe('Questionnaire service', () => {
    describe('createQuestionnaire', () => {
        it('Should create a new questionnaire', async () => {
            const post = jest.fn(() => createQuestionnaire);
            jest.doMock('../questionnaire/request-service', () =>
                jest.fn(() => ({
                    post
                }))
            );
            jest.resetModules();
            // eslint-disable-next-line global-require
            const questionnaireService = require('../questionnaire/questionnaire-service')();
            const response = await questionnaireService.createQuestionnaire();

            expect(response).toEqual(createQuestionnaire);
            expect(post.mock.calls[0][0].json.data.attributes.oneLoginEmailEligible).toBe(true);
        });
    });
    describe('getSection', () => {
        it('Should get a section', async () => {
            jest.doMock('../questionnaire/request-service', () =>
                jest.fn(() => ({
                    get: () => getValidSection
                }))
            );
            jest.resetModules();
            // eslint-disable-next-line global-require
            const questionnaireService = require('../questionnaire/questionnaire-service')();
            const response = await questionnaireService.getSection(
                'questionnaire-id',
                'p-some-section'
            );

            expect(response).toEqual(getValidSection);
        });
    });
    describe('postSection', () => {
        it('Should post a sections answers', async () => {
            jest.doMock('../questionnaire/request-service', () =>
                jest.fn(() => ({
                    post: () => validPostResponse
                }))
            );
            jest.resetModules();
            // eslint-disable-next-line global-require
            const questionnaireService = require('../questionnaire/questionnaire-service')();
            const response = await questionnaireService.postSection(
                'questionnaire-id',
                'p-some-section',
                {answer: true}
            );

            expect(response).toEqual(validPostResponse);
        });
    });
    describe('getPrevious', () => {
        it('Should get a previous section', async () => {
            jest.doMock('../questionnaire/request-service', () =>
                jest.fn(() => ({
                    get: () => getValidPreviousSection
                }))
            );
            jest.resetModules();
            // eslint-disable-next-line global-require
            const questionnaireService = require('../questionnaire/questionnaire-service')();
            const response = await questionnaireService.getPrevious(
                'questionnaire-id',
                'p-some-section'
            );

            expect(response).toEqual(getValidPreviousSection);
        });
    });
    describe('getCurrentSection', () => {
        it('Should get the current section', async () => {
            jest.doMock('../questionnaire/request-service', () =>
                jest.fn(() => ({
                    get: () => getValidSection
                }))
            );
            jest.resetModules();
            // eslint-disable-next-line global-require
            const questionnaireService = require('../questionnaire/questionnaire-service')();
            const response = await questionnaireService.getCurrentSection('questionnaire-id');

            expect(response).toEqual(getValidSection);
        });
    });
    describe('getSubmission', () => {
        it('Should get a submission status', async () => {
            jest.doMock('../questionnaire/request-service', () =>
                jest.fn(() => ({
                    get: () => getValidSubmission
                }))
            );
            jest.resetModules();
            // eslint-disable-next-line global-require
            const questionnaireService = require('../questionnaire/questionnaire-service')();
            const response = await questionnaireService.getSubmission('questionnaire-id');

            expect(response).toEqual(getValidSubmission);
        });
    });
    describe('postSubmission', () => {
        it('Should post a submission', async () => {
            jest.doMock('../questionnaire/request-service', () =>
                jest.fn(() => ({
                    post: () => postValidSubmission
                }))
            );
            jest.resetModules();
            // eslint-disable-next-line global-require
            const questionnaireService = require('../questionnaire/questionnaire-service')();
            const response = await questionnaireService.postSubmission('questionnaire-id');

            expect(response).toEqual(postValidSubmission);
        });
    });
    describe('timeout', () => {
        beforeEach(() => {
            jest.useFakeTimers();
            jest.spyOn(global, 'setTimeout');
        });

        afterEach(() => {
            jest.restoreAllMocks();
            jest.useRealTimers();
        });

        it('waits a defined number of millisecond before returning', () => {
            // eslint-disable-next-line global-require
            const questionnaireService = require('../questionnaire/questionnaire-service')();
            questionnaireService.timeout(1000);

            expect(setTimeout).toHaveBeenCalledTimes(1);
            expect(setTimeout).toHaveBeenLastCalledWith(expect.any(Function), 1000);
        });
    });
    describe('getSubmissionStatus', () => {
        it('Returns the status if completed is true', async () => {
            jest.doMock('../questionnaire/request-service', () =>
                jest.fn(() => ({
                    get: () => getValidCompletedSubmission
                }))
            );
            jest.resetModules();
            // eslint-disable-next-line global-require
            const questionnaireService = require('../questionnaire/questionnaire-service')();
            const expected = {
                caseReferenceNumber: null,
                questionnaireId: '2c3c6ecd-aa68-4a00-8093-300cae6cbfcb',
                status: 'COMPLETE',
                submitted: true
            };
            const response = await questionnaireService.getSubmissionStatus(
                'questionnaire-id',
                Date.now()
            );

            expect(expected).toEqual(response);
        });
        it('should throw if the response is the wrong shape', async () => {
            jest.doMock('../questionnaire/request-service', () =>
                jest.fn(() => ({
                    get: () => getInvalidCompletedSubmission
                }))
            );
            jest.resetModules();
            // eslint-disable-next-line global-require
            const questionnaireService = require('../questionnaire/questionnaire-service')();

            await expect(
                questionnaireService.getSubmissionStatus('questionnaire-id', Date.now())
            ).rejects.toThrow('The service is currently unavailable');
        });
    });

    describe('getFirstSection', () => {
        it('Should get the first section', async () => {
            jest.doMock('../questionnaire/request-service', () =>
                jest.fn(() => ({
                    get: () => getValidSection
                }))
            );
            jest.resetModules();
            // eslint-disable-next-line global-require
            const questionnaireService = require('../questionnaire/questionnaire-service')();
            const response = await questionnaireService.getFirstSection('questionnaire-id');

            expect(response).toEqual(getValidSection);
        });
    });
});
